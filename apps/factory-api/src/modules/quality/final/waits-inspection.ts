import { garmentsAt } from '@nexus/factory-domain/production/baskets/garments'
import { basketPlace } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { standingKey, standingScans, type ScanFact, type ScanOperation } from '@nexus/factory-domain/production/scans/rules'
import { checkedBasketOf, passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { lookedAt, lotBasketsOf } from '@nexus/factory-domain/quality/final/lots'
import { readEdits, readMoves } from '../../production/baskets/store'
import { bundleFlowsOf } from '../../production/bundles/flow'
import { readOperationsOf } from '../../production/scans/store'
import { checkWayOf, lotCheckOf, planApplies, type CheckWay } from './basket-check'
import type { Reader } from './store'

/**
 * "This basket waits for its final inspection": the ONE answer of every screen, of the inspection itself and of a basket's Done.
 *
 * A product with a sampling plan (or an order whose whole-order check is under way) is not checked with the points on the basket's page but on the
 * inspection's own page, a lot at a time. Its baskets come to the quality step and WAIT there:
 *
 *   the inspection   counts the garments that stand at the quality step as finished: they are what it looks at (./inspections.ts, ./bench.ts)
 *   opened           it keeps which baskets it looks at (./lot-baskets.ts): one that comes later waits for its own
 *   passed           it writes the Done of those baskets itself (production/baskets/passed-lot.ts): they go on with its result
 *   a Done before    is refused in words (production/scans/hooks/checklist.ts), and Packing takes no basket whose quality step nobody did
 *
 * Baskets that were pressed Done at the quality step before this rule stand further on: their garments count as finished as they always did, so
 * the inspection of their order opens for them as before (`past`), and nothing is locked.
 */
export interface WaitingBasket {
  readonly bundleId: string
  readonly code: string
  readonly workOrderId: string
  readonly workOrderSizeId: string
  readonly passStepId: string
  /** The garments of it that are there. */
  readonly garments: number
  /** It had passed the quality step before and came back: those garments are counted as finished already. */
  readonly cameBack: boolean
  /** When it was last sent back to be mended; null: never. */
  readonly since: Date | null
}

export interface WaitingOrder {
  readonly workOrderId: string
  /** Its baskets at the quality step, the oldest first. */
  readonly baskets: readonly WaitingBasket[]
  /** Garments that passed the quality step with no inspection that looked at them. */
  readonly past: number
}

const COUNTS = { id: true, kind: true, bundleId: true, workOrderOperationId: true, correctsId: true, goodQuantity: true, scrapQuantity: true, reworkQuantity: true, workerId: true, stationId: true, deviceId: true, clientScanId: true, deviceTime: true, serverTime: true } as const

/** The whole baskets of these work orders with where they stand and what of them is reported at their quality step. */
async function basketsOf(db: Reader, workOrderIds: readonly string[]) {
  const bundles = await db.bundle.findMany({ where: { workOrderId: { in: [...workOrderIds] }, status: 'ACTIVE', part: null }, select: { id: true, code: true, quantity: true, workOrderId: true, workOrderSizeId: true, parentBundleId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (bundles.length === 0) return []
  const ids = bundles.map((bundle) => bundle.id)
  const operations = await readOperationsOf(db, [...workOrderIds])
  const edits = await readEdits(db, ids)
  const moves = await readMoves(db, ids)
  const standing = standingScans((await db.operationScan.findMany({ where: { bundleId: { in: ids }, kind: { in: ['REPORT', 'CORRECTION', 'UNDO'] } }, select: COUNTS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[])
  const flows = await bundleFlowsOf(db, bundles, operations, standing)
  return bundles.flatMap((bundle) => {
    const route = basketRoute(operations.get(bundle.workOrderId) ?? [], edits.get(bundle.id) ?? [])
    const own = moves.get(bundle.id) ?? []
    const { passStepId, since } = checkedBasketOf(bundle.id, route, own)
    if (passStepId === null) return []
    const reported = standing.get(standingKey(bundle.id, passStepId)) ?? null
    return [{ bundle, passStepId, since, reported, here: basketPlace(route, standing, bundle.id, own).operationId === passStepId, garments: garmentsAt(bundle, route, passStepId, flows.get(bundle.id)!) }]
  })
}

/** The passed inspections of whole lots (they name no basket), by work order. */
async function passedLots(db: Reader, workOrderIds: readonly string[]) {
  return db.inspection.findMany({ where: { workOrderId: { in: [...workOrderIds] }, bundleId: null, status: 'PASSED' }, select: { workOrderId: true, lotSize: true, lotBaskets: true } })
}

/** The garments that stand at the quality step of a work order and were never reported there: the inspection may look at them. */
export async function garmentsAtQuality(db: Reader, workOrderId: string): Promise<number> {
  return (await basketsOf(db, [workOrderId])).reduce((sum, row) => sum + (row.here && row.reported === null ? row.garments : 0), 0)
}

/** What of these work orders waits for a final inspection on its own page: its baskets at the quality step, and what went past it unchecked. */
export async function waitForInspection(db: Reader, workOrderIds: readonly string[]): Promise<WaitingOrder[]> {
  if (workOrderIds.length === 0) return []
  const orders = await db.workOrder.findMany({ where: { id: { in: [...workOrderIds] } }, select: { id: true, styleId: true, companyId: true } })
  const paged = []
  for (const order of orders) if ((await lotCheckOf(db, order.id)) !== null || (await planApplies(db, order))) paged.push(order.id)
  return (await atQuality(db, paged)).filter((order) => order.baskets.length > 0 || order.past > 0)
}

/** The same of any work order, also one that no plan names: what an inspection of a lot opened now can look at. */
export async function atQuality(db: Reader, workOrderIds: readonly string[]): Promise<WaitingOrder[]> {
  if (workOrderIds.length === 0) return []
  const rows = await basketsOf(db, workOrderIds)
  const lots = await passedLots(db, workOrderIds)
  return workOrderIds.map((workOrderId) => {
    const own = rows.filter((row) => row.bundle.workOrderId === workOrderId)
    const passed = lots.filter((lot) => lot.workOrderId === workOrderId).map((lot) => ({ lotSize: lot.lotSize, baskets: lotBasketsOf(lot.lotBaskets) }))
    const seen = (row: (typeof own)[number]) => passed.some((lot) => lookedAt(lot.baskets, { bundleId: row.bundle.id, garments: row.garments, since: row.since }))
    const baskets = own
      .filter((row) => row.here && row.garments > 0 && !seen(row))
      .map((row): WaitingBasket => ({ bundleId: row.bundle.id, code: row.bundle.code, workOrderId, workOrderSizeId: row.bundle.workOrderSizeId, passStepId: row.passStepId, garments: row.garments, cameBack: row.reported !== null, since: row.since }))
    // Went on with no inspection that named them: less what older inspections looked at by number alone.
    const gone = own.reduce((sum, row) => sum + (row.here || seen(row) ? 0 : (row.reported?.goodQuantity ?? 0)), 0)
    const byNumber = passed.reduce((sum, lot) => sum + Math.max(0, lot.lotSize - lot.baskets.reduce((named, basket) => named + basket.garments, 0)), 0)
    return { workOrderId, baskets, past: Math.max(0, gone - byNumber) }
  })
}

/**
 * How a basket at `operationId` stands to the final inspection of its order: WAITS at the quality step for it; NOT_CHECKED behind that step, which
 * nobody did (moved past it by hand); null: neither, or its garments are checked on the basket's own page. `way`: how it is checked, when the
 * caller read it already (production/checklists/tiles.ts).
 */
export async function inspectionStateOf(db: Reader, basket: { readonly workOrder: { readonly id: string; readonly styleId: string; readonly companyId: string }; readonly bundleId: string; readonly route: readonly ScanOperation[]; readonly operationId: string; readonly way: CheckWay | null }): Promise<'WAITS' | 'NOT_CHECKED' | null> {
  if (basket.way !== null) {
    if (basket.way.way !== 'PAGE' || basket.way.why === 'PART') return null
    return (await waitForInspection(db, [basket.workOrder.id])).some((order) => order.baskets.some((row) => row.bundleId === basket.bundleId)) ? 'WAITS' : null
  }
  const passStep = passStepOf(basket.route)
  const step = basket.route.find((operation) => operation.id === basket.operationId)
  if (!passStep || !step || step.seq <= passStep.seq) return null
  const bundle = await db.bundle.findUnique({ where: { id: basket.bundleId }, select: { part: true } })
  if (!bundle || bundle.part || (await checkWayOf(db, basket.workOrder, basket.bundleId)).way !== 'PAGE') return null
  const scans = (await db.operationScan.findMany({ where: { bundleId: basket.bundleId, workOrderOperationId: passStep.id, kind: { in: ['REPORT', 'CORRECTION', 'UNDO'] } }, select: COUNTS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[]
  return standingScans(scans).size === 0 ? 'NOT_CHECKED' : null
}
