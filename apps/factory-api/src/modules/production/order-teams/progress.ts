import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { lineRouteFactsOf } from '../../product/line-routes/facts'
import { basketFacts, departmentsOf, type BasketFact, type BoardDepartment } from '../baskets/board-store'
import type { DEPT_STATES } from './contract'

/**
 * owb-ss-lm3f (S3 lead; prototype ui.js deptBar on the Teams page's order card) — where each order of the board stands, per department:
 * the departments of its route in their order, each DONE, NOW or NEXT. Reads only; S5's basket facts (board-store `basketFacts`, the
 * same read the Baskets board and the order's Production tab use) and, for an order with no basket yet, its first line's route through
 * routeOfLine (product/line-routes `lineRouteFacts`). The basket that is least far decides (as the prototype's "the route of the basket
 * that is least far"); a ready basket has every step done. Nothing about a person: no worker, no count of a person, no time.
 */

type Client = FactoryClient | CommandTx

export type DeptState = (typeof DEPT_STATES)[number]
export interface DeptStep {
  readonly no: number
  /** The department's look (its tone, one of the DS group tones) and short name, for the bar's colour and hint. */
  readonly tone: string
  readonly name: string
  readonly state: DeptState
}

/** Orders with no basket yet whose route is read (each a few reads): the rest show no bar. */
export const ROUTE_READS_MAX = 60

/** How far a basket is: a ready one is past every step; else the share of its route's steps done. */
const farOf = (basket: BasketFact): number => (basket.ready ? Number.POSITIVE_INFINITY : basket.progress.total > 0 ? basket.progress.done / basket.progress.total : 0)

/** The bar of one basket's route: its departments in order, the one it is in NOW, the ones before DONE. */
export function stepsOfBasket(basket: BasketFact, byId: ReadonlyMap<string, BoardDepartment>): DeptStep[] {
  const route = basket.routeDepartmentIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
  const at = basket.ready ? route.length : Math.max(0, route.findIndex((step) => step.id === basket.department?.id))
  return route.map((step, index) => ({ no: step.number, tone: step.tone, name: step.shortName, state: index < at ? 'DONE' : index === at ? 'NOW' : 'NEXT' }))
}

/** A route's departments in order, a department once where steps follow each other in it; every step NEXT (not started). */
export function stepsOfRoute(ids: readonly (string | null)[], byId: ReadonlyMap<string, BoardDepartment>): DeptStep[] {
  const out: DeptStep[] = []
  for (const id of ids) {
    const department = id === null ? undefined : byId.get(id)
    if (department && out[out.length - 1]?.no !== department.number) out.push({ no: department.number, tone: department.tone, name: department.shortName, state: 'NEXT' })
  }
  return out
}

export async function departmentBarsOf(client: Client, orders: readonly { readonly id: string; readonly companyId: string }[], now: Date): Promise<Map<string, DeptStep[]>> {
  const out = new Map<string, DeptStep[]>()
  if (orders.length === 0) return out
  const orderIds = orders.map((order) => order.id)
  const { facts } = await basketFacts(client, { workOrder: { is: { kind: { not: 'REPAIR' } } }, workOrderSize: { salesOrderLine: { is: { orderId: { in: orderIds }, takenOut: false /* s2-lines-tabs (R6) */ } } } }, now)
  const byId = new Map((await departmentsOf(client, orders.map((order) => order.companyId))).map((department) => [department.id, department]))
  const least = new Map<string, BasketFact>()
  for (const basket of facts) {
    if (!basket.salesOrderId) continue
    const held = least.get(basket.salesOrderId)
    if (!held || farOf(basket) < farOf(held)) least.set(basket.salesOrderId, basket)
  }
  for (const [orderId, basket] of least) out.set(orderId, stepsOfBasket(basket, byId))
  // No basket yet: the first line's route, every step to come.
  // gh-s4 (speed sweep S3): the orders' lines' routes read together (one read of each kind), not one order after another.
  const unbasketed = orderIds.filter((id) => !least.has(id)).slice(0, ROUTE_READS_MAX)
  const routesOf = await lineRouteFactsOf(client, unbasketed)
  for (const orderId of unbasketed) {
    const lines = routesOf.get(orderId) ?? []
    const first = [...lines].sort((a, b) => a.seq - b.seq).find((line) => line.route.steps.length > 0)
    if (first) out.set(orderId, stepsOfRoute(first.route.steps.map((step) => step.departmentId), byId))
  }
  return out
}
