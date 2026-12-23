import { garmentsAt } from '@nexus/factory-domain/production/baskets/garments'
import { basketPlace } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { checkedOperationOf, standingKey, standingScans, stepsFromChecked, type ScanFact, type ScanOperation } from '@nexus/factory-domain/production/scans/rules'
import { checkedBasketOf, passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { lookedAt, lotBasketsOf } from '@nexus/factory-domain/quality/final/lots'
import { readEdits, readMoves } from '../../production/baskets/store'
import { bundleFlowsOf } from '../../production/bundles/flow'
import { readOperationsOf } from '../../production/scans/store'
import { checkWayOf, lotCheckOf, planApplies, standingChecksOf, type CheckWay } from './basket-check'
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
  /** The baskets that passed the checked step with no inspection or check that looked at them: an inspection may look at them where they stand. */
  readonly gone: readonly { readonly bundleId: string; readonly code: string; readonly garments: number }[]
  /** Their garments. */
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
    // On a routing with no quality step the garments good at its last step are what an inspection looks at: such a basket waits nowhere.
    const step = checkedOperationOf(route)
    const checked = checkedBasketOf(bundle.id, route, own, step)
    const waitsAt = passStepOf(route)?.id ?? null
    // Good at the latest of the steps from the checked one: what was lost after it is off. A routing nobody scans counts as made.
    const after = stepsFromChecked(route).flatMap((operation) => standing.get(standingKey(bundle.id, operation.id)) ?? [])
    const reported = step ? (standing.get(standingKey(bundle.id, step.id)) ?? null) : null
    return [
      {
        bundle,
        checked,
        passStepId: waitsAt,
        since: checked.since,
        reported,
        here: waitsAt !== null && basketPlace(route, standing, bundle.id, own).operationId === waitsAt,
        garments: step ? garmentsAt(bundle, route, step.id, flows.get(bundle.id)!) : bundle.quantity,
        good: step ? (after.at(-1)?.goodQuantity ?? 0) : bundle.quantity,
      },
    ]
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
  // Checked on the basket's own page: that check speaks of it.
  const alone = await standingChecksOf(db, rows.flatMap((row) => (row.passStepId === null ? [] : [row.checked])))
  return workOrderIds.map((workOrderId) => {
    const own = rows.filter((row) => row.bundle.workOrderId === workOrderId)
    const passed = lots.filter((lot) => lot.workOrderId === workOrderId).map((lot) => ({ lotSize: lot.lotSize, old: lot.lotBaskets === null, baskets: lotBasketsOf(lot.lotBaskets) }))
    const seen = (row: (typeof own)[number]) => passed.some((lot) => lookedAt(lot.baskets, { bundleId: row.bundle.id, garments: row.garments, since: row.since }))
    const baskets = own
      .filter((row) => row.here && row.garments > 0 && !seen(row))
      .map((row): WaitingBasket => ({ bundleId: row.bundle.id, code: row.bundle.code, workOrderId, workOrderSizeId: row.bundle.workOrderSizeId, passStepId: row.passStepId!, garments: row.garments, cameBack: row.reported !== null, since: row.since }))
    // Went on with no inspection that named them: less what inspections of before the names looked at, by number alone (the oldest baskets first).
    let byNumber = passed.reduce((sum, lot) => sum + (lot.old ? lot.lotSize : 0), 0)
    const gone = own.flatMap((row) => {
      if (row.here || row.good <= 0 || seen({ ...row, garments: row.good }) || alone.has(row.bundle.id)) return []
      const counted = Math.min(byNumber, row.good)
      byNumber -= counted
      return counted < row.good ? [{ bundleId: row.bundle.id, code: row.bundle.code, garments: row.good - counted }] : []
    })
    return { workOrderId, baskets, gone, past: gone.reduce((sum, basket) => sum + basket.garments, 0) }
  })
}

/** What a next inspection of this order can look at: every basket that is there, but not the ones that an open inspection looks at already. */
export function freeBaskets(order: WaitingOrder | undefined, open: readonly { readonly lotBaskets: unknown }[]): readonly { readonly bundleId: string; readonly code: string; readonly garments: number }[] {
  const looked = new Set(open.flatMap((row) => lotBasketsOf(row.lotBaskets).map((basket) => basket.bundleId)))
  return order ? [...order.baskets, ...order.gone].filter((basket) => !looked.has(basket.bundleId)) : []
}

/** The baskets of an order as a person picks them for an inspection: the ones at the quality step one by one, the ones that went past it together. */
export function lotToPick(order: WaitingOrder | undefined, open: readonly { readonly lotBaskets: unknown }[]) {
  const looked = new Set(open.flatMap((row) => lotBasketsOf(row.lotBaskets).map((basket) => basket.bundleId)))
  const gone = (order?.gone ?? []).filter((basket) => !looked.has(basket.bundleId))
  return {
    baskets: (order?.baskets ?? []).map(({ bundleId, code, garments }) => ({ bundleId, code, garments, open: looked.has(bundleId) })),
    past: gone.reduce((sum, basket) => sum + basket.garments, 0),
    pastIds: gone.map((basket) => basket.bundleId),
  }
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
