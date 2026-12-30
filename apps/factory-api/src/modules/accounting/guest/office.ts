import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { AccountantsAnswer, ChangeAccountantBody, EndAccountantBody, InviteAccountantBody } from '@nexus/factory-domain/accounting/guest/contracts'
import { ACCOUNTANT_ROLE_KEY, ACCOUNTING_ACCOUNTANTS_MANAGE } from '@nexus/factory-domain/accounting/guest/permissions'
import { ACCOUNTING_VIEW } from '@nexus/factory-domain/accounting/permissions'
import { adviserAlone, partnerKindsOf } from '@nexus/factory-domain/auth/partners/kinds'
import { accessEndsSoon, type AccessChoice } from '@nexus/factory-domain/auth/partners/rules'
import { partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
// B-CP-011 (follow-up 13): `may.give`, the API's own rule (only the Owner gives a role that sees prices).
import { seesPrices } from '@nexus/factory-domain/auth/roles/roles'
import { inWords, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, saidAlways } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { codeChoices } from '@nexus/factory-domain/parties/new-customer'
import { newParty } from '@nexus/factory-domain/parties/rules'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import type { CommandTools } from '../../../core/command'
import { freeCode } from '../../parties/new-customer/new-customer'
import { assertMayWrite, insertParty } from '../../parties/store'
import { can, grantsFor, reachesEveryParty, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { eventFor } from '@nexus/factory-domain/events/define'
import { events as partnerEvents } from '@nexus/factory-domain/partners/events'
import { actorOf, requireContext, type OfficeContext } from '../../../core/context'
import { requireFreshStepUp, requireStepUp } from '../../../platform/auth/office/account'
import { mailInvitation, settingsEventFields, type HeldToken } from '../../../platform/auth/partners/office'
import { WELCOME_PATH } from '../../../platform/auth/portal/welcome-link'
import { holdsOwnerRole } from '../../../platform/auth/roles/assignments'
import { portalRulesState } from '../../../platform/auth/portal/rules-state'
import { changeInCommand, adviserThere, inviteInCommand, revokeInCommand, statusInCommand, STATUS_TARGET, type InvitedResult } from '../../../platform/auth/partners/people'
import { lockParty, partyById, peopleOf, personOf, settingsOf, type PartnerParty } from '../../../platform/auth/partners/store'
import { officeAuthOf, type OfficeAuth } from '../../../platform/auth/sessions/office-auth'
import { adminFacts, userStatus } from '../../../platform/auth/users/status'
import { emailOrThrow } from '../../../platform/auth/users/email'
import { followInCommand } from '../../../platform/threads/followers'
import { DOWNLOAD_ACTION, ZIP_ACTION } from './portal'

/**
 * Accountant access in the office (B-W2b-201; FIN-158, PLT-022; design finance.accounting connection "Portal › Accountant",
 * moved here from W2b-6): Finance › Close › Accounting export gives the company's accounting firm its guest portal.
 *
 *   GET   /accounting/accountants?companyId                 the company's adviser firms (CONSULTANT parties of the company or
 *                                                           of every company), their guest people (status, end of access,
 *                                                           last sign-in, an open invitation) and the newest downloads
 *   POST  /accounting/accountants                           give access: ONE command makes the firm when only its name is given
 *                                                           (or makes an adviser of the one of that name), switches the firm's portal on (when
 *                                                           off), invites the person with the Accountant role and its end
 *                                                           date (B-W2b-162's invite work: GATE-PRIVACY, the seats, a guest
 *                                                           always ends), and makes the inviter follow the firm's record
 *                                                           (the accountant's "Ask finance" posts reach them); then the mail
 *   PATCH /accounting/accountants/:userId                   a new end of access
 *   POST  /accounting/accountants/:userId/end               end it now: an open invitation revoked, an active person
 *                                                           deactivated (their sessions end at once)
 *
 * Reading is accounting.view over the company; the changes are accounting.accountants.manage with a fresh step-up (they
 * open the company's books to an outside firm). A firm of every company is changed only by a grant over every company (as
 * partners.*). Finance holds no partners.*: these routes reach adviser parties and guest people ONLY.
 *
 * B-CP-011 (customer page lane, the money wall; Owner O3): the Accountant sees our prices (its invoices and registers), so
 * giving access and a later end of access are the Owner's only (403 `roleKey/onlyOwnerGivesPrices` or
 * `accessUntil/onlyOwnerGivesPrices`, "Only the Owner gives a role that sees prices."; the check is in the shared
 * platform/auth/partners/people.ts commands, so Portal access asks it too). An earlier end and ending it now stay free.
 * The list says it before the click: `may.give` (follow-up 13), true only for a live holder of the Owner role who may manage.
 */

const officeOf = (request: FastifyRequest): OfficeContext => {
  const context = requireContext(request)
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

const ADVISER = 'CONSULTANT'
const WORDS = Object.freeze({
  notAdviser: saidAlways('This organisation is not an adviser (the Consultant role): it has no accountant portal. Give it the role first.', 'Questa ditta non è un consulente, e non ha la stanza del commercialista: prima dalle quel ruolo.'),
  notGuest: saidAlways('This person is not an accountant of this firm.', 'Questa persona non è un commercialista di questa ditta.'),
  everyCompany: saidAlways('This firm works for every company: only a role over every company gives or changes its access.', 'Questa ditta lavora per tutte le società: il suo accesso lo dà o lo cambia solo chi ha il permesso su tutte.'),
  otherCompany: saidAlways("This firm belongs to another company: its access is given from that company's Finance › Close.", 'Questa ditta è di un’altra società: il suo accesso si dà da lì, in Amministrazione › Chiusura.'),
})

/** The company as the caller may see it with `permission` (else 403). */
function reachCompany(request: FastifyRequest, companyId: string, permission: Permission): OfficeContext {
  const context = officeOf(request)
  if (!can(actorOf(context), permission, { companyId })) throw new ForbiddenError()
  return context
}

/** The adviser party of this company (or of every company), reachable with `permission`; else 404 / 403 / 409. */
async function reachFirm(request: FastifyRequest, companyId: string, partyId: string, permission: Permission): Promise<PartnerParty> {
  const context = reachCompany(request, companyId, permission)
  const party = await request.withClient((client) => partyById(client, partyId))
  // fix-pr-8 (the brand wall): a party the person is not given (another customer) is not found, before anything is said of it.
  if (!party || !can(actorOf(context), permission, { partyId: party.id })) throw new NotFoundError('Organisation not found.')
  if (party.companyId !== null && party.companyId !== companyId) throw new DomainError('conflict', WORDS.otherCompany, [{ path: 'partyId', message: WORDS.otherCompany }])
  if (!party.roles.includes(ADVISER)) throw new DomainError('conflict', WORDS.notAdviser, [{ path: 'partyId', message: WORDS.notAdviser }])
  const actor = actorOf(context)
  const reaches =
    party.companyId !== null
      ? can(actor, permission, { companyId, partyId: party.id })
      : grantsFor(actor, permission).some((grant) => grant.companies === 'all' && (grant.parties === 'all' || grant.parties.includes(party.id)))
  if (!reaches) throw new ForbiddenError(party.companyId === null ? WORDS.everyCompany : undefined)
  return party
}

/** GET /accounting/accountants?companyId. */
export async function accountants(app: FastifyInstance, request: FastifyRequest, companyId: string): Promise<AccountantsAnswer> {
  const context = reachCompany(request, companyId, ACCOUNTING_VIEW)
  const actor = actorOf(context)
  const now = officeAuthOf(app).clock.now()
  const mailReady = await officeAuthOf(app).mailReady(context.tenantId)
  return request.withClient(async (client) => {
    const company = await client.company.findUnique({ where: { id: companyId }, select: { id: true, code: true, legalName: true, tradeName: true } })
    if (!company) throw new NotFoundError('Company not found.')
    const advisers = await client.party.findMany({
      where: { roles: { has: ADVISER }, status: { not: 'ARCHIVED' }, OR: [{ companyId }, { companyId: null }] },
      orderBy: [{ legalName: 'asc' }, { id: 'asc' }],
      take: 200,
      select: { id: true, code: true, legalName: true, tradeName: true, companyId: true },
    })
    // An adviser may be a customer too: who is given some parties only reads of those, here and in the downloads.
    const parties = advisers.filter((party) => can(actor, ACCOUNTING_VIEW, { companyId, partyId: party.id }))
    const everybody = reachesEveryParty(actor, ACCOUNTING_VIEW, { companyId })
    const firms = []
    for (const party of parties) {
      const settings = await settingsOf(client, party.id)
      const people = (await peopleOf(client, party.id, now)).filter((person) => person.kind === 'GUEST')
      firms.push({
        party: { id: party.id, code: party.code, name: party.tradeName ?? party.legalName, everyCompany: party.companyId === null },
        portalOn: settings.portalOn,
        people: people.map((person) => ({
          id: person.id,
          displayName: person.displayName,
          email: person.email,
          status: person.status,
          accessUntil: person.accessUntil ? toUtcIso(person.accessUntil) : null,
          endsSoon: person.status !== 'DEACTIVATED' && accessEndsSoon(person.accessUntil, now),
          ended: person.accessUntil !== null && person.accessUntil.getTime() <= now.getTime(),
          lastSignInAt: person.lastSignInAt ? toUtcIso(person.lastSignInAt) : null,
          invitationExpiresAt: person.invitation ? toUtcIso(person.invitation.expiresAt) : null,
          version: person.version,
        })),
      })
    }
    // Every download is in the audit log (portal.ts): the newest of this company's, with who and which firm.
    const rows = await client.auditLog.findMany({ where: { companyId, action: { in: [DOWNLOAD_ACTION, ZIP_ACTION] } }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 20, select: { at: true, actorId: true, action: true, after: true } })
    const people = await client.user.findMany({ where: { id: { in: [...new Set(rows.map((row) => row.actorId).filter((value): value is string => value !== null))] } }, select: { id: true, displayName: true, partyId: true } })
    const names = new Map(parties.map((party) => [party.id, party.tradeName ?? party.legalName]))
    const downloads = rows.filter((row) => everybody || names.has(people.find((entry) => entry.id === row.actorId)?.partyId ?? '')).map((row) => {
      const after = (row.after ?? {}) as Record<string, unknown>
      const person = people.find((entry) => entry.id === row.actorId)
      return {
        at: toUtcIso(row.at),
        person: person?.displayName ?? null,
        firm: person?.partyId ? (names.get(person.partyId) ?? null) : null,
        what: row.action === ZIP_ACTION ? ('ZIP' as const) : ('FILE' as const),
        period: typeof after.period === 'string' ? after.period : null,
        name: typeof after.name === 'string' ? after.name : null,
        files: row.action === ZIP_ACTION && typeof after.files === 'number' ? after.files : 1,
      }
    })
    const manage = can(actor, ACCOUNTING_ACCOUNTANTS_MANAGE, { companyId })
    // ── B-CP-011 (follow-up 13, the money wall): giving the access (and a later end) is the Owner's when the accountant's role sees
    // prices — the same rule as the commands (people.ts assertOwnerGivesGuestPrices); a yes/no of the reader's own right only.
    const give = manage && (!seesPrices(partnerTemplateOf(ACCOUNTANT_ROLE_KEY)?.grains ?? []) || (await holdsOwnerRole(client, context.actorId, now)))
    // ── end B-CP-011 ──
    const rules = await portalRulesState(client, context, companyId, now)
    return {
      company: { id: company.id, code: company.code, name: company.tradeName ?? company.legalName },
      firms,
      downloads,
      may: { manage, give },
      mailReady,
      rulesMissing: rules.published ? null : { mayPublish: rules.mayPublish, ask: rules.ask },
      asOf: toUtcIso(now),
    }
  })
}

const settingsChanged = partnerEvents.find((event) => event.type === 'partner_portal.settings_changed')!

/** The firm of an invitation, made or found inside its command: named by its record, or by its name when nobody wrote it down as an adviser yet. */
type FirmInCommand = (tools: CommandTools) => Promise<{ readonly id: string; readonly companyId: string | null }>
async function firmOf(request: FastifyRequest, body: InviteAccountantBody): Promise<FirmInCommand> {
  if ((body.partyId === undefined) === (body.firmName === undefined)) throw new ValidationError('Name the accounting firm: one that is here, or its name.', [{ path: 'body/firmName', ...inWords('One of the two.', 'Scegline uno dei due.') }], 'Di’ quale studio: uno che c’è già, o il suo nome.')
  if (body.partyId !== undefined) {
    const party = await reachFirm(request, body.companyId, body.partyId, ACCOUNTING_ACCOUNTANTS_MANAGE)
    return async () => party
  }
  const context = reachCompany(request, body.companyId, ACCOUNTING_ACCOUNTANTS_MANAGE)
  const name = body.firmName!
  const same = { equals: name, mode: 'insensitive' as const }
  const named = await request.withClient((client) =>
    client.party.findMany({ where: { status: { not: 'ARCHIVED' }, AND: [{ OR: [{ companyId: body.companyId }, { companyId: null }] }, { OR: [{ legalName: same }, { tradeName: same }] }] }, orderBy: { createdAt: 'asc' }, select: { id: true, companyId: true, code: true, roles: true } }),
  )
  // Our customer or our supplier of that name stays what it is, with its own record and its own talk with us: the accountant gets a firm of its own.
  // One where an accountant is already stays theirs, also when it sent us its own bill since.
  const own = await request.withClient(async (client) => {
    const list: typeof named = []
    for (const party of named) if (adviserAlone(party.roles) || (party.roles.includes(ADVISER) && (await adviserThere(client, party.id)))) list.push(party)
    return list
  })
  const found = own.find((party) => party.roles.includes(ADVISER)) ?? own[0]
  if (found) {
    if (found.roles.includes(ADVISER)) {
      const party = await reachFirm(request, body.companyId, found.id, ACCOUNTING_ACCOUNTANTS_MANAGE)
      return async () => party
    }
    assertMayWrite(context, PARTIES_MANAGE, found)
    return async (tools) => {
      await tools.tx.$queryRaw`SELECT id FROM "Party" WHERE id = ${found.id}::uuid FOR UPDATE`
      const { roles } = await tools.tx.party.findUniqueOrThrow({ where: { id: found.id }, select: { roles: true } })
      if (!roles.includes(ADVISER)) {
        await tools.tx.party.update({ where: { id: found.id }, data: { roles: [...roles, ADVISER], version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
        tools.audit({ action: PARTIES_MANAGE, recordType: 'Party', recordId: found.id, companyId: found.companyId, before: { roles }, after: { roles: [...roles, ADVISER], for: 'accountant access' } })
        tools.emit({ type: 'party.updated', subject: found.id, companyId: found.companyId, payload: { partyId: found.id, code: found.code, fields: ['roles'] } })
      }
      return found
    }
  }
  const id = newId()
  assertMayWrite(context, PARTIES_MANAGE, { id, companyId: body.companyId })
  const company = await request.withClient((client) => client.company.findUniqueOrThrow({ where: { id: body.companyId }, select: { country: true } }))
  // Told apart in our lists from the customer or the supplier of the same name.
  const tradeName = named.length > 0 ? `${name} (${body.locale === 'it' ? 'commercialista' : 'accountant'})` : null
  const choices = codeChoices(name, 'BRAND')
  const outcome = newParty({ code: choices[0]!, kind: 'ORGANISATION', legalName: name, tradeName, roles: [ADVISER], country: company.country, language: body.locale })
  if (!outcome.ok) throw new ValidationError(outcome.issues[0]!.message, outcome.issues.map((issue) => ({ path: 'body/firmName', message: issue.message })))
  return async (tools) => {
    await insertParty(tools, { id, companyId: body.companyId, status: 'ACTIVE', fields: { ...outcome.party, code: await freeCode(tools.tx, choices) }, identity: null, addresses: [], contacts: [] })
    return { id, companyId: body.companyId }
  }
}

/** POST /accounting/accountants — the firm's portal on, the person invited with the Accountant role until a date. */
export async function inviteAccountant(app: FastifyInstance, request: FastifyRequest, body: InviteAccountantBody, idempotencyKey?: string) {
  const auth = officeAuthOf(app)
  const firm = await firmOf(request, body)
  const context = officeOf(request)
  requireStepUp(auth, request)
  const email = emailOrThrow(body.email)
  const template = partnerTemplateOf(ACCOUNTANT_ROLE_KEY)!
  const choice: AccessChoice = { kind: 'GUEST', roleKey: ACCOUNTANT_ROLE_KEY, capabilities: [...template.capabilities.byDefault], accessUntil: new Date(body.accessUntil) }
  // No mail can go → the invitation's own link is answered ONCE, after a fresh code (platform/auth/portal/welcome.ts): it lives as long as
  // the invitation, 7 days, for one person and one use. With mail the invitation's mail carries it.
  const byHand = !(await auth.mailReady(context.tenantId, email))
  if (byHand) requireFreshStepUp(auth, request)
  const held: HeldToken = { token: null }
  const outcome = await auth.command(
    context,
    { name: 'accounting.inviteAccountant', idempotencyKey, input: { ...body, email } },
    async (tools) => {
      const party = await firm(tools)
      // The firm's portal: switched on with the invitation (an adviser's portal is this page and nothing else).
      await lockParty(tools.tx, party.id)
      const before = await settingsOf(tools.tx, party.id)
      let portalSwitchedOn = false
      if (!before.portalOn) {
        if (before.exists) await tools.tx.portalSettings.update({ where: { id: party.id }, data: { portalOn: true, version: { increment: 1 } }, select: { id: true } })
        else await tools.tx.portalSettings.create({ data: { id: party.id, partyId: party.id, portalOn: true, createdAt: tools.now, createdById: context.actorId }, select: { id: true } })
        tools.audit({ recordType: 'PortalSettings', recordId: party.id, companyId: party.companyId, before: before.exists ? { portalOn: false } : null, after: { portalOn: true, for: 'accountant access' } })
        // B-PR-14: the event carries the production limits too (an adviser's firm: the defaults; never a supervisor).
        tools.emit(eventFor(settingsChanged, { subject: party.id, companyId: party.companyId, payload: { partyId: party.id, fields: ['portalOn'], ...settingsEventFields({ ...before, portalOn: true }) } }))
        portalSwitchedOn = true
      }
      const invited = await inviteInCommand(tools, { partyId: party.id, companyId: body.companyId, email, displayName: body.displayName, locale: body.locale, choice, onToken: (token) => (held.token = token) }, { actorId: context.actorId, byPartner: false })
      // The accountant's "Ask finance" is the firm's record thread: the person who gave access follows it.
      await followInCommand(tools, { type: 'Party', id: party.id, companyId: party.companyId, siteId: null }, context.actorId, 'CHOSE', context.actorId)
      return { ...invited, portalSwitchedOn }
    },
  )
  return handed(auth, request, { companyId: body.companyId, displayName: body.displayName, byHand, held, outcome })
}

interface SentAccess {
  readonly companyId: string
  readonly displayName: string
  readonly byHand: boolean
  readonly held: HeldToken
  readonly outcome: { readonly result: InvitedResult & { readonly portalSwitchedOn: boolean }; readonly replayed: boolean }
}

/** The answer of an invitation: its mail, or its link once when no mail can go. */
async function handed(auth: OfficeAuth, request: FastifyRequest, sent: SentAccess) {
  const context = officeOf(request)
  const { invitation } = sent.outcome.result
  const answer = { invitation: { id: invitation.id, userId: invitation.userId, email: invitation.email, expiresAt: invitation.expiresAt, accessUntil: invitation.accessUntil }, portalSwitchedOn: sent.outcome.result.portalSwitchedOn }
  if (sent.outcome.replayed) return { ...answer, delivery: sent.byHand ? ('link_given' as const) : ('already_sent' as const) }
  if (sent.byHand && sent.held.token) return { ...answer, delivery: 'link' as const, link: auth.link(WELCOME_PATH, sent.held.token.value) }
  const company = await request.withClient((client) => client.company.findUnique({ where: { id: sent.companyId }, select: { legalName: true, tradeName: true } }))
  const inviter = await request.withClient((client) => client.user.findUnique({ where: { id: context.actorId }, select: { displayName: true } }))
  const companyName = company?.tradeName ?? company?.legalName ?? ''
  const went = await mailInvitation(auth, request, { tenantId: context.tenantId, companyId: sent.companyId, invitedBy: inviter ? `${inviter.displayName} (${companyName})` : companyName, result: sent.outcome.result, roleKey: ACCOUNTANT_ROLE_KEY, token: sent.held.token })
  return { ...answer, delivery: went ? ('sent' as const) : ('not_sent' as const) } // glitch hunt C2: never "sent" when no mail went
}

/**
 * POST /accounting/accountants/:userId/invitation — the invitation again, with the same end: for somebody who never came in. The old link stops; the new one goes
 * by mail, or is answered once when none can go.
 */
export async function sendAccountantAgain(app: FastifyInstance, request: FastifyRequest, userId: string, companyId: string, idempotencyKey?: string) {
  const auth = officeAuthOf(app)
  const { party, person } = await reachAccountant(app, request, companyId, userId)
  const context = officeOf(request)
  requireStepUp(auth, request)
  const never = person.status === 'INVITED' || (person.status === 'DEACTIVATED' && person.lastSignInAt === null)
  if (!never) throw new InvalidStateError('Only somebody who never came in gets the invitation again.', 'L’invito si manda di nuovo solo a chi non è mai entrato.')
  const last = await request.withClient((client) => client.invitation.findFirst({ where: { userId, audience: 'PARTNER' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { accessUntil: true } }))
  if (!last?.accessUntil || last.accessUntil <= auth.clock.now()) throw new InvalidStateError('This access has ended: give it anew, with a new day.', 'Questo accesso è finito: dallo di nuovo, con un altro giorno.')
  const template = partnerTemplateOf(ACCOUNTANT_ROLE_KEY)!
  const choice: AccessChoice = { kind: 'GUEST', roleKey: ACCOUNTANT_ROLE_KEY, capabilities: [...template.capabilities.byDefault], accessUntil: last.accessUntil }
  const byHand = !(await auth.mailReady(context.tenantId, person.email))
  if (byHand) requireFreshStepUp(auth, request)
  const held: HeldToken = { token: null }
  const outcome = await auth.command(context, { name: 'accounting.inviteAccountant', idempotencyKey, input: { userId, companyId, again: true } }, async (tools) => ({
    ...(await inviteInCommand(tools, { partyId: party.id, companyId, email: person.email, displayName: person.displayName, locale: person.locale === 'en' ? 'en' : 'it', choice, onToken: (token) => (held.token = token), replaces: true }, { actorId: context.actorId, byPartner: false })),
    portalSwitchedOn: false,
  }))
  return handed(auth, request, { companyId, displayName: person.displayName, byHand, held, outcome })
}

/** The firm's accountant (a GUEST person of the firm), or 404. */
async function reachAccountant(app: FastifyInstance, request: FastifyRequest, companyId: string, userId: string) {
  const row = await request.withClient((client) => client.user.findUnique({ where: { id: userId }, select: { partyId: true, partnerKind: true, audience: true } }))
  if (!row || row.audience !== 'PARTNER' || row.partnerKind !== 'GUEST' || !row.partyId) throw new NotFoundError(WORDS.notGuest)
  const party = await reachFirm(request, companyId, row.partyId, ACCOUNTING_ACCOUNTANTS_MANAGE)
  if (!partnerKindsOf(party.roles).includes('GUEST')) throw new NotFoundError(WORDS.notGuest)
  const person = await request.withClient((client) => personOf(client, party.id, userId, officeAuthOf(app).clock.now()))
  if (!person) throw new NotFoundError(WORDS.notGuest)
  return { party, person }
}

/** PATCH /accounting/accountants/:userId — a new end of access (a guest's always ends). */
export async function changeAccountant(app: FastifyInstance, request: FastifyRequest, userId: string, body: ChangeAccountantBody, idempotencyKey?: string) {
  const auth = officeAuthOf(app)
  const { party } = await reachAccountant(app, request, body.companyId, userId)
  const context = officeOf(request)
  requireStepUp(auth, request)
  const { result } = await auth.command(
    context,
    { name: 'accounting.changeAccountant', idempotencyKey, input: { userId, ...body }, record: { type: 'User', id: userId, expectedVersion: body.version } },
    (tools) => changeInCommand(tools, { partyId: party.id, userId, accessUntil: new Date(body.accessUntil) }, { actorId: context.actorId, byPartner: false }, party.companyId),
  )
  return { id: result.id, accessUntil: result.accessUntil }
}

/** POST /accounting/accountants/:userId/end — an open invitation revoked, or the person deactivated (sessions end). */
export async function endAccountant(app: FastifyInstance, request: FastifyRequest, userId: string, body: EndAccountantBody, idempotencyKey?: string) {
  const auth = officeAuthOf(app)
  const { party, person } = await reachAccountant(app, request, body.companyId, userId)
  const context = officeOf(request)
  requireStepUp(auth, request)
  if (person.status === 'DEACTIVATED') throw new InvalidStateError('This access has ended already.', 'Questo accesso è già finito.')
  const by = { actorId: context.actorId, byPartner: false }
  if (person.status === 'INVITED') {
    if (!person.invitation) throw new InvalidStateError('This invitation has expired already: nothing is open.', 'Questo invito è già scaduto: non c’è niente di aperto.')
    const invitationId = person.invitation.id
    const { result } = await auth.command(
      context,
      { name: 'accounting.endAccountant', idempotencyKey, input: { userId, invitationId, reason: body.reason ?? null }, record: { type: 'User', id: userId, expectedVersion: body.version, transition: { machine: userStatus, to: 'DEACTIVATED' as const, facts: adminFacts(userId, auth.clock.now()) } } },
      (tools) => revokeInCommand(tools, { partyId: party.id, userId, invitationId }, by, party.companyId),
    )
    return { id: result.id, status: result.status, sessionsEnded: 0 }
  }
  const { result } = await auth.command(
    context,
    {
      name: 'accounting.endAccountant',
      idempotencyKey,
      input: { userId, reason: body.reason ?? null },
      record: { type: 'User', id: userId, expectedVersion: body.version, transition: { machine: userStatus, to: STATUS_TARGET.deactivate, facts: adminFacts(userId, auth.clock.now()) } },
    },
    (tools) => statusInCommand(tools, { partyId: party.id, userId, change: 'deactivate', reason: body.reason }, by, party.companyId),
  )
  return { id: result.id, status: result.status, sessionsEnded: result.sessionsEnded }
}
