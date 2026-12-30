import type { FastifyReply, FastifyRequest } from 'fastify'
import type { FactoryClient } from '@nexus/factory-db'
import { kindFits, partnerKindsOf, type PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { PARTNERS_VIEW } from '@nexus/factory-domain/auth/partners/permissions'
import { accessEndsSoon, allowedRoleKeysProblems, offeredTemplates, PARTNER_PEOPLE, PARTNER_WORDS, splitRoleKeys, type AccessChoice } from '@nexus/factory-domain/auth/partners/rules'
import { portalIdleExpiryAt } from '@nexus/factory-domain/auth/portal/session'
import { mintPortalToken, portalTokenHash } from '@nexus/factory-domain/auth/portal/token'
import { partnerTemplateOf, PARTNER_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { said, saidAlways, inWords, ConflictError, DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can, grantsFor, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { askKindsProblems, LIMITS_ASK_KINDS, openAskKinds, PRODUCTION_ASK_KINDS, type LimitsAskKind } from '@nexus/factory-domain/production-brand/kinds'
import { CUSTOMER_PRODUCTION_ROLE, PARTNERS_PRODUCTION_MANAGE } from '@nexus/factory-domain/production-brand/permissions'
import { URGENT_MAX } from '@nexus/factory-domain/production-brand/urgency'
import { dormantMarksWords, overQuotaWords, PRODUCTION_ROLE_NOT_OFFERED_WORDS } from '@nexus/factory-domain/production-brand/words'
import { PARTIES_MANAGE } from '@nexus/factory-domain/parties/permissions'
import { assertMayWrite } from '../../../modules/parties/store'
import { StaleVersionError } from '../../../core/command'
import { actorOf, requireContext, type OfficeContext } from '../../../core/context'
import { requireFreshStepUp, requireStepUp } from '../office/account'
import { setPortalCookies } from '../portal/cookies'
import { mayHavePassword } from '../portal/password-set'
import { portalRulesState } from '../portal/rules-state'
import { csrfCookieOf, newCsrfToken } from '../sessions/cookies'
import type { OfficeAuth } from '../sessions/office-auth'
import { endPartySessions } from '../sessions/session-store'
import { adminFacts, userStatus } from '../users/status'
import { emailOrThrow } from '../users/email'
import type { ChangeBody, InviteBody, ProductionBody, SettingsBody, StatusBody } from './contract'
import { partnerMailerOf } from './mail'
import { HAND_LINK_PATH, handLinkToken, writeHandLink } from './hand-link' // glitch hunt C1
import { getsOrdersInCommand } from './gets-orders'
import { portalOnInCommand, settingsEventFields } from './portal-switch'
import { changeInCommand, inviteInCommand, revokeInCommand, statusInCommand, STATUS_TARGET, type InvitedResult, type StatusChange } from './people'
// B-CP-011 (follow-up 15): Portal access says before the click who gives a role only the Owner gives — the commands' own rules.
import { ownerGivesRole } from './people'
import { holdsOwnerRole } from '../roles/assignments'
import { heldByOf, lockParty, namedPeopleOf, partyById, peopleOf, personOf, settingsOf, urgentNowOf, type PartnerParty, type PartnerPerson, type PortalSettingsView, type HeldBy } from './store'
import { clientAddressOf } from '../../../core/client-address'
import { WELCOME_PATH } from '../portal/welcome-link'
import type { PortalToken } from '@nexus/factory-domain/auth/portal/token'

// The guest accountant's and the designer's commands read it from here (portal-switch.ts holds it).
export { settingsEventFields } from './portal-switch'

/**
 * The office side of partner organisations (B-W2b-162; PLT-006, PLT-021, PLT-022; design sales.customers and
 * purchasing.suppliers › Portal access, admin.users partners): a party's portal access, its switch and limits, its
 * people (invite, change, suspend, reactivate, deactivate, revoke an invitation) and the preview as the partner. Each
 * change is ONE command with its audit rows and event; every one but the preview needs a step-up (A1 §3.10: access).
 * A party is reached with can() against its company and itself (partners.view); a tenant-wide party is changed only by
 * a grant over every company (as the parties module).
 */

export const officeContextOf = (request: FastifyRequest): OfficeContext => requireContext(request) as OfficeContext

/** The actor may change the party with `permission` (a tenant-wide party: only by a grant over every company). B-CP-078: the designer slot's rule too. */
export function mayChange(actor: Actor, party: PartnerParty, permission: Permission): boolean {
  return party.companyId !== null
    ? can(actor, permission, { companyId: party.companyId, partyId: party.id })
    : grantsFor(actor, permission).some((grant) => grant.companies === 'all' && (grant.parties === 'all' || grant.parties.includes(party.id)))
}

/** The party as the caller may see it (else 404), and may change with `permission` (else 403). */
export async function reachParty(request: FastifyRequest, partyId: string, permission: Permission = PARTNERS_VIEW): Promise<PartnerParty> {
  const actor = actorOf(officeContextOf(request))
  const party = await request.withClient((client) => partyById(client, partyId))
  if (!party || !can(actor, PARTNERS_VIEW, { companyId: party.companyId, partyId: party.id })) throw new NotFoundError('Organisation not found.', 'L’azienda non si trova.')
  if (permission !== PARTNERS_VIEW && !mayChange(actor, party, permission)) {
    throw party.companyId === null ? new ForbiddenError('An organisation of every company is changed only by a role over every company.', 'Un’azienda di tutte le società la cambia solo chi lavora per tutte.') : new ForbiddenError()
  }
  return party
}

/** The company whose portal it is: the party's own, else the one named, else the screen's, else the tenant's only one. */
export async function portalCompanyOf(client: FactoryClient, context: OfficeContext, party: PartnerParty, named: string | undefined): Promise<{ id: string; code: string; name: string }> {
  const select = { id: true, code: true, legalName: true, tradeName: true, status: true } as const
  const view = (row: { id: string; code: string; legalName: string; tradeName: string | null }) => ({ id: row.id, code: row.code, name: row.tradeName ?? row.legalName })
  if (party.companyId !== null) {
    if (named !== undefined && named !== party.companyId) throw new ValidationError(PARTNER_WORDS.wrongCompany, [{ path: 'companyId', message: PARTNER_WORDS.wrongCompany }])
    const row = await client.company.findUnique({ where: { id: party.companyId }, select })
    if (!row) throw new NotFoundError('Company not found.', 'La società non si trova.')
    return view(row)
  }
  const wanted = named ?? context.companyId
  if (wanted !== undefined) {
    const row = await client.company.findUnique({ where: { id: wanted }, select })
    if (!row || row.status !== 'ACTIVE') throw new ValidationError('Choose an active company.', [{ path: 'companyId', ...inWords('Choose an active company.', 'Scegli una società attiva.') }])
    return view(row)
  }
  const rows = await client.company.findMany({ where: { status: 'ACTIVE' }, select, take: 2 })
  if (rows.length !== 1) throw new ValidationError(PARTNER_WORDS.noPortalCompany, [{ path: 'companyId', message: PARTNER_WORDS.noPortalCompany }])
  return view(rows[0]!)
}

const iso = (value: Date | null): string | null => (value ? toUtcIso(value) : null)

export function personView(person: PartnerPerson, now: Date, heldBy: HeldBy | null = null) {
  const template = person.roleKey ? partnerTemplateOf(person.roleKey) : undefined
  return {
    id: person.id,
    displayName: person.displayName,
    email: person.email,
    kind: person.kind,
    status: person.status,
    roleKey: person.roleKey,
    roleName: template?.name ?? null,
    seesPrices: template?.grains.includes('price') === true,
    admin: template?.admin === true,
    capabilities: [...person.capabilities],
    accessUntil: iso(person.accessUntil),
    accessEndsSoon: person.status !== 'DEACTIVATED' && accessEndsSoon(person.accessUntil, now),
    lastSignInAt: iso(person.lastSignInAt),
    invitation: person.invitation ? { id: person.invitation.id, expiresAt: toUtcIso(person.invitation.expiresAt) } : null,
    heldBy,
    version: person.version,
  }
}

/** The roles of the party's kinds, each with whether its portal offers it. */
export function rolesView(kinds: readonly PartnerKind[], allowedRoleKeys: readonly string[]) {
  return kinds.flatMap((kind) => {
    const offered = new Set(offeredTemplates(kind, allowedRoleKeys).map((template) => template.key))
    return PARTNER_ROLE_TEMPLATES.filter((template) => template.kind === kind).map((template) => ({
      key: template.key,
      kind,
      name: template.name,
      description: template.description,
      seesPrices: template.grains.includes('price'),
      admin: template.admin,
      capabilities: { allowed: [...template.capabilities.allowed], byDefault: [...template.capabilities.byDefault] },
      offered: offered.has(template.key),
    }))
  })
}

// B-PR-40: the old progress switch is dropped; what the customer sees of its production is the limits card's level.
const settingsBody = (settings: PortalSettingsView) => ({ portalOn: settings.portalOn, maxUsers: settings.maxUsers, allowedRoleKeys: [...settings.allowedRoleKeys], mtmDraftsOn: settings.mtmDraftsOn /* B-CP-078 */, version: settings.version })
const partyBody = (party: PartnerParty) => ({ id: party.id, code: party.code, name: party.name, roles: [...party.roles], status: party.status, companyId: party.companyId, country: party.country })

/** GET /partners/:partyId — the party's Portal access tab. */
export async function portalAccess(auth: OfficeAuth, request: FastifyRequest, partyId: string) {
  const party = await reachParty(request, partyId)
  const context = officeContextOf(request)
  const now = auth.clock.now()
  const mailReady = await auth.mailReady(context.tenantId) // glitch hunt C1
  return request.withClient(async (client) => {
    const settings = await settingsOf(client, party.id)
    const people = await peopleOf(client, party.id, now)
    const heldBy = await heldByOf(client, people)
    // The company an invitation from this screen is for: its rules are said here, before anything is typed.
    const at = await portalCompanyOf(client, context, party, undefined).catch((error: unknown) => {
      if (error instanceof ValidationError) return null
      throw error
    })
    const rules = at === null ? null : await portalRulesState(client, context, at.id, now)
    // ── B-CP-011 (follow-up 15, the money wall; Owner O3): the read says before the click which role only the Owner gives (a guest's
    // role that sees prices, people.ts ownerGivesRole) and whether the reader gives it (holdsOwnerRole, the commands' own check).
    // Yes/no only, never an amount; the commands still refuse (403 roleKey/onlyOwnerGivesPrices).
    const mayGivePriceRole = await holdsOwnerRole(client, context.actorId, now)
    // ── end B-CP-011 ──
    return {
      party: partyBody(party),
      kinds: [...party.kinds],
      settings: settingsBody(settings),
      seats: { taken: people.filter((person) => person.seat).length, max: settings.maxUsers },
      roles: rolesView(party.kinds, settings.allowedRoleKeys).map((role) => ({ ...role, ownerGives: ownerGivesRole(role.kind, role.key) })), // B-CP-011 (follow-up 15)
      people: people.map((person) => personView(person, now, heldBy.get(person.id) ?? null)),
      termsInForce: rules?.published ?? null,
      rulesMissing: at !== null && rules?.published === false ? { company: { id: at.id, name: at.name }, mayPublish: rules.mayPublish, ask: rules.ask } : null,
      mayGivePriceRole, // B-CP-011 (follow-up 15)
      mailReady, // glitch hunt C1
    }
  })
}

/** GET /partners — the partner organisations (Admin › Users "Partners", the "access ends soon" tile). */
export async function organisations(auth: OfficeAuth, request: FastifyRequest) {
  const actor = actorOf(officeContextOf(request))
  const now = auth.clock.now()
  const soon = new Date(now.getTime() + PARTNER_PEOPLE.accessEndingNoticeMs)
  return request.withClient(async (client) => {
    const settings = await client.portalSettings.findMany({ select: { partyId: true, portalOn: true, productionLevel: true, maxUsers: true }, take: 2000 })
    const people = await client.user.groupBy({ by: ['partyId', 'status'], where: { audience: 'PARTNER' }, _count: { _all: true } })
    const ending = await client.user.groupBy({ by: ['partyId'], where: { audience: 'PARTNER', status: { in: ['ACTIVE', 'SUSPENDED'] }, accessUntil: { gt: now, lte: soon } }, _count: { _all: true } })
    const ids = [...new Set([...settings.map((row) => row.partyId), ...people.map((row) => row.partyId).filter((value): value is string => value !== null)])]
    const parties = await client.party.findMany({ where: { id: { in: ids } }, select: { id: true, code: true, companyId: true, legalName: true, tradeName: true, country: true, roles: true, status: true }, orderBy: [{ legalName: 'asc' }, { id: 'asc' }] })
    const count = (partyId: string, status: string) => people.find((row) => row.partyId === partyId && row.status === status)?._count._all ?? 0
    const list = parties
      .filter((row) => can(actor, PARTNERS_VIEW, { companyId: row.companyId, partyId: row.id }))
      .map((row) => {
        const own = settings.find((entry) => entry.partyId === row.id)
        return {
          party: { id: row.id, code: row.code, name: row.tradeName ?? row.legalName, country: row.country, roles: row.roles, status: row.status, companyId: row.companyId },
          kinds: partnerKindsOf(row.roles),
          portalOn: own?.portalOn ?? false,
          maxUsers: own?.maxUsers ?? null,
          people: { active: count(row.id, 'ACTIVE'), invited: count(row.id, 'INVITED'), suspended: count(row.id, 'SUSPENDED') },
          accessEndingSoon: ending.find((entry) => entry.partyId === row.id)?._count._all ?? 0,
        }
      })
    return {
      organisations: list,
      counts: {
        organisations: list.length,
        people: list.reduce((sum, entry) => sum + entry.people.active + entry.people.invited + entry.people.suspended, 0),
        accessEndingSoon: list.reduce((sum, entry) => sum + entry.accessEndingSoon, 0),
      },
    }
  })
}

/** POST /partners/:partyId/settings — the portal switch and the limits (people, roles); B-PR-40: the progress switch is gone (the limits card's level). */
export async function changeSettings(auth: OfficeAuth, request: FastifyRequest, partyId: string, body: SettingsBody, idempotencyKey?: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.manage')
  requireStepUp(auth, request)
  if (body.portalOn === true && party.kinds.length === 0) throw new ConflictError(PARTNER_WORDS.noKind)
  if (body.allowedRoleKeys) {
    const issues = allowedRoleKeysProblems(body.allowedRoleKeys)
    body.allowedRoleKeys.forEach((key, index) => {
      const kind = partnerTemplateOf(key)?.kind
      if (kind && !party.kinds.includes(kind)) issues.push({ path: `allowedRoleKeys/${index}`, ...inWords(`${key} is a role of a portal this organisation does not have.`, `${key} è un ruolo di un portale che questa azienda non ha.`) })
    })
    if (issues.length > 0) throw new ValidationError('The roles are not valid.', issues, 'I ruoli non sono giusti.')
  }
  const now = auth.clock.now()
  const { result } = await auth.command(context, { name: 'partners.changeSettings', idempotencyKey, input: { partyId, ...body } }, async ({ tx, audit, emit }) => {
    await lockParty(tx, party.id)
    const before = await settingsOf(tx, party.id)
    if (body.version !== before.version) throw new StaleVersionError('PortalSettings', party.id, before.version, body.version)
    const next = {
      portalOn: body.portalOn ?? before.portalOn,
      maxUsers: body.maxUsers === undefined ? before.maxUsers : body.maxUsers,
      allowedRoleKeys: body.allowedRoleKeys ?? [...before.allowedRoleKeys],
      // B-CP-078 (customer page plan, lead pick D15/F1): made-to-measure lines in the customer's portal drafts — on by default, the
      // office may switch one customer off (drafts only: a made-to-measure quote or order still follows GATE-MTM).
      mtmDraftsOn: body.mtmDraftsOn ?? before.mtmDraftsOn,
    }
    const fields = (Object.keys(next) as (keyof typeof next)[]).filter((field) => JSON.stringify(next[field]) !== JSON.stringify(before[field]))
    if (fields.length === 0) throw new InvalidStateError('Nothing changes: these are the settings already.', 'Non cambia niente: le impostazioni sono già così.')
    if (before.exists) {
      await tx.portalSettings.update({ where: { id: party.id }, data: { ...next, version: { increment: 1 } }, select: { id: true } })
    } else {
      // One row per party, its id the party's (B-W2b-152).
      await tx.portalSettings.create({ data: { id: party.id, partyId: party.id, ...next, createdAt: now, createdById: context.actorId }, select: { id: true } })
    }
    // Off ends what is open, it does not only hold it: a device signed in for 30 days is not in again when the portal opens once more.
    const sessionsEnded = before.portalOn && !next.portalOn ? await endPartySessions(tx, { partyId: party.id, now }) : 0
    audit({
      recordType: 'PortalSettings',
      recordId: party.id,
      companyId: party.companyId,
      before: before.exists ? Object.fromEntries(fields.map((field) => [field, before[field]])) : null,
      after: { ...Object.fromEntries(fields.map((field) => [field, next[field]])), ...(sessionsEnded > 0 ? { sessionsEnded } : {}) },
    })
    // B-PR-14: the event carries the production limits as they are after the write (B-PR-40: the settings no longer move them).
    const settings = await settingsOf(tx, party.id)
    emit({ type: 'partner_portal.settings_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, fields, ...settingsEventFields(settings) } })
    const seats = (await peopleOf(tx, party.id, now)).filter((person) => person.seat).length
    return { settings: settingsBody(settings), seats: { taken: seats, max: settings.maxUsers } }
  })
  return result
}

// ── B-PR-14: a customer's production limits (the limits card; plan §3, §7.1, §7.7; lead picks L18, L21; review fixes R-46, R-66) ──

/** The preset "Production partner" (plan §3): Progress, urgency on with a quota of 3, every production ask. */
const PRODUCTION_PARTNER = Object.freeze({ productionLevel: 'PROGRESS' as const, productionUrgencyOn: true, productionUrgentMax: URGENT_MAX.byDefault, productionAskKinds: [...PRODUCTION_ASK_KINDS] })

/** Production limits are a customer's (or a brand's): its production, its orders. */
const PRODUCTION_ONLY_CUSTOMERS = saidAlways('Production limits are set only for a customer or a brand.', 'I limiti della produzione valgono solo per un cliente o una marca.')

/** The asks in the limits card's order, each once (B-SA-005b: the design change DESIGN too, last). */
const inCardOrder = (kinds: readonly string[]): LimitsAskKind[] => LIMITS_ASK_KINDS.filter((kind) => kinds.includes(kind))

type SettingsReader = Parameters<typeof settingsOf>[0]

/** The card as the office reads it: the limits, "n urgent now", the names of the supervisor, backup and approver. */
async function productionAnswer(client: SettingsReader, party: PartnerParty, actor: Actor) {
  const settings = await settingsOf(client, party.id)
  const urgentNow = await urgentNowOf(client, party.id)
  const names = await namedPeopleOf(client, [settings.productionApproverId, settings.productionSupervisorId, settings.productionBackupId])
  const person = (userId: string | null) => {
    if (userId === null) return null
    const named = names.get(userId)
    return { id: userId, name: named?.name ?? '', active: named?.active ?? false }
  }
  const offered = offeredTemplates('CUSTOMER', settings.allowedRoleKeys).some((template) => template.key === CUSTOMER_PRODUCTION_ROLE)
  return {
    party: partyBody(party),
    production: {
      level: settings.productionLevel,
      urgency: {
        on: settings.productionUrgencyOn,
        max: settings.productionUrgentMax,
        now: urgentNow,
        dormant: settings.productionUrgencyOn ? null : dormantMarksWords(urgentNow),
        overQuota: settings.productionUrgencyOn ? overQuotaWords(urgentNow, settings.productionUrgentMax) : null,
      },
      askKinds: [...settings.productionAskKinds],
      openAsks: openAskKinds(settings),
      approver: person(settings.productionApproverId),
      overrideFourEyes: settings.overrideFourEyes,
      supervisor: person(settings.productionSupervisorId),
      backup: person(settings.productionBackupId),
      productionRoleOffered: offered,
      productionRoleWords: offered ? null : PRODUCTION_ROLE_NOT_OFFERED_WORDS,
      version: settings.version,
    },
    mayManage: mayChange(actor, party, PARTNERS_PRODUCTION_MANAGE),
  }
}

/** GET /partners/:partyId/production — the customer's limits card (partners.view over it; another customer's: 404). */
export async function productionLimits(request: FastifyRequest, partyId: string) {
  const party = await reachParty(request, partyId)
  const actor = actorOf(officeContextOf(request))
  return request.withClient((client) => productionAnswer(client, party, actor))
}

/**
 * PUT /partners/:partyId/production — the level, the urgency switch, the urgent quota, the production asks, the named approver
 * and the second-person switch (partners.production.manage over the customer, step-up; the supervisor and the backup are
 * B-PR-42a's route). ONE command: the party locked, the version compared, the row written (made with the portal OFF when the
 * customer has none: limits need no portal), one audit row and one event (B-PR-40: the level alone, the old progress switch
 * dropped). Switching urgency off keeps the marks (dormant: not cleared, the audit says so); a quota lowered below today's urgent
 * count keeps the marked orders and only stops new marks.
 */
export async function changeProduction(auth: OfficeAuth, request: FastifyRequest, partyId: string, body: ProductionBody, idempotencyKey?: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, PARTNERS_PRODUCTION_MANAGE)
  requireStepUp(auth, request)
  if (!kindFits('CUSTOMER', party.roles)) throw new DomainError('conflict', PRODUCTION_ONLY_CUSTOMERS, [{ path: 'body', message: PRODUCTION_ONLY_CUSTOMERS }])
  const preset = body.preset === 'PRODUCTION_PARTNER' ? PRODUCTION_PARTNER : null
  const askKinds = body.productionAskKinds ?? preset?.productionAskKinds
  if (askKinds) {
    const issues = askKindsProblems(askKinds)
    if (issues.length > 0) throw new ValidationError(issues[0]!.message, issues)
  }
  const asked = {
    productionLevel: body.productionLevel ?? preset?.productionLevel,
    productionUrgencyOn: body.productionUrgencyOn ?? preset?.productionUrgencyOn,
    productionUrgentMax: body.productionUrgentMax ?? preset?.productionUrgentMax,
    productionAskKinds: askKinds === undefined ? undefined : inCardOrder(askKinds),
    productionApproverId: body.productionApproverId,
    overrideFourEyes: body.overrideFourEyes,
  }
  if (Object.values(asked).every((value) => value === undefined)) throw new ValidationError('Nothing to change.', [{ path: 'body', ...inWords('Send at least one limit, or the preset.', 'Manda almeno un limite, oppure il modello pronto.') }], 'Non c’è niente da cambiare.')
  const now = auth.clock.now()
  if (asked.productionApproverId) {
    const approverId = asked.productionApproverId
    const approver = await request.withClient((client) => personOf(client, party.id, approverId, now))
    // Neutral: a person of another organisation reads as no person of this one.
    if (!approver || approver.status !== 'ACTIVE') {
      const message = said("The approver is an active person of this customer's portal.", 'Chi approva è una persona attiva del portale di questo cliente.')
      throw new ValidationError(message, [{ path: 'body/productionApproverId', message }])
    }
  }
  const { result } = await auth.command(context, { name: 'partners.changeProduction', idempotencyKey, input: { partyId, ...body } }, async ({ tx, audit, emit }) => {
    await lockParty(tx, party.id)
    const before = await settingsOf(tx, party.id)
    if (body.version !== before.version) throw new StaleVersionError('PortalSettings', party.id, before.version, body.version)
    const next = {
      productionLevel: asked.productionLevel ?? before.productionLevel,
      productionUrgencyOn: asked.productionUrgencyOn ?? before.productionUrgencyOn,
      productionUrgentMax: asked.productionUrgentMax ?? before.productionUrgentMax,
      // B-SA-005b: the preset opens every production ask and leaves the design change as it was (DESIGN is no production ask).
      productionAskKinds: preset && body.productionAskKinds === undefined ? inCardOrder([...preset.productionAskKinds, ...before.productionAskKinds]) : (asked.productionAskKinds ?? inCardOrder(before.productionAskKinds)),
      productionApproverId: asked.productionApproverId === undefined ? before.productionApproverId : asked.productionApproverId,
      overrideFourEyes: asked.overrideFourEyes ?? before.overrideFourEyes,
    }
    const was = { ...next, productionLevel: before.productionLevel, productionUrgencyOn: before.productionUrgencyOn, productionUrgentMax: before.productionUrgentMax, productionAskKinds: inCardOrder(before.productionAskKinds), productionApproverId: before.productionApproverId, overrideFourEyes: before.overrideFourEyes }
    const fields = (Object.keys(next) as (keyof typeof next)[]).filter((field) => JSON.stringify(next[field]) !== JSON.stringify(was[field]))
    if (fields.length === 0) throw new InvalidStateError('Nothing changes: these are the limits already.', 'Non cambia niente: i limiti sono già così.')
    if (before.exists) {
      await tx.portalSettings.update({ where: { id: party.id }, data: { ...next, version: { increment: 1 } }, select: { id: true } })
    } else {
      // One row per party, its id the party's (B-W2b-152); the portal stays OFF (R-53: limits need no portal).
      await tx.portalSettings.create({ data: { id: party.id, partyId: party.id, portalOn: false, ...next, createdAt: now, createdById: context.actorId }, select: { id: true } })
    }
    const urgentNow = await urgentNowOf(tx, party.id)
    const switchedOff = before.productionUrgencyOn && !next.productionUrgencyOn
    const quotaBelow = next.productionUrgencyOn && next.productionUrgentMax < before.productionUrgentMax && urgentNow > next.productionUrgentMax
    audit({
      recordType: 'PortalSettings',
      recordId: party.id,
      companyId: party.companyId,
      before: before.exists ? Object.fromEntries(fields.map((field) => [field, was[field]])) : null,
      after: {
        ...Object.fromEntries(fields.map((field) => [field, next[field]])),
        ...(preset ? { preset: body.preset } : {}),
        // R-46: the marks are kept, not cleared; they order nothing while urgency is off.
        ...(switchedOff ? { urgencyMarksKept: urgentNow, urgencyMarks: 'kept, not used while urgency is off' } : {}),
        // A lower quota never un-marks an order: today's marks stay, only new marks stop.
        ...(quotaBelow ? { urgencyMarksOverQuota: urgentNow, urgencyMarks: 'kept; new marks only below the quota' } : {}),
      },
    })
    const after = await settingsOf(tx, party.id)
    emit({ type: 'partner_portal.settings_changed', subject: party.id, companyId: party.companyId, payload: { partyId: party.id, fields: [...fields], ...settingsEventFields(after) } })
    return productionAnswer(tx, party, actorOf(context))
  })
  return result
}
// ── end B-PR-14 ──

/** The kind of a new person: the one asked, else the only one the party's roles give. */
function kindFor(party: PartnerParty, asked: PartnerKind | undefined): PartnerKind {
  if (party.kinds.length === 0) throw new ConflictError(PARTNER_WORDS.noKind)
  if (asked !== undefined) {
    if (!party.kinds.includes(asked)) throw new DomainError('conflict', PARTNER_WORDS.kindDoesNotFit(asked), [{ path: 'kind', message: PARTNER_WORDS.kindDoesNotFit(asked) }])
    return asked
  }
  if (party.kinds.length > 1) throw new ValidationError(PARTNER_WORDS.kindNeeded(party.kinds), [{ path: 'kind', message: PARTNER_WORDS.kindNeeded(party.kinds) }])
  return party.kinds[0]!
}

/**
 * Sends the invitation mail after its command committed (a failure is logged: the office sends it again). Glitch hunt C2:
 * answers whether the mailer took it, so the answer says `not_sent` instead of "sent" when no mail went.
 */
export async function mailInvitation(auth: OfficeAuth, request: FastifyRequest, input: { readonly tenantId: string; readonly companyId: string; readonly invitedBy: string; readonly result: InvitedResult; readonly roleKey: string; /** The first visit's own link (left out: the sign-in page). */ readonly token?: PortalToken | null | undefined }): Promise<boolean> {
  const { invitation } = input.result
  try {
    await partnerMailerOf(auth.database, auth.clock).deliver({
      kind: 'invitation',
      tenantId: input.tenantId,
      companyId: input.companyId,
      userId: invitation.userId,
      to: invitation.email,
      organisation: input.result.partyName,
      invitedBy: input.invitedBy,
      roleName: partnerTemplateOf(input.roleKey)?.name ?? input.roleKey,
      expiresAt: new Date(invitation.expiresAt),
      accessUntil: invitation.accessUntil ? new Date(invitation.accessUntil) : null,
      ...(input.token ? { welcomeLink: auth.link(WELCOME_PATH, input.token.value) } : {}),
    })
    return true
  } catch (error) {
    request.log.error({ err: error }, 'a portal invitation could not be mailed')
    return false
  }
}

async function invitedByWords(auth: OfficeAuth, tenantId: string, actorId: string, companyName: string): Promise<string> {
  const person = await auth.inTenant(tenantId, actorId, (client) => client.user.findUnique({ where: { id: actorId }, select: { displayName: true } }))
  return person ? `${person.displayName} (${companyName})` : companyName
}

/** A link's token, held in memory from the command to the answer (never in the command's result). */
export interface HeldToken {
  token: PortalToken | null
}

/**
 * What the office reads after an invitation. The FIRST visit's link is always answered to the office person who made it, once, for
 * them to give by hand (WhatsApp, a phone): it lives as long as the invitation, for one person, one use. With mail the same link goes
 * by mail too. A person who used the portal before gets their link by mail alone while mail works: the office then never holds a key to
 * an account somebody already uses. A repeated request never shows a link again.
 */
export async function answerInvitation(
  auth: OfficeAuth,
  request: FastifyRequest,
  input: { readonly tenantId: string; readonly actorId: string; readonly company: { readonly id: string; readonly name: string }; readonly outcome: { readonly result: InvitedResult; readonly replayed: boolean }; readonly held: HeldToken; readonly roleKey: string },
) {
  const { result, replayed } = input.outcome
  const { invitation } = result
  // A blocked address is the same as no mail: the link is given by hand, never "sent".
  const mails = await auth.mailReady(input.tenantId, invitation.email)
  const { token } = input.held
  if (replayed || !token) return { invitation, delivery: mails ? ('already_sent' as const) : ('link_given' as const) }
  const link = auth.link(WELCOME_PATH, token.value)
  if (!mails) return { invitation, delivery: 'link' as const, link }
  const handed = await mailInvitation(auth, request, { tenantId: input.tenantId, companyId: input.company.id, invitedBy: await invitedByWords(auth, input.tenantId, input.actorId, input.company.name), result, roleKey: input.roleKey, token })
  return { invitation, delivery: handed ? ('sent' as const) : ('not_sent' as const), ...(result.hereBefore ? {} : { link }) }
}

/** POST /partners/:partyId/people — invite a person of the party to its portal; the portal of a new organisation goes on with it. */
export async function invitePerson(auth: OfficeAuth, request: FastifyRequest, partyId: string, body: InviteBody, idempotencyKey?: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.invite')
  requireStepUp(auth, request)
  // The answer holds a link: a fresh code even where a step-up could be switched off.
  requireFreshStepUp(auth, request)
  const email = emailOrThrow(body.email)
  const kind = kindFor(party, body.kind)
  const company = await request.withClient((client) => portalCompanyOf(client, context, party, body.companyId))
  const template = partnerTemplateOf(body.roleKey)
  const choice: AccessChoice = {
    kind,
    roleKey: body.roleKey,
    capabilities: body.capabilities ?? (template?.kind === kind ? [...template.capabilities.byDefault] : []),
    accessUntil: body.accessUntil ? new Date(body.accessUntil) : null,
  }
  const mayManage = mayChange(actorOf(context), party, 'partners.manage')
  // Our orders to this person: only somebody we buy from, by who may write its contacts.
  const getsOrders = body.getsOrders === true && (kind === 'SUPPLIER' || kind === 'SUBCONTRACTOR')
  if (getsOrders) assertMayWrite(context, PARTIES_MANAGE, { id: party.id, companyId: party.companyId })
  const held: HeldToken = { token: null }
  const outcome = await auth.command(
    context,
    { name: 'partners.invite', idempotencyKey, input: { partyId, email, displayName: body.displayName, locale: body.locale ?? 'it', companyId: company.id, ...choice, ...(getsOrders ? { getsOrders } : {}), accessUntil: body.accessUntil ?? null, reopen: body.openPortal === true, ...(body.replace === true ? { replace: true } : {}) } },
    async (tools) => {
      await portalOnInCommand(tools, party, { actorId: context.actorId, mayManage, reopen: body.openPortal === true, why: 'an invitation' })
      const invited = await inviteInCommand(tools, { partyId: party.id, companyId: company.id, email, displayName: body.displayName, locale: body.locale ?? 'it', choice, onToken: (token) => (held.token = token), replaces: body.replace === true }, { actorId: context.actorId, byPartner: false })
      if (getsOrders) await getsOrdersInCommand(tools, party, { name: body.displayName, email, language: body.locale ?? 'it' })
      return invited
    },
  )
  return answerInvitation(auth, request, { tenantId: context.tenantId, actorId: context.actorId, company, outcome, held, roleKey: choice.roleKey })
}

/** The party's person, or a 404. */
export async function reachPerson(auth: OfficeAuth, request: FastifyRequest, party: PartnerParty, userId: string): Promise<PartnerPerson> {
  const person = await request.withClient((client) => personOf(client, party.id, userId, auth.clock.now()))
  if (!person) throw new NotFoundError('Person not found.', 'La persona non si trova.')
  return person
}

/**
 * POST /partners/:partyId/people/:userId/invitation — a new link: the invitation again, with the newest one's role and end of access;
 * the old link stops. Also for a person whose link was stopped before they ever came in (they stand DEACTIVATED).
 */
export async function resendInvitation(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string, body: { readonly companyId?: string | undefined; readonly openPortal?: boolean | undefined }) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.invite')
  requireStepUp(auth, request)
  requireFreshStepUp(auth, request)
  const person = await reachPerson(auth, request, party, userId)
  const stopped = person.status === 'DEACTIVATED' && person.lastSignInAt === null
  if ((person.status !== 'INVITED' && !stopped) || person.kind === null) throw new InvalidStateError('Only a person who never came in is sent the invitation again.', 'L’invito si manda di nuovo solo a una persona che non è mai entrata.')
  const latest = await request.withClient((client) =>
    client.invitation.findFirst({ where: { userId, audience: 'PARTNER' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { partnerRoleKeys: true, accessUntil: true } }),
  )
  const split = splitRoleKeys(latest?.partnerRoleKeys ?? [])
  if (!latest || split.roleKey === null) throw new InvalidStateError(PARTNER_WORDS.notInvited)
  const company = await request.withClient((client) => portalCompanyOf(client, context, party, body.companyId))
  const now = auth.clock.now()
  const choice: AccessChoice = { kind: person.kind, roleKey: split.roleKey, capabilities: split.capabilities, accessUntil: latest.accessUntil && latest.accessUntil > now ? latest.accessUntil : null }
  const mayManage = mayChange(actorOf(context), party, 'partners.manage')
  const held: HeldToken = { token: null }
  const outcome = await auth.command(
    context,
    { name: 'partners.invite', input: { partyId, userId, resend: true, companyId: company.id } },
    async (tools) => {
      await portalOnInCommand(tools, party, { actorId: context.actorId, mayManage, reopen: body.openPortal === true, why: 'an invitation' })
      return inviteInCommand(tools, { partyId: party.id, companyId: company.id, email: person.email, displayName: person.displayName, locale: person.locale === 'en' ? 'en' : 'it', choice, onToken: (token) => (held.token = token), replaces: true }, { actorId: context.actorId, byPartner: false })
    },
  )
  return answerInvitation(auth, request, { tenantId: context.tenantId, actorId: context.actorId, company, outcome, held, roleKey: choice.roleKey })
}

/** Glitch hunt C1: why a portal person gets no sign-in link by hand. */
export const HAND_LINK_WORDS = {
  mailWorks: saidAlways('Mail works here: they ask for a code on the portal sign-in page, and it comes by e-mail.', 'Qui le e-mail partono: la persona chiede un codice nella pagina di accesso del portale, e le arriva per e-mail.'),
  held: saidAlways('This person was asked for at an address somebody else holds: they cannot sign in. When the address is free, send the invitation again.', 'L’indirizzo di questa persona è di qualcun altro: così non può entrare. Quando l’indirizzo è libero, manda di nuovo l’invito.'),
  customers: saidAlways('A customer’s person gets the invitation again before their first visit, and later a link for a new password: never a link that opens their account as it is.', 'La persona di un cliente riceve di nuovo l’invito prima della prima visita, e dopo un link per una nuova password: mai un link che apre il suo accesso così com’è.'),
  notNow: saidAlways('This person cannot sign in now (paused, ended or not invited): no sign-in link.', 'Questa persona adesso non può entrare: niente link di accesso.'),
} as const

/**
 * POST /partners/:partyId/people/:userId/sign-in-link — glitch hunt C1 (hand-link.ts): while no mail can go, a portal
 * sign-in link for one ACTIVE person, or an INVITED one with an open invitation (partners.invite + a fresh code). Answered
 * once (`link`); a repeat of the same Idempotency-Key answers `link_given`. When mail can go: 409 (they ask for a code).
 */
export async function signInLink(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string, body: { readonly companyId?: string | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.invite')
  requireStepUp(auth, request)
  const person = await reachPerson(auth, request, party, userId)
  if (await auth.mailReady(context.tenantId, person.email)) throw new InvalidStateError(HAND_LINK_WORDS.mailWorks)
  requireFreshStepUp(auth, request)
  if (person.status !== 'ACTIVE' && !(person.status === 'INVITED' && person.invitation)) throw new InvalidStateError(HAND_LINK_WORDS.notNow)
  // Their address is held by somebody else: they cannot sign in until it is free and the invitation is sent again.
  if (person.held) throw new InvalidStateError(HAND_LINK_WORDS.held)
  // A customer's person gets the invitation again, or a link for a NEW password (password-link.ts), whether they have one yet or not: the
  // office never opens such an account as it stands, unseen.
  if (mayHavePassword({ partnerKind: person.kind })) throw new InvalidStateError(HAND_LINK_WORDS.customers)
  const company = await request.withClient((client) => portalCompanyOf(client, context, party, body.companyId))
  const token = handLinkToken({ tenantId: context.tenantId, companyId: company.id, userId })
  const outcome = await auth.command(context, { name: 'partners.signInLink', idempotencyKey, input: { partyId, userId, companyId: company.id } }, async (tools) => {
    const expiresAt = await writeHandLink(tools, token, { companyId: company.id, userId, why: 'SIGN_IN_LINK' })
    // Read again under the person's row lock (issueCode took it): paused or ended meanwhile → nothing is written.
    const now = await tools.tx.user.findUnique({ where: { id: userId }, select: { status: true, partyId: true } })
    if (now?.partyId !== party.id || (now.status !== 'ACTIVE' && now.status !== 'INVITED')) throw new InvalidStateError(HAND_LINK_WORDS.notNow)
    return { userId, expiresAt }
  })
  if (outcome.replayed) return { ...outcome.result, delivery: 'link_given' as const }
  return { ...outcome.result, delivery: 'link' as const, link: auth.link(HAND_LINK_PATH, token.value) }
}

/** POST /partners/:partyId/people/:userId/invitation/revoke — the open invitation stops; the person is DEACTIVATED. */
export async function revokeInvitation(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string, body: { readonly version: number }) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.invite')
  requireStepUp(auth, request)
  const person = await reachPerson(auth, request, party, userId)
  if (person.status !== 'INVITED' || !person.invitation) throw new InvalidStateError(PARTNER_WORDS.notInvited)
  const invitationId = person.invitation.id
  const { result } = await auth.command(
    context,
    { name: 'partners.revokeInvitation', input: { partyId, userId, invitationId }, record: { type: 'User', id: userId, expectedVersion: body.version, transition: { machine: userStatus, to: 'DEACTIVATED' as const, facts: adminFacts(userId, auth.clock.now()) } } },
    (tools) => revokeInCommand(tools, { partyId, userId, invitationId }, { actorId: context.actorId, byPartner: false }, party.companyId),
  )
  return result
}

/** PATCH /partners/:partyId/people/:userId — the role, the capabilities, the end of access. */
export async function changePerson(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string, body: ChangeBody, idempotencyKey?: string) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.manage')
  requireStepUp(auth, request)
  await reachPerson(auth, request, party, userId)
  const accessUntil = body.accessUntil === undefined ? undefined : body.accessUntil === null ? null : new Date(body.accessUntil)
  const { result } = await auth.command(
    context,
    { name: 'partners.changePerson', idempotencyKey, input: { partyId, userId, ...body }, record: { type: 'User', id: userId, expectedVersion: body.version } },
    (tools) => changeInCommand(tools, { partyId, userId, roleKey: body.roleKey, capabilities: body.capabilities, accessUntil }, { actorId: context.actorId, byPartner: false }, party.companyId),
  )
  return result
}

/** POST /partners/:partyId/people/:userId/{suspend|reactivate|deactivate}. */
export async function changeStatus(auth: OfficeAuth, request: FastifyRequest, partyId: string, userId: string, body: StatusBody, change: StatusChange) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.manage')
  requireStepUp(auth, request)
  await reachPerson(auth, request, party, userId)
  const { result } = await auth.command(
    context,
    {
      name: change === 'suspend' ? 'partners.suspend' : change === 'reactivate' ? 'partners.reactivate' : 'partners.deactivate',
      input: { partyId, userId, ...body },
      record: { type: 'User', id: userId, expectedVersion: body.version, transition: { machine: userStatus, to: STATUS_TARGET[change], facts: adminFacts(userId, auth.clock.now()) } },
    },
    (tools) => statusInCommand(tools, { partyId, userId, change, reason: body.reason }, { actorId: context.actorId, byPartner: false }, party.companyId),
  )
  return result
}

/**
 * POST /partners/:partyId/preview — opens the party's portal as it is, read-only, in this browser (the portal cookie; the
 * office cookie stays): a PARTNER session of the party marked as a preview by this office person (B-W2b-152), at most an
 * hour; the authenticator gives it only the reads its people could do and no money, and refuses its writes. ONE command:
 * the session row and the audit row (every preview is in the audit log). The token is minted before the command; only its
 * hash goes in.
 */
export async function preview(auth: OfficeAuth, request: FastifyRequest, reply: FastifyReply, partyId: string, body: { readonly companyId?: string | undefined }) {
  const context = officeContextOf(request)
  const party = await reachParty(request, partyId, 'partners.preview')
  if (party.kinds.length === 0) throw new ConflictError(PARTNER_WORDS.noKind)
  const company = await request.withClient((client) => portalCompanyOf(client, context, party, body.companyId))
  const token = mintPortalToken('session', { tenantId: context.tenantId, scopeId: party.id, userId: context.actorId })
  const csrfToken = csrfCookieOf(request) ?? newCsrfToken()
  const { result } = await auth.command(context, { name: 'partners.preview', input: { partyId, companyId: company.id } }, async ({ tx, now, audit }) => {
    const id = newId()
    const absoluteExpiresAt = new Date(now.getTime() + PARTNER_PEOPLE.previewMs)
    const idleExpiresAt = portalIdleExpiryAt(now, absoluteExpiresAt)
    await tx.session.create({
      data: {
        id,
        userId: context.actorId,
        tokenHash: portalTokenHash(token.value),
        companyId: company.id,
        createdAt: now,
        lastSeenAt: now,
        idleExpiresAt,
        absoluteExpiresAt,
        ipHash: auth.secrets.ipHash(clientAddressOf(request)),
        userAgent: request.headers['user-agent']?.slice(0, 256) ?? null,
        audience: 'PARTNER',
        partyId: party.id,
        previewOfPartyId: party.id,
        previewById: context.actorId,
      },
      select: { id: true },
    })
    audit({ action: 'partners.preview', recordType: 'Party', recordId: party.id, companyId: company.id, after: { sessionId: id, companyId: company.id, expiresAt: toUtcIso(absoluteExpiresAt) } })
    return { expiresAt: toUtcIso(absoluteExpiresAt) }
  })
  setPortalCookies(reply, token.value, csrfToken, PARTNER_PEOPLE.previewMs)
  return { csrfToken, party: { id: party.id, name: party.name }, company, expiresAt: result.expiresAt }
}

