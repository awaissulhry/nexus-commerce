import { createHash, randomBytes } from 'node:crypto'
import type { FactoryClient } from '@nexus/factory-db'
import { UNLOCKED } from '@nexus/factory-domain/auth/lockout/lockout'
import { ACCOUNTANT_ROLE_KEY } from '@nexus/factory-domain/accounting/guest/permissions'
import { adviserAlone, kindFits, type Capability, type PartnerKind } from '@nexus/factory-domain/auth/partners/kinds'
import { choiceProblems, PARTNER_PEOPLE, PARTNER_WORDS, roleKeysOf, seatProblem, type AccessChoice } from '@nexus/factory-domain/auth/partners/rules'
import { ConflictError, DomainError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { mintPortalToken, portalTokenHash, type PortalToken } from '@nexus/factory-domain/auth/portal/token'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { StaleVersionError, type CommandTools, type CommandTx } from '../../../core/command'
import { handBackInCommand } from '../../portal/tasks/people'
import { requirePortalTerms } from '../portal/terms'
import { assertOwnerGivesPrices, endAllAssignments } from '../roles/assignments'
import { partnerTemplateOf } from '@nexus/factory-domain/auth/roles/templates'
import { seesPrices } from '@nexus/factory-domain/auth/roles/roles' // B-CP-011 (follow-up 15): ownerGivesRole
import { endSessions } from '../sessions/session-store'
import { userStatus } from '../users/status'
import { liveAssignment } from '../roles/access'
import { lockParty, partnerRoleIds, partyById, personOf, seatsTaken, settingsOf, type PartnerPerson } from './store'

/**
 * The commands' work on a partner's people (B-W2b-162; PLT-006, PLT-021, PLT-022, SAL-060, SCM-092), shared by the office's
 * Portal access (office.ts) and the partner admin's colleagues (colleagues.ts). Each runs inside ONE command (audit rows,
 * the event, an Idempotency-Key's receipt) with the party's row locked, so the seats (PortalSettings.maxUsers) count once:
 *
 *   invite    a new partner person (User PARTNER, INVITED, its party, kind and end of access; no password, C3), or one
 *             invited before or deactivated (invited again: the same row, so history keeps one person); earlier open
 *             invitations stop; a new PARTNER invitation (7 days) names the role keys (main + capabilities) and the end of
 *             access; the first sign-in accepts it (B-W2b-159). An office person's or another organisation's address: the
 *             office is refused in words, a partner's admin is answered as for a free address (the brand wall, below).
 *             Refused in words: someone with access already, a blocked organisation, a kind its roles do not
 *             give, a role or capability outside the limits, no seat left, the portal roles not set up, and the company's
 *             portal terms not published (GATE-PRIVACY, `requirePortalTerms`). The invitation has a link of its own for the
 *             first visit (`/p/welcome`, portal/welcome.ts): minted here, handed to the caller's `onToken` in memory, only its
 *             hash in the row — never in the command's result (a receipt), an audit row, an event or a log.
 *             A person somebody else's address holds gets no usable link: the row's hash is of bytes nobody holds.
 *   change    the main role, the capabilities and the end of access: an invited person's open invitation, or an active or
 *             suspended person's live PARTNER role assignments (ended and given, never edited) and User.accessUntil
 *   status    suspend (sessions end), reactivate, deactivate (sessions end, open invitations stop, every assignment ends);
 *             the user status machine (B-W0)
 *   revoke    an invited person's open invitation stops and the person is DEACTIVATED (invite them again later)
 *
 * B-CP-011 (the money wall, Owner O3): the guest Accountant (an outside accounting firm, kind GUEST) sees our prices, so it
 * is invited, and its access made to end later, only by the Owner (`assertOwnerGivesGuestPrices`), from Finance › Close
 * (modules/accounting/guest) and from Portal access alike. An earlier end, ending it and a customer's people stay as before.
 */

export interface Changer {
  /** The office person, or the partner's admin (their own id). */
  readonly actorId: string
  /** A partner admin from the portal (else the office). */
  readonly byPartner: boolean
}

/** The address of a person who waits for one somebody else holds: it receives nothing and names nobody (guard User_asked_email_guard). */
const heldAddress = (): string => `held.${randomBytes(16).toString('hex')}@held.invalid`

/**
 * A login that ended before anybody came in (its link was stopped, its new brand undone): it holds nothing, so its address is free for the
 * organisation that asks for it now.
 */
export async function neverUsed(client: FactoryClient | CommandTx, person: { readonly id: string; readonly audience: string; readonly status: string; readonly lastSignInAt: Date | null }): Promise<boolean> {
  return person.audience === 'PARTNER' && person.status === 'DEACTIVATED' && person.lastSignInAt === null && (await client.session.count({ where: { userId: person.id } })) === 0
}

const ADVISER_THERE = { partnerKind: 'GUEST' as const, OR: [{ status: { not: 'DEACTIVATED' as const } }, { lastSignInAt: { not: null } }] }

/**
 * An adviser has or had a login of this firm. It may be our supplier too by now (it sent us its own bill): nobody of another kind comes in there any more, so
 * another accountant of the firm, or a new link, still may.
 */
export const adviserThere = async (client: FactoryClient | CommandTx, partyId: string): Promise<boolean> => (await client.user.count({ where: { partyId, audience: 'PARTNER', ...ADVISER_THERE } })) > 0

/**
 * The accountant's questions stand on the firm's record, where everybody with a login of that firm reads them, and they stay there when the access ends. So no
 * person of another kind comes in where an adviser has or had a login, and no adviser where one of another kind has one.
 */
const meetsTheAccountant = async (client: FactoryClient | CommandTx, partyId: string, kind: PartnerKind): Promise<boolean> => {
  const live = { status: { not: 'DEACTIVATED' as const } }
  const others = kind === 'GUEST' ? { partnerKind: { not: 'GUEST' as const }, ...live } : ADVISER_THERE
  return (await client.user.count({ where: { partyId, audience: 'PARTNER', ...others } })) > 0
}

/** The hash of a token nobody holds (a held address: no link of this row opens anything). */
const placeholderTokenHash = (): string => createHash('sha256').update(randomBytes(32)).digest('hex')

/** A login that ended, or starts again from an invitation, keeps no old password. */
const NO_PASSWORD = { passwordHash: null, passwordChangedAt: null, ...UNLOCKED } as const

export interface InviteWork {
  readonly partyId: string
  readonly companyId: string
  readonly email: string
  readonly displayName: string
  readonly locale: 'it' | 'en'
  readonly choice: AccessChoice
  /**
   * Takes the link's token (in memory): for the mail, or for the office person who gives it by hand. Called at most once per try of
   * the command; without it nobody ever holds the token. Never called for a held address.
   */
  readonly onToken?: ((token: PortalToken) => void) | undefined
  /** The person knows that an invitation is open and wants this one in its place (or sends the same one again): the old link stops. */
  readonly replaces?: boolean | undefined
}

export interface InvitedResult {
  readonly invitation: { readonly id: string; readonly userId: string; readonly email: string; readonly expiresAt: string; readonly roleKeys: string[]; readonly accessUntil: string | null; /** The person's version now: what stopping the link sends. */ readonly version: number }
  readonly partyName: string
  /** Somebody else holds the address (asked from the portal only): no mail goes. Never part of an answer to the portal. */
  readonly held?: true
  /** The person used the portal before (invited again): a link by hand for them only while no mail can go. */
  readonly hereBefore?: true
}

export async function inviteInCommand({ tx, now, audit, emit, context }: CommandTools, work: InviteWork, by: Changer): Promise<InvitedResult> {
  if (context.audience !== 'office') throw new Error('A portal invitation is written in the office scope.')
  await lockParty(tx, work.partyId)
  const party = await partyById(tx, work.partyId)
  if (!party) throw new NotFoundError('Organisation not found.', 'L’azienda non si trova.')
  if (party.status === 'BLOCKED' || party.status === 'ARCHIVED') throw new ConflictError(PARTNER_WORDS.blocked)
  if (!kindFits(work.choice.kind, party.roles)) throw new DomainError('conflict', PARTNER_WORDS.kindDoesNotFit(work.choice.kind), [{ path: 'kind', message: PARTNER_WORDS.kindDoesNotFit(work.choice.kind) }])
  if (work.choice.roleKey === ACCOUNTANT_ROLE_KEY && !adviserAlone(party.roles) && !(await adviserThere(tx, party.id))) throw new DomainError('conflict', PARTNER_WORDS.accountantAlone, [{ path: 'roleKey', message: PARTNER_WORDS.accountantAlone }])
  // By its people too, whatever gave the firm its other role, or took it (its page, an import, a bill of the accountant's own).
  if (await meetsTheAccountant(tx, party.id, work.choice.kind)) {
    const words = work.choice.kind === 'GUEST' ? PARTNER_WORDS.accountantAlone : PARTNER_WORDS.accountantThere
    throw new DomainError('conflict', words, [{ path: 'kind', message: words }])
  }
  const settings = await settingsOf(tx, party.id)
  const issues = choiceProblems(work.choice, settings, now)
  if (issues.length > 0) throw new ValidationError('The access is not valid.', issues, 'L’accesso così non si può dare.')
  // B-CP-011: the guest Accountant sees our prices: only the Owner invites one (403 roleKey/onlyOwnerGivesPrices).
  await assertOwnerGivesGuestPrices(tx, work.choice.kind, work.choice.roleKey, by, now, 'roleKey')
  // GATE-PRIVACY: no invitation for the portal of a company without its portal terms published (B-W2b-159 terms.ts).
  await requirePortalTerms(tx, work.companyId)
  const roleKeys = roleKeysOf(work.choice.roleKey, work.choice.capabilities)
  if ((await partnerRoleIds(tx, roleKeys)).size !== roleKeys.length) throw new ConflictError(PARTNER_WORDS.rolesNotReady)

  const found = await tx.user.findUnique({ where: { tenantId_email: { tenantId: context.tenantId, email: work.email } }, select: { id: true, status: true, audience: true, partyId: true, version: true, lastSignInAt: true } })
  const refuse = (message: string): never => {
    throw new DomainError('conflict', message, [{ path: 'email', message }])
  }
  const givenUp = found !== null && found.partyId !== party.id && (await neverUsed(tx, found))
  if (givenUp) {
    // The old row keeps the address it asked for (askedEmail) and takes it back by an invitation once it is free.
    const { count } = await tx.user.updateMany({ where: { id: found.id, version: found.version, status: 'DEACTIVATED' }, data: { email: heldAddress(), askedEmail: work.email, version: found.version + 1 } })
    if (count !== 1) throw new ConflictError(PARTNER_WORDS.otherOrganisation)
    audit({ recordType: 'User', recordId: found.id, companyId: work.companyId, after: { addressGivenUp: true } })
  }
  const existing = givenUp ? null : found
  // The brand wall (Owner rule 2026-11-16): an address the office or another organisation holds. The office hears the real reason.
  // A brand's admin learns nothing: the same answer, the same row in its list, the same seat, end, resend and revoke as for a free
  // address. The person waits under a placeholder address (User.askedEmail keeps the one asked for; the office reads why,
  // store.ts heldByOf), no mail goes, and nothing of the holder's own account changes.
  const heldBy = existing?.audience === 'OFFICE' ? 'OFFICE' : existing && existing.partyId !== party.id ? 'OTHER_ORGANISATION' : null
  if (heldBy && !by.byPartner) refuse(heldBy === 'OFFICE' ? PARTNER_WORDS.officeAddress : existing?.status === 'DEACTIVATED' ? PARTNER_WORDS.otherOrganisationEnded : PARTNER_WORDS.otherOrganisation)
  // Asked for before while the address was held: the same person, who gets the address once it is free.
  const waiting = await tx.user.findFirst({ where: { partyId: party.id, audience: 'PARTNER', askedEmail: work.email }, select: { id: true, status: true, version: true, lastSignInAt: true } })
  const own = heldBy ? waiting : (existing ?? waiting)
  const address = heldBy ? { email: heldAddress(), askedEmail: work.email } : { email: work.email, askedEmail: null }
  if (own && (own.status === 'ACTIVE' || own.status === 'SUSPENDED')) refuse(PARTNER_WORDS.alreadyIn)
  // Somebody invited this address already and the link still opens: a second invitation would stop it, and change the role, without a word. The
  // same for an address that somebody else holds: a brand's admin hears no difference.
  if (own?.status === 'INVITED' && work.replaces !== true) {
    const open = await tx.invitation.findFirst({ where: { userId: own.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, select: { id: true } })
    if (open) throw new DomainError('conflict', PARTNER_WORDS.stillInvited, [{ path: 'refusal/STILL_INVITED', message: PARTNER_WORDS.stillInvited }, { path: 'email', message: PARTNER_WORDS.stillInvited }])
  }
  const seat = seatProblem(settings, await seatsTaken(tx, party.id, now, own?.id), party.name)
  if (seat) throw new ConflictError(seat)

  const accessUntil = work.choice.accessUntil
  const userId = own?.id ?? newId()
  const version = own ? own.version + 1 : 1
  if (own) {
    if (own.status === 'DEACTIVATED') assertTransition(userStatus, own.status, 'INVITED', undefined)
    const { count } = await tx.user.updateMany({
      where: { id: userId, version: own.version },
      data: { version, status: 'INVITED', ...address, displayName: work.displayName, locale: work.locale, partnerKind: work.choice.kind, accessUntil, ...NO_PASSWORD },
    })
    if (count !== 1) throw new StaleVersionError('User', userId, own.version + 1, own.version)
    const revoked = await tx.invitation.updateMany({ where: { userId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
    audit({ recordType: 'User', recordId: userId, companyId: work.companyId, before: { status: own.status }, after: { status: 'INVITED', ...(heldBy ? { heldBy } : {}), displayName: work.displayName, kind: work.choice.kind, accessUntil: accessUntil ? toUtcIso(accessUntil) : null, invitationsRevoked: revoked.count, byPartner: by.byPartner } })
  } else {
    await tx.user.create({
      data: { id: userId, ...address, displayName: work.displayName, locale: work.locale, status: 'INVITED', audience: 'PARTNER', partyId: party.id, partnerKind: work.choice.kind, accessUntil, createdAt: now, createdById: by.actorId },
      select: { id: true },
    })
    audit({ recordType: 'User', recordId: userId, companyId: work.companyId, after: { email: work.email, ...(heldBy ? { heldBy } : {}), displayName: work.displayName, status: 'INVITED', partyId: party.id, kind: work.choice.kind, accessUntil: accessUntil ? toUtcIso(accessUntil) : null, byPartner: by.byPartner } })
  }
  const id = newId()
  const expiresAt = new Date(now.getTime() + PARTNER_PEOPLE.invitationTtlMs)
  const token = heldBy || !work.onToken ? null : mintPortalToken('invite', { tenantId: context.tenantId, scopeId: work.companyId, userId })
  if (token) work.onToken?.(token)
  await tx.invitation.create({
    data: { id, userId, email: address.email, tokenHash: token ? portalTokenHash(token.value) : placeholderTokenHash(), invitedById: by.actorId, createdAt: now, expiresAt, audience: 'PARTNER', partyId: party.id, partnerRoleKeys: roleKeys, accessUntil },
    select: { id: true },
  })
  audit({ recordType: 'Invitation', recordId: id, companyId: work.companyId, after: { userId, partyId: party.id, roleKeys, accessUntil: accessUntil ? toUtcIso(accessUntil) : null, expiresAt: toUtcIso(expiresAt), byPartner: by.byPartner } })
  emit({
    type: 'partner_user.invited',
    subject: userId,
    companyId: party.companyId,
    payload: { userId, partyId: party.id, invitationId: id, kind: work.choice.kind, roleKey: work.choice.roleKey, capabilities: [...work.choice.capabilities], byPartner: by.byPartner },
  })
  return {
    invitation: { id, userId, email: work.email, expiresAt: toUtcIso(expiresAt), roleKeys, accessUntil: accessUntil ? toUtcIso(accessUntil) : null, version },
    partyName: party.name,
    ...(heldBy ? { held: true as const } : {}),
    ...(own?.lastSignInAt ? { hereBefore: true as const } : {}),
  }
}

export interface ChangeWork {
  readonly partyId: string
  readonly userId: string
  readonly roleKey?: string | undefined
  readonly capabilities?: readonly Capability[] | undefined
  /** undefined: unchanged; null: no end (not for a GUEST). */
  readonly accessUntil?: Date | null | undefined
}

/** The person before the change (read inside the command, with the party locked). */
export async function changeInCommand({ tx, now, audit, emit }: CommandTools, work: ChangeWork, by: Changer, companyId: string | null) {
  await lockParty(tx, work.partyId)
  const person = await personOf(tx, work.partyId, work.userId, now)
  if (!person) throw new NotFoundError('Person not found.', 'La persona non si trova.')
  if (person.status === 'DEACTIVATED') throw new InvalidStateError('This person was deactivated: invite them again.', 'L’accesso di questa persona è stato tolto: invitala di nuovo.')
  if (person.kind === null || person.roleKey === null) throw new InvalidStateError('This person holds no portal role: invite them again.', 'Questa persona non ha un ruolo nel portale: invitala di nuovo.')
  const settings = await settingsOf(tx, work.partyId)
  const next: AccessChoice = {
    kind: person.kind,
    roleKey: work.roleKey ?? person.roleKey,
    capabilities: work.capabilities ?? person.capabilities,
    accessUntil: work.accessUntil === undefined ? person.accessUntil : work.accessUntil,
  }
  const roleChanged = next.roleKey !== person.roleKey
  // The allowed roles bind a NEW role: a person keeps one the office took off the list later (their capabilities may change);
  // an end of access is checked when it is given (a stored one that passed does not stop a role change).
  const issues = choiceProblems(next, { ...settings, allowedRoleKeys: roleChanged ? settings.allowedRoleKeys : [] }, now).filter(
    (issue) => work.accessUntil !== undefined || issue.path !== 'accessUntil',
  )
  if (issues.length > 0) throw new ValidationError('The access is not valid.', issues, 'L’accesso così non si può dare.')
  if (roleChanged && next.roleKey === ACCOUNTANT_ROLE_KEY && !adviserAlone((await partyById(tx, work.partyId))?.roles ?? [])) throw new DomainError('conflict', PARTNER_WORDS.accountantAlone, [{ path: 'roleKey', message: PARTNER_WORDS.accountantAlone }])
  const changes: ('ROLE' | 'ACCESS_UNTIL')[] = []
  const before = roleKeysOf(person.roleKey, person.capabilities)
  const after = roleKeysOf(next.roleKey, next.capabilities)
  if (before.join(',') !== after.join(',')) changes.push('ROLE')
  const accessChanged = (person.accessUntil?.getTime() ?? null) !== (next.accessUntil?.getTime() ?? null)
  if (accessChanged) changes.push('ACCESS_UNTIL')
  if (changes.length === 0) throw new InvalidStateError('Nothing changes: this is the access the person has.', 'Non cambia niente: la persona ha già questo accesso.')
  // B-CP-011: a guest Accountant's later end of access, or a new role, sees our prices longer: only the Owner (an earlier end is free).
  const later = person.accessUntil !== null && (next.accessUntil === null || next.accessUntil.getTime() > person.accessUntil.getTime())
  if (changes.includes('ROLE')) await assertOwnerGivesGuestPrices(tx, person.kind, next.roleKey, by, now, 'roleKey')
  else if (later) await assertOwnerGivesGuestPrices(tx, person.kind, next.roleKey, by, now, 'accessUntil')

  if (person.status === 'INVITED') {
    if (!person.invitation) throw new InvalidStateError(PARTNER_WORDS.notInvited)
    await tx.invitation.update({ where: { id: person.invitation.id }, data: { partnerRoleKeys: after, accessUntil: next.accessUntil }, select: { id: true } })
  } else if (changes.includes('ROLE')) {
    const ids = await partnerRoleIds(tx, after)
    if (ids.size !== after.length) throw new ConflictError(PARTNER_WORDS.rolesNotReady)
    await replaceRoles(tx, person, ids, { now, actorId: by.actorId })
  }
  if (accessChanged) await tx.user.update({ where: { id: person.id }, data: { accessUntil: next.accessUntil }, select: { id: true } })
  // Their access had ended: a device that slept since then does not wake with the later day, they sign in again.
  const sessionsEnded = accessChanged && person.accessUntil !== null && person.accessUntil.getTime() <= now.getTime() ? await endSessions(tx, { userId: person.id, now, reason: 'ENDED_BY_ADMIN' }) : 0
  const iso = (value: Date | null) => (value ? toUtcIso(value) : null)
  audit({
    recordType: 'User',
    recordId: person.id,
    companyId,
    before: { roleKeys: before, accessUntil: iso(person.accessUntil) },
    after: { roleKeys: after, accessUntil: iso(next.accessUntil), byPartner: by.byPartner, ...(sessionsEnded > 0 ? { sessionsEnded } : {}) },
  })
  emit({ type: 'partner_user.changed', subject: person.id, companyId, payload: { userId: person.id, partyId: work.partyId, changes, status: person.status, byPartner: by.byPartner } })
  return { id: person.id, roleKeys: after, accessUntil: iso(next.accessUntil) }
}

// ── B-CP-011 (customer page lane, the money wall; Owner O3) ───────────────────────────────────────────────────────────
/**
 * A guest's portal role that sees prices (the Accountant) is given by the office only when the giver holds the Owner role.
 * A customer's people (its Buyer sees its own orders' prices, O4) and a partner admin's colleagues are not asked.
 */
async function assertOwnerGivesGuestPrices(tx: CommandTx, kind: string, roleKey: string, by: Changer, now: Date, path: string): Promise<void> {
  if (by.byPartner || !ownerGivesRole(kind, roleKey)) return
  await assertOwnerGivesPrices(tx, partnerTemplateOf(roleKey)?.grains ?? [], by.actorId, now, path)
}

// B-CP-011: (follow-up 15) the ONE rule of which partner role only the Owner gives from the office — the commands above ask it,
// and Portal access's read says it before the click (office.ts portalAccess: `roles[].ownerGives` beside `mayGivePriceRole`).
/** Only the Owner gives this role from the office: a guest's (an outside adviser's) role that sees prices — the Accountant. */
export function ownerGivesRole(kind: string | null, roleKey: string): boolean {
  return kind === 'GUEST' && seesPrices(partnerTemplateOf(roleKey)?.grains ?? [])
}
// ── end B-CP-011 ──

/** Ends the person's live PARTNER assignments that are not wanted and gives the missing ones (bound to their party). */
async function replaceRoles(tx: CommandTx, person: PartnerPerson, wanted: ReadonlyMap<string, string>, at: { readonly now: Date; readonly actorId: string }): Promise<void> {
  const live = await tx.roleAssignment.findMany({ where: { userId: person.id, ...liveAssignment(at.now), role: { audience: 'PARTNER' } }, select: { id: true, roleId: true } })
  const roleIds = new Set(wanted.values())
  const ending = live.filter((row) => !roleIds.has(row.roleId)).map((row) => row.id)
  if (ending.length > 0) await tx.roleAssignment.updateMany({ where: { id: { in: ending } }, data: { endedAt: at.now, endedById: at.actorId, version: { increment: 1 } } })
  for (const roleId of roleIds) {
    if (live.some((row) => row.roleId === roleId)) continue
    await tx.roleAssignment.create({
      data: { id: newId(), userId: person.id, roleId, allCompanies: true, companyIds: [], siteIds: [], partyIds: [person.partyId], validFrom: at.now, grantedById: at.actorId, createdAt: at.now, updatedAt: at.now },
      select: { id: true },
    })
  }
}

export type StatusChange = 'suspend' | 'reactivate' | 'deactivate'
export const STATUS_TARGET = { suspend: 'SUSPENDED', reactivate: 'ACTIVE', deactivate: 'DEACTIVATED' } as const
const STATUS_EVENT = { suspend: 'SUSPENDED', reactivate: 'REACTIVATED', deactivate: 'DEACTIVATED' } as const

/** The work of a status command (the record guard moved the status first: the user status machine). */
export async function statusInCommand(tools: CommandTools, work: { readonly partyId: string; readonly userId: string; readonly change: StatusChange; readonly reason?: string | undefined }, by: Changer, companyId: string | null) {
  const { tx, now, audit, emit, record } = tools
  const to = STATUS_TARGET[work.change]
  let sessionsEnded = 0
  let assignmentsEnded = 0
  let invitationsRevoked = 0
  let tasksHandedBack = 0
  if (to === 'SUSPENDED' || to === 'DEACTIVATED') sessionsEnded = await endSessions(tx, { userId: work.userId, now, reason: to })
  if (to === 'DEACTIVATED') {
    invitationsRevoked = (await tx.invitation.updateMany({ where: { userId: work.userId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })).count
    await tx.user.update({ where: { id: work.userId }, data: NO_PASSWORD, select: { id: true } })
    await tx.passwordReset.updateMany({ where: { userId: work.userId, usedAt: null }, data: { usedAt: now } })
    assignmentsEnded = await endAllAssignments(tx, work.userId, { now, endedById: by.actorId })
    // B-W2b-F14: the open requests handed to them go back to everyone of the party.
    tasksHandedBack = await handBackInCommand(tools, work.userId)
  }
  audit({
    recordType: 'User',
    recordId: work.userId,
    companyId,
    before: { status: record!.from },
    after: { status: record!.to, sessionsEnded, invitationsRevoked, assignmentsEnded, tasksHandedBack, byPartner: by.byPartner },
    ...(work.reason ? { reason: work.reason } : {}),
  })
  emit({ type: 'partner_user.changed', subject: work.userId, companyId, payload: { userId: work.userId, partyId: work.partyId, changes: [STATUS_EVENT[work.change]], status: to, byPartner: by.byPartner } })
  return { id: work.userId, status: to, version: record!.version, sessionsEnded }
}

/** The work of revoking an invited person's open invitation: the person becomes DEACTIVATED (the record guard's move). */
export async function revokeInCommand({ tx, now, audit, emit, record }: CommandTools, work: { readonly partyId: string; readonly userId: string; readonly invitationId: string }, by: Changer, companyId: string | null) {
  const { count } = await tx.invitation.updateMany({ where: { id: work.invitationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: now } })
  if (count !== 1) throw new InvalidStateError(PARTNER_WORDS.notInvited)
  audit({ recordType: 'Invitation', recordId: work.invitationId, companyId, after: { revokedAt: toUtcIso(now), byPartner: by.byPartner } })
  audit({ recordType: 'User', recordId: work.userId, companyId, before: { status: 'INVITED' }, after: { status: record!.to } })
  emit({ type: 'partner_user.changed', subject: work.userId, companyId, payload: { userId: work.userId, partyId: work.partyId, changes: ['INVITATION_REVOKED'], status: 'DEACTIVATED', byPartner: by.byPartner } })
  return { id: work.userId, status: 'DEACTIVATED' as const, version: record!.version }
}
