import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { partnerKindsOf } from '@nexus/factory-domain/auth/partners/kinds'
import { PARTNER_WORDS, type AccessChoice } from '@nexus/factory-domain/auth/partners/rules'
import { partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import { ConflictError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, holds, type Actor } from '@nexus/factory-domain/core/permissions'
import type { StandsOn } from '@nexus/factory-domain/core/take-back'
import { refuseWhatStands } from '@nexus/factory-domain/core/take-back'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { bestNameScore, partyKeys } from '@nexus/factory-domain/imports/duplicates/rules'
import { codeChoices, FIRST_PERSON_ROLE, languageOfCountry, loginProblems, NEW_CUSTOMER_MAKES } from '@nexus/factory-domain/parties/new-customer'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { isCustomer, newParty, partyMachine, type PartyFields } from '@nexus/factory-domain/parties/rules'
import { isEmailAddress } from '@nexus/factory-domain/parties/tax'
import { PRIVACY_MANAGE } from '@nexus/factory-domain/privacy/permissions'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { TASKS_MANAGE } from '@nexus/factory-domain/tasks/permissions'
import type { CommandTx } from '../../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../../core/context'
import { requireFreshStepUp, requireStepUp, stepUpUntil } from '../../../platform/auth/office/account'
import { answerInvitation, mayChange, portalCompanyOf, type HeldToken } from '../../../platform/auth/partners/office'
import { inviteInCommand, neverUsed } from '../../../platform/auth/partners/people'
import { portalOnInCommand, settingsEventFields } from '../../../platform/auth/partners/portal-switch'
import { lockParty, partyView, peopleOf, settingsOf } from '../../../platform/auth/partners/store'
import { portalTermsInForce, requirePortalTerms } from '../../../platform/auth/portal/terms'
import { heldRoles } from '../../../platform/auth/roles/access'
import { holdsOwnerRole } from '../../../platform/auth/roles/assignments'
import { officeSessionOf } from '../../../platform/auth/sessions/authenticator'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { emailOrThrow, normalizeEmail } from '../../../platform/auth/users/email'
import { userStatus } from '../../../platform/auth/users/status'
import { partyCandidates } from '../../../platform/imports/duplicates/candidates'
import { mayBeAssigned } from '../../../platform/tasks/tasks'
import { childrenOf } from '../parties'
import { assertMayWrite, insertParty, isUniqueViolation, mayWrite, readParty, today } from '../store'
import type { NewCustomerBody } from './contract'

/**
 * A new customer from ONE window (Sales › Customers › New brand): the party with its roles and short code, the person who orders as a
 * contact and — when asked — that person's login: the portal switched on, the person invited as their own admin and the link for the
 * first visit. ONE command: all of it or nothing, each part with its own audit row and event (parties/store insertParty, partners/
 * portal-switch, partners/people inviteInCommand). A login asks a fresh code (access); a customer without one asks none.
 *
 *   GET  /parties/new-customer/ready   what a login still misses (the portal terms, the mail) and whom to ask
 *   POST /parties/new-customer/look    while typing: a customer that looks the same, an address that is a login already
 *   POST /parties/new-customer         makes it
 *   POST /parties/:partyId/new-customer/undo   right after: the link stops, the portal closes, the party goes to Archived
 */

const officeOf = (request: FastifyRequest): OfficeContext => requireContext(request) as OfficeContext
const invalid = (issues: readonly Issue[]) => new ValidationError('The customer is not valid.', issues)

/** The company of the new party: as asked; else every company for a role that reaches every company, else the screen's. */
function companyOf(actor: Actor, context: OfficeContext, asked: string | null | undefined, partyId: string): string | null {
  if (asked !== undefined) return asked
  if (mayWrite(actor, PARTIES_MANAGE, { id: partyId, companyId: null })) return null
  return context.companyId ?? null
}

/** The first code of the choices no party of the tenant has. */
async function freeCode(tx: CommandTx, choices: readonly string[]): Promise<string> {
  const taken = new Set((await tx.party.findMany({ where: { code: { in: [...choices] } }, select: { code: true } })).map((row) => row.code))
  const free = choices.find((code) => !taken.has(code))
  if (!free) throw new ConflictError('No short code of this name is free: give it one.')
  return free
}

export async function createNewCustomer(app: FastifyInstance, request: FastifyRequest, body: NewCustomerBody, idempotencyKey?: string) {
  const auth = officeAuthOf(app)
  const context = officeOf(request)
  const actor = actorOf(context)
  const id = newId()
  const companyId = companyOf(actor, context, body.companyId, id)
  assertMayWrite(context, PARTIES_MANAGE, { id, companyId })

  const makes = NEW_CUSTOMER_MAKES[body.type]
  const { person, login } = body
  const email = person?.email?.trim() ? normalizeEmail(person.email) : null
  const choices = body.code ? [body.code.toUpperCase()] : codeChoices(body.name, body.type)
  const outcome = newParty({
    code: choices[0]!,
    kind: makes.kind,
    legalName: body.name,
    tradeName: null,
    roles: [...makes.roles],
    country: body.country,
    ...(body.currency ? { currency: body.currency } : {}),
    language: body.language ?? person?.language ?? languageOfCountry(body.country),
    paymentTerms: body.paymentTerms || null,
  })
  // A contact who gets our papers needs an e-mail: without one the person stands there with a name and a phone.
  const contacts = person ? [{ name: person.name, email, phone: person.phone?.trim() || null, roles: email ? (['ORDERS'] as const) : [], language: person.language }] : []
  const children = childrenOf({ taxIdentity: body.taxIdentity, addresses: body.address ? [{ ...body.address, isDefaultBillTo: body.address.isDefaultBillTo ?? true, isDefaultShipTo: body.address.isDefaultShipTo ?? true }] : [], contacts: contacts.map((contact) => ({ ...contact, roles: [...contact.roles] })) }, today())
  const issues: Issue[] = [
    ...(outcome.ok ? [] : outcome.issues.map((issue) => ({ path: `body/${issue.path === 'legalName' ? 'name' : issue.path}`, message: issue.message }))),
    ...children.issues.map((issue) => ({ path: issue.path.replace(/^body\/contacts\/0\//, 'body/person/').replace(/^body\/addresses\/0\//, 'body/address/'), message: issue.message })),
    ...(login ? loginProblems({ name: person?.name, email }) : []),
  ]
  if (issues.length > 0 || !outcome.ok) throw invalid(issues)
  const fields: PartyFields = outcome.party

  // The login: the caller's right over the new party, a fresh code (the answer holds a link), the role and whose portal it is.
  const partner = partyView({ id, code: fields.code, country: fields.country, companyId, legalName: fields.legalName, tradeName: null, roles: [...fields.roles], status: 'ACTIVE' })
  let access: { readonly choice: AccessChoice; readonly company: { readonly id: string; readonly name: string }; readonly mayManage: boolean } | null = null
  if (login) {
    if (!mayChange(actor, partner, 'partners.invite')) throw new ForbiddenError('You may make the customer; a login is given by someone who may give logins.')
    requireFreshStepUp(auth, request)
    emailOrThrow(email!, 'person/email')
    const roleKey = login.roleKey ?? FIRST_PERSON_ROLE
    const template = partnerTemplateOf(roleKey)
    access = {
      choice: { kind: 'CUSTOMER', roleKey, capabilities: login.capabilities ?? (template?.kind === 'CUSTOMER' ? [...template.capabilities.byDefault] : []), accessUntil: null },
      company: await request.withClient((client) => portalCompanyOf(client, context, partner, undefined)),
      mayManage: mayChange(actor, partner, 'partners.manage'),
    }
    const { company } = access
    await request.withClient((client) => requirePortalTerms(client, company.id))
  }

  const held: HeldToken = { token: null }
  const made = await auth
    .command(context, { name: 'parties.newCustomer', idempotencyKey, input: { ...body, companyId } }, async (tools) => {
      const { tx } = tools
      if (companyId !== null && !(await tx.company.findUnique({ where: { id: companyId }, select: { id: true } }))) throw invalid([{ path: 'body/companyId', message: 'No such company.' }])
      const code = await freeCode(tx, choices).catch((error: unknown) => {
        if (body.code) throw new ConflictError(`The party code ${choices[0]} is taken.`)
        throw error
      })
      await insertParty(tools, { id, companyId, status: 'ACTIVE', fields: { ...fields, code }, identity: children.identity, addresses: children.addresses, contacts: children.contacts })
      const party = { id, code, name: fields.legalName, version: 1 }
      if (!access || !person) return { party, invited: null }
      await portalOnInCommand(tools, { ...partner, code }, { actorId: context.actorId, mayManage: access.mayManage, reopen: false, why: 'a new customer' })
      const invited = await inviteInCommand(
        tools,
        { partyId: id, companyId: access.company.id, email: email!, displayName: person.name, locale: person.language, choice: access.choice, onToken: (token) => (held.token = token) },
        { actorId: context.actorId, byPartner: false },
      )
      return { party, invited }
    })
    .catch((error: unknown) => {
      if (isUniqueViolation(error)) throw new ConflictError('Somebody made a record with this code or address just now: press again.')
      throw error
    })
  const { party, invited } = made.result
  if (!invited || !access) return { party, login: null }
  const answer = await answerInvitation(auth, request, { tenantId: context.tenantId, actorId: context.actorId, company: access.company, outcome: { result: invited, replayed: made.replayed }, held, roleKey: access.choice.roleKey })
  const { invitation } = invited
  return {
    party,
    login: { userId: invitation.userId, displayName: person!.name, email: invitation.email, expiresAt: invitation.expiresAt, version: invitation.version, delivery: answer.delivery, ...('link' in answer && answer.link ? { link: answer.link } : {}) },
  }
}

// ---- before and while typing ----------------------------------------------------------------------------------------------------

/** Who may publish the portal terms and may be asked with a task: an Owner first, else the first by name. */
async function whomToAsk(client: FactoryClient, tenantId: string, companyId: string, now: Date): Promise<{ id: string; name: string } | null> {
  const people = await client.user.findMany({ where: { status: 'ACTIVE', audience: 'OFFICE' }, orderBy: [{ displayName: 'asc' }, { id: 'asc' }], take: 200, select: { id: true, displayName: true } })
  let first: { id: string; name: string } | null = null
  for (const person of people) {
    const actor: Actor = { audience: 'office', tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(client, person.id, now), true) }
    if (!can(actor, PRIVACY_MANAGE, { companyId }) || !(await mayBeAssigned(client, tenantId, person.id, { companyId: null, siteId: null, partyId: null }, false, now))) continue
    const entry = { id: person.id, name: person.displayName }
    if (await holdsOwnerRole(client, person.id, now)) return entry
    first ??= entry
  }
  return first
}

export async function newCustomerReady(app: FastifyInstance, request: FastifyRequest, asked: string | undefined) {
  const auth = officeAuthOf(app)
  const context = officeOf(request)
  const actor = actorOf(context)
  const now = auth.clock.now()
  const mailReady = await auth.mailReady(context.tenantId)
  const until = stepUpUntil(officeSessionOf(request))
  const caller = { everyCompany: mayWrite(actor, PARTIES_MANAGE, { id: newId(), companyId: null }), codeUntil: until && until > now ? toUtcIso(until) : null, mailReady }
  return request.withClient(async (client) => {
    const me = await client.user.findUniqueOrThrow({ where: { id: context.actorId }, select: { displayName: true } })
    const wanted = asked ?? context.companyId
    const select = { id: true, legalName: true, tradeName: true, status: true } as const
    const rows = wanted ? await client.company.findMany({ where: { id: wanted }, select }) : await client.company.findMany({ where: { status: 'ACTIVE' }, select, take: 2 })
    const row = rows.length === 1 && rows[0]!.status === 'ACTIVE' ? rows[0]! : null
    // A company the caller's customers do not reach is not named.
    if (!row || !can(actor, PARTIES_MANAGE, { companyId: row.id })) return { company: null, rulesPublished: false, mayPublish: false, ask: null, mayInvite: holds(actor, 'partners.invite'), ...caller, me: me.displayName }
    const rulesPublished = (await portalTermsInForce(client, row.id)) !== null
    const mayPublish = can(actor, PRIVACY_MANAGE, { companyId: row.id })
    return {
      company: { id: row.id, name: row.tradeName ?? row.legalName },
      rulesPublished,
      mayPublish,
      ask: rulesPublished || mayPublish || !holds(actor, TASKS_MANAGE) ? null : await whomToAsk(client, context.tenantId, row.id, now),
      mayInvite: can(actor, 'partners.invite', { companyId: row.id }),
      ...caller,
      me: me.displayName,
    }
  })
}

/** How the office knows the customer; when only its legal name is the one that looks alike, that name stands behind it. */
function alikeName(typed: string, party: { readonly legalName: string; readonly tradeName: string | null }): string {
  if (party.tradeName === null) return party.legalName
  const alike = (known: string) => bestNameScore(partyKeys({ legalName: typed }).names, partyKeys({ legalName: known }).names)
  return alike(party.tradeName) >= alike(party.legalName) ? party.tradeName : `${party.tradeName} (${party.legalName})`
}

export async function lookAtNewCustomer(request: FastifyRequest, body: { readonly name?: string | undefined; readonly country?: string | undefined; readonly email?: string | undefined }) {
  const context = officeOf(request)
  const actor = actorOf(context)
  const name = body.name?.trim() ?? ''
  const email = body.email?.trim() && isEmailAddress(normalizeEmail(body.email)) ? normalizeEmail(body.email) : null
  return request.withClient(async (client) => {
    // The office's own list only (a person limited to some customers hears of those alone).
    // Asked by the name alone: "… is here already" names a customer with the same or nearly the same name, never one that only shares a mail domain.
    const candidates = name.length >= 3 ? await partyCandidates(client, actor, { legalName: name, tradeName: null, vatNumbers: [], fiscalCodes: [], emails: [], website: null, country: body.country ?? null }) : []
    const ids = candidates.slice(0, 3).map((candidate) => candidate.id)
    const rows = ids.length > 0 ? await client.party.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, legalName: true, tradeName: true, country: true, roles: true } }) : []
    const holder = email && holds(actor, 'partners.invite') ? await client.user.findUnique({ where: { tenantId_email: { tenantId: context.tenantId, email } }, select: { id: true, audience: true, status: true, lastSignInAt: true } }) : null
    const free = holder === null || (await neverUsed(client, holder))
    return {
      parties: ids.flatMap((id) => {
        const row = rows.find((entry) => entry.id === id)
        return row ? [{ id: row.id, code: row.code, name: alikeName(name, row), country: row.country, customer: isCustomer(row.roles) }] : []
      }),
      address: holder && !free ? (holder.audience === 'OFFICE' ? ('OFFICE' as const) : ('OTHER_CUSTOMER' as const)) : ('NONE' as const),
    }
  })
}

// ---- undo -----------------------------------------------------------------------------------------------------------------------

/** What stands on a new customer: somebody of it who came in, an order, a quote, a request in Incoming, an order being written. */
async function standsOn(tx: CommandTx, partyId: string, people: readonly { readonly id: string; readonly displayName: string; readonly status: string; readonly lastSignInAt: Date | null }[]): Promise<StandsOn[]> {
  const stands: StandsOn[] = people
    .filter((person) => person.lastSignInAt !== null || person.status === 'ACTIVE' || person.status === 'SUSPENDED')
    .slice(0, 3)
    .map((person) => ({
      type: 'Party',
      id: partyId,
      label: person.displayName,
      words: { en: `${person.displayName} came in already`, it: `${person.displayName} è già entrato nel portale` },
      first: { en: 'pause them on the customer’s page instead', it: 'metti in pausa l’accesso dalla pagina del cliente' },
    }))
  const order = await tx.salesOrder.findFirst({ where: { partyId }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true } })
  if (order) stands.push({ type: 'SalesOrder', id: order.id, label: order.number, words: { en: `Order ${order.number} is for this customer`, it: `L’ordine ${order.number} è di questo cliente` }, first: { en: 'it stays', it: 'il cliente resta' } })
  const quote = await tx.quote.findFirst({ where: { partyId }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true } })
  if (quote) stands.push({ type: 'Quote', id: quote.id, label: quote.number, words: { en: `Quote ${quote.number} is for this customer`, it: `Il preventivo ${quote.number} è di questo cliente` }, first: { en: 'it stays', it: 'il cliente resta' } })
  const asked = await tx.inquiry.findFirst({ where: { partyId }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true } })
  if (asked) stands.push({ type: 'Inquiry', id: asked.id, label: asked.number, words: { en: `Request ${asked.number} came from this customer`, it: `La richiesta ${asked.number} è di questo cliente` }, first: { en: 'it stays', it: 'il cliente resta' } })
  const request = await tx.portalOrderRequest.findFirst({ where: { partyId }, orderBy: { createdAt: 'desc' }, select: { id: true, number: true } })
  if (request) stands.push({ type: 'PortalOrderRequest', id: request.id, label: request.number ?? 'PR', words: { en: 'An order is being written for this customer', it: 'Per questo cliente si sta scrivendo un ordine' }, first: { en: 'it stays', it: 'il cliente resta' } })
  return stands
}

/** Undo is for the slip just made, not for a customer of last month. */
const UNDO_FOR_MS = 24 * 60 * 60_000

export async function undoNewCustomer(app: FastifyInstance, request: FastifyRequest, partyId: string, body: { readonly version: number }, idempotencyKey?: string) {
  const auth = officeAuthOf(app)
  const context = officeOf(request)
  const seen = await readParty(request, partyId)
  assertMayWrite(context, PARTIES_MANAGE, seen)
  const partner = partyView({ id: seen.id, code: seen.code, country: seen.country, companyId: seen.companyId, legalName: seen.legalName, tradeName: seen.tradeName, roles: [...seen.roles], status: seen.status })
  if (!isCustomer(seen.roles) || partnerKindsOf(seen.roles).length !== 1) throw new NotFoundError('Party not found.')
  const now = auth.clock.now()
  if (now.getTime() - seen.createdAt.getTime() > UNDO_FOR_MS) throw new InvalidStateError('This customer was made more than a day ago: archive it on its page.')
  const { portalOn, open } = await request.withClient(async (client) => ({ portalOn: (await settingsOf(client, partyId)).portalOn, open: (await peopleOf(client, partyId, now)).some((person) => person.status === 'INVITED') }))
  // The portal closes with it, and a link stops: the rights and the code of each act by itself.
  if (portalOn && !mayChange(actorOf(context), partner, 'partners.manage')) throw new ForbiddenError()
  if (open && !mayChange(actorOf(context), partner, 'partners.invite')) throw new ForbiddenError()
  if (open) requireFreshStepUp(auth, request)
  else if (portalOn) requireStepUp(auth, request)
  const { result } = await auth.command(
    context,
    { name: 'parties.undoNewCustomer', idempotencyKey, input: { partyId, ...body }, record: { type: 'Party', id: partyId, expectedVersion: body.version, transition: { machine: partyMachine, to: 'ARCHIVED' as const } } },
    async (tools) => {
      const { tx, audit, emit } = tools
      await lockParty(tx, partyId)
      const people = await peopleOf(tx, partyId, tools.now)
      refuseWhatStands(await standsOn(tx, partyId, people))
      let linksStopped = 0
      for (const person of people.filter((entry) => entry.status === 'INVITED')) {
        assertTransition(userStatus, person.status, 'DEACTIVATED', { isAdmin: false, otherActiveAdmins: 1 })
        const { count } = await tx.user.updateMany({ where: { id: person.id, version: person.version, status: 'INVITED' }, data: { status: 'DEACTIVATED', version: person.version + 1 } })
        // The person came in between the read and here: the whole undo rolls back.
        if (count !== 1) throw new ConflictError(PARTNER_WORDS.alreadyIn)
        linksStopped += (await tx.invitation.updateMany({ where: { userId: person.id, acceptedAt: null, revokedAt: null }, data: { revokedAt: tools.now } })).count
        audit({ recordType: 'User', recordId: person.id, companyId: seen.companyId, before: { status: 'INVITED' }, after: { status: 'DEACTIVATED', invitationsRevoked: true, byPartner: false } })
        emit({ type: 'partner_user.changed', subject: person.id, companyId: seen.companyId, payload: { userId: person.id, partyId, changes: ['INVITATION_REVOKED'], status: 'DEACTIVATED', byPartner: false } })
      }
      const settings = await settingsOf(tx, partyId)
      if (settings.portalOn) {
        await tx.portalSettings.update({ where: { id: partyId }, data: { portalOn: false, version: { increment: 1 } }, select: { id: true } })
        audit({ recordType: 'PortalSettings', recordId: partyId, companyId: seen.companyId, before: { portalOn: true }, after: { portalOn: false, for: 'undo of the new customer' } })
        emit({ type: 'partner_portal.settings_changed', subject: partyId, companyId: seen.companyId, payload: { partyId, fields: ['portalOn'], ...settingsEventFields({ ...settings, portalOn: false }) } })
      }
      audit({ recordType: 'Party', recordId: partyId, companyId: seen.companyId, before: { status: tools.record!.from }, after: { status: 'ARCHIVED', undone: 'new customer', at: toUtcIso(tools.now) } })
      emit({ type: 'party.status_changed', subject: partyId, companyId: seen.companyId, payload: { partyId, code: seen.code, from: tools.record!.from as 'ACTIVE' | 'PROSPECT', status: 'ARCHIVED' } })
      return { party: { id: partyId, status: 'ARCHIVED' as const }, linksStopped }
    },
  )
  return result
}
