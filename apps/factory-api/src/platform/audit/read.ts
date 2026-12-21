import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { reachesEveryParty, scopeWhere, type Actor, type ScopeColumns } from '@nexus/factory-domain/core/permissions'
import { AUDIT_FILTERS } from '@nexus/factory-domain/views/filters/lists/admin' // N33
import { asksOf, dayWhere, filterWhere } from '../list-filters/where' // N33
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains' // B-CP-025
import { COST_HELD_ACTION_PREFIXES, COST_HELD_ACTIONS, COST_HELD_RECORDS, seesCostChanges } from './cost-held' // owr-b-81
import { serverClock } from '../../core/time'
import { reachesFileRecord } from '../files/record-scope'
import { historyRecordScope } from './history-scope' // PR-1 (the audit wall)
import { wallGarmentValues } from './garment-wall' // FR-1e (review S3)
import type { CommandTx } from '../../core/command'
import { BUSINESS_TIME_ZONE, businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { parseInstant } from '@nexus/factory-domain/core/time'
import type { AuditEntryView, AuditListEntryView, AuditViewName } from './contract'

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
 */
export function auditScope(actor: Actor): Prisma.AuditLogWhereInput {
  if (reachesEveryParty(actor, AUDIT_READ)) return moneyHeld(actor, scopeWhere(actor, AUDIT_READ, AUDIT_SCOPE_COLUMNS) as Prisma.AuditLogWhereInput) // B-CP-025, owr-b-81
  return moneyHeld(actor, scopeWhere(actor, AUDIT_READ, { ...AUDIT_SCOPE_COLUMNS, party: 'partyId' }) as Prisma.AuditLogWhereInput) // B-CP-025, owr-b-81
}

/**
 * One record's history (GET /audit/:recordType/:recordId, and GET /audit naming the record): a person limited to some customers
 * reads every row of it — a row of no party too — when it reaches the record, as the files read a record (platform/files
 * record-scope: a work order through its customer, a record that names no customer — an employee, a setting — like any other
 * record of its company); a record it does not reach, or an unknown one, shows only the rows the log shows it (auditScope).
 * PR-1 (the audit wall): the record is read through ./history-scope.ts — a child through its parent, a type that names no customer
 * only when listed so, a history of every customer's goods (a certificate no brand holds …) whole only to every-customer readers.
 */
async function auditHistoryScope(client: FactoryClient, actor: Actor, recordType: string, recordId: string): Promise<Prisma.AuditLogWhereInput> {
  const wide = moneyHeld(actor, scopeWhere(actor, AUDIT_READ, AUDIT_SCOPE_COLUMNS) as Prisma.AuditLogWhereInput) // B-CP-025, owr-b-81
  return (await readsWholeHistory(client, actor, recordType, recordId)) ? wide : auditScope(actor) // PR-1
}

/**
 * PR-1 (the audit wall): whether the person reads EVERY row of one record's history, its rows of no party too (office and system
 * rows carry none): a person who reaches every customer always; anyone else only when it reaches the record's customer
 * (./history-scope.ts historyRecordScope). The record history routes and a record timeline's change values (platform/threads
 * timeline.ts) ask this one rule.
 */
export async function readsWholeHistory(client: FactoryClient | CommandTx, actor: Actor, recordType: string, recordId: string): Promise<boolean> {
  if (reachesEveryParty(actor, AUDIT_READ)) return true
  if (!isUuid(recordId) || !actor.tenantId) return false
  // B-CP-025: an order's customer's prices are one history whose record id is the order: it is read through the order.
  // s4 (N28): a return row's two amounts are one history whose record id is the row: it is read through the row (→ its RMA).
  const heldBy = PRICE_HELD_PARENTS.get(recordType)
  const found = await historyRecordScope(client, actor.tenantId, heldBy ? { recordType: heldBy, recordId } : { recordType, recordId })
  return reachesFileRecord(actor, AUDIT_READ, found, null)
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

/** Both money walls on one scope: every audit read goes through auditScope or auditHistoryScope, which call this. */
function moneyHeld(actor: Actor, scope: Prisma.AuditLogWhereInput): Prisma.AuditLogWhereInput {
  return costHeld(actor, priceHeld(actor, scope))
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
  return (await wallGarmentValues(client, actor, rows)).map((row) => ({ ...row, at: toUtcIso(row.at), deviceTime: row.deviceTime ? toUtcIso(row.deviceTime) : null }))
}

/**
 * The saved views of the audit log (design 02 admin.audit `views`) as action filters. Role changes: roles and floor
 * roles given or ended; Access: sign-ins, two-factor, passwords, invitations, step-ups; Deletes and cancels: every write
 * that removes, cancels, voids, revokes, archives or closes; Settings: the company structure, numbering, mail
 * identities, devices and floor times, connections and each area's settings.
 */
export const AUDIT_VIEW_ACTIONS: Readonly<Record<AuditViewName, { prefixes: readonly string[]; contains?: readonly string[] }>> = {
  roles: { prefixes: ['roles.', 'workers.setRoles'] },
  access: { prefixes: ['auth.', 'users.', 'floor.stepUp', 'floor.changePin', 'workers.issueBadge', 'workers.revokeBadge', 'workers.resetPin'] },
  deletes: { prefixes: [], contains: ['.delete', '.cancel', '.void', '.revoke', '.archive', '.close', '.remove', '.reverse', '.retire', 'Delete', 'Cancel', 'Void', 'Revoke', 'Archive', 'Close', 'Remove', 'Reverse', 'Retire'] },
  settings: {
    prefixes: ['org.', 'numbering.', 'email.createIdentity', 'email.updateIdentity', 'email.recordIdentity', 'devices.', 'integration.', 'companies.', 'print.createPrinter', 'print.updatePrinter', 'privacy.'],
    contains: ['.saveSettings', 'settings.save'],
  },
}

function viewWhere(view: AuditViewName): Prisma.AuditLogWhereInput {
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
  if (parsed === null) throw new ValidationError('Not a time.', [{ path: `querystring/${path}`, message: 'Expected an ISO 8601 time with a zone.' }])
  return parsed
}

/**
 * The audit log across records (GET /audit): the caller's audit.read scope, the filters, newest first, `limit` a page.
 * A read, so no command(). The time window bounds the counts of the saved views too.
 */
export async function listAudit(
  client: FactoryClient,
  actor: Actor,
  query: AuditListQuery,
): Promise<{ entries: AuditListEntryView[]; nextBefore: string | null; counts: Record<AuditViewName, number> | null }> {
  // fix-pr-8: one record named → its history (through the record); else the log (rows of the person's customers).
  const scope = query.recordType && query.recordId ? await auditHistoryScope(client, actor, query.recordType, query.recordId) : auditScope(actor)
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
  const bar = auditBarWhere(actor, query.f)
  let page: Prisma.AuditLogWhereInput = {}
  if (query.before) {
    const anchor = await client.auditLog.findFirst({ where: { AND: [scope, { id: query.before }] }, select: { id: true, at: true } })
    if (!anchor) throw new ValidationError('No such entry to page from.', [{ path: 'querystring/before', message: 'Not an entry of this log.' }])
    page = { OR: [{ at: { lt: anchor.at } }, { at: anchor.at, id: { lt: anchor.id } }] }
  }
  const rows = await client.auditLog.findMany({
    where: { AND: [scope, window, bar, ...own, page] },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: query.limit + 1,
    select: ENTRY_SELECT,
  })
  const more = rows.length > query.limit
  const shown = await wallGarmentValues(client, actor, more ? rows.slice(0, query.limit) : rows) // FR-1e (review S3)
  const officeIds = [...new Set(shown.filter((row) => row.audience === 'OFFICE').map((row) => row.actorId))]
  const deviceIds = [...new Set(shown.flatMap((row) => (row.deviceId ? [row.deviceId] : [])))]
  const [people, devices] = await Promise.all([
    officeIds.length > 0 ? client.user.findMany({ where: { id: { in: officeIds } }, select: { id: true, displayName: true } }) : Promise.resolve([]),
    deviceIds.length > 0 ? client.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
  ])
  const personName = new Map(people.map((person) => [person.id, person.displayName]))
  const deviceName = new Map(devices.map((device) => [device.id, device.name]))
  const entries = shown.map((row) => ({
    ...row,
    at: toUtcIso(row.at),
    deviceTime: row.deviceTime ? toUtcIso(row.deviceTime) : null,
    actorName: row.audience === 'OFFICE' ? (personName.get(row.actorId) ?? null) : null,
    deviceName: row.deviceId ? (deviceName.get(row.deviceId) ?? null) : null,
  }))
  let counts: Record<AuditViewName, number> | null = null
  if (query.withCounts) {
    // N33: under the bar (and the record a history names), never under the view pressed now.
    const record = query.recordType && query.recordId ? { recordType: query.recordType, recordId: query.recordId } : {}
    const count = (view: AuditViewName) => client.auditLog.count({ where: { AND: [scope, window, bar, record, viewWhere(view)] } })
    const [roles, access, deletes, settings] = await Promise.all([count('roles'), count('access'), count('deletes'), count('settings')])
    counts = { roles, access, deletes, settings }
  }
  return { entries, nextBefore: more ? shown[shown.length - 1]!.id : null, counts }
}
