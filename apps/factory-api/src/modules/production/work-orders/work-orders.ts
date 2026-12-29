// owb- (order workflow, S3 ss2 step 2.1 (b)): the print command's own right.
import { workOrderIs } from '@nexus/factory-domain/production/work-orders/status-words'
import { PRODUCTION_PRINT_START } from '@nexus/factory-domain/production/print-start/permissions'
import type { Prisma } from '@nexus/factory-db'
import { inWords, ForbiddenError, InvalidStateError, NotFoundError, ValidationError, type Issue } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
import { previewNumber } from '@nexus/factory-domain/numbering/format'
import { yearOfScope } from '@nexus/factory-domain/numbering/kinds'
import {
  allOpenCells,
  cellProblems,
  clashProblems,
  duplicateRequests,
  lineProblems,
  MAX_CELL_PIECES,
  MAX_CELLS,
  openSizes,
  revisionFor,
  type CellRequest,
  type CellTarget,
} from '@nexus/factory-domain/production/work-orders/cells'
import { OPEN_STATUSES, type WorkOrderKind, type WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { WORKORDERS_MANAGE, WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
// B-OP-012 (D1): an office change carries its DRAFT work orders along for the person who may change the order.
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { relativeRange, type DayRange, type RelativeDay } from '@nexus/factory-domain/views/quick/relative'
import { firstNumberShown } from '../../../platform/numbering/first-use'
import { command, type CommandCaller, type CommandSpec, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { allocateNumber } from '../../../platform/numbering/allocate'
import { assertMay, officeContextOf } from './access'
import {
  asDay,
  clearDraftMaterials,
  dayOf,
  dayOrNull,
  hasSeries,
  lockOrderLines,
  readOrderLines,
  readReleasedRevision,
  readWorkOrder,
  removeDraftOperations,
  REVISION_COLUMNS,
  SITE_COLUMNS,
  STYLE_COLUMNS,
  type Header,
  type LineRow,
  type Reader,
  type RevisionRow,
} from './store'
import { customerOf, progressTotalsOfMany, workOrderView, type WorkOrderView } from './views'
// B-PR-03 (production plan, the brand wall): the work orders an office person reaches, by customer too.
import { workOrderWhere } from './scope'
// B-W2b-340 (CF1:03): a cell made from an order line names the option values chosen on it.
import { optionValueIdsOf } from '../../sales/configurator/copy'
// B-W2b-368 (XF1:01): a made-to-measure unit is made on its own work order (W1 refused it: MADE_TO_MEASURE_LATER).
import { assertUnitCells, assertUnitStarted, unitCellProfile, unitOfRequest } from './mtm-cells'
import { piecesToFollow } from '@nexus/factory-domain/sales/orders/sizes-to-follow' // owr-s2-ov2b
// B-PR-34 (production plan, the work order list by risk): risk and waiting on per row, the risk and due sorts.
import type { WaitingOn } from '@nexus/factory-domain/production-brand/waiting'
import { decodeCursor, lateWorkWhere, pageOf, passes, riskFactsOf, riskRank, rowDaysLate, type BlockedBy, type ListSort, type RiskRow, type RowFacts, type SortKey, type WorkOrderRisk } from './risk'
// B-PR-22b (production plan §5 "Customer urgency" column; the risk sort's tie): the customer's urgency per row.
import { workOrderCustomerUrgency, type WorkOrderUrgency } from '../brand/urgency-of'
// F-PR-18: the Customer urgency column's state and its filter (Urgent n / Urgent – asked / Regular / Set to regular by us).
import type { CustomerUrgencyState } from '@nexus/factory-domain/production-brand/urgency-state'
// B-PR-42a (production plan §3 "Supervisor"): the supervisor per row (Me / Someone else / Not set), "Mine", and by name on the record.
import type { SupervisorMark } from '@nexus/factory-domain/production-brand/supervisor'
import { recordSupervisorOf, type RecordSupervisor, type WorkOrderOrders } from '../supervisor/resolver'
import { supervisorMarksOf } from '../supervisor/resolver' // B-SA-070: moved there
// B-PR-33 (Production › Overview, "blocked by a gate"): planning's gate hold of a work order not started.
import { gateHoldsOf } from '../../planning/schedule/gates'
// N33 (the filter bar above the grid): its one term `f`, read against the list's description; the departments a work order is in.
import { WORK_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/production'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { workDepartmentsOf } from './departments'
import { onItsDay, sitesToday, type GroupToday } from '../../../core/today'
import { sizeShown } from '@nexus/factory-domain/product/sizes/shown'

/**
 * The office's work orders (B-W1-38; MES-001, MES-002, MES-007, MES-305; A2 SCR-069, SCR-070): the list, the record,
 * a DRAFT made from sales order lines (numbered from the company's WORK_ORDER series), its cells and revision while it
 * is a DRAFT, its due date, priority and note. The release is ./release, the other moves ./moves, the comparison with
 * today's master ./compare. Every write is one command(): a draft's edits name the work order as the record (its version
 * bump locks the row), the cells of one order line are serialised by an advisory lock per line, and what is still open
 * on a line is read under those locks.
 */

// ---- reading ------------------------------------------------------------------------------------------------------------

/** The work order the office may see (else 404) and act on with `permission` (else 403). */
export async function officeWorkOrder(caller: CommandCaller, workOrderId: string, permission: Permission = WORKORDERS_VIEW): Promise<Header> {
  const context = officeContextOf(caller)
  const row = await caller.withClient((client) => readWorkOrder(client, workOrderId))
  assertMay(context, permission, row)
  return row!
}

export async function getWorkOrder(caller: CommandCaller, workOrderId: string): Promise<{ workOrder: WorkOrderView & /* B-PR-42a */ RecordSupervisor }> {
  const row = await officeWorkOrder(caller, workOrderId)
  // B-PR-42a: its production supervisor by name (inside one record only) and, for the supervisor himself, his muted follow.
  const viewerId = officeContextOf(caller).actorId
  return { workOrder: await caller.withClient(async (client) => ({ ...(await workOrderView(client, row, serverClock.now())), ...(await recordSupervisorOf(client, row, viewerId)) })) }
}

export interface ListQuery {
  readonly status?: WorkOrderStatus | undefined
  /** B-W2a-12: one kind (a size run, made to measure, a repair). */
  readonly kind?: WorkOrderKind | undefined
  readonly styleId?: string | undefined
  readonly salesOrderId?: string | undefined
  readonly siteId?: string | undefined
  readonly late?: boolean | undefined
  /** Not finished yet: DRAFT, RELEASED or IN_PROGRESS (the list's default view). */
  readonly open?: boolean | undefined
  /** Part of the number, the batch number, or the style's code or name (any case). */
  readonly q?: string | undefined
  /** B-W2b-13 (PLT-167): due on the days a relative word covers from today (a saved view keeps the word). */
  readonly due?: RelativeDay | undefined
  /** B-W2b-51 (MES-009): rush work orders only (true), or none of them (false). */
  readonly rush?: boolean | undefined
  /** B-PR-03: one customer's work orders (inside the caller's reach: another customer's gives none). */
  readonly partyId?: string | undefined
  // ── B-PR-34 ──
  /** The order of the rows: `newest` (default), `risk` (late, at risk, blocked, on track, then finished; by due date) or `due`. */
  readonly sort?: ListSort | undefined
  /** Open work orders whose order(s) wait on the customer, a supplier, a workshop or us (the keeper's, B-PR-17). */
  readonly waitingOn?: WaitingOn | undefined
  /** Open work orders of one risk (./risk). */
  readonly risk?: WorkOrderRisk | undefined
  /** Open work orders blocked by a hold, the customer or material (./risk). */
  readonly blockedBy?: BlockedBy | undefined
  // ── end B-PR-34 ──
  /** B-PR-42a: `me` — the work orders whose production supervisor is the caller ("Mine"; never another person's). */
  readonly supervisor?: SupervisorFilter | undefined
  /** F-PR-18: the work orders of one customer urgency state (its customer's urgency that counts; a computed filter). */
  readonly customerUrgency?: CustomerUrgencyState | undefined
  // ── B-PR-33 (Production › Overview: every number opens this list with its filters) ──
  /** Production work orders not started whose open order waits on a gate (planning's gate hold: the board does not place them). */
  readonly gate?: boolean | undefined
  /** Made before the one-customer rule with cells of several customers ("Mixed customers (made before the rule)": a split is needed). */
  readonly mixed?: boolean | undefined
  // ── end B-PR-33 ──
  /** F-PR-04: the work of no customer (the Overview's "No customer" row: no customer and no cell of a customer). */
  readonly noCustomer?: boolean | undefined
  /** N33: the filter bar's term (factory-domain views/filters, WORK_ORDER_FILTERS): several values per field, beside every term above. */
  readonly f?: string | undefined
  /** `newest`: the last row's id; a computed sort: its position token (./risk decodeCursor). */
  readonly cursor?: string | undefined
  readonly limit: number
}

/** Due inside a range of days (both ends included; an open end reaches every day that way); no due date is never inside. */
function dueWhere(range: DayRange): Prisma.WorkOrderWhereInput {
  return { dueDate: { not: null, ...(range.from ? { gte: asDay(range.from as BusinessDate) } : {}), ...(range.to ? { lte: asDay(range.to as BusinessDate) } : {}) } }
}

/** The list's filters as one where (the list and its counts read the same rows). */
function listWhere(context: ReturnType<typeof officeContextOf>, query: Omit<ListQuery, 'cursor' | 'limit'>, today: GroupToday): Prisma.WorkOrderWhereInput {
  const q = query.q?.trim()
  return {
    AND: [
      // B-PR-03: its companies, sites and customers (a work order of no customer only with every customer).
      workOrderWhere(actorOf(context), WORKORDERS_VIEW),
      query.partyId ? { partyId: query.partyId } : {},
      query.status ? { status: query.status } : {},
      query.kind ? { kind: query.kind } : {},
      query.open ? { status: { in: [...OPEN_STATUSES] } } : {},
      query.styleId ? { styleId: query.styleId } : {},
      query.siteId ? { siteId: query.siteId } : {},
      query.salesOrderId ? { sizes: { some: { salesOrderLine: { orderId: query.salesOrderId } } } } : {},
      query.late ? lateWorkWhere(today) : {},
      query.due ? onItsDay<Prisma.WorkOrderWhereInput>(today, (day) => dueWhere(relativeRange(query.due!, day))) : {},
      query.rush !== undefined ? { rush: query.rush } : {},
      // B-PR-33: made before the one-customer rule — no customer, and cells of a customer (a sample for no customer has none).
      query.mixed ? { partyId: null, sizes: { some: { partyId: { not: null } } } } : {},
      // F-PR-04: the work of no customer — no customer and no cell of a customer (the Overview's "No customer" row, tally groupOf).
      query.noCustomer ? { partyId: null, sizes: { none: { partyId: { not: null } } } } : {},
      q
        ? {
            OR: [
              { number: { contains: q, mode: 'insensitive' } },
              { batchNumber: { contains: q, mode: 'insensitive' } },
              { style: { code: { contains: q, mode: 'insensitive' } } },
              { style: { name: { contains: q, mode: 'insensitive' } } },
              // B-PR-34 (06-tree A.3 O-WOL-filters): its customer, and its orders' number and customer PO — inside the wall
              // above (a customer the caller does not reach matches nothing).
              { party: { is: { OR: [{ code: { contains: q, mode: 'insensitive' } }, { legalName: { contains: q, mode: 'insensitive' } }, { tradeName: { contains: q, mode: 'insensitive' } }] } } },
              { sizes: { some: { salesOrderLine: { is: { order: { is: { OR: [{ number: { contains: q, mode: 'insensitive' } }, { customerRef: { contains: q, mode: 'insensitive' } }] } } } } } } },
            ],
          }
        : {},
    ],
  }
}

// ── N33 ──
/** The bar's fields computed in code (the stored risk facts, the customer's urgency, where the baskets are). */
const COMPUTED_FIELDS = ['waitingOn', 'risk', 'blockedBy', 'urgency', 'department'] as const

/**
 * The filter bar's where, INSIDE `base` (the list's own where, its wall first): its plain fields as columns; its computed fields read
 * the rows those leave, light, and name the ones that pass. The list, its counts and its file ask through here, so they agree.
 */
async function barWhere(client: Reader, context: ReturnType<typeof officeContextOf>, term: string | undefined, base: Prisma.WorkOrderWhereInput, today: GroupToday, /* a field left out */ without?: 'risk' | 'waitingOn'): Promise<Prisma.WorkOrderWhereInput> {
  const asks = new Map([...asksOf(actorOf(context), WORK_ORDER_FILTERS, term)].filter(([key]) => key !== without))
  if (asks.size === 0) return base
  const where: Prisma.WorkOrderWhereInput = {
    AND: [
      base,
      filterWhere<typeof WORK_ORDER_FILTERS, Prisma.WorkOrderWhereInput>(WORK_ORDER_FILTERS, asks, {
        customer: ({ values }) => ({ partyId: { in: [...values] } }),
        order: ({ values }) => ({ sizes: { some: { salesOrderLine: { is: { orderId: { in: [...values] } } } } } }),
        status: ({ values }) => ({ status: { in: [...values] as WorkOrderStatus[] } }),
        line: ({ values }) => ({ lineId: { in: [...values] } }),
        product: ({ values }) => ({ styleId: { in: [...values] } }),
        due: (ask) => onItsDay(today, (day) => dayWhere<Prisma.WorkOrderWhereInput>(ask, { today: day, column: (dueDate) => ({ dueDate }), open: { status: { in: [...OPEN_STATUSES] } } })),
        rush: () => ({ rush: true }),
        waitingOn: null,
        risk: null,
        blockedBy: null,
        urgency: null,
        department: null,
      }),
    ],
  }
  if (!COMPUTED_FIELDS.some((key) => asks.has(key))) return where
  let rows = await client.workOrder.findMany({ where, select: { id: true, companyId: true, status: true, dueDate: true, siteId: true, site: { select: { timezone: true } } } })
  const keep = (key: string, valuesOf: (id: string) => Iterable<string | null | undefined>) => {
    const asked = choiceOf(asks, key)
    if (asked) rows = rows.filter((row) => [...valuesOf(row.id)].some((value) => typeof value === 'string' && asked.includes(value)))
  }
  if (asks.has('waitingOn') || asks.has('risk') || asks.has('blockedBy')) {
    const facts = await riskFactsOf(client, rows.map(riskRowOf), today)
    keep('waitingOn', (id) => [facts.get(id)?.waiting?.on])
    keep('risk', (id) => [facts.get(id)?.risk?.state])
    keep('blockedBy', (id) => [facts.get(id)?.risk?.blockedBy])
  }
  if (asks.has('urgency')) {
    const urgency = await workOrderCustomerUrgency(client, rows.map((row) => row.id))
    keep('urgency', (id) => [urgency.get(id)?.state])
  }
  if (asks.has('department')) {
    const places = await workDepartmentsOf(client, rows, serverClock.now())
    keep('department', (id) => places.get(id) ?? [])
  }
  return { AND: [where, { id: { in: rows.map((row) => row.id) } }] }
}
// ── end N33 ──

// ── B-PR-34 ──
/** What a list row reads (the list and the risk sort's page read the same). */
const LIST_SELECT = {
  id: true,
  number: true,
  batchNumber: true,
  status: true,
  kind: true,
  version: true,
  companyId: true,
  siteId: true,
  dueDate: true,
  priority: true,
  rush: true,
  splitFrom: { select: { id: true, number: true } },
  releasedAt: true,
  createdAt: true,
  site: { select: { code: true, timezone: true } },
  style: { select: { id: true, code: true, name: true } },
  styleRevision: { select: { revision: true } },
  // B-PR-03: its one customer, each cell's, and the customer PO of each order.
  partyId: true,
  party: { select: { id: true, code: true, legalName: true, tradeName: true } },
  sizes: { select: { quantity: true, partyId: true, colourway: { select: { code: true } }, salesOrderLine: { select: { order: { select: { id: true, number: true, customerRef: true, party: { select: { legalName: true, tradeName: true } } } } } } } },
} as const satisfies Prisma.WorkOrderSelect

type ListRow = Prisma.WorkOrderGetPayload<{ select: typeof LIST_SELECT }>

/** A work order as the risk reads it. */
const riskRowOf = (row: { id: string; status: string; dueDate: Date | null; siteId: string; site: { timezone: string } }): RiskRow => ({
  id: row.id,
  status: row.status as WorkOrderStatus,
  dueDate: dayOrNull(row.dueDate),
  siteId: row.siteId,
  timezone: row.site.timezone,
})

/** The list's computed filters (they need the stored risk facts). */
const computedFilter = (query: ListQuery) => ({ waitingOn: query.waitingOn, risk: query.risk, blockedBy: query.blockedBy })
const hasComputedFilter = (query: ListQuery): boolean => query.waitingOn !== undefined || query.risk !== undefined || query.blockedBy !== undefined || /* F-PR-18 */ query.customerUrgency !== undefined
// ── end B-PR-34 ──

// ── B-PR-42a ──
/** The list's supervisor filter: only `me` (lists show Me / Someone else / Not set; no view of another person's orders). */
export const SUPERVISOR_FILTERS = ['me'] as const
export type SupervisorFilter = (typeof SUPERVISOR_FILTERS)[number]

/** A work order's customer and the sales orders its cells make, from what a list read selects. */
const ordersOfRow = (row: { id: string; partyId: string | null; sizes: readonly { salesOrderLine: { order: { id: string } } | null }[] }): WorkOrderOrders => ({
  id: row.id,
  partyId: row.partyId,
  orderIds: [...new Set(row.sizes.flatMap((cell) => (cell.salesOrderLine ? [cell.salesOrderLine.order.id] : [])))],
})

// B-SA-070: supervisorMarksOf moved to ../supervisor/resolver (the Sales › Orders list reads the same marks).

/** What a light read selects for the supervisor (the cells' orders and the customer). */
const SUPERVISOR_SELECT = { id: true, partyId: true, sizes: { select: { salesOrderLine: { select: { order: { select: { id: true } } } } } } } as const satisfies Prisma.WorkOrderSelect
// ── end B-PR-42a ──

/**
 * The work orders the caller may see (its companies, sites and customers: B-PR-03), newest first, with SCR-069's filters
 * (MES-305). Each row names its one customer (null: a sample of no customer, or `mixedCustomers`, made before the
 * one-customer rule) and its sales orders with their customer PO. B-PR-34: and its risk and what it waits on (./risk); sorted
 * newest first (default), by risk or by due date; filtered by what it waits on, its risk or what blocks it. A computed sort or
 * filter reads every row of the filters' (light), computes, sorts and pages them (no silent cap); newest first pages in the
 * database as before.
 */
export async function listWorkOrders(caller: CommandCaller, query: ListQuery) {
  const context = officeContextOf(caller)
  // ── B-PR-34 ──
  const sort = query.sort ?? 'newest'
  const after = decodeCursor(sort, query.cursor)
  if (sort !== 'newest' || hasComputedFilter(query) || /* B-PR-42a */ query.supervisor !== undefined || /* B-PR-33 */ query.gate === true) return listComputed(caller, context, query, sort, after)
  // ── end B-PR-34 ──
  // Work is late on the clock of the plant it is made at.
  const today = await caller.withClient((client) => sitesToday(client, serverClock.now()))
  const rows = await caller.withClient(async (client) =>
    client.workOrder.findMany({ where: { AND: [await barWhere(client, context, query.f, listWhere(context, query, today), today) /* N33 */, after ? { id: { lt: after.id } } : {}] }, orderBy: { id: 'desc' }, take: query.limit + 1, select: LIST_SELECT }),
  )
  const page = rows.slice(0, query.limit)
  return {
    // B-PR-34: risk facts; B-PR-42a: the supervisor marks of the page; B-PR-22b: its customer urgency.
    workOrders: await caller.withClient(async (client) =>
      listRowsOf(client, page, await riskFactsOf(client, page.map(riskRowOf), today), await supervisorMarksOf(client, page.map(ordersOfRow), context.actorId), await workOrderCustomerUrgency(client, page.map((row) => row.id))),
    ),
    nextCursor: rows.length > query.limit ? page[page.length - 1]!.id : null,
  }
}

// ── B-PR-34 ──
/**
 * The list by risk or due date, or with a computed filter: every row of the list's filters (id, status, due date, site),
 * their risk facts, the computed filters, the sort, the page after the cursor; then the page's full rows, in the sort's order.
 */
async function listComputed(caller: CommandCaller, context: ReturnType<typeof officeContextOf>, query: ListQuery, sort: ListSort, after: SortKey | null) {
  return caller.withClient(async (client) => {
    const today = await sitesToday(client, serverClock.now())
    const where = await barWhere(client, context, query.f, listWhere(context, query, today), today) // N33
    const light = await client.workOrder.findMany({ where, select: { id: true, status: true, dueDate: true, siteId: true, site: { select: { timezone: true } } } })
    const facts = await riskFactsOf(client, light.map(riskRowOf), today)
    // B-PR-42a: "Mine" — only the work orders whose supervisor (its order's own, else the customer's default) is the caller.
    const mine = query.supervisor === 'me' ? await mineOf(client, where, context.actorId) : null
    // B-PR-33: "Blocked by a gate" — the production work orders not started whose open order waits on a gate.
    const gated = query.gate === true ? await gateHoldsOf(client, light.map((row) => row.id)) : null
    const passing = light.filter((row) => passes(facts.get(row.id), computedFilter(query)) && (mine === null || mine.has(row.id)) && (gated === null || gated.has(row.id)))
    // B-PR-22b: the risk sort's tie — the customer's urgency of each row (its place in the customer's own Urgent list).
    // F-PR-18: read too for the Customer urgency filter, which keeps the rows of that state only (none: a row of no urgency).
    const urgency = sort === 'risk' || query.customerUrgency !== undefined ? await workOrderCustomerUrgency(client, passing.map((row) => row.id)) : null
    const kept = query.customerUrgency === undefined ? passing : passing.filter((row) => urgency?.get(row.id)?.state === query.customerUrgency)
    const keyed = kept.map((row) => {
      const urgent = urgency?.get(row.id)
      const key = { rank: riskRank(facts.get(row.id)?.risk ?? null), due: dayOrNull(row.dueDate), id: row.id }
      return { key: urgent?.urgency === 'URGENT' && urgent.urgentRank !== null ? { ...key, urgent: urgent.urgentRank } : key }
    })
    const { page, next } = pageOf(keyed, sort, after, query.limit)
    const ids = page.map((row) => row.key.id)
    const rows = ids.length === 0 ? [] : await client.workOrder.findMany({ where: { AND: [where, { id: { in: ids } }] }, select: LIST_SELECT })
    const byId = new Map(rows.map((row) => [row.id, row]))
    const ordered = ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
    return {
      workOrders: await listRowsOf(client, ordered, facts, await supervisorMarksOf(client, ordered.map(ordersOfRow), context.actorId), urgency ?? (await workOrderCustomerUrgency(client, ids))),
      nextCursor: next,
    }
  })
}

// B-PR-42a: the ids of the work orders (of the list's filters) the viewer supervises.
async function mineOf(client: Reader, where: Prisma.WorkOrderWhereInput, viewerId: string): Promise<Set<string>> {
  const rows = (await client.workOrder.findMany({ where, select: SUPERVISOR_SELECT })).map(ordersOfRow)
  const marks = await supervisorMarksOf(client, rows, viewerId)
  return new Set(rows.filter((row) => marks.get(row.id) === 'ME').map((row) => row.id))
}

/** The rows as the list answers them: progress per row (SCR-069: the record's own counts, summed; null for a draft), risk, waiting. */
async function listRowsOf(
  client: Reader,
  page: readonly ListRow[],
  facts: ReadonlyMap<string, RowFacts>,
  /* B-PR-42a */ marks: ReadonlyMap<string, SupervisorMark | null>,
  /* B-PR-22b */ urgency: ReadonlyMap<string, WorkOrderUrgency>,
) {
  // gh-s4 (speed sweep S4): the page's progress read once for all its work orders, not about 16 reads per row.
  const progress = await progressTotalsOfMany(client, page.map((row) => ({ id: row.id, siteId: row.siteId, styleId: row.style.id, status: row.status })))
  return page.map((row) => {
    // B-W2b-275: a SAMPLE cell may name no order line.
    const orders = new Map(row.sizes.flatMap((cell) => (cell.salesOrderLine ? [[cell.salesOrderLine.order.id, cell.salesOrderLine.order] as const] : [])))
    const dueDate = dayOrNull(row.dueDate)
    const fact = facts.get(row.id)
    return {
      id: row.id,
      number: row.number,
      batchNumber: row.batchNumber,
      status: row.status,
      kind: row.kind,
      version: row.version,
      companyId: row.companyId,
      siteId: row.siteId,
      siteCode: row.site.code,
      styleId: row.style.id,
      styleCode: row.style.code,
      styleName: row.style.name,
      revision: row.styleRevision?.revision ?? null,
      colourways: [...new Set(row.sizes.map((cell) => cell.colourway.code))].sort(),
      // B-PR-03: the customer, and the customer PO of each order.
      ...customerOf(row),
      orders: [...orders.values()].map((order) => ({ id: order.id, number: order.number, customerRef: order.customerRef, partyName: order.party.tradeName ?? order.party.legalName })),
      cells: row.sizes.length,
      pieces: row.sizes.reduce((sum, cell) => sum + cell.quantity, 0),
      progress: progress.get(row.id) ?? null,
      dueDate,
      daysLate: rowDaysLate(fact?.risk ?? null, dueDate),
      priority: row.priority,
      rush: row.rush,
      splitFrom: row.splitFrom,
      releasedAt: row.releasedAt ? toUtcIso(row.releasedAt) : null,
      createdAt: toUtcIso(row.createdAt),
      // B-PR-34: its risk and what it waits on (null: finished, or nothing known).
      risk: fact?.risk ?? null,
      waitingOn: fact?.waiting ? { on: fact.waiting.on, since: fact.waiting.since ? toUtcIso(fact.waiting.since) : null } : null,
      // B-PR-42a: its production supervisor for this viewer — ME / SOMEONE_ELSE / NOT_SET, never a name on a list; null: no customer.
      supervisor: marks.get(row.id) ?? null,
      // B-PR-22b: its customer's urgency that counts (its orders' best: Urgent n, else Regular; null: none, or the switch off).
      customerUrgency: urgency.get(row.id)?.urgency ?? null,
      urgentRank: urgency.get(row.id)?.urgentRank ?? null,
      // F-PR-18: the Customer urgency column's state (Urgent n / Urgent – asked / Regular / Set to regular by us; null: none).
      urgencyState: urgency.get(row.id)?.state ?? null,
    }
  })
}
// ── end B-PR-34 ──

/**
 * How many work orders the caller may see per state, for the list's tiles (SCR-069 "Work order tiles"; the floor's
 * tiles, SCR-073): draft, released not started, in progress, completed, and late (open past its due date). The same
 * scope as the list (its companies, sites and customers; one site, one customer when asked).
 */
export async function countWorkOrders(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly partyId?: string | undefined; /* N33: the search's and the filter bar's */ readonly q?: string | undefined; readonly f?: string | undefined }) {
  const context = officeContextOf(caller)
  // B-PR-03: the customer filter, as the list's.
  const filter = { siteId: query.siteId, partyId: query.partyId, q: query.q }
  return caller.withClient(async (client) => {
    const today = await sitesToday(client, serverClock.now())
    // N33: the tiles count the rows under the filter bar (its where read once, beside each tile's own terms).
    const barOf = async (without?: 'risk' | 'waitingOn') => (query.f ? barWhere(client, context, query.f, listWhere(context, filter, today), today, without) : {})
    const bar = await barOf()
    const counted = (terms: Omit<ListQuery, 'cursor' | 'limit'>, under: Prisma.WorkOrderWhereInput = bar): Prisma.WorkOrderWhereInput => ({ AND: [listWhere(context, terms, today), under] })
    const byStatus = await client.workOrder.groupBy({ by: ['status'], where: counted(filter), _count: { _all: true } })
    const of = (status: WorkOrderStatus) => byStatus.find((row) => row.status === status)?._count._all ?? 0
    const late = await client.workOrder.count({ where: counted({ ...filter, late: true }) })
    // B-PR-34 (06-tree A.3 O-WOL-tiles "At risk", "Waiting on the customer"): over the open work orders, from the stored facts.
    const openUnder = (under?: Prisma.WorkOrderWhereInput) => client.workOrder.findMany({ where: counted({ ...filter, open: true }, under), select: { id: true, status: true, dueDate: true, siteId: true, site: { select: { timezone: true } }, /* B-PR-42a */ partyId: true, sizes: SUPERVISOR_SELECT.sizes } })
    const open = await openUnder()
    const factsOf = async (rows: typeof open) => [...(await riskFactsOf(client, rows.map(riskRowOf), today)).values()]
    const facts = await factsOf(open)
    // N33: these two are values of the bar's own fields: their press puts the value in the field's place, so they count without it.
    const asks = asksOf(actorOf(context), WORK_ORDER_FILTERS, query.f)
    const beside = async (key: 'risk' | 'waitingOn') => (asks.has(key) ? factsOf(await openUnder(await barOf(key))) : facts)
    const atRisk = (await beside('risk')).filter((fact) => fact.risk?.state === 'AT_RISK').length
    const waitingOnCustomer = (await beside('waitingOn')).filter((fact) => fact.waiting?.on === 'BRAND').length
    // B-PR-42a (the "Mine" tile): the open work orders whose production supervisor is the caller.
    const marks = await supervisorMarksOf(client, open.map(ordersOfRow), context.actorId)
    const mine = [...marks.values()].filter((mark) => mark === 'ME').length
    return { counts: { draft: of('DRAFT'), released: of('RELEASED'), inProgress: of('IN_PROGRESS'), completed: of('COMPLETED'), open: of('DRAFT') + of('RELEASED') + of('IN_PROGRESS'), late, onHold: of('ON_HOLD'), atRisk, waitingOnCustomer, mine } }
  })
}

/** The open lines of a sales order a new work order can be made from (design 02 "New work order"), and its next number. */
export async function openLines(caller: CommandCaller, salesOrderId: string) {
  const context = officeContextOf(caller)
  return caller.withClient(async (client) => {
    const order = isUuid(salesOrderId) ? await client.salesOrder.findUnique({ where: { id: salesOrderId }, select: { id: true, number: true, status: true, companyId: true, partyId: true } }) : null
    // B-PR-03: an order of a customer the caller does not reach is not found.
    if (!order || !can(actorOf(context), WORKORDERS_VIEW, { companyId: order.companyId, partyId: order.partyId })) throw new NotFoundError('Sales order not found.')
    const ids = (await client.salesOrderLine.findMany({ where: { takenOut: false, orderId: order.id }, select: { id: true }, orderBy: { seq: 'asc' } })).map((line) => line.id)
    const lines = await readOrderLines(client, ids)
    // F-OP-306 (walk #8): + the style's size range (its scale's order), so the dialog shows the sizes as the style reads them.
    const styles = await client.style.findMany({ where: { id: { in: [...new Set([...lines.values()].map((line) => line.styleId))] } }, select: { id: true, code: true, name: true, sizes: true } })
    const styleOf = new Map(styles.map((style) => [style.id, style]))
    return {
      salesOrder: { id: order.id, number: order.number, status: order.status },
      numberPreview: await numberPreview(client, order.companyId),
      lines: ids.flatMap((id) => {
        const line = lines.get(id)
        if (!line) return []
        return [
          {
            id: line.id,
            seq: line.seq,
            kind: line.kind,
            styleId: line.styleId,
            styleCode: styleOf.get(line.styleId)?.code ?? '',
            styleName: styleOf.get(line.styleId)?.name ?? '',
            styleRevisionId: line.styleRevisionId,
            colourwayId: line.colourwayId,
            colourwayCode: line.colourwayCode,
            siteId: line.siteId,
            madeToMeasure: line.kind === 'MADE_TO_MEASURE',
            sizes: openSizes(line),
            styleSizes: styleOf.get(line.styleId)?.sizes ?? [], // F-OP-306
            sizesToFollow: piecesToFollow(line), // owr-s2-ov2b (BLOCKS A11, A13): its pieces whose sizes are still to follow
          },
        ]
      }),
    }
  })
}

/** The number the next work order of the company gets (the only active WORK_ORDER series), or null. */
export async function numberPreview(db: Reader, companyId: string): Promise<string | null> {
  const series = await db.numberSeries.findMany({ where: { companyId, kind: 'WORK_ORDER', status: 'ACTIVE' }, select: { pattern: true, nextValue: true, scopeKey: true }, orderBy: { scopeKey: 'desc' } })
  const newest = series[0]
  if (!newest) return firstNumberShown(db, companyId, 'WORK_ORDER')
  if (new Set(series.map((row) => row.pattern)).size > 1) return null
  return previewNumber(newest.pattern, { value: newest.nextValue, year: yearOfScope(newest.scopeKey) })
}

// ---- the lines a request names --------------------------------------------------------------------------------------

/**
 * The named lines, each one the caller may see (else 404; B-PR-03: at its company and of a customer it reaches). B-W2b-368: a
 * made-to-measure unit is checked by the caller (./mtm-cells).
 */
async function linesFor(caller: CommandCaller, lineIds: readonly string[]): Promise<Map<string, LineRow>> {
  const context = officeContextOf(caller)
  return reachedLines(context, await caller.withClient((client) => readOrderLines(client, lineIds)), lineIds)
}

/** s2-lines-tabs (R6): a line a change of the order took out is made by no new work order: as unknown as the line deleted before R6. */
function stillOrdered(lines: Map<string, LineRow>): Map<string, LineRow> {
  if ([...lines.values()].some((line) => line.takenOut)) throw new NotFoundError('Sales order line not found.')
  return lines
}

/**
 * B-OP-011: every named line read is one the person sees with workorders.view (else not found, in the words of an unknown id).
 * B-OP-012: for an office change of the order, the person who may change that order (orders.manage over its company and customer).
 */
function reachedLines(context: ReturnType<typeof officeContextOf>, lines: Map<string, LineRow>, lineIds: readonly string[], right: DraftRight = 'WORK_ORDER'): Map<string, LineRow> {
  const permission = right === 'ORDER' ? ORDERS_MANAGE : right === 'PRINT' ? PRODUCTION_PRINT_START : WORKORDERS_VIEW
  for (const lineId of lineIds) {
    const line = lines.get(lineId)
    if (!line || !can(actorOf(context), permission, { companyId: line.companyId, partyId: line.partyId })) throw new NotFoundError('Sales order line not found.')
  }
  return lines
}

// ── B-OP-012 (order page plan N2, decision D1; review R-4): who a draft's change is carried out for ──
/**
 * 'WORK_ORDER': workorders.manage over the work order (its own routes, the change's apply). 'ORDER': an office change of the order
 * carries its DRAFT work orders along for the person who may change that order (orders.manage over its company and customer,
 * checked by the caller): nothing is on the floor yet. A released work order always asks workorders.manage (the caller's rule).
 */
// owb- (order workflow, S3 ss2 step 2.1 (b)): 'PRINT' — "Print and start the work" makes the order's missing DRAFTs for the person who
// may print and start it (production.print.start over its company and customer: Sales, the Owner), inside its own command on the
// order (createWorkOrderInCommand with a no-op `change`: its changeId is never read, its inCommand does nothing).
export type DraftRight = 'WORK_ORDER' | 'ORDER' | 'PRINT'
// ── end B-OP-012 ──

/** The requests' problems against the lines as read under their locks: 400 with every one. */
function assertCells(requests: readonly (CellRequest & { index: number })[], lines: ReadonlyMap<string, LineRow>, target: CellTarget, path: string): void {
  const problems: Issue[] = []
  const lineChecked = new Set<string>()
  for (const request of requests) {
    const line = lines.get(request.salesOrderLineId)!
    const at = `${path}/${request.index}`
    if (!lineChecked.has(line.id)) {
      problems.push(...lineProblems(line, target, at))
      lineChecked.add(line.id)
    }
    problems.push(...cellProblems(line, target, request.size, request.quantity, at))
  }
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These cells cannot be made on this work order.', problems, problems.length === 1 ? undefined : 'Queste celle non si possono fare con questo ordine di lavoro.')
}

export const actorIdOf = (tools: Pick<CommandTools, 'context'>): string | null => (tools.context.audience === 'office' ? tools.context.actorId : null)

// B-PR-09 (the brand wall): every work order event names its one customer (`partyId`, null: none), so the office's live
// screens send it only to people who reach that customer (factory-domain events/live.ts).
export const changedEvent = (tools: CommandTools, workOrder: Pick<Header, 'id' | 'number' | 'companyId' | 'siteId' | 'partyId'>, changes: ('cells' | 'revision' | 'details' | 'split')[], cells: { quantity: number }[]) =>
  tools.emit({
    type: 'workorder.changed',
    subject: workOrder.id,
    companyId: workOrder.companyId,
    siteId: workOrder.siteId,
    payload: { workOrderId: workOrder.id, number: workOrder.number, partyId: workOrder.partyId /* B-PR-09 */, changes, cells: cells.length, pieces: cells.reduce((sum, cell) => sum + cell.quantity, 0) },
  })

/** B-W2b-51 (MES-009): a work order's priority or rush flag changed (the floor's lists reorder). */
export const priorityEvent = (tools: CommandTools, before: Pick<Header, 'id' | 'number' | 'companyId' | 'siteId' | 'priority' | 'rush' | 'partyId'>, after: Pick<Header, 'priority' | 'rush'>) =>
  tools.emit({
    type: 'workorder.priority_changed',
    subject: before.id,
    companyId: before.companyId,
    siteId: before.siteId,
    payload: { workOrderId: before.id, number: before.number, partyId: before.partyId /* B-PR-09 */, siteId: before.siteId, priority: after.priority, rush: after.rush, previousPriority: before.priority, previousRush: before.rush },
  })

// ---- create -------------------------------------------------------------------------------------------------------------

export interface CreateInput {
  readonly siteId?: string | undefined
  readonly styleRevisionId?: string | undefined
  readonly dueDate?: BusinessDate | undefined
  readonly priority?: number | undefined
  /** B-W2b-51 (MES-009): made as a rush work order. */
  readonly rush?: boolean | undefined
  readonly note?: string | null | undefined
  readonly lines: readonly { readonly salesOrderLineId: string; readonly sizes?: readonly { readonly size: string; readonly quantity: number }[] | undefined }[]
}

/**
 * B-W2b-246 (MES-018): a SAMPLE work order of a sample round, made by modules/sales/samples through this same create (the
 * lines, cells, site, number and checks are W1's): the round's pinned revision is the one asked, the command is on the round
 * (its version bump locks it, at the version the samples module read), and `inCommand` (the round's own writes: its stage,
 * audit row and event) runs in the same transaction once the work order is written.
 */
export interface SampleWorkOrder {
  readonly roundId: string
  readonly revisionId: string
  readonly version: number
  readonly inCommand: (tools: CommandTools, workOrder: { readonly id: string; readonly number: string }) => Promise<void>
}

/**
 * B-W2b-293 (PLN-067): a work order made from a planned work order of the plan, by modules/planning/planned-orders through
 * this same create (the lines, cells, site, revision, number and checks are W1's): the command is on the planned order (its
 * version bump locks it, at the version the planner read), and `inCommand` (its CONVERTED write, audit row and event) runs
 * in the same transaction once the work order is written.
 */
export interface PlannedWorkOrderSource {
  readonly plannedWorkOrderId: string
  readonly version: number
  readonly inCommand: (tools: CommandTools, workOrder: { readonly id: string; readonly number: string; readonly pieces: number }) => Promise<void>
}

// ── B-SA-041 (sales page plan, R1): a new DRAFT made by a WorkOrderChange applied (MAKE_MORE naming no work order) ──
/**
 * A work order made by applying a WorkOrderChange (modules/production/work-order-changes apply.ts) through this same create (the
 * lines, cells, site, revision, number and checks are W1's), inside the command the caller opened (B-OP-011: createWorkOrderInCommand;
 * the change's own apply puts it on the change, its version bump locking it at the version the person read): `inCommand` (its
 * APPLIED write naming the new work order, audit row and event) runs in the same transaction once the work order is written.
 */
export interface ChangeWorkOrderSource {
  readonly changeId: string
  readonly inCommand: (tools: CommandTools, workOrder: { readonly id: string; readonly number: string; readonly pieces: number }) => Promise<void>
}
// ── end B-SA-041 ──

/**
 * A revision of this style a work order may be made to: a DRAFT or the RELEASED one. An OBSOLETE one only for the print of an order that keeps
 * it (`kept`), and only when it was in use before: the release of the work order then asks (release-overrides OLD_VERSION).
 */
async function revisionOf(db: Reader, styleId: string, revisionId: string, path: string, kept = false): Promise<RevisionRow> {
  const revision = await db.styleRevision.findUnique({ where: { id: revisionId }, select: REVISION_COLUMNS })
  if (!revision || revision.styleId !== styleId) throw new ValidationError('Not a version of the style.', [{ path, ...inWords('Expected a version of the order lines\' style.', 'Serve una versione del modello delle righe d’ordine.') }], 'Non è una versione del modello.')
  if (revision.status === 'OBSOLETE' && !(kept && revision.releasedAt)) throw new ValidationError(`Version ${revision.revision} is OBSOLETE.`, [{ path, ...inWords('Expected the RELEASED version (or a DRAFT one, released before the work order).', 'Serve la versione rilasciata (o una bozza, da rilasciare prima dell’ordine di lavoro).') }], `La versione ${revision.revision} è obsoleta.`)
  return revision
}

/**
 * workorders.manage: a DRAFT work order of one style at one site from sales order lines of its company (MES-001,
 * MES-002), numbered from the company's WORK_ORDER series. Each line gives the sizes named, or every size still open.
 * Site: the one asked, else the lines' own, else the company's only active plant. Revision: the one asked, else the one
 * the lines fix, else the style's released one. Due date: the earliest promise (or request) of its lines and orders;
 * priority: the highest.
 */
export async function createWorkOrder(caller: CommandCaller, body: CreateInput, idempotencyKey?: string, sample?: SampleWorkOrder, planned?: PlannedWorkOrderSource): Promise<{ workOrder: WorkOrderView }> {
  const context = officeContextOf(caller)
  const lineIds = namedLines(body)
  const lines = stillOrdered(await linesFor(caller, lineIds))
  const plan = await caller.withClient((client) => draftPlanOf(client, context, body, lines, lineIds, sample))
  const spec: CommandSpec = sample
    ? { name: 'workorders.createSample', idempotencyKey, input: { ...body, sampleRoundId: sample.roundId }, record: { type: 'SampleRound', id: sample.roundId, expectedVersion: sample.version } }
    : planned // B-W2b-293
      ? { name: 'workorders.createFromPlanned', idempotencyKey, input: { ...body, plannedWorkOrderId: planned.plannedWorkOrderId }, record: { type: 'PlannedWorkOrder', id: planned.plannedWorkOrderId, expectedVersion: planned.version } }
      : { name: 'workorders.create', idempotencyKey, input: body }
  const { result } = await command(caller, spec, (tools) => writeDraftInCommand(tools, context, body, plan, { sample, planned }))
  return result
}

// ── B-OP-011 (order page plan N2; 13-backend §1.2): the one create, read and written by its route or inside an open command ──
/**
 * A new DRAFT made by a WorkOrderChange applied inside a command that is already open (MAKE_MORE naming no work order): the
 * work-order change's own apply (modules/production/work-order-changes apply.ts, its command on the change), and an office
 * change of the order that carries its work orders along (B-OP-012). Every rule of createWorkOrder, read in this transaction;
 * `change.inCommand` (the change APPLIED, naming the DRAFT) runs once the DRAFT is written.
 */
export async function createWorkOrderInCommand(tools: CommandTools, context: ReturnType<typeof officeContextOf>, body: CreateInput, change: ChangeWorkOrderSource, /* B-OP-012 */ right: DraftRight = 'WORK_ORDER'): Promise<{ workOrder: WorkOrderView }> {
  const lineIds = namedLines(body)
  const lines = stillOrdered(reachedLines(context, await readOrderLines(tools.tx, lineIds), lineIds, right))
  const plan = await draftPlanOf(tools.tx, context, body, lines, lineIds, undefined, right)
  return writeDraftInCommand(tools, context, body, plan, { change })
}

/** The order lines a create names, each once (400 otherwise). */
function namedLines(body: CreateInput): string[] {
  const lineIds = body.lines.map((line) => line.salesOrderLineId)
  const named = new Set<string>()
  body.lines.forEach((line, index) => {
    if (named.has(line.salesOrderLineId)) throw new ValidationError('An order line is named twice.', [{ path: `body/lines/${index}/salesOrderLineId`, ...inWords('Name each order line once.', 'Indica ogni riga d’ordine una volta sola.') }], 'Una riga d’ordine è indicata due volte.')
    named.add(line.salesOrderLineId)
  })
  return lineIds
}

/** What a new DRAFT is made of, read before its writes (see createWorkOrder). */
interface DraftPlan {
  readonly lineIds: readonly string[]
  readonly first: LineRow
  readonly kind: 'SAMPLE' | 'MADE_TO_MEASURE' | 'SIZE_GRID'
  readonly style: Prisma.StyleGetPayload<{ select: typeof STYLE_COLUMNS }>
  readonly site: Prisma.SiteGetPayload<{ select: typeof SITE_COLUMNS }>
  /** op-fx1: the revision chosen (revisionFor); null — the style has none released yet, as before B-OP-012 split the plan out. */
  readonly revisionId: string | null
  readonly dueDate: BusinessDate | null
  readonly priority: number
  readonly target: CellTarget
}

/** The new DRAFT's site, revision, due date and priority, read in `db`; workorders.manage over its site and customer (B-OP-012: or the order's own right). */
async function draftPlanOf(db: Reader, context: ReturnType<typeof officeContextOf>, body: CreateInput, lines: ReadonlyMap<string, LineRow>, lineIds: readonly string[], sample?: SampleWorkOrder, right: DraftRight = 'WORK_ORDER'): Promise<DraftPlan> {
  const first = lines.get(lineIds[0]!)!
  // B-W2b-368 (XF1:01): a unit alone, its revision on its one cell; made-to-measure on for its template (GATE-MTM).
  const unit = unitOfRequest(lines, lineIds, sample !== undefined, right === 'PRINT') // owr-ov-bmig (B4): the print, a unit with no profile too
  // owr-print-override (the Owner, 2026-12-04: "I should be able to print anyway"): the print makes the unit's draft all the same —
  // its release check lists the same words as the MEASUREMENTS warning the print goes on past with a reason (./mtm-cells).
  if (unit && right !== 'PRINT') await assertUnitStarted(db, unit)
  const kind = sample ? 'SAMPLE' : unit ? 'MADE_TO_MEASURE' : 'SIZE_GRID'

  const style = await db.style.findUniqueOrThrow({ where: { id: first.styleId }, select: STYLE_COLUMNS })
  const lineSites = new Set([...lines.values()].flatMap((line) => (line.siteId ? [line.siteId] : [])))
  let siteId = body.siteId ?? (lineSites.size === 1 ? [...lineSites][0]! : null)
  if (!siteId && lineSites.size === 0) {
    const plants = await db.site.findMany({ where: { companyId: first.companyId, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true } })
    if (plants.length === 1) siteId = plants[0]!.id
  }
  if (!siteId) throw new ValidationError('Name the site that makes it.', [{ path: 'body/siteId', ...inWords('Required: the lines name no single site and the company has several plants.', 'Obbligatorio: le righe non indicano un solo stabilimento e l’azienda ne ha più di uno.') }], 'Indica lo stabilimento che lo fa.')
  const site = isUuid(siteId) ? await db.site.findUnique({ where: { id: siteId }, select: SITE_COLUMNS }) : null
  if (!site || site.companyId !== first.companyId || site.kind !== 'PLANT' || site.status !== 'ACTIVE') {
    throw new ValidationError("Not an active plant of the order's company.", [{ path: 'body/siteId', ...inWords("Expected an active plant (site kind PLANT) of the order lines' company.", 'Serve uno stabilimento di produzione attivo dell’azienda delle righe d’ordine.') }], 'Non è uno stabilimento di produzione attivo dell’azienda dell’ordine.')
  }
  // B-OP-012 (D1): an office change's new DRAFT is made for the person who may change the order (nothing is on the floor yet).
  if (right === 'ORDER') {
    if (!can(actorOf(context), ORDERS_MANAGE, { companyId: site.companyId, partyId: first.partyId })) throw new ForbiddenError()
  } else if (right === 'PRINT') {
    // owb- (S3 ss2): the person who prints and starts the order's work.
    if (!can(actorOf(context), PRODUCTION_PRINT_START, { companyId: site.companyId, partyId: first.partyId })) throw new ForbiddenError()
  } else assertMay(context, WORKORDERS_MANAGE, { companyId: site.companyId, siteId: site.id, partyId: first.partyId /* B-PR-03 */ }, 'Sales order line')
  const askedId = sample?.revisionId ?? body.styleRevisionId
  const asked = askedId ? await revisionOf(db, style.id, askedId, 'body/styleRevisionId', right === 'PRINT') : null
  const released = await readReleasedRevision(db, style.id)
  const chosen = revisionFor(asked?.id ?? null, [...lines.values()], released?.id ?? null)
  if (chosen.problem) throw new ValidationError(chosen.problem, [{ path: 'body/styleRevisionId', message: chosen.problem }])
  const orders = await db.salesOrder.findMany({ where: { id: { in: [...new Set([...lines.values()].map((line) => line.orderId))] } }, select: { id: true, priority: true, requestedDate: true, promiseDate: true } })
  // owr-ov-b3 (BLOCKS B9): the print makes the work order of a style with no released revision to its newest DRAFT — its release
  // then offers "Release revision N and start" (work-orders/release.ts). "New work order" by hand keeps the revision as before.
  const revisionId = chosen.revisionId ?? (right === 'PRINT' ? ((await db.styleRevision.findFirst({ where: { styleId: style.id, status: 'DRAFT' }, orderBy: { revision: 'desc' }, select: { id: true } }))?.id ?? null) : null)

  const orderOf = new Map(orders.map((order) => [order.id, order]))
  const dues = [...lines.values()].flatMap((line) => {
    const order = orderOf.get(line.orderId)
    const due = line.promiseDate ?? line.requestedDate ?? order?.promiseDate ?? order?.requestedDate ?? null
    return due ? [dayOf(due)] : []
  })
  const dueDate = body.dueDate ?? (dues.length > 0 ? [...dues].sort()[0]! : null)
  const priority = body.priority ?? Math.max(0, ...[...lines.values()].map((line) => line.priority ?? orderOf.get(line.orderId)?.priority ?? 0))
  // B-PR-01: one customer per work order, the lines' (B-PR-02's lineProblems refuses a line of another customer).
  // vid PR-17 (the override kit's B14): the print makes a size out of the style's range all the same — its release warns SIZE_RANGE,
  // which the press passes only with a reason; every other way of making work orders refuses it, as before.
  const target: CellTarget = { companyId: site.companyId, siteId: site.id, styleId: style.id, styleSizes: style.sizes, styleRevisionId: revisionId, partyId: first.partyId, ...(right === 'PRINT' ? { anySize: true, byPrint: true } : {}) }
  return { lineIds, first, kind, style, site, revisionId, dueDate, priority, target }
}

/** The new DRAFT written inside the command (see createWorkOrder); its source's own writes once it is. */
async function writeDraftInCommand(
  tools: CommandTools,
  context: ReturnType<typeof officeContextOf>,
  body: CreateInput,
  plan: DraftPlan,
  source: { readonly sample?: SampleWorkOrder | undefined; readonly planned?: PlannedWorkOrderSource | undefined; readonly change?: ChangeWorkOrderSource | undefined },
): Promise<{ workOrder: WorkOrderView }> {
  const { lineIds, first, kind, style, site, revisionId, dueDate, priority, target } = plan
  const { sample, planned, change } = source
  const { tx } = tools
  await lockOrderLines(tx, context.tenantId, lineIds)
  const current = await readOrderLines(tx, lineIds)
  const requests: (CellRequest & { index: number; colourwayId: string })[] = []
  body.lines.forEach((entry, index) => {
    const line = current.get(entry.salesOrderLineId)!
    const asked = entry.sizes ? entry.sizes.map((size) => ({ salesOrderLineId: line.id, size: size.size, quantity: size.quantity })) : allOpenCells(line)
    for (const request of asked) requests.push({ ...request, index, colourwayId: line.colourwayId })
  })
  const problems = [...duplicateRequests(requests, 'body/cells'), ...clashProblems(requests, [], 'body/cells')]
  if (problems.length > 0) throw new ValidationError('These cells cannot be made on one work order.', problems, 'Queste celle non si possono fare con un solo ordine di lavoro.')
  assertCells(requests, current, target, 'body/lines')
  const cells = requests.filter((request) => request.quantity > 0)
  if (cells.length === 0) throw new ValidationError('Nothing is open to make on these order lines.', [{ path: 'body/lines', ...inWords('Every size of these lines is already on work orders.', 'Ogni taglia di queste righe è già su un ordine di lavoro.') }], 'Su queste righe d’ordine non c’è più nulla da fare.')
  if (!(await hasSeries(tx, site.companyId, 'WORK_ORDER'))) {
    throw new InvalidStateError('The company has no active work order number series: an admin sets one up under Numbering (kind WORK_ORDER).', 'L’azienda non ha una serie attiva di numeri per gli ordini di lavoro: la crea un amministratore in Numerazione.')
  }

  const id = newId()
  const number = await allocateNumber(tools, { companyId: site.companyId, kind: 'WORK_ORDER' }, { type: 'WorkOrder', id })
  await tx.workOrder.create({
    data: {
      id,
      companyId: site.companyId,
      siteId: site.id,
      number: number.formatted,
      kind, // B-W2b-368
      ...(sample ? { sampleRoundId: sample.roundId } : {}),
      partyId: first.partyId, // B-PR-01: the customer of its lines, never changed
      styleId: style.id,
      styleRevisionId: revisionId,
      dueDate: dueDate ? asDay(dueDate) : null,
      priority,
      rush: body.rush ?? false,
      note: blankToNull(body.note),
      createdById: actorIdOf(tools),
    },
    select: { id: true },
  })
  const optionValues = await optionValueIdsOf(tx, cells.map((cell) => cell.salesOrderLineId)) // B-W2b-340
  const rows = cells.map((cell) => {
    const line = current.get(cell.salesOrderLineId)!
    return { id: newId(), siteId: site.id, workOrderId: id, styleId: style.id, colourwayId: line.colourwayId, size: cell.size, quantity: cell.quantity, salesOrderLineId: line.id, partyId: line.partyId, /* B-W2b-340 */ optionValueIds: optionValues.get(line.id) ?? [], /* B-W2b-368 */ ...unitCellProfile(line), createdById: actorIdOf(tools) }
  })
  await tx.workOrderSize.createMany({ data: rows })
  const salesOrderIds = [...new Set(cells.map((cell) => current.get(cell.salesOrderLineId)!.orderId))]
  const pieces = rows.reduce((sum, row) => sum + row.quantity, 0)
  tools.audit({
    recordType: 'WorkOrder',
    recordId: id,
    companyId: site.companyId,
    siteId: site.id,
    after: {
      number: number.formatted,
      status: 'DRAFT',
      kind, // B-W2b-368
      ...(sample ? { sampleRoundId: sample.roundId } : {}),
      partyId: first.partyId, // B-PR-01: the customer of its lines, never changed
      styleId: style.id,
      styleRevisionId: revisionId,
      dueDate,
      priority,
      rush: body.rush ?? false,
      cells: rows.map((row) => ({ id: row.id, salesOrderLineId: row.salesOrderLineId, colourwayId: row.colourwayId, size: row.size, quantity: row.quantity, /* B-W2b-368 */ ...(row.measurementProfileId ? { measurementProfileId: row.measurementProfileId } : {}) })),
    },
  })
  createdEvent(tools, { workOrderId: id, number: number.formatted, partyId: first.partyId /* B-PR-09 */, companyId: site.companyId, siteId: site.id, styleId: style.id, salesOrderIds, cells: rows.length, pieces })
  if (sample) await sample.inCommand(tools, { id, number: number.formatted })
  // B-W2b-293: the planned work order it was made from becomes CONVERTED in this transaction.
  if (planned) await planned.inCommand(tools, { id, number: number.formatted, pieces })
  // B-SA-041: the WorkOrderChange it was made by becomes APPLIED in this transaction, naming it.
  if (change) await change.inCommand(tools, { id, number: number.formatted, pieces })
  return { workOrder: await workOrderView(tx, (await readWorkOrder(tx, id))!, tools.now) }
}
// ── end B-OP-011 ──

/** `workorder.created` of a new DRAFT (B-W2b-284: one emit for both creates; a sample work order without an order line names no order). */
function createdEvent(tools: CommandTools, made: { workOrderId: string; number: string; /* B-PR-09 */ partyId: string | null; companyId: string; siteId: string; styleId: string; salesOrderIds: string[]; cells: number; pieces: number }): void {
  const { companyId, ...payload } = made
  tools.emit({ type: 'workorder.created', subject: made.workOrderId, companyId, siteId: made.siteId, payload })
}

// ---- a sample work order without an order line (B-W2b-284) -------------------------------------------------------------------

/** One cell of a sample work order made without an order line: a colourway of the style, a size of its range, its pieces. */
export interface SampleCellInput {
  readonly colourwayId: string
  readonly size: string
  readonly quantity: number
  /** B-W2b-365: the options of the configuration sampled (checked by modules/sales/samples); left out: none. */
  readonly optionValueIds?: readonly string[] | undefined
}

export interface SampleWithoutLineInput {
  readonly siteId?: string | undefined
  readonly dueDate?: BusinessDate | undefined
  readonly priority?: number | undefined
  readonly note?: string | null | undefined
  readonly cells: readonly SampleCellInput[]
}

/**
 * B-W2b-284 (MES-018 with W2b-5 wave 34's nullable cell): the SAMPLE work order of an internal or uncharged proto, fit or
 * salesman round, made by modules/sales/samples (which decides whether the round may have one) from the round's own cells:
 * its cells name no sales order line and no party (both null, the database's "neither, only on a SAMPLE work order"). The
 * rest is W1's: a DRAFT at an active plant of the round's company (the one asked, else the company's only plant) where the
 * caller makes work orders, numbered from the WORK_ORDER series, the round's pinned revision (not OBSOLETE), each colourway and
 * size once with 1 to 100000 pieces; then W1's release, floor and pay. No order caps it: it ships on no order's shipment.
 */
export async function createSampleWorkOrder(
  caller: CommandCaller,
  body: SampleWithoutLineInput,
  idempotencyKey: string | undefined,
  sample: SampleWorkOrder & { readonly styleId: string; readonly companyId: string; /** B-PR-01: the round's customer (null: a round for no customer). */ readonly partyId: string | null },
): Promise<{ workOrder: WorkOrderView }> {
  const context = officeContextOf(caller)
  const plan = await caller.withClient(async (client) => {
    const style = await client.style.findUniqueOrThrow({ where: { id: sample.styleId }, select: STYLE_COLUMNS })
    let siteId = body.siteId ?? null
    if (!siteId) {
      const plants = await client.site.findMany({ where: { companyId: sample.companyId, kind: 'PLANT', status: 'ACTIVE' }, select: { id: true } })
      if (plants.length === 1) siteId = plants[0]!.id
    }
    if (!siteId) throw new ValidationError('Name the site that makes it.', [{ path: 'body/siteId', ...inWords('Required: the company has several plants.', 'Obbligatorio: l’azienda ha più di uno stabilimento.') }], 'Indica lo stabilimento che lo fa.')
    const site = isUuid(siteId) ? await client.site.findUnique({ where: { id: siteId }, select: SITE_COLUMNS }) : null
    if (!site || site.companyId !== sample.companyId || site.kind !== 'PLANT' || site.status !== 'ACTIVE') {
      throw new ValidationError("Not an active plant of the round's company.", [{ path: 'body/siteId', ...inWords("Expected an active plant (site kind PLANT) of the sample round's company.", 'Serve uno stabilimento di produzione attivo dell’azienda del giro di campionatura.') }], 'Non è uno stabilimento di produzione attivo dell’azienda del giro di campionatura.')
    }
    // B-PR-03: a round for no customer makes a work order of no customer: only with every customer.
    assertMay(context, WORKORDERS_MANAGE, { companyId: site.companyId, siteId: site.id, partyId: sample.partyId }, 'Sample round')
    const revision = await revisionOf(client, style.id, sample.revisionId, 'body/styleRevisionId')
    const colourways = new Set((await client.colourway.findMany({ where: { styleId: style.id }, select: { id: true } })).map((row) => row.id))
    return { style, site, revisionId: revision.id, colourways }
  })
  const { style, site, revisionId, colourways } = plan
  const problems: Issue[] = []
  const seen = new Set<string>()
  body.cells.forEach((cell, index) => {
    const at = `body/cells/${index}`
    if (!colourways.has(cell.colourwayId)) problems.push({ path: `${at}/colourwayId`, ...inWords(`Not a colourway of style ${style.code}.`, `Non è una variante del modello ${style.code}.`) })
    if (!style.sizes.includes(cell.size)) problems.push({ path: `${at}/size`, ...inWords(`Size ${sizeShown(cell.size)} is not in the style's size range.`, `La taglia ${sizeShown(cell.size)} non è nella gamma taglie del modello.`) })
    if (!Number.isSafeInteger(cell.quantity) || cell.quantity < 1 || cell.quantity > MAX_CELL_PIECES) problems.push({ path: `${at}/quantity`, ...inWords(`Expected whole pieces from 1 to ${MAX_CELL_PIECES}.`, `Pezzi interi, da 1 a ${MAX_CELL_PIECES}.`) })
    const key = `${cell.colourwayId}\u0000${cell.size}`
    if (seen.has(key)) problems.push({ path: at, ...inWords(`Size ${sizeShown(cell.size)} of this colourway is named twice: one cell per colourway and size.`, `La taglia ${sizeShown(cell.size)} di questa variante è indicata due volte: una cella per variante e taglia.`) })
    seen.add(key)
  })
  if (body.cells.length === 0 || body.cells.length > MAX_CELLS) problems.push({ path: 'body/cells', ...inWords(`Name 1 to ${MAX_CELLS} cells.`, `Indica da 1 a ${MAX_CELLS} celle.`) })
  if (problems.length > 0) throw new ValidationError(problems.length === 1 ? problems[0]!.message : 'These cells cannot be made on one work order.', problems, problems.length === 1 ? undefined : 'Queste celle non si possono fare con un solo ordine di lavoro.')

  const spec: CommandSpec = { name: 'workorders.createSample', idempotencyKey, input: { ...body, sampleRoundId: sample.roundId, withoutOrderLine: true }, record: { type: 'SampleRound', id: sample.roundId, expectedVersion: sample.version } }
  const { result } = await command(caller, spec, async (tools) => {
    const { tx } = tools
    if (!(await hasSeries(tx, site.companyId, 'WORK_ORDER'))) {
      throw new InvalidStateError('The company has no active work order number series: an admin sets one up under Numbering (kind WORK_ORDER).', 'L’azienda non ha una serie attiva di numeri per gli ordini di lavoro: la crea un amministratore in Numerazione.')
    }
    const id = newId()
    const number = await allocateNumber(tools, { companyId: site.companyId, kind: 'WORK_ORDER' }, { type: 'WorkOrder', id })
    const priority = body.priority ?? 0
    await tx.workOrder.create({
      data: {
        id,
        companyId: site.companyId,
        siteId: site.id,
        number: number.formatted,
        kind: 'SAMPLE',
        sampleRoundId: sample.roundId,
        partyId: sample.partyId, // B-PR-01: a customer's round's samples are that customer's
        styleId: style.id,
        styleRevisionId: revisionId,
        dueDate: body.dueDate ? asDay(body.dueDate) : null,
        priority,
        note: blankToNull(body.note),
        createdById: actorIdOf(tools),
      },
      select: { id: true },
    })
    // Neither an order line nor a party: the round's samples belong to no order (the database allows it on a SAMPLE work order only).
    const rows = body.cells.map((cell) => ({ id: newId(), siteId: site.id, workOrderId: id, styleId: style.id, colourwayId: cell.colourwayId, size: cell.size, quantity: cell.quantity, salesOrderLineId: null, partyId: null, /* B-W2b-365 */ optionValueIds: [...(cell.optionValueIds ?? [])], createdById: actorIdOf(tools) }))
    await tx.workOrderSize.createMany({ data: rows })
    const pieces = rows.reduce((sum, row) => sum + row.quantity, 0)
    tools.audit({
      recordType: 'WorkOrder',
      recordId: id,
      companyId: site.companyId,
      siteId: site.id,
      after: {
        number: number.formatted,
        status: 'DRAFT',
        kind: 'SAMPLE',
        sampleRoundId: sample.roundId,
        withoutOrderLine: true,
        styleId: style.id,
        styleRevisionId: revisionId,
        dueDate: body.dueDate ?? null,
        priority,
        cells: rows.map((row) => ({ id: row.id, salesOrderLineId: null, colourwayId: row.colourwayId, size: row.size, quantity: row.quantity, /* B-W2b-365 */ optionValueIds: row.optionValueIds })),
      },
    })
    createdEvent(tools, { workOrderId: id, number: number.formatted, partyId: sample.partyId /* B-PR-09 */, companyId: site.companyId, siteId: site.id, styleId: style.id, salesOrderIds: [], cells: rows.length, pieces })
    await sample.inCommand(tools, { id, number: number.formatted })
    return { workOrder: await workOrderView(tx, (await readWorkOrder(tx, id))!, tools.now) }
  })
  return result
}

export const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

// ---- a draft's cells ------------------------------------------------------------------------------------------------------

/** A command on the work order: its version guards it and its bump locks the row. */
export async function onWorkOrder<Result>(
  caller: CommandCaller,
  workOrder: Header,
  spec: { name: `workorders.${string}`; idempotencyKey: string | undefined; input: unknown; version: number | undefined },
  work: (tools: CommandTools) => Promise<Result>,
): Promise<Result> {
  const { result } = await command(caller, { name: spec.name, idempotencyKey: spec.idempotencyKey, input: spec.input, record: { type: 'WorkOrder', id: workOrder.id, expectedVersion: spec.version } }, work)
  return result
}

export interface CellsInput {
  readonly version?: number | undefined
  readonly cells: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
}

/**
 * workorders.manage: sets cells of a DRAFT (SizeGridEditor: per cell, paste): each named line and size gets its pieces;
 * 0 removes the cell; a line not on the work order yet joins it (same style, company, site). The draft's planned
 * materials, if any, are removed (they are planned per cell: the release writes them); its stored operations stay (one
 * per routing step, whatever the cells; the planning board's bars name them, B-W2a-F3).
 */
export async function setCells(caller: CommandCaller, workOrderId: string, body: CellsInput, idempotencyKey?: string): Promise<{ workOrder: WorkOrderView }> {
  const context = officeContextOf(caller)
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_MANAGE)
  // owr-ov-bmig (BLOCKS B41, a bug): a held DRAFT's cells change too (the hold stays).
  if (workOrder.status !== 'DRAFT' && !(workOrder.status === 'ON_HOLD' && workOrder.heldFromStatus === 'DRAFT')) throw new InvalidStateError(`Work order ${workOrder.number} is ${workOrder.status}; its cells are frozen (a change is a new work order).`, `L’ordine di lavoro ${workOrder.number} è ${workOrderIs(workOrder.status)}: le sue celle non cambiano più (una modifica è un nuovo ordine di lavoro).`)
  // B-W2a-12: a repair's one garment comes from its repair order.
  if (workOrder.kind === 'REPAIR') throw new InvalidStateError(`Work order ${workOrder.number} repairs one garment of its repair order: its cell does not change (a different garment is a new repair work order).`, `L’ordine di lavoro ${workOrder.number} ripara un solo capo: la sua cella non cambia (per un altro capo serve un nuovo ordine di lavoro di riparazione).`)
  // B-W2b-284: a sample work order made without an order line makes its round's own cells; they are not set from order lines.
  if (workOrder.kind === 'SAMPLE' && (await caller.withClient((db) => db.workOrderSize.count({ where: { workOrderId: workOrder.id, salesOrderLineId: null } }))) > 0) {
    throw new InvalidStateError(`Work order ${workOrder.number} makes the samples of its sample round for no order line: its cells are the round's. Change the round's cells, cancel this work order and make a new one from the round.`, `L’ordine di lavoro ${workOrder.number} fa i campioni del suo giro di campionatura, senza una riga d’ordine: le sue celle sono quelle del giro. Cambia le celle del giro, annulla questo ordine di lavoro e fanne uno nuovo dal giro.`)
  }
  const lineIds = [...new Set(body.cells.map((cell) => cell.salesOrderLineId))]
  // B-W2b-368 (XF1:01): a unit's draft keeps its one cell; a size run takes no unit.
  assertUnitCells(workOrder, await linesFor(caller, lineIds), body.cells)
  const requests = body.cells.map((cell, index) => ({ ...cell, index }))
  const duplicates = duplicateRequests(requests, 'body/cells')
  if (duplicates.length > 0) throw new ValidationError('A cell is named twice.', duplicates, 'Una cella è indicata due volte.')

  return onWorkOrder(caller, workOrder, { name: 'workorders.setCells', idempotencyKey, input: { workOrderId, ...body }, version: body.version }, (tools) => setCellsInCommand(tools, context, workOrder.id, body.cells))
}

// ── B-SA-041 (sales page plan; 13-backend B4b): the draft's cells set inside a command that is already open — setCells' own
// command (the work order's version guards it), and a WorkOrderChange applied on a DRAFT (modules/production/work-order-changes
// apply.ts, its own command on the change, the work order's row locked first). The caller checked workorders.manage over it.
/** Sets cells of a DRAFT in an open command (see setCells): every rule of setCells, read in this transaction. B-OP-012: `right` (DraftRight). */
export async function setCellsInCommand(tools: CommandTools, context: ReturnType<typeof officeContextOf>, workOrderId: string, requested: CellsInput['cells'], right: DraftRight = 'WORK_ORDER'): Promise<{ workOrder: WorkOrderView }> {
  const workOrder = await readWorkOrder(tools.tx, workOrderId)
  if (!workOrder) throw new NotFoundError('Work order not found.')
  // owr-ov-bmig (BLOCKS B41, a bug): a held DRAFT's cells change too (the hold stays).
  if (workOrder.status !== 'DRAFT' && !(workOrder.status === 'ON_HOLD' && workOrder.heldFromStatus === 'DRAFT')) throw new InvalidStateError(`Work order ${workOrder.number} is ${workOrder.status}; its cells are frozen (a change is a new work order).`, `L’ordine di lavoro ${workOrder.number} è ${workOrderIs(workOrder.status)}: le sue celle non cambiano più (una modifica è un nuovo ordine di lavoro).`)
  if (workOrder.kind === 'REPAIR') throw new InvalidStateError(`Work order ${workOrder.number} repairs one garment of its repair order: its cell does not change (a different garment is a new repair work order).`, `L’ordine di lavoro ${workOrder.number} ripara un solo capo: la sua cella non cambia (per un altro capo serve un nuovo ordine di lavoro di riparazione).`)
  if (workOrder.kind === 'SAMPLE' && (await tools.tx.workOrderSize.count({ where: { workOrderId: workOrder.id, salesOrderLineId: null } })) > 0) {
    throw new InvalidStateError(`Work order ${workOrder.number} makes the samples of its sample round for no order line: its cells are the round's. Change the round's cells, cancel this work order and make a new one from the round.`, `L’ordine di lavoro ${workOrder.number} fa i campioni del suo giro di campionatura, senza una riga d’ordine: le sue celle sono quelle del giro. Cambia le celle del giro, annulla questo ordine di lavoro e fanne uno nuovo dal giro.`)
  }
  const lineIds = [...new Set(requested.map((cell) => cell.salesOrderLineId))]
  const visible = reachedLines(context, await readOrderLines(tools.tx, lineIds), lineIds, right)
  assertUnitCells(workOrder, visible, requested)
  const requests = requested.map((cell, index) => ({ ...cell, index }))
  const duplicates = duplicateRequests(requests, 'body/cells')
  if (duplicates.length > 0) throw new ValidationError('A cell is named twice.', duplicates, 'Una cella è indicata due volte.')
  const { tx } = tools
  const current = await lockedDraft(tx, workOrder.id, 'its cells change')
  const style = await tx.style.findUniqueOrThrow({ where: { id: current.styleId }, select: STYLE_COLUMNS })
  await lockOrderLines(tx, context.tenantId, lineIds)
  const lines = await readOrderLines(tx, lineIds, current.id)
  const held = await tx.workOrderSize.findMany({ where: { workOrderId: current.id }, select: { id: true, salesOrderLineId: true, colourwayId: true, size: true, quantity: true } })
  // B-PR-01: a line of another customer than the work order's is refused in words (B-PR-02's lineProblems). A work order of
  // no customer (a mixed one made before the rule, a SAMPLE of a round for no customer) is left to the database's guard,
  // which lets its cells leave (lowered, removed) and refuses any other change.
  const target: CellTarget = { companyId: current.companyId, siteId: current.siteId, styleId: current.styleId, styleSizes: style.sizes, styleRevisionId: current.styleRevisionId, ...(current.partyId !== null ? { partyId: current.partyId } : {}) }
  const withColour = requests.map((request) => ({ ...request, colourwayId: lines.get(request.salesOrderLineId)!.colourwayId }))
  // B-W2b-275: a held SAMPLE cell may name no order line; it is never the cell a request names.
  const sameCell = (cell: { salesOrderLineId: string | null; size: string }, request: { salesOrderLineId: string; size: string }) => cell.salesOrderLineId === request.salesOrderLineId && cell.size === request.size
  const others = held.filter((cell) => !requests.some((request) => sameCell(cell, request)))
  const clashes = clashProblems(withColour, others, 'body/cells')
  if (clashes.length > 0) throw new ValidationError(clashes[0]!.message, clashes)
  assertCells(requests, lines, target, 'body/cells')

  const cleared = { operations: 0, materials: await clearDraftMaterials(tx, current.id) }
  const changes: { cellId: string; before: number; after: number; size: string; salesOrderLineId: string }[] = []
  for (const request of requests) {
    const line = lines.get(request.salesOrderLineId)!
    const cell = held.find((entry) => sameCell(entry, request))
    if (cell && request.quantity === 0) {
      await tx.workOrderSize.delete({ where: { id: cell.id }, select: { id: true } })
      changes.push({ cellId: cell.id, before: cell.quantity, after: 0, size: cell.size, salesOrderLineId: request.salesOrderLineId })
    } else if (cell && request.quantity !== cell.quantity) {
      await tx.workOrderSize.update({ where: { id: cell.id }, data: { quantity: request.quantity, version: { increment: 1 } }, select: { id: true } })
      changes.push({ cellId: cell.id, before: cell.quantity, after: request.quantity, size: cell.size, salesOrderLineId: request.salesOrderLineId })
    } else if (!cell && request.quantity > 0) {
      const cellId = newId()
      await tx.workOrderSize.create({
        data: { id: cellId, siteId: current.siteId, workOrderId: current.id, styleId: current.styleId, colourwayId: line.colourwayId, size: request.size, quantity: request.quantity, salesOrderLineId: line.id, partyId: line.partyId, /* B-W2b-340 */ optionValueIds: (await optionValueIdsOf(tx, [line.id])).get(line.id) ?? [], createdById: actorIdOf(tools) },
        select: { id: true },
      })
      changes.push({ cellId, before: 0, after: request.quantity, size: request.size, salesOrderLineId: line.id })
    }
  }
  for (const change of changes) {
    tools.audit({
      action: 'workorders.setCell',
      recordType: 'WorkOrderSize',
      recordId: change.cellId,
      companyId: current.companyId,
      siteId: current.siteId,
      before: change.before === 0 ? undefined : { quantity: change.before, size: change.size, salesOrderLineId: change.salesOrderLineId },
      after: change.after === 0 ? undefined : { quantity: change.after, size: change.size, salesOrderLineId: change.salesOrderLineId },
    })
  }
  const cells = await tx.workOrderSize.findMany({ where: { workOrderId: current.id }, select: { quantity: true } })
  tools.audit({ recordType: 'WorkOrder', recordId: current.id, companyId: current.companyId, siteId: current.siteId, after: { cells: changes, draftSpecCleared: cleared } })
  changedEvent(tools, current, ['cells'], cells)
  return { workOrder: await workOrderView(tx, (await readWorkOrder(tx, current.id))!, tools.now) }
}
// ── end B-SA-041 ──

/** Inside the command: the work order is still a DRAFT (else 409 saying what it is). */
async function lockedDraft(tx: CommandTx, workOrderId: string, doing: string): Promise<Header> {
  const row = await readWorkOrder(tx, workOrderId)
  if (!row) throw new InvalidStateError('The work order is gone.', 'L’ordine di lavoro non c’è più.')
  // owr-ov-bmig (BLOCKS B41, a bug): a DRAFT held (by a customer's pause, a quality hold…) keeps its cells changeable; the hold stays.
  if (row.status !== 'DRAFT' && !(row.status === 'ON_HOLD' && row.heldFromStatus === 'DRAFT')) throw new InvalidStateError(`Work order ${row.number} is ${row.status}; ${doing} only while it is a DRAFT.`, `L’ordine di lavoro ${row.number} è ${workOrderIs(row.status)}: questo si può fare solo mentre è in bozza.`)
  return row
}

// ---- details and revision ------------------------------------------------------------------------------------------------

export interface UpdateInput {
  readonly version?: number | undefined
  readonly dueDate?: BusinessDate | null | undefined
  readonly priority?: number | undefined
  /** B-W2b-51 (MES-009): the rush flag. */
  readonly rush?: boolean | undefined
  readonly note?: string | null | undefined
  readonly styleRevisionId?: string | undefined
}

/**
 * workorders.manage: the due date, priority and rush flag (until CLOSED or CANCELLED), the note (always), and the revision while
 * a DRAFT (a revision of its style, not OBSOLETE, the one its lines fix if they fix one; its stored draft spec, if any,
 * is removed first: the release writes it from the revision — refused while the planning board books one of its
 * operations, B-W2a-F3).
 */
export async function updateWorkOrder(caller: CommandCaller, workOrderId: string, body: UpdateInput, idempotencyKey?: string): Promise<{ workOrder: WorkOrderView }> {
  const workOrder = await officeWorkOrder(caller, workOrderId, WORKORDERS_MANAGE)
  return onWorkOrder(caller, workOrder, { name: 'workorders.update', idempotencyKey, input: { workOrderId, ...body }, version: body.version }, async (tools) => {
    const { tx } = tools
    const current = (await readWorkOrder(tx, workOrder.id))!
    const final = current.status === 'CLOSED' || current.status === 'CANCELLED'
    if (final && (body.dueDate !== undefined || body.priority !== undefined || body.rush !== undefined)) throw new InvalidStateError(`Work order ${current.number} is ${current.status}; only its note changes.`, `L’ordine di lavoro ${current.number} è ${workOrderIs(current.status)}: cambia solo la sua nota.`)
    const changes: ('revision' | 'details')[] = []
    const data: Prisma.WorkOrderUncheckedUpdateInput = {}
    let cleared: { operations: number; materials: number } | null = null
    if (body.styleRevisionId !== undefined && body.styleRevisionId !== current.styleRevisionId) {
      if (current.status !== 'DRAFT') throw new InvalidStateError(`Work order ${current.number} is ${current.status}; its version is frozen (a different specification is a new work order).`, `L’ordine di lavoro ${current.number} è ${workOrderIs(current.status)}: la sua versione non cambia più (un’altra specifica è un nuovo ordine di lavoro).`)
      // B-W2a-12: a repair's steps were chosen from its revision's routing.
      if (current.kind === 'REPAIR') throw new InvalidStateError(`Work order ${current.number} is a repair whose steps were chosen from its version's routing: cancel it and make a new repair work order for another version.`, `L’ordine di lavoro ${current.number} è una riparazione con le fasi scelte dal ciclo della sua versione: per un’altra versione annullalo e fanne uno nuovo.`)
      // B-W2b-246 (MES-018): a sample work order makes its round's pinned revision (the database holds the same rule).
      if (current.kind === 'SAMPLE') throw new InvalidStateError(`Work order ${current.number} makes the samples of its sample round, from the round's pinned version: change the round's version (while it is requested) and make a new sample work order.`, `L’ordine di lavoro ${current.number} fa i campioni del suo giro di campionatura, con la versione fissata dal giro: cambia la versione del giro (mentre è ancora richiesto) e fai un nuovo ordine di lavoro di campioni.`)
      const revision = await revisionOf(tx, current.styleId, body.styleRevisionId, 'body/styleRevisionId')
      const cellLines = await tx.workOrderSize.findMany({ where: { workOrderId: current.id }, select: { salesOrderLineId: true } })
      const fixed = await tx.salesOrderLine.findMany({ where: { id: { in: [...new Set(cellLines.flatMap((cell) => (cell.salesOrderLineId === null ? [] : [cell.salesOrderLineId])))] }, styleRevisionId: { not: null } }, select: { seq: true, styleRevisionId: true } })
      const other = fixed.find((line) => line.styleRevisionId !== revision.id)
      if (other) throw new ValidationError('An order line of this work order is ordered to another version.', [{ path: 'body/styleRevisionId', ...inWords(`Line ${other.seq} fixes another version of the style.`, `La riga ${other.seq} fissa un’altra versione del modello.`) }], 'Una riga d’ordine di questo ordine di lavoro è ordinata con un’altra versione.')
      const operations = await removeDraftOperations(tx, current, {
        doing: 'Changing the version',
        then: 'change the version',
        published: 'keep this version, or cancel the work order and make a new one on the other version',
      })
      cleared = { operations, materials: await clearDraftMaterials(tx, current.id) }
      data.styleRevisionId = revision.id
      changes.push('revision')
    }
    if (body.dueDate !== undefined) data.dueDate = body.dueDate === null ? null : asDay(body.dueDate)
    if (body.priority !== undefined) data.priority = body.priority
    if (body.rush !== undefined) data.rush = body.rush
    if (body.note !== undefined) data.note = blankToNull(body.note)
    if (body.dueDate !== undefined || body.priority !== undefined || body.rush !== undefined || body.note !== undefined) changes.push('details')
    if (changes.length === 0) throw new ValidationError('Nothing to change.', [{ path: 'body', ...inWords('Send a due date, priority, rush flag, note or version.', 'Manda una data di consegna, una priorità, l’urgenza, una nota o una versione.') }], 'Non cambia nulla.')
    await tx.workOrder.update({ where: { id: current.id }, data, select: { id: true } })
    const before = { styleRevisionId: current.styleRevisionId, dueDate: dayOrNull(current.dueDate), priority: current.priority, rush: current.rush, note: current.note }
    const after = (await readWorkOrder(tx, current.id))!
    tools.audit({
      recordType: 'WorkOrder',
      recordId: current.id,
      companyId: current.companyId,
      siteId: current.siteId,
      before,
      after: { styleRevisionId: after.styleRevisionId, dueDate: dayOrNull(after.dueDate), priority: after.priority, rush: after.rush, note: after.note, ...(cleared ? { draftSpecCleared: cleared } : {}) },
    })
    const cells = await tx.workOrderSize.findMany({ where: { workOrderId: current.id }, select: { quantity: true } })
    changedEvent(tools, current, changes, cells)
    // B-W2b-51 (MES-009): the dispatch lists and the tablets of its site reorder (rush first).
    if (after.priority !== current.priority || after.rush !== current.rush) priorityEvent(tools, current, after)
    return { workOrder: await workOrderView(tx, after, tools.now) }
  })
}

