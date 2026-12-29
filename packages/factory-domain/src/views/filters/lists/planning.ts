import type { REQUIREMENT_ACTIONS } from '../../../planning/explode'
import { ACTION_RECORD_TYPES, DECISIONS, MRP_ACTIONS } from '../../../planning/actions/messages'
import { DEMAND_KINDS } from '../../../planning/demand/rules'
import { EXCEPTION_KINDS } from '../../../planning/exceptions/detect'
import { FEASIBILITY } from '../../../planning/leather/feasibility'
import { PROTECTOR_STATES } from '../../../planning/leather/protectors'
import { GATE_KINDS, MILESTONE_STATES } from '../../../planning/milestones/rules'
import { RISK_STATES } from '../../../planning/promise-keep/risk'
import { PLANNED_ORDER_KINDS } from '../../../planning/planned-orders/rules'
import { PRODUCTION_STRATEGIES, STRATEGY_ITEM_KINDS } from '../../../planning/strategy/rules'
import { DEADLINE, DEADLINE_ALWAYS, listFilters, PAST, type RowValues } from '../spec'

/**
 * N33 — the filter bars of planning. Every page of planning has one site picker, so no list has a site field. A list that is read
 * whole keeps its row values here too (`…_VALUES`): the screen, the read and the Export file run the same test.
 */

/** The two actions of a plan line (its own list, so that the screen does not load the planning engine for two words). */
export const PLAN_ACTIONS = ['BUY', 'MAKE'] as const satisfies readonly (typeof REQUIREMENT_ACTIONS)[number][]

/** A plan line's decision as a person sees it. DRAFT: ordered, and the purchase order is still a draft (such a line is ORDERED too). */
export const PLAN_DECISIONS = ['OPEN', 'DRAFT', 'ORDERED', 'IGNORED'] as const

/**
 * What to buy & make: the lines of the site's plan. `order`: a customer order behind the line. `neededBy` / `orderBy` late: the day is
 * past and the line is still open (nothing ordered, not set aside). A line to make has no order-by day.
 */
export const MRP_FILTERS = listFilters({
  list: 'planning.mrp',
  fields: [
    { key: 'supplier', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'action', kind: 'choice', values: PLAN_ACTIONS },
    { key: 'decision', kind: 'choice', values: PLAN_DECISIONS },
    { key: 'order', kind: 'choice' },
    { key: 'neededBy', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'orderBy', kind: 'day', words: DEADLINE },
  ],
})

interface PlanLineFacts {
  readonly item: { readonly id: string }
  readonly supplier: { readonly id: string } | null
  readonly action: string
  readonly decision: string
  readonly purchaseOrder: { readonly status: string } | null
  readonly orders: readonly { readonly id: string }[]
  readonly needDate: string
  readonly orderBy: { readonly date: string } | null
}
export const MRP_VALUES: RowValues<typeof MRP_FILTERS, PlanLineFacts> = {
  supplier: (line) => line.supplier?.id,
  material: (line) => line.item.id,
  action: (line) => line.action,
  decision: (line) => [line.decision, line.decision === 'ORDERED' && line.purchaseOrder?.status === 'DRAFT' ? 'DRAFT' : null],
  order: (line) => line.orders.map((order) => order.id),
  neededBy: (line) => ({ day: line.needDate, open: line.decision === 'OPEN' }),
  orderBy: (line) => ({ day: line.orderBy?.date, open: line.decision === 'OPEN' }),
}

export const SHORTAGE_WORDS = ['NOT_ENOUGH', 'DELAYED'] as const

/** Short on open work orders (the same page, its own list): one row per work order and material short now. */
export const MRP_SHORT_FILTERS = listFilters({
  list: 'planning.mrp.2',
  fields: [
    { key: 'material', kind: 'choice' },
    { key: 'workOrder', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'state', kind: 'choice', values: SHORTAGE_WORDS },
    { key: 'neededBy', kind: 'day', words: DEADLINE_ALWAYS },
  ],
})

interface ShortageFacts {
  readonly workOrder: { readonly id: string; readonly style: { readonly id: string } }
  readonly material: { readonly itemId: string }
  readonly word: string
  readonly neededBy: string
}
export const MRP_SHORT_VALUES: RowValues<typeof MRP_SHORT_FILTERS, ShortageFacts> = {
  material: (row) => row.material.itemId,
  workOrder: (row) => row.workOrder.id,
  product: (row) => row.workOrder.style.id,
  state: (row) => row.word,
  neededBy: (row) => row.neededBy,
}

/** A planned order as its State column says it. PROPOSED: neither of the other two; a row may be firm and protected at once. */
export const PLANNED_STATES = ['PROPOSED', 'FIRM', 'PROTECTED'] as const

/**
 * To make (the same page, its own list): the planned work and subcontract orders not made real yet. `order`, `customer`: of the order
 * lines behind it (one for stock has none). `lane`: the line or the workshop. Every row still waits, so `late` is every day before
 * today: it should have started, it should be ready. `materialLate`: a material of its order lines cannot be there in time (the
 * calculated delays, worked out now).
 */
export const MRP_MAKE_FILTERS = listFilters({
  list: 'planning.mrp.3',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: PLANNED_ORDER_KINDS },
    { key: 'lane', kind: 'choice' },
    { key: 'state', kind: 'choice', values: PLANNED_STATES },
    { key: 'start', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'due', kind: 'day', words: DEADLINE_ALWAYS },
    { key: 'materialLate', kind: 'choice', values: ['yes', 'no'] },
  ],
})

export interface PlannedFacts {
  readonly kind: string
  /** Not made real yet. */
  readonly open: boolean
  readonly styleId: string
  readonly orderIds: readonly string[]
  readonly customerIds: readonly string[]
  readonly laneId: string | null
  readonly firm: boolean
  readonly protectedFields: readonly string[]
  readonly startDate: string
  readonly dueDate: string
  /** Null: not worked out (nothing asks for it). */
  readonly materialLate: boolean | null
}
export const MRP_MAKE_VALUES: RowValues<typeof MRP_MAKE_FILTERS, PlannedFacts> = {
  customer: (row) => row.customerIds,
  order: (row) => row.orderIds,
  product: (row) => row.styleId,
  kind: (row) => row.kind,
  lane: (row) => row.laneId,
  state: (row) => (row.firm || row.protectedFields.length > 0 ? [row.firm ? 'FIRM' : null, row.protectedFields.length > 0 ? 'PROTECTED' : null] : 'PROPOSED'),
  start: (row) => ({ day: row.startDate, open: row.open }),
  due: (row) => ({ day: row.dueDate, open: row.open }),
  materialLate: (row) => (row.materialLate === null ? null : row.materialLate ? 'yes' : 'no'),
}

/**
 * The action messages (the same page, its own list). The list opens with the open ones and has its own switch Open / All, so `status`
 * holds only what the switch cannot say. `material`: the material and its colour as the message names them (a message about a work
 * order or a planned order names none).
 */
export const MRP_MESSAGE_FILTERS = listFilters({
  list: 'planning.mrp.4',
  fields: [
    { key: 'action', kind: 'choice', values: MRP_ACTIONS },
    { key: 'recordType', kind: 'choice', values: ACTION_RECORD_TYPES },
    { key: 'material', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: DECISIONS },
  ],
})

export interface MessageFacts {
  readonly action: string
  readonly recordType: string
  readonly material: string | null
  readonly status: string
}
export const MRP_MESSAGE_VALUES: RowValues<typeof MRP_MESSAGE_FILTERS, MessageFacts> = {
  action: (row) => row.action,
  recordType: (row) => row.recordType,
  material: (row) => row.material,
  status: (row) => row.status,
}

/** SNOOZED: open (new or acknowledged) and set aside until a later time or the next run, now. */
export const EXCEPTION_STATES = ['NEW', 'ACKNOWLEDGED', 'SNOOZED', 'RESOLVED'] as const

/**
 * Exceptions: what the plan could not solve. `raised`: the day a run found it first (its Age). `owner`: the office person it is for.
 * `order`: a customer order that needs the material, or whose line is past its day; a lane over its capacity has none.
 */
export const EXCEPTION_FILTERS = listFilters({
  list: 'planning.exceptions',
  fields: [
    { key: 'kind', kind: 'choice', values: EXCEPTION_KINDS },
    { key: 'status', kind: 'choice', values: EXCEPTION_STATES },
    { key: 'owner', kind: 'choice' },
    { key: 'raised', kind: 'day', words: PAST },
    { key: 'order', kind: 'choice' },
    { key: 'material', kind: 'choice' },
  ],
})

/** The status of what makes a demand row: its order, quote, sample round, rework, recut or return. */
export const DEMAND_STATUSES = ['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SENT', 'REQUESTED', 'IN_MAKING', 'OPEN', 'IN_PROGRESS', 'AUTHORISED', 'RECEIVED', 'INSPECTED'] as const

/**
 * Demand & forecast: every piece somebody waits for at the site. One bar over the whole page: the tiles, the weeks, the rows and what
 * makes a number. `size`: none on a made-to-measure unit. Every row still waits, so `late` is every day before today.
 */
export const DEMAND_FILTERS = listFilters({
  list: 'planning.demand.2',
  fields: [
    { key: 'source', kind: 'choice', values: DEMAND_KINDS },
    { key: 'customer', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'size', kind: 'choice', codes: true },
    { key: 'status', kind: 'choice', values: DEMAND_STATUSES },
    { key: 'date', kind: 'day', words: DEADLINE },
  ],
})

interface DemandFacts {
  readonly kind: string
  readonly partyId: string | null
  readonly styleId: string
  readonly size: string | null
  readonly status: string
  readonly date: string | null
}
export const DEMAND_VALUES: RowValues<typeof DEMAND_FILTERS, DemandFacts> = {
  source: (row) => row.kind,
  customer: (row) => row.partyId,
  product: (row) => row.styleId,
  size: (row) => row.size,
  status: (row) => row.status,
  date: (row) => row.date,
}

/** Production strategy per item. `strategy`: how the item is met today (make to order includes the items never set). `set`: by a person, or the default. */
export const STRATEGY_FILTERS = listFilters({
  list: 'planning.mps',
  fields: [
    { key: 'kind', kind: 'choice', values: STRATEGY_ITEM_KINDS },
    { key: 'strategy', kind: 'choice', values: PRODUCTION_STRATEGIES },
    { key: 'set', kind: 'choice', values: ['set', 'default'] },
  ],
})

/** The certificate cover of a line through its promised day (the worst of its open sizes). */
export const CERTIFICATE_COVERS = ['OK', 'EXPIRING', 'MISSING', 'NOT_NEEDED'] as const

/**
 * Promise dates: the open order lines. Risk, the promises and the certificate are worked out per line by the read (`PROMISE_VALUES`);
 * the customer, the order and the product are asked of the database. `late`: the day is past and garments of the line are still open.
 */
export const PROMISE_FILTERS = listFilters({
  list: 'planning.promise',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'risk', kind: 'choice', values: RISK_STATES },
    { key: 'first', kind: 'day', words: DEADLINE },
    { key: 'current', kind: 'day', words: DEADLINE },
    { key: 'certificate', kind: 'choice', values: CERTIFICATE_COVERS },
  ],
})

interface PromiseFacts {
  readonly customer: { readonly id: string }
  readonly order: { readonly id: string }
  readonly style: { readonly id: string }
  /** null: nothing of the line is open any more. */
  readonly risk: string | null
  readonly first: string | null
  readonly current: string | null
  readonly certificate: { readonly state: string } | null
}
export const PROMISE_VALUES: RowValues<typeof PROMISE_FILTERS, PromiseFacts> = {
  customer: (line) => line.customer.id,
  order: (line) => line.order.id,
  product: (line) => line.style.id,
  risk: (line) => line.risk,
  first: (line) => ({ day: line.first, open: line.risk !== null }),
  current: (line) => ({ day: line.current, open: line.risk !== null }),
  certificate: (line) => line.certificate?.state,
}

/** What a milestone is: a gate by its kind, production start, ship. */
export const MILESTONE_WORDS = [...GATE_KINDS, 'START', 'SHIP'] as const

/**
 * Time & action: the milestones of the open orders (`MILESTONE_VALUES`: the calendar, the list and the rows per order ask the same; an
 * order shows while one of its milestones passes). The owner is the gate's planner (production start and ship have none). `late`: the
 * target is past and the milestone is still waiting or to come (one started before its gate is settled).
 */
export const MILESTONE_FILTERS = listFilters({
  list: 'planning.milestones',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'milestone', kind: 'choice', values: MILESTONE_WORDS },
    { key: 'owner', kind: 'choice' },
    { key: 'state', kind: 'choice', values: MILESTONE_STATES },
    { key: 'target', kind: 'day', words: DEADLINE },
  ],
})

export interface MilestoneFacts {
  readonly order: { readonly id: string; readonly companyId: string; readonly customer: { readonly id: string } }
  readonly kind: string
  readonly gateKind: string | null
  readonly owner: { readonly id: string } | null
  readonly state: string
  readonly target: string | null
}
export const MILESTONE_VALUES: RowValues<typeof MILESTONE_FILTERS, MilestoneFacts> = {
  customer: (row) => row.order.customer.id,
  order: (row) => row.order.id,
  milestone: (row) => row.gateKind ?? row.kind,
  owner: (row) => row.owner?.id,
  state: (row) => row.state,
  target: (row) => ({ day: row.target, open: row.state === 'WAITING' || row.state === 'TO_COME' }),
}

/**
 * Leather & cut plan: three lists, each with its own bar (`f`, `f2`, `f3`), each read whole. `material`: the leather, the protector,
 * the leathers cut. A sample work order of no order line is its own order in the first two. The yield is per style: no order, no customer.
 */
export const LEATHER_FILTERS = listFilters({
  list: 'planning.leather',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'feasibility', kind: 'choice', values: FEASIBILITY },
  ],
})
export const PROTECTOR_FILTERS = listFilters({
  list: 'planning.leather.2',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'material', kind: 'choice' },
    { key: 'state', kind: 'choice', values: PROTECTOR_STATES },
  ],
})
export const YIELD_FILTERS = listFilters({
  list: 'planning.leather.3',
  fields: [
    { key: 'product', kind: 'choice' },
    { key: 'material', kind: 'choice' },
  ],
})

interface Named {
  readonly id: string
}
/** What both lists of order lines say of a line. */
export interface OrderLineFacts {
  readonly customer?: Named | null | undefined
  readonly order: Named
  readonly style: Named
  readonly item: Named
}
const ORDER_LINE_VALUES = {
  customer: (row: OrderLineFacts) => row.customer?.id,
  order: (row: OrderLineFacts) => row.order.id,
  product: (row: OrderLineFacts) => row.style.id,
  material: (row: OrderLineFacts) => row.item.id,
}
export interface LeatherFacts extends OrderLineFacts {
  readonly feasibility: string
}
export const LEATHER_VALUES: RowValues<typeof LEATHER_FILTERS, LeatherFacts> = { ...ORDER_LINE_VALUES, feasibility: (row) => row.feasibility }
export const PROTECTOR_VALUES: RowValues<typeof PROTECTOR_FILTERS, OrderLineFacts & { readonly state: string }> = { ...ORDER_LINE_VALUES, state: (row) => row.state }
export const YIELD_VALUES: RowValues<typeof YIELD_FILTERS, { readonly style: Named; readonly leathers?: readonly Named[] | undefined }> = {
  product: (row) => row.style.id,
  material: (row) => row.leathers?.map((leather) => leather.id),
}

/**
 * Capacity & load: the lines and work centres of the site, and on the screen the workshops' capacity lines under them (`lane`: the id of
 * any of the three). `overloaded`: booked above its capacity in one bucket of the period shown or more, the red bars of the row; a
 * workshop with no capacity set is neither (not known is never "no").
 */
export const CAPACITY_FILTERS = listFilters({
  list: 'planning.capacity',
  fields: [
    { key: 'lane', kind: 'choice' },
    { key: 'overloaded', kind: 'choice', values: ['yes', 'no'] },
  ],
})
export interface CapacityFacts {
  readonly id: string
  /** null: its capacity is not known. */
  readonly over: boolean | null
}
export const CAPACITY_VALUES: RowValues<typeof CAPACITY_FILTERS, CapacityFacts> = {
  lane: (row) => row.id,
  overloaded: (row) => (row.over === null ? null : row.over ? 'yes' : 'no'),
}
/** What a line or work centre says to the bar. */
export const laneFacts = (lane: { readonly id: string; readonly cells: readonly { readonly overMinutes: string }[] }): CapacityFacts => ({ id: lane.id, over: lane.cells.some((cell) => Number(cell.overMinutes) > 0) })
