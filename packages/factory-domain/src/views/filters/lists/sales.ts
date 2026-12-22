import { PARTY_WORK_GROUPS } from '../../../parties/contracts'
import { PARTY_KINDS, PARTY_STATUSES } from '../../../parties/rules'
import { PARTY_TAX_MODES } from '../../../parties/tax'
import { INCOMING_KINDS, INCOMING_STATES } from '../../../sales/incoming/rules'
import { INQUIRY_SOURCES } from '../../../sales/inquiries/rules'
import { REVIEW_STATUSES } from '../../../sales/mtm/rules'
import { PRICE_LIST_KINDS, PRICE_LIST_STATES } from '../../../sales/pricelists/pricelists'
import { SALES_ORDER_PRIORITY_LEVELS } from '../../../sales/orders-depth/rules'
import { OPEN_STATUSES, SALES_ORDER_STATUSES, type SalesOrderStatus } from '../../../sales/orders/orders'
import { ORDER_WAITS_FOR } from '../../../sales/orders/waits'
import { SHEET_LINE_KINDS, SHEET_STATES } from '../../../sales/orders-sheet/rules'
import { ROW_WISHES } from '../../../sales/portal-returns/rules'
import { APPROVAL_STATUSES, QUOTE_STATUSES } from '../../../sales/quotes/quotes'
import { REPAIR_KINDS, type RepairStage } from '../../../sales/repairs/rules'
import { REQUEST_CHANNELS } from '../../../sales/repairs-depth/rules'
import { RETURN_DISPOSITIONS, RETURN_STATUSES, type ReturnStatus } from '../../../sales/returns/rules'
import { CASE_KINDS, CASE_PRIORITIES, CASE_STATUSES, COVER_STATES } from '../../../sales/service/rules'
import { DEADLINE, listFilters, PAST } from '../spec'

/**
 * N33 — the filter bars of Sales. A person here is the one who OWNS the request, the quote or the case, as its row names them: never
 * a person's hours, pay or speed (Owner rule W1).
 */

/**
 * Incoming: requests, portal orders and change requests in one list. A field one of the three does not have (a source, an owner)
 * gives no row of that kind. `prospect`: requests of people who are no customer yet.
 */
export const INCOMING_FILTERS = listFilters({
  list: 'sales.inquiries',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'kind', kind: 'choice', values: INCOMING_KINDS },
    { key: 'state', kind: 'choice', values: INCOMING_STATES },
    { key: 'source', kind: 'choice', values: INQUIRY_SOURCES },
    { key: 'owner', kind: 'choice' },
    { key: 'received', kind: 'day', words: PAST },
    { key: 'wanted', kind: 'day', words: DEADLINE },
    { key: 'prospect', kind: 'choice', values: ['true'] },
  ],
})

/** Quotes (Sales › Quotes and a customer's Quotes & incoming): the approval, the last day and the value are the CURRENT version's, as the row says them. */
export const QUOTE_FILTERS = listFilters({
  list: 'sales.quotes',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: QUOTE_STATUSES },
    { key: 'approval', kind: 'choice', values: APPROVAL_STATUSES },
    { key: 'madeBy', kind: 'choice' },
    { key: 'validUntil', kind: 'day', words: DEADLINE },
    { key: 'updated', kind: 'day', words: PAST },
    { key: 'net', kind: 'amount', needs: ['money.price'] },
  ],
})

/**
 * Customers. `taxMode`: the tax identity in force today (the Tax mode column). `work`: where the customer's orders stand, the groups of
 * the band (orders.view, as the band). `overdue`: who owes late today, as the Overdue column says it (who reads what customers owe,
 * and prices).
 */
export const CUSTOMER_FILTERS = listFilters({
  list: 'sales.customers',
  fields: [
    { key: 'status', kind: 'choice', values: PARTY_STATUSES },
    { key: 'kind', kind: 'choice', values: PARTY_KINDS },
    { key: 'country', kind: 'choice', codes: true },
    { key: 'taxMode', kind: 'choice', values: PARTY_TAX_MODES },
    { key: 'language', kind: 'choice', codes: true },
    { key: 'work', kind: 'choice', values: PARTY_WORK_GROUPS, needs: ['orders.view'] },
    { key: 'overdue', kind: 'choice', values: ['true'], needs: ['receivables.view', 'money.price'] },
  ],
})

/** Price lists. `customer`: whose list it is today. The state and the last day are the shown version's, as the row says them. */
export const PRICE_LIST_FILTERS = listFilters({
  list: 'sales.price-lists',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'state', kind: 'choice', values: PRICE_LIST_STATES },
    { key: 'kind', kind: 'choice', values: PRICE_LIST_KINDS },
    { key: 'currency', kind: 'choice', codes: true },
    { key: 'validUntil', kind: 'day', words: DEADLINE },
  ],
})

/** Made to measure › Riders: what each rider's row says (its newest measures). The next fitting is always still to come: never late. */
export const RIDER_FILTERS = listFilters({
  list: 'sales.made-to-measure',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'garment', kind: 'choice', codes: true },
    { key: 'review', kind: 'choice', values: REVIEW_STATUSES },
    { key: 'taken', kind: 'day', words: PAST },
    { key: 'nextFitting', kind: 'day', words: ['today', 'this-week', 'next-week', 'next-30-days', 'none'] },
  ],
})

/**
 * Sales orders as Made to measure › Orders and a customer's Work tab show them (the Orders sheet of Sales › Orders has its own list).
 * `brand` is the label on the garment: a brand's id, or `own` (our own collection). `promised` late: the order is not shipped yet.
 */
export const SALES_ORDER_FILTERS = listFilters({
  list: 'sales.orders',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: SALES_ORDER_STATUSES },
    { key: 'brand', kind: 'choice', codes: true },
    { key: 'product', kind: 'choice' },
    { key: 'promised', kind: 'day', words: DEADLINE },
    { key: 'ordered', kind: 'day', words: PAST },
    { key: 'site', kind: 'choice' },
    { key: 'priority', kind: 'choice', values: SALES_ORDER_PRIORITY_LEVELS },
    { key: 'net', kind: 'amount', needs: ['money.price'] },
  ],
})

/**
 * FR-11 (fix round 2026-12-21, R2 #4–#5): the stages other pages count orders by and open the Orders sheet on — by the order's FACTS
 * (SalesOrder.status: "Late and Today keep following the facts", sales/orders/step-set), so a door opens exactly the orders it counted,
 * whatever step a person set by hand. A Draft or Sent order is in none of them.
 *   deposit   Confirmed, and its deposit is open (the deposit's own request) — Today's flow strip, "Waiting for deposit"
 *   partly    Partly shipped — the flow strip's "Partly shipped"
 *   shipped   Shipped, not closed yet — the flow strip's "Shipped, to close"
 *   open      Confirmed, in production, ready or partly shipped (OPEN_STATUSES) — Sales reports' backlog
 */
export const ORDER_SHEET_STAGES = ['deposit', 'partly', 'shipped', 'open'] as const
export type OrderSheetStage = (typeof ORDER_SHEET_STAGES)[number]

/** The facts' statuses of each stage (`deposit` also asks its open deposit: the API's depositOpenWhere). */
export const ORDER_SHEET_STAGE_FACTS: Readonly<Record<OrderSheetStage, readonly SalesOrderStatus[]>> = Object.freeze({
  deposit: ['CONFIRMED'],
  partly: ['PARTLY_SHIPPED'],
  shipped: ['SHIPPED'],
  open: OPEN_STATUSES,
})

/**
 * Sales › Orders: the Draft and Sent orders beside the confirmed ones, in ONE list (sales/orders-sheet). `status` is the sheet's own tabs,
 * several at once. `waits` is the order's window "For you" and its other side (sales/orders/waits, the ONE rule); `unread` what is bold for
 * this person; `department` where the work is now; `person` who is on the order. The sheet says no price to anybody: no price here.
 * FR-11: `deposit` (an open deposit, at any step: Today's "Which orders wait for their deposit?") and `stage` (ORDER_SHEET_STAGES) are the
 * doors' own terms — the bar draws them only while a door set them; both need orders.view (the doors' own right), and a Draft or Sent
 * order has neither.
 */
export const ORDER_SHEET_FILTERS = listFilters({
  list: 'sales.orders-sheet',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: SHEET_STATES },
    { key: 'waits', kind: 'choice', values: ORDER_WAITS_FOR },
    { key: 'unread', kind: 'choice', values: ['yes'] },
    { key: 'promised', kind: 'day', words: DEADLINE },
    { key: 'department', kind: 'choice', codes: true, needs: ['orders.view'] },
    { key: 'product', kind: 'choice' },
    { key: 'person', kind: 'choice', needs: ['orders.view'] },
    { key: 'kind', kind: 'choice', values: SHEET_LINE_KINDS },
    { key: 'wanted', kind: 'day', words: ['today', 'this-week', 'next-week', 'next-30-days', 'none'] },
    { key: 'ordered', kind: 'day', words: PAST },
    { key: 'problem', kind: 'choice', values: ['yes'], needs: ['workorders.view'] },
    { key: 'deposit', kind: 'choice', values: ['open'], needs: ['orders.view'] },
    { key: 'stage', kind: 'choice', values: ORDER_SHEET_STAGES, needs: ['orders.view'] },
  ],
})

/** The states of the Returns sheet's one Status column: a return's own, and the stages only a repair has (Received and Cancelled are both's). */
export const RETURN_SHEET_STATES = [...RETURN_STATUSES, 'AWAITING_GOODS', 'ESTIMATED', 'APPROVED', 'IN_REPAIR', 'REPAIRED', 'SHIPPED'] as const satisfies readonly (ReturnStatus | RepairStage)[]

/**
 * Sales › Returns: the returns and claims, and the repairs as lines of the same sheet (who reads repairs). A field a repair does not have
 * (an order, a reason, a wish, a decision, a way it was asked) keeps no repair. The rows taken out of a return never count. `wish` and
 * `decision` NONE: the customer left it to us; nothing is decided yet. `due`: the last day the goods may arrive; late while they are
 * awaited. The amounts have their own tab ("Amounts differ", only with the price right): no price here.
 */
export const RETURNS_FILTERS = listFilters({
  list: 'sales.returns',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: RETURN_SHEET_STATES },
    { key: 'kind', kind: 'choice', values: ['RETURN', ...REPAIR_KINDS], needs: ['sales.repairs.view'] },
    { key: 'due', kind: 'day', words: DEADLINE },
    { key: 'order', kind: 'choice' },
    { key: 'product', kind: 'choice' },
    { key: 'reason', kind: 'choice', codes: true },
    { key: 'wish', kind: 'choice', values: [...ROW_WISHES, 'NONE'] },
    { key: 'decision', kind: 'choice', values: [...RETURN_DISPOSITIONS, 'NONE'] },
    { key: 'opened', kind: 'day', words: PAST },
    { key: 'received', kind: 'day', words: [...PAST, 'none'] },
    { key: 'owner', kind: 'choice' },
    { key: 'source', kind: 'choice', values: REQUEST_CHANNELS },
  ],
})

/** Service cases. `cover`: what the Cover column says (decided, else what the guarantee check points to today). */
export const SERVICE_FILTERS = listFilters({
  list: 'sales.service',
  fields: [
    { key: 'customer', kind: 'choice' },
    { key: 'status', kind: 'choice', values: CASE_STATUSES },
    { key: 'kind', kind: 'choice', values: CASE_KINDS },
    { key: 'owner', kind: 'choice' },
    { key: 'priority', kind: 'choice', values: CASE_PRIORITIES },
    { key: 'product', kind: 'choice' },
    { key: 'opened', kind: 'day', words: PAST },
    { key: 'cover', kind: 'choice', values: COVER_STATES },
  ],
})
