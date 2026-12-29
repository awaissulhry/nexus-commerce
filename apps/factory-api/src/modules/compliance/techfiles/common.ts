import { ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can, scopeWhere, type Actor, type Permission, type WhereClause } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate, type Clock } from '@nexus/factory-domain/core/time'
import { TECHFILES_MANAGE, TECHFILES_VIEW } from '@nexus/factory-domain/compliance/techfiles/permissions'
import { COMMAND_SETTINGS, type CommandCaller, type CommandSettings } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { ownDay } from '../../../core/today'
import { authorityPackRecord, reachesFileRecord } from '../../../platform/files/record-scope' // FR-1o
import { namesFor, officeOf as rulesOfficeOf, rulesGuarded, type Reader } from '../register-of-rules/common'

/**
 * What the technical files' parts share (B-W2b-251; modules/compliance/techfiles): the office context, who may read or keep
 * a row (a company is a column here, not a policy key: the API keeps staff to the companies their grants reach), the module
 * clock and "today" in Rome, people's names, and the last line of defence that turns the database's own refusal (B-W2b-218's
 * `compliance: …` check and restrict violations, a unique key, a reference) into a 409 in words — never a 500.
 */

export type { Reader }
export { namesFor }

export const officeOf = (caller: CommandCaller): OfficeContext => rulesOfficeOf(caller)

let clock: Clock = serverClock
/** Test only: the module clock (today, the commands' time). */
export function useTechfilesClock(next: Clock | undefined): void {
  clock = next ?? serverClock
}
export const techfilesClock = (): Clock => clock
export const settings = (): CommandSettings => ({ ...COMMAND_SETTINGS, clock })
/** Today in Rome (the database's factory_techfiles_today). */
/** Today for a technical file, its packs and its tests: at their company. */
export const fileDay = (db: Pick<Reader, 'company'>, companyId: string | null | undefined, now: Date = clock.now()): Promise<BusinessDate> => ownDay(db, companyId, now)

/** A DATE column's day (Prisma reads it as UTC midnight). */
export const dayOf = (value: Date | null): BusinessDate | null => (value === null ? null : value.toISOString().slice(0, 10))
/** An instant's day in Rome (signed, reviewed, decided, made available), not its UTC day (B-W2b-F35). */
export const instantDayOf = (value: Date | null, zone: string): BusinessDate | null => (value === null ? null : businessDate(value, zone))
export const dateOfDay = (day: BusinessDate): Date => new Date(`${day}T00:00:00.000Z`)

/** A database refusal of a technical-file write answered as a 409 in words (never a 500). */
export function guarded<T>(work: () => Promise<T>, words: { readonly taken?: string; readonly named?: string } = {}): Promise<T> {
  return rulesGuarded(work, words)
}

/** The permission over the row's company, or a 403 in words. */
export function assertMay(context: OfficeContext, permission: Permission, companyId: string, what?: string): void {
  if (!can(actorOf(context), permission, { companyId })) throw new ForbiddenError(what ? `${what} needs a right your role does not hold over this company.` : undefined, what ? 'Per questo serve un permesso che il tuo ruolo non ha per questa società.' : undefined)
}

export const mayOn = (actor: Actor, permission: Permission, companyId: string): boolean => can(actor, permission, { companyId })

// ── FR-1o (fix round 2026-12-21; review of #3382, N-N1, N-N2) ─────────────────────────────────────────────────────────────
/**
 * A pack built for an authority prints the batch numbers its builder typed, of any customer: it is opened only by who reaches every
 * customer at its company (platform/files/record-scope authorityPackScope) — decided here from the company alone, without a read.
 */
export const readsAuthorityPack = (actor: Actor, companyId: string): boolean => reachesFileRecord(actor, TECHFILES_VIEW, authorityPackRecord(companyId), companyId)

/**
 * Who may make one: who opens it, and keeps the files over every customer there. Asked before the command (a person limited to some
 * customers is refused up front, in words that fit a write, never handed a 404 for a pack it just made) and told to the page (the
 * file's `may.authorityPack`), so the pop-up offers another purpose and says why.
 */
export const makesAuthorityPack = (actor: Actor, companyId: string): boolean =>
  readsAuthorityPack(actor, companyId) && reachesFileRecord(actor, TECHFILES_MANAGE, authorityPackRecord(companyId), companyId)

export const AUTHORITY_PACK_REFUSAL = 'Making a pack for an authority needs access to every customer of this company.'
// ── end FR-1o ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The rows of the companies the permission reaches (the company is a column, required). */
export const companyReach = (actor: Actor, permission: Permission = TECHFILES_VIEW): WhereClause => scopeWhere(actor, permission, { company: 'companyId' })

/** A record read by id that the caller may see, or the one 404. */
export function seen<T extends { companyId: string }>(row: T | null, actor: Actor, notFound: string, permission: Permission = TECHFILES_VIEW): T {
  if (!row || !can(actor, permission, { companyId: row.companyId })) throw new NotFoundError(notFound)
  return row
}

export const uuidOr404 = (value: string, notFound: string): string => {
  if (!isUuid(value)) throw new NotFoundError(notFound)
  return value
}
