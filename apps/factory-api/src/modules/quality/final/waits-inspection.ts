import { applicablePlans } from '@nexus/factory-domain/quality/final/plan'
import { waitingBaskets, type OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { basketPlacesOf } from '../../production/baskets/board-store'
import { garmentsNow } from '../../production/baskets/check-state'
import type { Reader } from '../../production/scans/store'
import { finalPlans, workOrderFacts } from './plan'

/**
 * "These garments wait for their final inspection": the ONE question of the Quality check list, Today and the order's page. The garments of a work
 * order that is checked on a sampling plan or with a check of the whole order, whose basket is at its quality step or past it, and that are not
 * released. A product that is checked on the basket itself is never here (production/baskets/check-once.ts has it). A work order with nothing
 * that waits is left out.
 */
export interface InspectionWaits {
  readonly bundleIds: readonly string[]
  /** Garments that stand past the quality step already, with no check. */
  readonly past: number
  /** The check of the order: not started (PLAN), open, or passed with the release still to come. */
  readonly check: OrderCheck
}

export async function waitForInspection(db: Reader, workOrderIds: readonly string[]): Promise<Map<string, InspectionWaits>> {
  const out = new Map<string, InspectionWaits>()
  const checks = await orderChecksOf(db, [...new Set(workOrderIds)])
  if (checks.size === 0) return out
  // A basket of parts is checked when the garment is whole.
  const bundles = await db.bundle.findMany({ where: { workOrderId: { in: [...checks.keys()] }, status: 'ACTIVE', part: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, workOrderId: true, workOrderSizeId: true, quantity: true } })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  const reached = bundles.filter((bundle) => places.get(bundle.id)?.reached)
  if (reached.length === 0) return out
  const left = await garmentsLeft(db, reached)
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: reached.map((bundle) => bundle.workOrderSizeId) }, bundleId: null }, select: { workOrderSizeId: true, quantity: true, reversals: { select: { quantity: true } } } })
  const releasedOf = (cell: string) => releases.filter((release) => release.workOrderSizeId === cell).reduce((sum, release) => sum + release.quantity - release.reversals.reduce((back, row) => back + row.quantity, 0), 0)
  const waits = new Set([...new Set(reached.map((bundle) => bundle.workOrderSizeId))].flatMap((cell) => waitingBaskets(reached.filter((bundle) => bundle.workOrderSizeId === cell).map((bundle) => ({ bundleId: bundle.id, garments: left.get(bundle.id)! })), releasedOf(cell))))
  for (const [workOrderId, check] of checks) {
    const mine = reached.filter((bundle) => bundle.workOrderId === workOrderId && waits.has(bundle.id))
    if (mine.length > 0) out.set(workOrderId, { bundleIds: mine.map((bundle) => bundle.id), past: mine.filter((bundle) => places.get(bundle.id)!.past).reduce((sum, bundle) => sum + left.get(bundle.id)!, 0), check })
  }
  return out
}

/** The good garments of each basket that no release of its own names yet: fewer than it was made with where a count says so (scrap, a rework). */
async function garmentsLeft(db: Reader, bundles: readonly { readonly id: string; readonly quantity: number }[]): Promise<Map<string, number>> {
  const ids = bundles.map((bundle) => bundle.id)
  const counts = await db.operationScan.findMany({ where: { bundleId: { in: ids }, kind: { in: ['REPORT', 'CORRECTION'] } }, select: { bundleId: true, goodQuantity: true } })
  const own = await db.qualityRelease.findMany({ where: { bundleId: { in: ids } }, select: { bundleId: true, quantity: true, reversals: { select: { quantity: true } } } })
  const out = new Map<string, number>()
  for (const bundle of bundles) {
    const fewer = counts.some((scan) => scan.bundleId === bundle.id && scan.goodQuantity < bundle.quantity)
    const released = own.filter((release) => release.bundleId === bundle.id).reduce((sum, release) => sum + release.quantity - release.reversals.reduce((back, row) => back + row.quantity, 0), 0)
    out.set(bundle.id, fewer ? await garmentsNow(db, bundle.id) : Math.max(0, bundle.quantity - released))
  }
  return out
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
