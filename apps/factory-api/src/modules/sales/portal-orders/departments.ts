import { basketFacts, type BasketFact } from '../../production/baskets/board-store'
import { lineRouteFacts } from '../../product/line-routes/facts'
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
 *   of their steps, outside work left out), every one TO_COME — or DONE once the order is ready, shipped, delivered or closed.
 *   null: a cancelled order, one waiting for our yes, or one without a route yet.
 */

export type DepartmentState = 'DONE' | 'NOW' | 'TO_COME'
export interface OrderDepartment {
  readonly no: number
  readonly state: DepartmentState
}

const NO_BAR: ReadonlySet<string> = new Set(['CANCELLED', 'PENDING_APPROVAL'])
const MADE: ReadonlySet<string> = new Set(['READY', 'SHIPPED', 'DELIVERED', 'CLOSED'])

/** The departments of a list of routes, each once, in the order they first come. */
function mergedRoute(routes: readonly (readonly string[])[]): string[] {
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

/** The department bar of each of these orders of the party (absent from the map: not the party's). */
export async function orderDepartmentsOf(reader: PortalReader, orderIds: readonly string[], now: Date): Promise<Map<string, OrderDepartment[] | null>> {
  if (orderIds.length === 0) return new Map()
  const partyId = reader.session.partyId
  return reader.inTenant(async (client) => {
    const orders = await client.salesOrder.findMany({ where: { id: { in: [...orderIds] }, partyId }, select: { id: true, status: true } })
    const going = orders.filter((order) => !NO_BAR.has(order.status)).map((order) => order.id)
    const { facts, departments } = going.length > 0 ? await basketFacts(client, { workOrder: { partyId }, workOrderSize: { salesOrderLine: { orderId: { in: going } } } }, now) : { facts: [], departments: [] }
    const numberOf = new Map<string, number>(departments.map((department) => [department.id, department.number]))
    const out = new Map<string, OrderDepartment[] | null>()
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
        continue
      }
      // No basket: the route of its lines (outside work, a department not known: left out).
      const lines = await lineRouteFacts(client, order.id)
      const steps = lines.flatMap((line) => line.route.steps.flatMap((step) => (step.departmentId && step.departmentNo !== null ? [{ id: step.departmentId, no: step.departmentNo }] : [])))
      const route = mergedRoute([steps.map((step) => step.id)])
      const noOf = new Map(steps.map((step) => [step.id, step.no]))
      const state: DepartmentState = MADE.has(order.status) ? 'DONE' : 'TO_COME'
      out.set(order.id, route.length > 0 ? route.map((id) => ({ no: noOf.get(id)!, state })) : null)
    }
    return out
  })
}
