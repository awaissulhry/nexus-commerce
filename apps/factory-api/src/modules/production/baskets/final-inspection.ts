import { applicablePlans } from '@nexus/factory-domain/quality/final/plan'
import { waitingBaskets, type OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { finalPlans, workOrderFacts } from '../../quality/final/plan'
import type { Reader } from '../scans/store'
import { garmentsNow } from './check-state'

/**
 * "This basket waits for its final inspection": the ONE question the Quality check list, Today and the order's page ask. Its garments are checked
 * on a sampling plan or with a check of the whole order (quality/final), the basket is at its quality step or past it, and they are not released.
 * A product that is checked on the basket itself is never here (check-once.ts has it).
 */
export interface ReachedBasket {
  readonly id: string
  readonly workOrderId: string
  readonly workOrderSizeId: string
  readonly quantity: number
  /** A basket of parts: the garment is checked when it is whole. */
  readonly part: string | null
  /** At the quality step or past it (a route without one: past its last step). */
  readonly reached: boolean
}

/** The baskets that wait, each with the check of its order: not started (PLAN), open, or passed with the release still to come. */
export async function waitsFinalInspection(db: Reader, baskets: readonly ReachedBasket[]): Promise<Map<string, OrderCheck>> {
  const reached = baskets.filter((basket) => basket.reached && basket.part === null)
  if (reached.length === 0) return new Map()
  const checks = await orderChecksOf(db, [...new Set(reached.map((basket) => basket.workOrderId))])
  const asked = reached.filter((basket) => checks.has(basket.workOrderId))
  if (asked.length === 0) return new Map()
  const cells = [...new Set(asked.map((basket) => basket.workOrderSizeId))]
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: cells } }, select: { workOrderSizeId: true, bundleId: true, quantity: true, reversals: { select: { quantity: true } } } })
  const net = releases.map((release) => ({ ...release, left: release.quantity - release.reversals.reduce((sum, row) => sum + row.quantity, 0) }))
  const sum = (of: readonly { readonly left: number }[]) => of.reduce((total, release) => total + release.left, 0)
  // How many garments are left to check: fewer than it was made with where a count says so (scrap, a rework that is not finished).
  const counts = await db.operationScan.findMany({ where: { bundleId: { in: asked.map((basket) => basket.id) }, kind: { in: ['REPORT', 'CORRECTION'] } }, select: { bundleId: true, goodQuantity: true } })
  const left = new Map<string, number>()
  for (const basket of asked) {
    const own = sum(net.filter((release) => release.bundleId === basket.id))
    const fewer = counts.some((scan) => scan.bundleId === basket.id && scan.goodQuantity < basket.quantity)
    left.set(basket.id, fewer ? await garmentsNow(db, basket.id) : Math.max(0, basket.quantity - own))
  }
  const waits = cells.flatMap((cell) =>
    waitingBaskets(
      asked.filter((basket) => basket.workOrderSizeId === cell).map((basket) => ({ bundleId: basket.id, garments: left.get(basket.id)! })),
      sum(net.filter((release) => release.workOrderSizeId === cell && release.bundleId === null)),
    ),
  )
  const orderOf = new Map(asked.map((basket) => [basket.id, basket.workOrderId]))
  return new Map(waits.map((bundleId) => [bundleId, checks.get(orderOf.get(bundleId)!)!]))
}

/** The same for baskets whose places are known (board-store basketPlacesOf). */
export async function finalWaitsAt(db: Reader, places: ReadonlyMap<string, { readonly reached: boolean }>): Promise<Map<string, OrderCheck>> {
  const ids = [...places].flatMap(([bundleId, place]) => (place.reached ? [bundleId] : []))
  const bundles = ids.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: ids } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, workOrderId: true, workOrderSizeId: true, quantity: true, part: true } })
  return waitsFinalInspection(db, bundles.map((bundle) => ({ ...bundle, reached: true })))
}

/** The work orders whose garments are not checked on the basket: the check under way (the newest open one, else one that passed), or their plan. */
async function orderChecksOf(db: Reader, workOrderIds: readonly string[]): Promise<Map<string, OrderCheck>> {
  const found = new Map<string, OrderCheck>()
  const lots = await db.inspection.findMany({ where: { workOrderId: { in: [...workOrderIds] }, bundleId: null, status: { in: ['OPEN', 'PASSED'] } }, select: { id: true, status: true, lotSize: true, workOrderId: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const done = lots.length === 0 ? [] : await db.qualityRelease.groupBy({ by: ['inspectionId'], where: { inspectionId: { in: lots.map((lot) => lot.id) } }, _sum: { quantity: true } })
  for (const lot of lots) {
    // One whose garments are all released is over: more garments of the order need a check of their own.
    if (lot.status === 'PASSED' && lot.lotSize <= (done.find((row) => row.inspectionId === lot.id)?._sum.quantity ?? 0)) continue
    const before = found.get(lot.workOrderId)
    if (!before || (before.why === 'PASSED_CHECK' && lot.status === 'OPEN')) found.set(lot.workOrderId, { why: lot.status === 'OPEN' ? 'OPEN_CHECK' : 'PASSED_CHECK', inspectionId: lot.id })
  }
  const rest = workOrderIds.filter((id) => !found.has(id))
  if (rest.length === 0) return found
  const orders = await db.workOrder.findMany({ where: { id: { in: rest } }, select: { id: true, styleId: true, companyId: true } })
  for (const companyId of new Set(orders.map((order) => order.companyId))) {
    const plans = await finalPlans(db, companyId)
    if (plans.length === 0) continue
    for (const order of orders.filter((one) => one.companyId === companyId)) {
      if (applicablePlans(plans, (await workOrderFacts(db, order)).facts).suggestedId !== null) found.set(order.id, { why: 'PLAN', inspectionId: null })
    }
  }
  return found
}
