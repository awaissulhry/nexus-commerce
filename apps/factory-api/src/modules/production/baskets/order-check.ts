import { applicablePlans } from '@nexus/factory-domain/quality/final/plan'
import { waitingBaskets, type OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { finalPlans, workOrderFacts } from '../../quality/final/plan'
import type { Reader } from '../scans/store'
import { basketPlacesOf } from './board-store'
import { garmentsNow } from './check-state'

/** A basket at its quality step or past it, whose garments are checked with their whole order and are not released yet. */
export interface UnreleasedBasket {
  readonly bundleId: string
  readonly code: string
  readonly workOrderId: string
  readonly workOrderSizeId: string
  /** Where it stands; null: past the last step. */
  readonly operationId: string | null
  /** Past its quality step. */
  readonly past: boolean
  readonly garments: number
  readonly check: OrderCheck
}

/** The baskets of these work orders whose garments no release names yet, where the order is checked on a sampling plan or as a whole. */
export async function unreleasedBasketsOf(db: Reader, workOrderIds: readonly string[]): Promise<UnreleasedBasket[]> {
  const checks = await orderChecksOf(db, [...new Set(workOrderIds)])
  if (checks.size === 0) return []
  // A basket of parts is checked when the garment is whole.
  const bundles = await db.bundle.findMany({ where: { workOrderId: { in: [...checks.keys()] }, status: 'ACTIVE', part: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, code: true, workOrderId: true, workOrderSizeId: true, quantity: true } })
  const places = await basketPlacesOf(db, bundles.map((bundle) => bundle.id))
  const reached = bundles.filter((bundle) => places.get(bundle.id)?.reached)
  if (reached.length === 0) return []
  const left = await garmentsLeft(db, reached)
  const releases = await db.qualityRelease.findMany({ where: { workOrderSizeId: { in: reached.map((bundle) => bundle.workOrderSizeId) }, bundleId: null }, select: { workOrderSizeId: true, quantity: true, reversals: { select: { quantity: true } } } })
  const releasedOf = (cell: string) => releases.filter((release) => release.workOrderSizeId === cell).reduce((sum, release) => sum + release.quantity - release.reversals.reduce((back, row) => back + row.quantity, 0), 0)
  const waits = new Set([...new Set(reached.map((bundle) => bundle.workOrderSizeId))].flatMap((cell) => waitingBaskets(reached.filter((bundle) => bundle.workOrderSizeId === cell).map((bundle) => ({ bundleId: bundle.id, garments: left.get(bundle.id)! })), releasedOf(cell))))
  return reached
    .filter((bundle) => waits.has(bundle.id))
    .map((bundle) => ({ bundleId: bundle.id, code: bundle.code, workOrderId: bundle.workOrderId, workOrderSizeId: bundle.workOrderSizeId, operationId: places.get(bundle.id)!.operationId, past: places.get(bundle.id)!.past, garments: left.get(bundle.id)!, check: checks.get(bundle.workOrderId)! }))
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
export async function orderChecksOf(db: Reader, workOrderIds: readonly string[]): Promise<Map<string, OrderCheck>> {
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
