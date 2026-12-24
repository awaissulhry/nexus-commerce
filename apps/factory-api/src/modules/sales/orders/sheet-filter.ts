import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { holds, scopeWhere, type Actor } from '@nexus/factory-domain/core/permissions'
import { BUSINESS_TIME_ZONE } from '@nexus/factory-domain/core/time'
import { FLOOR_PROBLEM_CODES } from '@nexus/factory-domain/production/baskets/signals'
import { OPEN_CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { OPEN_STATUSES } from '@nexus/factory-domain/sales/orders/orders'
import { ORDERS_VIEW } from '@nexus/factory-domain/sales/orders/permissions'
import { waitsForAny } from '@nexus/factory-domain/sales/orders/waits'
import { SHEET_LIFE_KEEPS, sheetLineKindOf, type SheetLife, type SheetLifeKeeps } from '@nexus/factory-domain/sales/orders-sheet/rules'
import { ORDER_SHEET_FILTERS, ORDER_SHEET_STAGE_FACTS, type OrderSheetStage } from '@nexus/factory-domain/views/filters/lists/sales'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where'
import { LIVE_WORK, orderDepartmentsIn } from '../portal-orders/departments'
import { mayOn, officeContextOf } from './access'
import { floorLateWhere, floorSaysOf } from './late'
import { ordersUserIsOn } from './on-the-order'
import { depositOpenFor } from './money-waits' // FR-11: the ONE definition of an open deposit (the orders list's, Today's flow and panel)
import { officeSeenReader, rowNewsFor } from './seen'
import { officeWaitsReader, orderWaitsOf } from './waits'
import { onItsDay, type GroupToday } from '../../../core/today'

/**
 * N33 — the filter bar of Sales › Orders (`f` of GET /sales/orders/sheet), over the two records of the ONE list. It only narrows: every
 * where here stands beside the sheet's own walls (access.ts seenOrdersWhere / seenRequestsWhere). What no column says — whom an order
 * waits for, what is new to this person, where the work is now, who is on it — is asked of the SAME rule the row draws (waits.ts, seen.ts,
 * departments.ts, on-the-order.ts) over the rows the other filters keep, and comes back as ids: so a filter keeps exactly the rows that
 * say it, the tabs and the tiles count the same rows, and the pages stay cut in SQL. The tabs pick the state themselves: the bar's
 * states (`lives`) never stand in the counts.
 * FR-11 (fix round 2026-12-21, R2 #4–#5): `deposit` and `stage`, the doors' own terms (Today's flow strip and deposit panel, Sales
 * reports' backlog), are asked of the order's FACTS — its status and its deposit requests, the same wheres those pages count with
 * (money-waits.ts depositOpenFor, insights/flow.ts, sales-reports BACKLOG_STATUSES) — so a door opens exactly what it counted, whatever step
 * is set by hand. A Draft or Sent order has neither: no request row.
 */

type OrderWhere = Prisma.SalesOrderWhereInput
type RequestWhere = Prisma.PortalOrderRequestWhereInput

export interface SheetTerms {
  readonly orders: OrderWhere
  readonly requests: RequestWhere
}
export interface SheetFilter extends SheetTerms {
  /** The states the bar picks (none: null). */
  readonly states: readonly SheetLife[] | null
}

const NO_ORDER: OrderWhere = { id: { in: [] } }
const NO_REQUEST: RequestWhere = { id: { in: [] } }
const kindsOf = <Kind extends string>(all: readonly Kind[], picked: readonly string[]): Kind[] => all.filter((kind) => picked.includes(sheetLineKindOf(kind) ?? ''))

/**
 * "Problems" (the tile and the filter, so the number opens exactly what it counted): the orders with an open production issue, and those with a
 * basket somebody on the floor called about (the flag of the line's place, ./sheet); only over the orders the reader's workorders.view reaches.
 */
export async function problemWhere(client: FactoryClient, actor: Actor): Promise<OrderWhere> {
  if (!holds(actor, WORKORDERS_VIEW)) return NO_ORDER
  const open = await client.productionIssue.findMany({ where: { status: 'OPEN', salesOrderId: { not: null } }, select: { salesOrderId: true }, distinct: ['salesOrderId'] })
  const called = await client.helpCall.findMany({
    where: { status: { in: [...OPEN_CALL_STATUSES] }, type: { code: { in: [...FLOOR_PROBLEM_CODES] } }, bundle: { workOrderSize: { salesOrderLine: { isNot: null }, workOrder: { status: { in: [...LIVE_WORK] } } } } },
    select: { bundle: { select: { workOrderSize: { select: { salesOrderLine: { select: { orderId: true } } } } } } },
  })
  const ids = [...new Set([...open.map((row) => row.salesOrderId), ...called.map((row) => row.bundle?.workOrderSize.salesOrderLine?.orderId ?? null)])].filter((id): id is string => id !== null)
  return ids.length === 0 ? NO_ORDER : { AND: [{ id: { in: ids } }, scopeWhere(actor, WORKORDERS_VIEW, { company: 'companyId', party: 'partyId' }) as OrderWhere] }
}

/** Who may read where the work of an order is (the sheet's own wall of its department dots). */
export const seesProduction = (context: OfficeContext, row: { readonly companyId: string; readonly partyId: string }): boolean => mayOn(context, ORDERS_VIEW, row) || mayOn(context, WORKORDERS_VIEW, row)

/** The sheet's terms under the bar's. A field the list does not know: 400; one the person may not use: 403 (asksOf). */
export async function sheetFilter(client: FactoryClient, caller: CommandCaller, terms: SheetTerms, f: string | undefined, today: GroupToday): Promise<SheetFilter> {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  const asks = asksOf(actor, ORDER_SHEET_FILTERS, f)
  if (asks.size === 0) return { ...terms, states: null }
  const states = (choiceOf(asks, 'status') as readonly SheetLife[] | undefined) ?? null
  const [waits, unread, departments, people] = [choiceOf(asks, 'waits'), choiceOf(asks, 'unread'), choiceOf(asks, 'department'), choiceOf(asks, 'person')]
  const problems = asks.has('problem') ? await problemWhere(client, actor) : {}
  const floor = f?.includes('late') ? await floorSaysOf(client) : new Map<string, number>()

  let orders: OrderWhere = {
    AND: [
      terms.orders,
      filterWhere<typeof ORDER_SHEET_FILTERS, OrderWhere>(ORDER_SHEET_FILTERS, asks, {
        customer: ({ values }) => ({ partyId: { in: [...values] } }),
        status: null,
        waits: null,
        unread: null,
        // Late, as the row says it (./late): the day is over or the floor says so, and the order has not left.
        promised: (ask) => onItsDay(today, (day) => dayWhere<OrderWhere>(ask, { today: day, column: (promiseDate) => ({ promiseDate }), open: { status: { in: [...OPEN_STATUSES] } }, late: floorLateWhere(floor) })),
        department: null,
        product: ({ values }) => ({ lines: { some: { takenOut: false, styleId: { in: [...values] } } } }),
        person: null,
        kind: ({ values }) => ({ lines: { some: { takenOut: false, kind: { in: kindsOf(['SIZE_GRID', 'MADE_TO_MEASURE'], values) } } } }),
        wanted: (ask) => onItsDay(today, (day) => dayWhere<OrderWhere>(ask, { today: day, column: (requestedDate) => ({ requestedDate }) })),
        ordered: (ask) => onItsDay(today, (day) => dayWhere<OrderWhere>(ask, { today: day, column: (orderDate) => (orderDate ? { orderDate } : NO_ORDER) })),
        problem: () => problems,
        deposit: () => depositOpenFor(actor),
        stage: ({ values }) => ({ OR: values.map((stage) => stageWhere(stage as OrderSheetStage, actor)) }),
      }),
    ],
  }
  let requests: RequestWhere = {
    AND: [
      terms.requests,
      filterWhere<typeof ORDER_SHEET_FILTERS, RequestWhere>(ORDER_SHEET_FILTERS, asks, {
        customer: ({ values }) => ({ partyId: { in: [...values] } }),
        status: null,
        waits: null,
        unread: null,
        // Nothing is promised before Confirm: a Draft or Sent order has no promise date.
        promised: (ask) => onItsDay(today, (day) => dayWhere<RequestWhere>(ask, { today: day, column: (promised) => (promised ? NO_REQUEST : {}) })),
        department: () => NO_REQUEST, // no work before Confirm
        product: ({ values }) => ({ lines: { some: { removedAt: null, styleId: { in: [...values] } } } }),
        person: null,
        kind: ({ values }) => ({ lines: { some: { removedAt: null, kind: { in: kindsOf(['CATALOGUE', 'DESCRIBED', 'MADE_TO_MEASURE'], values) } } } }),
        wanted: (ask) => onItsDay(today, (day) => dayWhere<RequestWhere>(ask, { today: day, column: (requestedDate) => ({ requestedDate }) })),
        // The day a Sent order was sent; a draft has none.
        ordered: (ask) => onItsDay(today, (day) => dayWhere<RequestWhere>(ask, { today: day, column: (sentAt) => (sentAt ? { sentAt } : NO_REQUEST), zone: BUSINESS_TIME_ZONE })),
        problem: () => NO_REQUEST,
        deposit: () => NO_REQUEST, // a Draft or Sent order asks no deposit yet
        stage: () => NO_REQUEST, // nor is it confirmed, made or shipped
      }),
    ],
  }
  const only = (ids: { readonly orders?: readonly string[]; readonly requests?: readonly string[] }): void => {
    if (ids.orders) orders = { AND: [orders, { id: { in: [...ids.orders] } }] }
    if (ids.requests) requests = { AND: [requests, { id: { in: [...ids.requests] } }] }
  }

  if (people) {
    const on = []
    for (const userId of people) on.push(await ordersUserIsOn(client, { tenantId: context.tenantId, userId }))
    only({ orders: [...new Set(on.flatMap((row) => row.salesOrderIds))], requests: [...new Set(on.flatMap((row) => row.requestIds))] })
  }
  if (departments) {
    const going = (await client.salesOrder.findMany({ where: { AND: [orders, AT_WORK] }, select: { id: true, companyId: true, partyId: true, status: true } })).filter((row) => seesProduction(context, row))
    only({
      orders: await keptOf(going, async (rows) => {
        const bars = await orderDepartmentsIn(client, rows, serverClock.now())
        return rows.filter((row) => bars.get(row.id)?.some((step) => step.state === 'NOW' && departments.includes(String(step.no))))
      }),
    })
  }
  if (waits) {
    const reader = officeWaitsReader(context)
    only({
      orders: await keptOf(await client.salesOrder.findMany({ where: { AND: [orders, { status: { notIn: ['CLOSED', 'CANCELLED'] } }] }, select: { id: true } }), async (rows) => {
        const found = await orderWaitsOf(client, reader, { orderIds: rows.map((row) => row.id) })
        return rows.filter((row) => waitsForAny(found.get(row.id)!, waits))
      }),
      requests: await keptOf(await client.portalOrderRequest.findMany({ where: { AND: [requests, { status: { in: ['DRAFT', 'SENT'] } }] }, select: { id: true } }), async (rows) => {
        const found = await orderWaitsOf(client, reader, { orderIds: [], requestIds: rows.map((row) => row.id) })
        return rows.filter((row) => waitsForAny(found.get(row.id)!, waits))
      }),
    })
  }
  if (unread) {
    const reader = officeSeenReader(caller)
    const news = (kind: 'ORDER' | 'REQUEST') => async (rows: readonly { readonly id: string; readonly partyId: string }[]) => {
      const found = await rowNewsFor(client, reader, rows.map((row) => ({ kind, ...row })))
      return rows.filter((row) => found.get(row.id)?.unread)
    }
    const select = { id: true, partyId: true } as const
    only({
      orders: await keptOf(await client.salesOrder.findMany({ where: orders, select }), news('ORDER')),
      requests: await keptOf(await client.portalOrderRequest.findMany({ where: { AND: [requests, { status: { not: 'ACCEPTED' } }] }, select }), news('REQUEST')),
    })
  }
  return { orders, requests, states }
}

/** FR-11: a stage of ORDER_SHEET_STAGES by the facts — its statuses; Waiting for deposit also its open deposit (as Today's flow counts it). */
const stageWhere = (stage: OrderSheetStage, actor: Actor): OrderWhere => {
  const facts: OrderWhere = { status: { in: [...ORDER_SHEET_STAGE_FACTS[stage]] } }
  return stage === 'deposit' ? { AND: [facts, depositOpenFor(actor)] } : facts
}

/** The only orders whose work can be in a department now (orderDepartmentsIn: live work on a line that is still on the order). */
const AT_WORK: OrderWhere = { status: { not: 'CANCELLED' }, lines: { some: { takenOut: false, workOrderSizes: { some: { workOrder: { status: { in: [...LIVE_WORK] } } } } } } }

/** The rules above read one page of rows at a time, as the sheet does: the many rows of a filter in the same small parts. */
const AT_ONCE = 100
async function keptOf<Row extends { readonly id: string }>(rows: readonly Row[], keep: (part: readonly Row[]) => Promise<readonly Row[]>): Promise<string[]> {
  const out: string[] = []
  for (let at = 0; at < rows.length; at += AT_ONCE) out.push(...(await keep(rows.slice(at, at + AT_ONCE))).map((row) => row.id))
  return out
}

/** What the sheet keeps under a tab and the bar's states: one tab's own keeps, else every picked state's (a tab beside them keeps only itself). */
export const keepsUnder = (life: SheetLife, own: SheetLifeKeeps, states: readonly SheetLife[] | null): readonly SheetLifeKeeps[] =>
  states === null ? [own] : states.filter((state) => life === 'all' || state === life).map((state) => SHEET_LIFE_KEEPS[state])
