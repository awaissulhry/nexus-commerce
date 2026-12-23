import { garmentsAt } from '@nexus/factory-domain/production/baskets/garments'
import { basketPlace } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { checkedOperationOf, standingKey, standingScans, stepsFromChecked, type ScanFact, type ScanOperation } from '@nexus/factory-domain/production/scans/rules'
import { waitingBaskets, type OrderCheck } from '@nexus/factory-domain/quality/release/final-waits'
import { checkedBasketOf, passStepOf } from '@nexus/factory-domain/quality/final/tiles'
import { afterPass, lookedAt, lotBasketsOf } from '@nexus/factory-domain/quality/final/lots'
import { readEdits, readMoves } from '../../production/baskets/store'
import { bundleFlowsOf } from '../../production/bundles/flow'
import { readOperationsOf } from '../../production/scans/store'
import { orderChecksOf, standingChecksOf, type CheckWay } from './basket-check'
import type { Reader } from './store'

/**
 * "This basket waits for its final inspection": the ONE answer of every screen (the basket's page, its card, Quality check, Today), of the inspection
 * itself and of a basket's Done.
 *
 * A product with a sampling plan (or an order whose whole-order check is under way) is not checked with the points on the basket's page but on the
 * inspection's own page, a lot at a time. Its baskets come to the quality step and WAIT there:
 *
 *   the inspection   counts the garments that stand at the quality step as finished: they are what it looks at (./inspections.ts, ./bench.ts)
 *   opened           it keeps which baskets it looks at (./lot-baskets.ts): one that comes later waits for its own
 *   passed           it writes the Done of those baskets itself (production/baskets/passed-lot.ts): they go on with its result, and wait for their
 *                    release (`toRelease`)
 *   a Done before    is refused in words (production/scans/hooks/checklist.ts), and Packing takes no basket whose quality step nobody did
 *
 * A look is over, and the basket waits for a new one, when it went back since, when its Done was taken back, or when garments of it were released and
 * that release was taken back.
 *
 * Baskets that were pressed Done at the quality step before this rule stand further on: their garments count as finished as they always did, so
 * the inspection of their order opens for them as before (`gone`), and nothing is locked. One that a hand moved past the quality step with no Done there
 * (`carried`) waits too, and is brought back to be looked at.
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
  /** Until when no look at it counts: it was sent back to be mended, or its Done was taken back; also before it was split off its parent. Null: never. */
  readonly since: Date | null
  /** The baskets it was split off, the nearest first: a look at one of those before the split was a look at these garments. */
  readonly from: readonly { readonly bundleId: string; readonly at: Date }[]
}

interface PastBasket {
  readonly bundleId: string
  readonly code: string
  readonly garments: number
}

export interface WaitingOrder {
  readonly workOrderId: string
  /** Its baskets at the quality step, the oldest first. */
  readonly baskets: readonly WaitingBasket[]
  /** The baskets that passed the checked step with no inspection or check that looked at them: an inspection may look at them where they stand. */
  readonly gone: readonly PastBasket[]
  /** The garments of those. */
  readonly past: number
  /** The baskets that stand past the quality step though nobody reported them there. */
  readonly carried: readonly PastBasket[]
  /** The baskets whose quality step nobody did since they were last mended, wherever they stand, and that no check or inspection looked at. */
  readonly unchecked: readonly string[]
  /** The baskets a passed inspection looked at whose release is still to come, with that inspection. */
  readonly toRelease: readonly { readonly bundleId: string; readonly inspectionId: string }[]
}

const COUNTS = { id: true, kind: true, bundleId: true, workOrderOperationId: true, correctsId: true, goodQuantity: true, scrapQuantity: true, reworkQuantity: true, workerId: true, stationId: true, deviceId: true, clientScanId: true, deviceTime: true, serverTime: true } as const

/** The whole baskets of these work orders, the oldest first, with where they stand and what of them is good at the step an inspection looks at. */
export async function basketsOf(db: Reader, workOrderIds: readonly string[]) {
  const bundles = await db.bundle.findMany({ where: { workOrderId: { in: [...workOrderIds] }, status: 'ACTIVE', part: null }, select: { id: true, code: true, quantity: true, workOrderId: true, workOrderSizeId: true, parentBundleId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (bundles.length === 0) return []
  const ids = bundles.map((bundle) => bundle.id)
  const operations = await readOperationsOf(db, [...workOrderIds])
  const edits = await readEdits(db, ids)
  const splits = new Map((await db.bundle.findMany({ where: { workOrderId: { in: [...workOrderIds] }, parentBundleId: { not: null } }, select: { id: true, parentBundleId: true, createdAt: true } })).map((row) => [row.id, { bundleId: row.parentBundleId!, at: row.createdAt }]))
  const fromOf = (bundleId: string): { readonly bundleId: string; readonly at: Date }[] => {
    const out: { bundleId: string; at: Date }[] = []
    for (let split = splits.get(bundleId); split && out.length < 8; split = splits.get(split.bundleId)) out.push(split)
    return out
  }
  const read = [...new Set([...ids, ...ids.flatMap((id) => fromOf(id).map((before) => before.bundleId))])]
  const moves = await readMoves(db, read)
  const scans = (await db.operationScan.findMany({ where: { bundleId: { in: read }, kind: { in: ['REPORT', 'CORRECTION', 'UNDO'] } }, select: COUNTS, orderBy: [{ serverTime: 'asc' }, { id: 'asc' }] })) as unknown as ScanFact[]
  const standing = standingScans(scans)
  const flows = await bundleFlowsOf(db, bundles, operations, standing)
  const undoneOf = new Map<string, ScanFact[]>()
  for (const scan of scans) if (scan.kind === 'UNDO') undoneOf.set(scan.bundleId, [...(undoneOf.get(scan.bundleId) ?? []), scan])
  /** When a basket was last sent back to be mended, or its Done taken back, until a moment (the split of a part, which takes it along): 0, never. */
  const overOf = (bundleId: string, route: readonly ScanOperation[], step: ScanOperation | null, until: number): number => {
    const checked = checkedBasketOf(bundleId, route, (moves.get(bundleId) ?? []).filter((move) => move.serverTime.getTime() <= until), step)
    const undone = (undoneOf.get(bundleId) ?? []).flatMap((scan) => (scan.serverTime.getTime() <= until && checked.upTo.includes(scan.workOrderOperationId) ? [scan.serverTime.getTime()] : []))
    return Math.max(0, ...undone, checked.since?.getTime() ?? 0)
  }
  return bundles.map((bundle) => {
    const route = basketRoute(operations.get(bundle.workOrderId) ?? [], edits.get(bundle.id) ?? [])
    const own = moves.get(bundle.id) ?? []
    // On a routing with no quality step the garments good at its last step are what an inspection looks at: such a basket waits nowhere.
    const step = checkedOperationOf(route)
    const checked = checkedBasketOf(bundle.id, route, own, step)
    const waitsAt = passStepOf(route)
    // A part that was split off goes on from what its parent had reported (production/bundles/flow.ts).
    const reports = flows.get(bundle.id)!.standing
    const { operationId: place, how } = basketPlace(route, reports, bundle.id, own)
    const placeSeq = place === null ? Number.POSITIVE_INFINITY : (route.find((operation) => operation.id === place)?.seq ?? 0)
    // Good at the latest of the steps from the checked one: what was lost after it is off. A routing nobody scans counts as made.
    const after = stepsFromChecked(route).flatMap((operation) => reports.get(standingKey(bundle.id, operation.id)) ?? [])
    const from = fromOf(bundle.id)
    const over = Math.max(overOf(bundle.id, route, step, Number.POSITIVE_INFINITY), ...from.map((before) => overOf(before.bundleId, route, step, before.at.getTime())))
    const garments = step ? garmentsAt(bundle, route, step.id, flows.get(bundle.id)!) : bundle.quantity
    const good = step ? (after.at(-1)?.goodQuantity ?? 0) : bundle.quantity
    const here = waitsAt !== null && place === waitsAt.id
    const report = step ? (reports.get(standingKey(bundle.id, step.id)) ?? null) : null
    // Reported since they were last mended. A move on is no proof, whoever wrote it: a hand writes the same row as a second Done. Behind a second Done
    // here a check or an inspection stands, and that is asked by itself (`seen`).
    const done = report !== null && report.serverTime.getTime() > over
    // By its scans alone it went on once it was reported there, whatever step before was never reported; sent back by hand it is away until it returns.
    const beyond = step === null || placeSeq > step.seq || (how === 'SCANS' && after.length > 0)
    return {
      bundle,
      from,
      passStepId: waitsAt?.id ?? null,
      single: { ...checked, passStepId: waitsAt?.id ?? null },
      since: over > 0 ? new Date(over) : null,
      reported: report,
      done,
      here,
      beyond,
      garments,
      good,
      /** The good garments of it now, wherever it stands. */
      now: !here && beyond && good > 0 ? good : garments,
    }
  })
}

/** The passed inspections of whole lots, the newest first, each with what was released from it and taken back again, by cell. */
async function passedLots(db: Reader, workOrderIds: readonly string[]) {
  const lots = await db.inspection.findMany({ where: { workOrderId: { in: [...workOrderIds] }, bundleId: null, status: 'PASSED' }, select: { id: true, workOrderId: true, lotSize: true, lotBaskets: true }, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }] })
  const releases = lots.length === 0 ? [] : await db.qualityRelease.findMany({ where: { inspectionId: { in: lots.map((lot) => lot.id) }, bundleId: null }, select: { inspectionId: true, workOrderSizeId: true, quantity: true, reversals: { select: { quantity: true } } } })
  return lots.map((lot) => {
    const own = releases.filter((release) => release.inspectionId === lot.id)
    const sums = (cellId?: string) =>
      own.filter((release) => cellId === undefined || release.workOrderSizeId === cellId).reduce((sum, release) => ({ released: sum.released + release.quantity, takenBack: sum.takenBack + release.reversals.reduce((back, row) => back + row.quantity, 0) }), { released: 0, takenBack: 0 })
    return { id: lot.id, workOrderId: lot.workOrderId, lotSize: lot.lotSize, old: lot.lotBaskets === null, baskets: lotBasketsOf(lot.lotBaskets), sums }
  })
}

/** The garments that stand at the quality step of a work order and were never reported there: the inspection may look at them. */
export async function garmentsAtQuality(db: Reader, workOrderId: string): Promise<number> {
  return (await basketsOf(db, [workOrderId])).reduce((sum, row) => sum + (row.here && row.reported === null ? row.garments : 0), 0)
}

/** What of these work orders waits for a final inspection on its own page, or for the release after it. An order that is checked on its baskets is left out. */
export async function waitForInspection(db: Reader, workOrderIds: readonly string[]): Promise<(WaitingOrder & { readonly check: OrderCheck })[]> {
  const checks = await orderChecksOf(db, workOrderIds)
  const orders = await atQuality(db, [...checks.keys()])
  return orders.filter((order) => order.baskets.length + order.gone.length + order.carried.length + order.toRelease.length > 0).map((order) => ({ ...order, check: checks.get(order.workOrderId)! }))
}

/** The same of any work order, also one that no plan names: what an inspection of a lot opened now can look at. */
export async function atQuality(db: Reader, workOrderIds: readonly string[]): Promise<WaitingOrder[]> {
  if (workOrderIds.length === 0) return []
  const rows = await basketsOf(db, workOrderIds)
  const lots = await passedLots(db, workOrderIds)
  // Checked on the basket's own page: that check speaks of it.
  const alone = await standingChecksOf(db, rows.flatMap((row) => (row.passStepId === null ? [] : [row.single])))
  return workOrderIds.map((workOrderId) => {
    const own = rows.filter((row) => row.bundle.workOrderId === workOrderId)
    const passed = lots.filter((lot) => lot.workOrderId === workOrderId)
    // The newest passed inspection that looked at each basket as it stands now, and what became of its garments since.
    const lookOf = new Map(own.flatMap((row) => {
      const lot = passed.find((one) => lookedAt(one.baskets, { bundleId: row.bundle.id, from: row.from, garments: row.now, since: row.since }))
      return lot ? [[row.bundle.id, lot.id] as const] : []
    }))
    const stateOf = new Map(
      passed.flatMap((lot) =>
        [...new Set(own.map((row) => row.bundle.workOrderSizeId))].flatMap((cellId) => {
          const looked = own.filter((row) => row.bundle.workOrderSizeId === cellId && lookOf.get(row.bundle.id) === lot.id)
          return [...afterPass(looked.map((row) => ({ bundleId: row.bundle.id, garments: row.now })), lot.sums(cellId))]
        }),
      ),
    )
    const seen = (bundleId: string) => (lookOf.has(bundleId) && stateOf.get(bundleId) !== 'AGAIN') || alone.has(bundleId)
    const baskets = own
      .filter((row) => row.here && row.garments > 0 && !seen(row.bundle.id))
      .map((row): WaitingBasket => ({ bundleId: row.bundle.id, code: row.bundle.code, workOrderId, workOrderSizeId: row.bundle.workOrderSizeId, passStepId: row.passStepId!, garments: row.garments, cameBack: row.reported !== null, since: row.since, from: row.from }))
    const past = (row: (typeof own)[number], garments: number): PastBasket => ({ bundleId: row.bundle.id, code: row.bundle.code, garments })
    // Went on with no inspection that named them: less what inspections of before the names looked at, by number alone (the oldest baskets first). What was released and
    // taken back is looked at again.
    const numbered = passed.filter((lot) => lot.old)
    let left = numbered.reduce((sum, lot) => sum + lot.lotSize - lot.sums().takenBack, 0)
    const counted: (typeof own)[number][] = []
    const gone = own.flatMap((row) => {
      if (row.here || !row.beyond || row.good <= 0 || seen(row.bundle.id)) return []
      const taken = Math.min(left, row.good)
      left -= taken
      if (taken > 0) counted.push(row)
      return taken < row.good ? [past(row, row.good - taken)] : []
    })
    const open = numbered.find((lot) => lot.lotSize > lot.sums().released)
    const byNumber = open ? [...new Set(counted.map((row) => row.bundle.workOrderSizeId))].flatMap((cellId) => waitingBaskets(counted.filter((row) => row.bundle.workOrderSizeId === cellId).map((row) => ({ bundleId: row.bundle.id, garments: row.good })), numbered.reduce((sum, lot) => sum + lot.sums(cellId).released - lot.sums(cellId).takenBack, 0))) : []
    return {
      workOrderId,
      baskets,
      gone,
      past: gone.reduce((sum, basket) => sum + basket.garments, 0),
      carried: own.filter((row) => !row.here && row.beyond && row.good <= 0 && row.reported === null && row.garments > 0 && !seen(row.bundle.id)).map((row) => past(row, row.garments)),
      unchecked: own.filter((row) => row.passStepId !== null && !row.done && !seen(row.bundle.id)).map((row) => row.bundle.id),
      toRelease: [...[...stateOf].flatMap(([bundleId, state]) => (state === 'RELEASE' ? [{ bundleId, inspectionId: lookOf.get(bundleId)! }] : [])), ...byNumber.map((bundleId) => ({ bundleId, inspectionId: open!.id }))],
    }
  })
}

/**
 * What a next inspection of this order can look at: every basket that is there, but not the ones that an open inspection looks at already. One opened before
 * inspections named their baskets says only how many: that number is taken off the baskets that came first, each only when it covers the whole basket.
 */
export function freeBaskets(order: WaitingOrder | undefined, open: readonly { readonly lotSize: number; readonly lotBaskets: unknown }[]): readonly PastBasket[] {
  const looked = new Set(open.flatMap((row) => lotBasketsOf(row.lotBaskets).map((basket) => basket.bundleId)))
  let byNumber = open.reduce((sum, row) => sum + (row.lotBaskets === null ? row.lotSize : 0), 0)
  return (order ? [...order.baskets, ...order.gone] : []).filter((basket) => {
    if (looked.has(basket.bundleId)) return false
    if (byNumber < basket.garments) {
      byNumber = 0
      return true
    }
    byNumber -= basket.garments
    return false
  })
}

/** The baskets of an order as a person picks them for an inspection: the ones at the quality step one by one, the ones that went past it together. */
export function lotToPick(order: WaitingOrder | undefined, open: readonly { readonly lotSize: number; readonly lotBaskets: unknown }[]) {
  const looked = new Set(open.flatMap((row) => lotBasketsOf(row.lotBaskets).map((basket) => basket.bundleId)))
  const gone = (order?.gone ?? []).filter((basket) => !looked.has(basket.bundleId))
  return {
    baskets: (order?.baskets ?? []).map(({ bundleId, code, garments }) => ({ bundleId, code, garments, open: looked.has(bundleId) })),
    past: gone.reduce((sum, basket) => sum + basket.garments, 0),
    pastIds: gone.map((basket) => basket.bundleId),
    free: freeBaskets(order, open).reduce((sum, basket) => sum + basket.garments, 0),
  }
}

/**
 * How a basket at `operationId` stands to the final inspection of its order: WAITS at the quality step for it; SIGN at the quality step of a basket that is
 * checked on its own page and came back there: who checks it signs it again, no plain second Done says so; NOT_CHECKED behind that step, which
 * nobody did since it was last mended, wherever it stands and however its product is checked; null: neither. `way`: how it is checked, when the
 * caller read it already (production/checklists/tiles.ts).
 */
export async function inspectionStateOf(db: Reader, basket: { readonly workOrder: { readonly id: string; readonly styleId: string; readonly companyId: string }; readonly bundleId: string; readonly route: readonly ScanOperation[]; readonly operationId: string; readonly way: CheckWay | null }): Promise<'WAITS' | 'SIGN' | 'NOT_CHECKED' | null> {
  if (basket.way !== null) {
    if (basket.way.way === 'TILES') {
      const [order] = await atQuality(db, [basket.workOrder.id])
      return order?.baskets.some((row) => row.bundleId === basket.bundleId && row.cameBack) ? 'SIGN' : null
    }
    if (basket.way.why === 'PART') return null
    return (await waitForInspection(db, [basket.workOrder.id])).some((order) => order.baskets.some((row) => row.bundleId === basket.bundleId)) ? 'WAITS' : null
  }
  return isPastQuality(basket.route, basket.operationId) && (await uncheckedOf(db, basket.workOrder.id)).has(basket.bundleId) ? 'NOT_CHECKED' : null
}

/** Whether a step stands behind the quality step of the route. An extra operation stands outside the route (its number says nothing): a fix is made and reported before the inspection as well. */
export function isPastQuality(route: readonly ScanOperation[], operationId: string | null): boolean {
  const passStep = passStepOf(route)
  const step = route.find((operation) => operation.id === operationId)
  return passStep !== null && step !== undefined && !step.unplanned && step.seq > passStep.seq
}

/**
 * The baskets of an order that nobody checked as they are now, wherever they stand and whatever reason passes another step that was left out. (A basket of
 * parts is no garment to check, and is not among these; one that somebody looked at where it stands is not either.)
 */
export async function uncheckedOf(db: Reader, workOrderId: string): Promise<ReadonlySet<string>> {
  return new Set((await atQuality(db, [workOrderId]))[0]?.unchecked ?? [])
}
