import type { FactoryClient } from '@nexus/factory-db'
import { linePlaceOf, type LinePlace } from '@nexus/factory-domain/sales/orders-sheet/rules' // owr-s5-f1011 (row 40): a line's place
import { asCustomerSees, basketFacts, type BasketFact } from '../../production/baskets/board-store'
import { lineRouteFactsOf } from '../../product/line-routes/facts'
import type { PortalReader } from './access'

/**
 * owb-po-lms1 (LOOK MATCH, item 12: the Home cards' department bar): each ORDER row of the portal sheet says where its work is,
 * department by department — `departments: [{ no, state: DONE | NOW | TO_COME }]` — the department's NUMBER only (its name, tone and
 * icon stay on the web: lib/department); never a worker, a team or a basket number. Read in the tenant's scope for THIS party's
 * orders only (the partner read listed them).
 *
 *   Its baskets (S5's basketFacts: the ACTIVE baskets of its released work, each at its step's department): the route = the
 *   departments of the baskets' routes, in their order; NOW where a basket is, DONE where every basket whose route has it is past
 *   it (or ready to ship), else TO_COME.
 *   No basket yet (not printed), or none left (made): the route of its lines (S4's lineRouteFacts / routeOfLine: the departments
 *   of their steps by number, outside work left out), its state from the order's work orders (owb-po-lms3): every one DONE once
 *   the order is ready, shipped, delivered or closed, or once its work orders are all done (COMPLETED, CLOSED); while one is live
 *   (RELEASED, IN_PROGRESS, ON_HOLD) the first department NOW and the rest TO_COME — an operation is reported done only on a basket
 *   (OperationScan names its bundle), so without baskets none is done yet; no work order (not started): every one TO_COME.
 *   null: a cancelled order, or one whose lines have no route (S4's rule: the line's fixed revision, else the style's RELEASED one —
 *   a style with a draft revision only has none). owr-s2-26 (look round 3, S2-4 / M-114; prototype ui.js deptBar `before`: a Sent
 *   order draws its bar, grey): an order waiting for our yes (PENDING_APPROVAL, the life "Sent") draws its lines' route like any order
 *   not started — no basket, no work order: every department TO_COME.
 *
 * owb-of-wf2 (walk fix W5): the ONE rule, `orderDepartmentsIn`, read with a client for orders the caller has already walled; the
 * portal asks it through `orderDepartmentsOf` (its party's orders, in the tenant's scope as the person), the office's orders sheet
 * (orders/sheet.ts) for the ORDER rows of its page behind the order's production wall.
 *
 * owr-s5-f1011 (plan-S2 F11 row 40; prototype sheet.js:105): the office sheet also asks each line's place out of the SAME basket facts
 * (an optional out-map; no new read; the portal's callers pass none and read as before) — see linePlacesInto.
 */

export type DepartmentState = 'DONE' | 'NOW' | 'TO_COME'
export interface OrderDepartment {
  readonly no: number
  readonly state: DepartmentState
}

const NO_BAR: ReadonlySet<string> = new Set(['CANCELLED']) // owr-s2-26: PENDING_APPROVAL draws its bar (see the file's head)
const MADE: ReadonlySet<string> = new Set(['READY', 'SHIPPED', 'DELIVERED', 'CLOSED'])
/** owb-po-lms3: a work order the floor works on now, and one whose work is done. */
export const LIVE_WORK = ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'] as const
const LIVE: ReadonlySet<string> = new Set(LIVE_WORK)
const DONE_WORK: ReadonlySet<string> = new Set(['COMPLETED', 'CLOSED'])

/** The departments of a list of routes, each once, in the order they first come (owr-s2-where-tiles: the portal's production read too). */
export function mergedRoute(routes: readonly (readonly string[])[]): string[] {
  const out: string[] = []
  for (const route of routes) for (const id of route) if (!out.includes(id)) out.push(id)
  return out
}

/** A department's state over the order's baskets (see the file's head). */
function stateOf(departmentId: string, baskets: readonly BasketFact[]): DepartmentState {
  const concerned = baskets.filter((basket) => basket.routeDepartmentIds.includes(departmentId))
  if (concerned.some((basket) => basket.department?.id === departmentId)) return 'NOW'
  if (concerned.length === 0) return 'TO_COME'
  const past = (basket: BasketFact): boolean => {
    if (basket.ready || basket.department === null) return basket.ready
    return basket.routeDepartmentIds.indexOf(departmentId) < basket.routeDepartmentIds.indexOf(basket.department.id)
  }
  return concerned.every(past) ? 'DONE' : 'TO_COME'
}

/** An order the caller may show (its id, its customer, its status): the input of `orderDepartmentsIn`. */
export interface DepartmentOrder {
  readonly id: string
  readonly partyId: string
  readonly status: string
}

/**
 * owr-s5-f1011 (row 40; the lead's Q4: the basket's open floor problem): each order line's place out of its order's baskets (factory-domain
 * orders-sheet linePlaceOf: the department of the basket furthest behind, and whether any has an open floor problem), into `places` by
 * the line's id. A line with no basket gets none. Numbers and a yes / no only: never a worker, a team or a basket.
 */
function linePlacesInto(baskets: readonly BasketFact[], places: Map<string, LinePlace>): void {
  const byLine = new Map<string, BasketFact[]>()
  for (const basket of baskets) if (basket.salesOrderLineId) byLine.set(basket.salesOrderLineId, [...(byLine.get(basket.salesOrderLineId) ?? []), basket])
  for (const [lineId, mine] of byLine) {
    const place = linePlaceOf(mine.map((basket) => ({ departmentNo: basket.department?.number ?? null, done: basket.progress.done, problem: basket.problem !== null })))
    if (place) places.set(lineId, place)
  }
}

/**
 * owb-of-wf2: the department bar of each of these orders (see the file's head), read with `client` — the orders are the caller's,
 * already walled (the portal: its party's; the office sheet: the rows of its page). Baskets and work orders of each order's own
 * customer only. owr-s5-f1011 (row 40): with `places`, each of their lines' place too (linePlacesInto), from the same facts.
 */
export async function orderDepartmentsIn(client: FactoryClient, orders: readonly DepartmentOrder[], now: Date, places?: Map<string, LinePlace>, reader: 'office' | 'customer' = 'office'): Promise<Map<string, OrderDepartment[] | null>> {
  const out = new Map<string, OrderDepartment[] | null>()
  if (orders.length === 0) return out
  const going = orders.filter((order) => !NO_BAR.has(order.status))
  const parties = [...new Set(going.map((order) => order.partyId))]
  const { facts: whereTheyAre, departments } = going.length > 0 ? await basketFacts(client, { workOrder: { partyId: { in: parties }, kind: { not: 'REPAIR' } }, workOrderSize: { salesOrderLine: { orderId: { in: going.map((order) => order.id) }, takenOut: false /* s2-lines-tabs (R6) */ } } }, now) : { facts: [], departments: [] }
  // The customer's bar never walks back: a basket that went back to be mended stays where it was.
  const facts = reader === 'customer' ? whereTheyAre.map((basket) => asCustomerSees(basket, departments)) : whereTheyAre
  const numberOf = new Map<string, number>(departments.map((department) => [department.id, department.number]))
  // gh-s4 (speed sweep S3): the orders with no basket read their lines' routes and their work orders together (one read of
  // each kind for the page, not ~15 reads per order).
  const bare = going.filter((order) => !facts.some((basket) => basket.salesOrderId === order.id))
  const routesOf = await lineRouteFactsOf(client, bare.map((order) => order.id))
  const routeOf = new Map(bare.map((order) => [order.id, [...new Set((routesOf.get(order.id) ?? []).flatMap((line) => line.route.steps.flatMap((step) => (step.departmentNo !== null ? [step.departmentNo] : []))))]]))
  const routed = bare.filter((order) => routeOf.get(order.id)!.length > 0)
  const cells = routed.length === 0 ? [] : await client.workOrderSize.findMany({ where: { salesOrderLine: { orderId: { in: routed.map((order) => order.id) }, takenOut: false }, workOrder: { status: { not: 'CANCELLED' }, kind: { not: 'REPAIR' } } }, select: { workOrderId: true, salesOrderLine: { select: { orderId: true } }, workOrder: { select: { partyId: true, status: true } } } })
  for (const order of orders) {
    if (NO_BAR.has(order.status)) {
      out.set(order.id, null)
      continue
    }
    const baskets = facts.filter((basket) => basket.salesOrderId === order.id)
    if (baskets.length > 0) {
      for (const basket of baskets) if (basket.department) numberOf.set(basket.department.id, basket.department.number)
      const route = mergedRoute(baskets.map((basket) => basket.routeDepartmentIds)).filter((id) => numberOf.has(id))
      out.set(order.id, route.length > 0 ? route.map((id) => ({ no: numberOf.get(id)!, state: stateOf(id, baskets) })) : null)
      if (places) linePlacesInto(baskets, places) // owr-s5-f1011 (row 40)
      continue
    }
    // No basket: the route of its lines by department number (outside work left out), its state from its work orders.
    const route = routeOf.get(order.id) ?? []
    if (route.length === 0) {
      out.set(order.id, null)
      continue
    }
    // Its own customer's work orders (not CANCELLED) with a cell of one of its lines, each once.
    const work = [...new Map(cells.filter((cell) => cell.salesOrderLine?.orderId === order.id && cell.workOrder.partyId === order.partyId).map((cell) => [cell.workOrderId, { status: cell.workOrder.status }])).values()]
    const allDone = MADE.has(order.status) || (work.length > 0 && work.every((row) => DONE_WORK.has(row.status)))
    const started = work.some((row) => LIVE.has(row.status))
    out.set(order.id, route.map((no, at) => ({ no, state: allDone ? ('DONE' as const) : started && at === 0 ? ('NOW' as const) : ('TO_COME' as const) })))
  }
  return out
}

/** The department bar of each of these orders of the party (absent from the map: not the party's). */
export async function orderDepartmentsOf(reader: PortalReader, orderIds: readonly string[], now: Date): Promise<Map<string, OrderDepartment[] | null>> {
  if (orderIds.length === 0) return new Map()
  const partyId = reader.session.partyId
  return reader.inTenant(async (client) => {
    const orders = await client.salesOrder.findMany({ where: { id: { in: [...orderIds] }, partyId }, select: { id: true, partyId: true, status: true } })
    return orderDepartmentsIn(client, orders, now, undefined, 'customer')
  })
}
