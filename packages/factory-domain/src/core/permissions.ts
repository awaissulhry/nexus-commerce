/**
 * Permissions (plan A1 §3.11, features PLT-029 and PLT-037). Pure: the API builds the actor from the session, and the
 * same two functions answer every question.
 *
 *   can(actor, permission, record)        one record: the actor holds the permission in a grant whose scope covers
 *                                         the record, and the record's state allows the action
 *   scopeWhere(actor, permission, model)  a list: the filter (Prisma `where` shape) that keeps only the rows can()
 *                                         would allow, and matches no row when nothing is allowed
 *
 * Row-level security stops one tenant from reading another; these functions stop one company, site or customer from
 * leaking to staff limited to others inside a tenant (A1 §2.2). Everything fails closed: no grant, no permission, an
 * empty scope list, a partner record without a party, or an unknown audience all mean no.
 */

/** Who a session belongs to. `system` is the worker and scheduler acting for a tenant; HTTP routes never take it. */
export const AUDIENCES = ['office', 'floor', 'partner', 'link', 'platform', 'system'] as const
export type Audience = (typeof AUDIENCES)[number]

/** `<module>.<action>`, e.g. `quotes.send`, `workorders.release` (A1 §3.11). */
export type Permission = `${string}.${string}`

const PERMISSION = /^[a-z][a-zA-Z0-9]*(?:\.[a-z][a-zA-Z0-9]*)+$/

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && PERMISSION.test(value)
}

export function isAudience(value: unknown): value is Audience {
  return typeof value === 'string' && (AUDIENCES as readonly string[]).includes(value)
}

/**
 * Ids a grant reaches: every one (`'all'`) or exactly these. An empty list reaches none. A record without a company
 * (tenant-wide master data) is not limited by the company scope; the same holds for site and party.
 */
export type ScopeSet = 'all' | readonly string[]

/** One role assignment: its permissions and the companies, sites and parties they apply to (A1 §2.3 RoleAssignment). */
export interface Grant {
  readonly permissions: readonly Permission[]
  readonly companies: ScopeSet
  readonly sites: ScopeSet
  readonly parties: ScopeSet
}

/**
 * The caller. A floor session is bound to its device's site, a partner or link session to its party: those are fixed
 * by the session, whatever the grants say.
 */
export interface Actor {
  readonly audience: Audience
  /** Absent only for the platform audience. */
  readonly tenantId?: string
  readonly siteId?: string
  readonly partyId?: string
  /**
   * owr-s1-1 (S1 THE CHAT; lead 68's yes 2026-11-29): the signed-in person, set ONLY where the session has a user (an office or a
   * portal person). Used ONLY for membership walls (a chat group's people, D2 a: threads/chat/group-wall) — NEVER in a grant
   * decision: holds(), decide(), can(), scopeWhere() and reachesEveryParty() never read it.
   */
  readonly userId?: string
  readonly grants: readonly Grant[]
  /**
   * The contacts the office opened for this person with customers: set ONLY for a factory designer (an office session, or a live actor built
   * for one). Read ONLY by the designer's wall (threads/designer/contact) — NEVER in a grant decision, as `userId`. Absent: none.
   */
  readonly contacts?: readonly ActorContact[]
}

/** A contact in force: with this customer, on these records of it (an order and the sent order it came from; null: all of them). */
export interface ActorContact {
  readonly partyId: string
  readonly records: readonly string[] | null
  readonly step: 'NONE' | 'PASS' | 'WRITE'
}

/** The scope columns of one record. A null company means tenant-wide master data ("all companies of the tenant"). */
export interface ScopedRecord {
  readonly tenantId?: string | null
  readonly companyId?: string | null
  readonly siteId?: string | null
  readonly partyId?: string | null
}

export type Denial = 'audience' | 'no_permission' | 'tenant' | 'company' | 'site' | 'party' | 'state'
export type Decision = { readonly allowed: true } | { readonly allowed: false; readonly reason: Denial }

export interface CanOptions {
  /** The record's state machine allows this action now (A1 §2.5). Default true; false denies with reason `state`. */
  readonly stateAllows?: boolean
}

const ALLOW: Decision = Object.freeze({ allowed: true })
const deny = (reason: Denial): Decision => Object.freeze({ allowed: false, reason })

const reaches = (set: ScopeSet, id: string): boolean => set === 'all' || set.includes(id)
const PARTY_AUDIENCES: readonly Audience[] = ['partner', 'link']

function audienceIsValid(actor: Actor): boolean {
  if (!isAudience(actor.audience)) return false
  if (actor.audience === 'platform') return true
  if (!actor.tenantId) return false
  if (actor.audience === 'floor' && !actor.siteId) return false
  if (PARTY_AUDIENCES.includes(actor.audience) && !actor.partyId) return false
  return true
}

/** The actor's grants that hold this permission. */
export function grantsFor(actor: Actor, permission: Permission): Grant[] {
  if (!isPermission(permission)) return []
  return actor.grants.filter((grant) => grant.permissions.includes(permission))
}

/** The actor holds the permission in at least one grant (for any record). The route pipeline checks this first. */
export function holds(actor: Actor, permission: Permission): boolean {
  return audienceIsValid(actor) && grantsFor(actor, permission).length > 0
}

/** can() with the reason for a no. */
export function decide(actor: Actor, permission: Permission, record: ScopedRecord = {}, options: CanOptions = {}): Decision {
  if (!audienceIsValid(actor)) return deny('audience')
  const grants = grantsFor(actor, permission)
  if (grants.length === 0) return deny('no_permission')

  const { tenantId, siteId, partyId } = record
  if (actor.audience === 'platform') {
    if (tenantId) return deny('tenant')
  } else if (tenantId && tenantId !== actor.tenantId) {
    return deny('tenant')
  }
  if (actor.audience === 'floor' && siteId && siteId !== actor.siteId) return deny('site')
  if (PARTY_AUDIENCES.includes(actor.audience) && partyId !== actor.partyId) return deny('party')

  let reason: Denial | null = null
  for (const grant of grants) {
    reason = uncovered(grant, record)
    if (reason === null) break
  }
  if (reason !== null) return deny(reason)
  if (options.stateAllows === false) return deny('state')
  return ALLOW
}

/** The first scope of the record this grant does not reach, or null when it reaches the record. */
function uncovered(grant: Grant, { companyId, siteId, partyId }: ScopedRecord): Denial | null {
  if (companyId && !reaches(grant.companies, companyId)) return 'company'
  if (siteId && !reaches(grant.sites, siteId)) return 'site'
  if (partyId && !reaches(grant.parties, partyId)) return 'party'
  return null
}

/** True when the actor may do `permission` on this record (A1 §3.11 "Check"). */
export function can(actor: Actor, permission: Permission, record: ScopedRecord = {}, options: CanOptions = {}): boolean {
  return decide(actor, permission, record, options).allowed
}

// ── B-PR-02 (production plan: the brand wall) ─────────────────────────────────────────────────────────────────────────
/**
 * The actor holds `permission` over EVERY party at the record's company and site: one of its grants that covers them
 * reaches all parties (`'all'`; a list never does, however long: tomorrow's customer is not on it). can() lets a record
 * without a party through a party-limited grant, so what mixes customers or names none asks this as well: a cut order
 * of two customers, capacity, the Line TV, a work order made before the one-customer rule, a live message that names no
 * party (events/live.ts). Fails closed: a partner or link session (bound to its one party), a session that lacks what
 * its audience needs, a record of another tenant, or another site for a floor session never reach every party.
 */
export function reachesEveryParty(actor: Actor, permission: Permission, record: ScopedRecord = {}): boolean {
  if (!audienceIsValid(actor) || PARTY_AUDIENCES.includes(actor.audience)) return false
  const { tenantId, companyId, siteId } = record
  if (tenantId && (actor.audience === 'platform' || tenantId !== actor.tenantId)) return false
  if (actor.audience === 'floor' && siteId && siteId !== actor.siteId) return false
  return grantsFor(actor, permission).some((grant) => grant.parties === 'all' && (!companyId || reaches(grant.companies, companyId)) && (!siteId || reaches(grant.sites, siteId)))
}

/**
 * FR-1m (fix round 2026-12-21; review F-L2, the per-company wall): reachesEveryParty as a list of companies — 'all' when one grant that
 * reaches every party reaches every company, else the companies such grants name (none: limited to some customers everywhere). The
 * register's wall (compliance/register registerCompanies) and the audit log's (platform/audit/read auditCompanies) read it.
 */
export function everyPartyCompanies(actor: Actor, permission: Permission): 'all' | string[] {
  if (!audienceIsValid(actor) || PARTY_AUDIENCES.includes(actor.audience)) return []
  const every = grantsFor(actor, permission).filter((grant) => grant.parties === 'all')
  if (every.some((grant) => grant.companies === 'all')) return 'all'
  return [...new Set(every.flatMap((grant) => (grant.companies === 'all' ? [] : grant.companies)))].sort()
}

/** The refusal of a view that mixes customers to a person who does not reach every one: it names none of them. */
export const EVERY_PARTY_WORDS: Readonly<{ en: string; it: string }> = Object.freeze({
  en: 'This view mixes customers: it needs access to every customer.',
  it: "Questa vista mescola più clienti: serve l'accesso a tutti i clienti.",
})
// ── end B-PR-02 ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A scope column of a model, by its field name; `nullable` when a null value means "every company / site". */
export type ScopeColumn = string | { readonly field: string; readonly nullable: true }

/** Which scope columns a model has. A model without a column is not scoped by it. */
export interface ScopeColumns {
  readonly company?: ScopeColumn
  readonly site?: ScopeColumn
  readonly party?: ScopeColumn
}

/** A Prisma-style `where` object, built from plain values (no Prisma import: this package does no I/O). */
export type WhereClause = { readonly [field: string]: unknown }

/** Matches no row. Every model has an `id` (A1 §2.1). */
export const NO_ROWS: WhereClause = Object.freeze({ id: Object.freeze({ in: Object.freeze([]) }) })

const columnOf = (column: ScopeColumn): { field: string; nullable: boolean } =>
  typeof column === 'string' ? { field: column, nullable: false } : { field: column.field, nullable: true }

/** `field = value`, or also `field IS NULL` when the column is nullable. */
function equals(column: ScopeColumn, value: string): WhereClause {
  const { field, nullable } = columnOf(column)
  return nullable ? { OR: [{ [field]: value }, { [field]: null }] } : { [field]: value }
}

/** `field IN ids` (or null); null when the set reaches every id; NO_ROWS when it reaches none. */
function within(column: ScopeColumn | undefined, set: ScopeSet): WhereClause | null {
  if (column === undefined || set === 'all') return null
  const { field, nullable } = columnOf(column)
  if (set.length === 0) return nullable ? { [field]: null } : NO_ROWS
  const ids = [...new Set(set)].sort()
  return nullable ? { OR: [{ [field]: { in: ids } }, { [field]: null }] } : { [field]: { in: ids } }
}

/**
 * The list filter for `permission` on a model with these scope columns (A1 §3.2 step 6): the rows can() allows,
 * written as a Prisma `where`. `{}` when every row of the tenant is allowed; NO_ROWS when none is. Combine it with
 * the caller's own filter as `{ AND: [scopeWhere(…), filter] }`, never by spreading.
 */
export function scopeWhere(actor: Actor, permission: Permission, columns: ScopeColumns): WhereClause {
  return grantsWhere(actor, grantsFor(actor, permission), columns)
}

// ── fx-7 (end check: the unit reads it all) ─────────────────────────────────────────────────────────────────────────────
/**
 * The rows ANY of these filters reaches, as one Prisma `where` (two permissions that each reach some rows, e.g. orders.view or
 * workorders.view). `{}` when one of them reaches every row, and never `{ OR: [{}, …] }`: Prisma drops an empty object inside
 * OR (`OR: [{}]` matches no row, `OR: [{}, X]` only X), so an every-customer reader would lose rows. NO_ROWS parts are left
 * out; none left: NO_ROWS.
 */
export function anyOf(clauses: readonly WhereClause[]): WhereClause {
  const parts = clauses.filter((clause) => clause !== NO_ROWS)
  if (parts.length === 0) return NO_ROWS
  if (parts.some((clause) => Object.keys(clause).length === 0)) return {}
  return parts.length === 1 ? parts[0]! : { OR: [...parts] }
}
// ── end fx-7 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── B-W2b-F49 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * The rows ANY of the actor's grants reaches, whatever permission it holds: the companies and sites a person works in,
 * the same filter as scopeWhere() over every grant. Only for what every signed-in person may be told about the places
 * they work in (the shell's TEST MODE notices: names and on/off), never for a record's data, which needs its permission.
 */
export function reachWhere(actor: Actor, columns: ScopeColumns): WhereClause {
  return grantsWhere(actor, actor.grants, columns)
}
// ── end B-W2b-F49 ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The rows these grants of the actor reach (scopeWhere's filter, for any set of the actor's grants). */
function grantsWhere(actor: Actor, grants: readonly Grant[], columns: ScopeColumns): WhereClause {
  if (!audienceIsValid(actor)) return NO_ROWS
  if (grants.length === 0) return NO_ROWS

  const fixed: WhereClause[] = []
  if (actor.audience === 'floor' && columns.site !== undefined) fixed.push(equals(columns.site, actor.siteId!))
  if (PARTY_AUDIENCES.includes(actor.audience)) {
    // A partner sees only rows that name its party; a model without a party column is not partner data.
    if (columns.party === undefined) return NO_ROWS
    fixed.push({ [columnOf(columns.party).field]: actor.partyId! })
  }

  // Each grant reaches the rows inside all of its scopes; the actor reaches the rows any grant reaches.
  const reached: WhereClause[] = []
  for (const grant of grants) {
    const clauses = [
      within(columns.company, grant.companies),
      within(columns.site, grant.sites),
      within(columns.party, grant.parties),
    ].filter((clause): clause is WhereClause => clause !== null)
    if (clauses.includes(NO_ROWS)) continue
    if (clauses.length === 0) return combine(fixed)
    reached.push(and(clauses))
  }
  if (reached.length === 0) return NO_ROWS
  return combine([...fixed, reached.length === 1 ? reached[0]! : { OR: reached }])
}

const combine = (clauses: readonly WhereClause[]): WhereClause =>
  clauses.length === 0 ? {} : clauses.length === 1 ? clauses[0]! : { AND: [...clauses] }

const and = (clauses: readonly WhereClause[]): WhereClause => (clauses.length === 1 ? clauses[0]! : { AND: [...clauses] })
