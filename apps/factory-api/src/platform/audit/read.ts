import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { everyPartyCompanies, scopeWhere, type Actor, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import { AUDIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { asksOf, dayWhere, filterWhere } from '../list-filters/where' // N33
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains' // B-CP-025
import { COST_HELD_ACTION_PREFIXES, COST_HELD_ACTIONS, COST_HELD_RECORDS, seesCostChanges } from './cost-held' // owr-b-81
import { serverClock } from '../../core/time'
import { reachesFileRecord } from '../files/record-scope'
import { historyRecordScope } from './history-scope' // PR-1 (the audit wall)
import { wallGarmentValues } from './garment-wall'
import { wallHurtCalls, withoutHurtCalls } from './hurt-wall' // FR-1e (review S3)
import { heardAt, hearsEveryPayment, paymentsHeld, wallMoneyWords, type RecordReach } from './money-words'
import type { CommandTx } from '../../core/command'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { inWords, ValidationError } from '@nexus/factory-domain/core/errors'
import { parseInstant } from '@nexus/factory-domain/core/time'
import type { AuditEntryView, AuditListEntryView, AuditTileName, AuditViewName } from './contract'
import { recordNames } from './names'

/**
 * Reads the audit log (a read, so no command()). Row-level security keeps it to the tenant; scopeWhere keeps it to the
 * companies, sites and parties the caller's audit.read grants reach. A row without a company (tenant-wide, or written
 * where the company was not known) is not limited by the company scope, and likewise for site and party.
 */

export const AUDIT_READ = 'audit.read' as const

export const AUDIT_SCOPE_COLUMNS: ScopeColumns = {
  company: { field: 'companyId', nullable: true },
  site: { field: 'siteId', nullable: true },
  party: { field: 'partyId', nullable: true },
}

export interface AuditHistoryQuery {
  readonly recordType: string
  readonly recordId: string
  readonly limit: number
}

// ── fix-pr-8 (the brand wall; the B-PR-10 sweep of every office route) ─────────────────────────────────────────────────────
/**
 * The audit rows a person reads. Many rows name no party (a command about a work order, a style), so a person limited to some
 * customers reads only the rows stamped with a customer it reaches — never one of no party, which may be another customer's
 * record. One record's history is read through the record itself (auditHistoryScope).
 * FR-1m (review F-L2): per company. Rows of no party are read only at the companies where the person reaches every customer
 * (auditCompanies); before, a grant of every customer at ANY company opened them at every company the person's grants name.
 */
export async function auditScope(client: FactoryClient | CommandTx, actor: Actor): Promise<Prisma.AuditLogWhereInput> {
  return moneyHeld(actor, rowsSeen(actor, await auditCompanies(client, actor))) // B-CP-025, owr-b-81
}

// ── FR-1m (fix round 2026-12-21; review F-L2, the per-company wall) ───────────────────────────────────────────────────────────
type Reader = FactoryClient | CommandTx

/**
 * The companies where the person reads every audit row, its rows of no party too: those where an audit.read grant reaches every
 * customer. 'all': every company — a grant over every company, or (the lock-out guard) grants that together name every company of the
 * tenant (the Owner, admins, the production unit, a person listed per company in a one-company tenant): they also read the rows of no
 * company (roles, users, settings), as before. One read of the tenant's companies, only for a person listed per company.
 */
export async function auditCompanies(client: Reader, actor: Actor): Promise<'all' | string[]> {
  const whole = everyPartyCompanies(actor, AUDIT_READ)
  if (whole === 'all' || whole.length === 0) return whole
  const companies = await client.company.findMany({ select: { id: true } })
  return companies.every((company) => whole.includes(company.id)) ? 'all' : whole
}

/** Every row the grants reach, a row of no party too (company, site and party columns nullable): the every-company reader's log. */
const everyRow = (actor: Actor): Prisma.AuditLogWhereInput => scopeWhere(actor, AUDIT_READ, AUDIT_SCOPE_COLUMNS) as Prisma.AuditLogWhereInput
/** Only the rows stamped with a customer the grants reach (the party column strict): a person limited everywhere, as before. */
const stampedRows = (actor: Actor): Prisma.AuditLogWhereInput => scopeWhere(actor, AUDIT_READ, { ...AUDIT_SCOPE_COLUMNS, party: 'partyId' }) as Prisma.AuditLogWhereInput

/**
 * The rows of the log: every row for an every-company reader; the stamped rows for a person limited everywhere; anyone else the stamped
 * rows, and every row at the companies where they reach every customer — never a row of no party at a company where they reach only
 * some customers. (A grant of every customer reads the party column as "any": its stamped rows are every row of its companies and the
 * rows of no company, as before — B-W0-28: a row without a company is not limited by the company scope.)
 */
function rowsSeen(actor: Actor, whole: 'all' | readonly string[]): Prisma.AuditLogWhereInput {
  if (whole === 'all') return everyRow(actor)
  if (whole.length === 0) return stampedRows(actor)
  return { OR: [stampedRows(actor), { AND: [everyRow(actor), { companyId: { in: [...whole] } }] }] }
}

/**
 * Where one record's history is reached (`whole`: the person's auditCompanies, a list), by the company of a row: at a company, where
 * the person reaches the record there (reachesFileRecord at that company — no company-less fallback); a row of no company: by a person
 * who reaches every customer at some company (the log shows them those rows already, rowsSeen), else only when the record is reached
 * at every company of the tenant. FR-1n (review N-M1): "at that company" is literal for a record read through its customer, as every
 * customer or as naming none (history-scope kinds customer, unknown, none). A record read in its OWN scope (kind record: a work order,
 * a register record, an authority pack …) is reached by that scope — its own company and customer (mayOnThread), whichever company
 * is asked: reached there, its rows stamped at another company the person holds the right at open too. It is the same record: no other
 * customer's data.
 */
async function historyReach(client: Reader, actor: Actor, whole: readonly string[], recordType: string, recordId: string): Promise<(companyId: string | null) => boolean> {
  const reach = await recordReach(client, actor, recordType, recordId)
  if (!reach) return () => false
  const reachedAt = (companyId: string): boolean => reach(AUDIT_READ, companyId) // kind record: by its own scope (N-M1)
  const noCompany = whole.length > 0 || (await client.company.findMany({ select: { id: true } })).every((company) => reachedAt(company.id))
  return (companyId) => (companyId === null ? noCompany : reachedAt(companyId))
}
/** Any right of the person over the record of a history (null: no record of ours). */
export async function recordReach(client: Reader, actor: Actor, recordType: string, recordId: string): Promise<RecordReach | null> {
  if (!isUuid(recordId) || !actor.tenantId) return null
  // B-CP-025: an order's customer's prices are one history whose record id is the order: it is read through the order.
  // s4 (N28): a return row's two amounts are one history whose record id is the row: it is read through the row (→ its RMA).
  const heldBy = PRICE_HELD_PARENTS.get(recordType)
  const found = await historyRecordScope(client, actor.tenantId, heldBy ? { recordType: heldBy, recordId } : { recordType, recordId })
  return (right, companyId) => reachesFileRecord(actor, right, found, companyId)
}
// ── end FR-1m ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * One record's history (GET /audit/:recordType/:recordId, and GET /audit naming the record): a person limited to some customers
 * reads every row of it — a row of no party too — when it reaches the record, as the files read a record (platform/files
 * record-scope: a work order through its customer, a record that names no customer — an employee, a setting — like any other
 * record of its company); a record it does not reach, or an unknown one, shows only the rows the log shows it (auditScope).
 * PR-1 (the audit wall): the record is read through ./history-scope.ts — a child through its parent, a type that names no customer
 * only when listed so, a history of every customer's goods (a certificate no brand holds …) whole only to every-customer readers.
 */
async function auditHistoryScope(client: FactoryClient, actor: Actor, recordType: string, recordId: string): Promise<Prisma.AuditLogWhereInput> {
  const whole = await auditCompanies(client, actor)
  const heard = await heardRows(client, actor, recordType, recordId)
  if (whole === 'all') return moneyHeld(actor, everyRow(actor), heard) // B-CP-025, owr-b-81
  // FR-1m (review F-L2): the record's rows, a row of no party too, only at the companies where the record is reached; else the log's.
  const reached = await historyReach(client, actor, whole, recordType, recordId)
  const companies = (await client.auditLog.findMany({ where: { recordType, recordId }, distinct: ['companyId'], select: { companyId: true } })).map((row) => row.companyId)
  const reachedAt = companies.flatMap((companyId) => (companyId !== null && reached(companyId) ? [companyId] : []))
  const at: Prisma.AuditLogWhereInput[] = [...(reachedAt.length > 0 ? [{ companyId: { in: reachedAt } }] : []), ...(companies.includes(null) && reached(null) ? [{ companyId: null }] : [])]
  const seen = rowsSeen(actor, whole)
  // FR-1n (review N-M3): the wider branch is this record's rows only, so no caller (listAudit's `before` anchor) reads another row in it.
  return moneyHeld(actor, at.length === 0 ? seen : { OR: [seen, { AND: [everyRow(actor), { recordType, recordId }, { OR: at }] }] }, heard) // PR-1
}

/** The rows of ONE record that name no customer and are heard by the record itself (./money-words): its company's, where the person holds the right for it. */
async function heardRows(client: FactoryClient, actor: Actor, recordType: string, recordId: string): Promise<Prisma.AuditLogWhereInput | null> {
  if (hearsEveryPayment(actor)) return null
  const reach = await recordReach(client, actor, recordType, recordId)
  if (!reach) return null
  const companies = (await client.auditLog.findMany({ where: { recordType, recordId, partyId: null }, distinct: ['companyId'], select: { companyId: true } })).flatMap((row) => (row.companyId === null ? [] : [row.companyId]))
  const at = heardAt(reach, companies)
  return at.length === 0 ? null : { recordType, recordId, partyId: null, companyId: { in: at } }
}

/**
 * PR-1 (the audit wall): which rows of one record's history the person reads whole, its rows of no party too (office and system rows
 * carry none), by the row's company: a person who reaches every customer at every company all of them; anyone else only where it
 * reaches the record's customer (./history-scope.ts historyRecordScope). FR-1m (review F-L2): per company (historyReach), so a grant
 * of every customer at one company no longer opens another company's rows. The record history routes and a record timeline's change
 * values (platform/threads timeline.ts) ask this one rule.
 */
export async function historyRowsReached(client: FactoryClient | CommandTx, actor: Actor, recordType: string, recordId: string): Promise<(companyId: string | null) => boolean> {
  const whole = await auditCompanies(client, actor)
  return whole === 'all' ? () => true : historyReach(client, actor, whole, recordType, recordId)
}
// ── end fix-pr-8 ───────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── B-CP-025 (customer page plan C4, the money wall; review B3) ──────────────────────────────────────────────────────────────
/**
 * The records whose whole history is behind the price grain: an order's customer's prices (modules/sales/brand-prices, audited
 * under `OrderBrandPrice` with the order as its record id); s4 (N28): a return row's two amounts (`ReturnPriceProposal`, the
 * return line as its record id). Their rows name a price, a removal or a dispute even where the
 * amounts are marked (the action, who, when): a person without the price grain reads none of them — not in GET /audit, a
 * record's history, the audit search, its export, one entry or an entry's siblings (each reads through auditScope or
 * auditHistoryScope). The thread timeline never reads them: it reads the thread's own record (an order is `SalesOrder`).
 */
export const PRICE_HELD_RECORDS: readonly string[] = Object.freeze(['OrderBrandPrice', /* s4 (N28) */ 'ReturnPriceProposal'])

/**
 * The record a price-held history is read through (its record id is that record's): an order's customer's prices through the
 * order; s4 (N28): a return row's two amounts (modules/sales/returns amounts-store, recordType ReturnPriceProposal, recordId the
 * return line) through the line (platform/files record-scope reaches a ReturnLine through its RMA).
 */
export const PRICE_HELD_PARENTS: ReadonlyMap<string, string> = new Map([
  ['OrderBrandPrice', 'SalesOrder'],
  ['ReturnPriceProposal', 'ReturnLine'],
])

/** The scope, less the price-held records for a person without the price grain. */
function priceHeld(actor: Actor, scope: Prisma.AuditLogWhereInput): Prisma.AuditLogWhereInput {
  return heldGrains(actor).has('price') ? scope : { AND: [scope, { recordType: { notIn: [...PRICE_HELD_RECORDS] } }] }
}
// ── end B-CP-025 ──

// ── owr-b-81 (the lead's wall check, 12-05): the cost records and cost actions, behind the cost grain (./cost-held), as prices are ──
/** The scope, less the cost-held records and actions for a person without the cost grain (action and recordType are never null). */
function costHeld(actor: Actor, scope: Prisma.AuditLogWhereInput): Prisma.AuditLogWhereInput {
  if (seesCostChanges(actor)) return scope
  const prefixes = COST_HELD_ACTION_PREFIXES.map((prefix): Prisma.AuditLogWhereInput => ({ NOT: { action: { startsWith: prefix } } }))
  return { AND: [scope, { recordType: { notIn: [...COST_HELD_RECORDS] } }, { action: { notIn: [...COST_HELD_ACTIONS] } }, ...prefixes] }
}

/** The money walls on one scope: every audit read goes through auditScope or auditHistoryScope, which call this. `heard`: see heardRows. */
function moneyHeld(actor: Actor, scope: Prisma.AuditLogWhereInput, heard: Prisma.AuditLogWhereInput | null = null): Prisma.AuditLogWhereInput {
  return costHeld(actor, priceHeld(actor, paymentsHeld(actor, scope, heard)))
}
// ── end owr-b-81 ──

export async function readAuditHistory(client: FactoryClient, actor: Actor, query: AuditHistoryQuery): Promise<AuditEntryView[]> {
  const scope = await auditHistoryScope(client, actor, query.recordType, query.recordId) // fix-pr-8
  const rows = await client.auditLog.findMany({
    where: { AND: [scope, { recordType: query.recordType, recordId: query.recordId }] },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: query.limit,
    select: {
      id: true,
      at: true,
      audience: true,
      actorId: true,
      deviceId: true,
      deviceTime: true,
      companyId: true,
      siteId: true,
      partyId: true,
      action: true,
      recordType: true,
      recordId: true,
      before: true,
      after: true,
      reason: true,
      requestId: true,
    },
  })
  // FR-1e (review S3): a garment's links and the days they filled, only for a person who reaches the garment's customers.
  const read = await wallMoneyWords(client, actor, rows, await recordReach(client, actor, query.recordType, query.recordId))
  return (await wallHurtCalls(client, actor, await wallGarmentValues(client, actor, read))).map((row) => ({ ...row, at: toUtcIso(row.at), deviceTime: row.deviceTime ? toUtcIso(row.deviceTime) : null }))
}

/**
 * The saved views of the audit log (design 02 admin.audit `views`) as action filters. Role changes: roles and floor
 * roles given or ended; Access: sign-ins, two-factor, passwords, invitations, step-ups; Deletes and cancels: every write
 * that removes, cancels, voids, revokes, archives or closes; Settings: the company structure, numbering, mail
 * identities, devices and floor times, connections and each area's settings.
 */
export const AUDIT_VIEW_ACTIONS: Readonly<Record<AuditTileName, { prefixes: readonly string[]; contains?: readonly string[] }>> = {
  roles: { prefixes: ['roles.', 'workers.setRoles'] },
  access: { prefixes: ['auth.', 'users.', 'floor.stepUp', 'floor.changePin', 'workers.issueBadge', 'workers.revokeBadge', 'workers.resetPin', 'workers.choosePin', 'floor.firstPin', 'workers.startsToSign', 'people.printBadges', 'people.addPeople', 'people.giveFloorSignIn', 'people.comeBack', 'people.takeBackAdded', 'people.takeBackComeBack'] },
  deletes: { prefixes: [], contains: ['.delete', '.cancel', '.void', '.revoke', '.archive', '.close', '.remove', '.reverse', '.retire', 'Delete', 'Cancel', 'Void', 'Revoke', 'Archive', 'Close', 'Remove', 'Reverse', 'Retire'] },
  settings: {
    prefixes: ['org.', 'numbering.', 'email.createIdentity', 'email.updateIdentity', 'email.recordIdentity', 'devices.', 'integration.', 'companies.', 'print.createPrinter', 'print.updatePrinter', 'privacy.'],
    contains: ['.saveSettings', 'settings.save'],
  },
}

/** `alone`: the rows that say of themselves that one person did both (platform/approvals/alone). */
export function viewWhere(view: AuditViewName): Prisma.AuditLogWhereInput {
  if (view === 'alone') return { after: { path: ['alone'], equals: true } }
  const rule = AUDIT_VIEW_ACTIONS[view]
  return {
    OR: [...rule.prefixes.map((prefix) => ({ action: { startsWith: prefix } })), ...(rule.contains ?? []).map((part) => ({ action: { contains: part } }))],
  }
}

/** What the filter bar asks (N33), always beside the person's own scope. */
export const auditBarWhere = (actor: Actor, term: string | undefined): Prisma.AuditLogWhereInput =>
  filterWhere<typeof AUDIT_FILTERS, Prisma.AuditLogWhereInput>(AUDIT_FILTERS, asksOf(actor, AUDIT_FILTERS, term), {
    who: (ask) => ({ actorId: { in: [...ask.values] } }),
    surface: (ask) => ({ audience: { in: [...ask.values] as AuditEntryView['audience'][] } }),
    recordType: (ask) => ({ recordType: { in: [...ask.values] } }),
    area: (ask) => ({ OR: ask.values.map((area) => ({ action: { startsWith: `${area}.` } })) }),
    company: (ask) => ({ companyId: { in: [...ask.values] } }),
    site: (ask) => ({ siteId: { in: [...ask.values] } }),
    when: (ask) => dayWhere<Prisma.AuditLogWhereInput>(ask, { today: businessDate(serverClock.now()), column: (at) => ({ at: at as never }), zone: BUSINESS_TIME_ZONE }),
  })

/** Whose rows are asked for: the filter of the address and the bar's own ("Who"). */
export const peopleAsked = (actor: Actor, query: { readonly actorId?: string | undefined; readonly f?: string | undefined }): string[] => {
  const bar = asksOf(actor, AUDIT_FILTERS, query.f).get('who')
  return [...(query.actorId ? [query.actorId] : []), ...(bar && 'values' in bar ? [...bar.values] : [])]
}

export interface AuditListQuery {
  /** N33: the filter bar. */
  readonly f?: string | undefined
  readonly actorId?: string | undefined
  readonly audience?: AuditEntryView['audience'] | undefined
  readonly recordType?: string | undefined
  readonly recordId?: string | undefined
  readonly action?: string | undefined
  readonly companyId?: string | undefined
  readonly siteId?: string | undefined
  readonly requestId?: string | undefined
  readonly view?: AuditViewName | undefined
  readonly from?: string | undefined
  readonly to?: string | undefined
  readonly before?: string | undefined
  readonly limit: number
  readonly withCounts?: boolean | undefined
}

const ENTRY_SELECT = {
  id: true,
  at: true,
  audience: true,
  actorId: true,
  deviceId: true,
  deviceTime: true,
  companyId: true,
  siteId: true,
  partyId: true,
  action: true,
  recordType: true,
  recordId: true,
  before: true,
  after: true,
  reason: true,
  requestId: true,
  idempotencyKey: true,
} as const satisfies Prisma.AuditLogSelect

function instantOf(value: string | undefined, path: string): Date | undefined {
  if (value === undefined) return undefined
  const parsed = parseInstant(value)
  if (parsed === null) throw new ValidationError('Not a time.', [{ path: `querystring/${path}`, ...inWords('Expected an ISO 8601 time with a zone.', 'Qui va un giorno con la sua ora.') }], 'Non è un’ora.')
  return parsed
}

/**
 * The audit log across records (GET /audit): the caller's audit.read scope, the filters, newest first, `limit` a page.
 * A read, so no command(). The time window bounds the counts of the saved views too.
 */
const named = (name: string | undefined): { recordName?: string } => (name === undefined ? {} : { recordName: name })

export async function listAudit(
  client: FactoryClient,
  actor: Actor,
  query: AuditListQuery,
): Promise<{ entries: AuditListEntryView[]; nextBefore: string | null; counts: Record<AuditTileName, number> | null }> {
  // fix-pr-8: one record named → its history (through the record); else the log (rows of the person's customers).
  const scope = query.recordType && query.recordId ? await auditHistoryScope(client, actor, query.recordType, query.recordId) : await auditScope(client, actor)
  const from = instantOf(query.from, 'from')
  const to = instantOf(query.to, 'to')
  const window: Prisma.AuditLogWhereInput = from || to ? { at: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}
  const own: Prisma.AuditLogWhereInput[] = [
    ...(query.actorId ? [{ actorId: query.actorId }] : []),
    ...(query.audience ? [{ audience: query.audience }] : []),
    ...(query.recordType ? [{ recordType: query.recordType }] : []),
    ...(query.recordId ? [{ recordId: query.recordId }] : []),
    ...(query.action ? [{ action: { startsWith: query.action } }] : []),
    ...(query.companyId ? [{ companyId: query.companyId }] : []),
    ...(query.siteId ? [{ siteId: query.siteId }] : []),
    ...(query.requestId ? [{ requestId: query.requestId }] : []),
    ...(query.view ? [viewWhere(query.view)] : []),
  ]
  const bar: Prisma.AuditLogWhereInput = { AND: [auditBarWhere(actor, query.f), await withoutHurtCalls(client, actor, peopleAsked(actor, query))] }
  let page: Prisma.AuditLogWhereInput = {}
  if (query.before) {
    const anchor = await client.auditLog.findFirst({ where: { AND: [scope, { id: query.before }] }, select: { id: true, at: true } })
    if (!anchor) throw new ValidationError('No such entry to page from.', [{ path: 'querystring/before', ...inWords('Not an entry of this log.', 'Ricarica l’elenco.') }], 'Questa voce non c’è più: ricarica l’elenco.')
    page = { OR: [{ at: { lt: anchor.at } }, { at: anchor.at, id: { lt: anchor.id } }] }
  }
  const rows = await client.auditLog.findMany({
    where: { AND: [scope, window, bar, ...own, page] },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    select: ENTRY_SELECT,
  })
  const more = rows.length > query.limit
  const read = await wallMoneyWords(client, actor, more ? rows.slice(0, query.limit) : rows, query.recordType && query.recordId ? await recordReach(client, actor, query.recordType, query.recordId) : null)
  const shown = await wallHurtCalls(client, actor, await wallGarmentValues(client, actor, read)) // FR-1e (review S3)
  const officeIds = [...new Set(shown.flatMap((row) => (row.audience === 'OFFICE' && row.actorId ? [row.actorId] : [])))]
  const deviceIds = [...new Set(shown.flatMap((row) => (row.deviceId ? [row.deviceId] : [])))]
  const [people, devices] = await Promise.all([
    officeIds.length > 0 ? client.user.findMany({ where: { id: { in: officeIds } }, select: { id: true, displayName: true } }) : Promise.resolve([]),
    deviceIds.length > 0 ? client.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ])
  const personName = new Map(people.map((person) => [person.id, person.displayName]))
  const deviceName = new Map(devices.map((device) => [device.id, device.name]))
  const called = query.view === 'alone' ? await recordNames(client, shown) : null
  const entries = shown.map((row) => ({
    ...row,
    at: toUtcIso(row.at),
    deviceTime: row.deviceTime ? toUtcIso(row.deviceTime) : null,
    actorName: row.audience === 'OFFICE' && row.actorId ? (personName.get(row.actorId) ?? null) : null,
    deviceName: row.deviceId ? (deviceName.get(row.deviceId) ?? null) : null,
    ...named(called?.get(`${row.recordType}:${row.recordId}`)),
  }))
  let counts: Record<AuditTileName, number> | null = null
  if (query.withCounts) {
    // N33: under the bar (and the record a history names), never under the view pressed now.
    const record = query.recordType && query.recordId ? { recordType: query.recordType, recordId: query.recordId } : {}
    const count = (view: AuditTileName) => client.auditLog.count({ where: { AND: [scope, window, bar, record, viewWhere(view)] } })
    const [roles, access, deletes, settings] = await Promise.all([count('roles'), count('access'), count('deletes'), count('settings')])
    counts = { roles, access, deletes, settings }
  }
  return { entries, nextBefore: more ? shown[shown.length - 1]!.id : null, counts }
}
