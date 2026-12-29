import type { Prisma } from '@nexus/factory-db'
import { workOrderWhere } from '../work-orders/scope' // B-PR-03
import { customerOfRow, workOrderCustomers } from '../work-orders/customers' // F-PR-17
import { daysLate } from '@nexus/factory-domain/production/work-orders/machine'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import { wipOf, type Wip, type WipRework } from '@nexus/factory-domain/production/scans/wip'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { officeOf, scanWorkOrder } from './access'
import { readCorrectionRequests } from './corrections-store'
import { dayOrNull } from '../work-orders/store'
import { readCells, readCellsOfWorkOrders, readLines, readOperations, readOperationsOf, readStations, readWorkOrderScans, readWorkOrderScansOf, SCAN_HEADER, type OperationRow, type Reader, type ScanHeader, type ScanRow, type StationRow } from './store'
// owb-fl2 (S5): a basket moved INTO a step by hand waits there (factory-domain wipOf `moved`).
import { basketPlace } from '@nexus/factory-domain/production/baskets/place'
import { basketRoute } from '@nexus/factory-domain/production/baskets/route'
import { standingScans as standingOfScans } from '@nexus/factory-domain/production/scans/rules'
import { readEdits, readMoves, type EditRow, type MoveRow } from '../baskets/store'
import { sitesToday } from '../../../core/today'

/**
 * Work in progress from the floor's scans (B-W1-42; MES-167, MES-079; A2 SCR-072 "Bundles & progress", SCR-073 "Work in
 * progress"; design production.floor fn-wip, workorder wo-flow; Owner answers W1, F2): per operation and cell of one work
 * order, per operation of every open work order of the caller's sites, and the size grid's sewn and finished garments
 * for the work order record (work-orders views.ts). Figures are sums of the standing reports of ACTIVE bundles
 * (factory-domain production/scans/wip); per line where the reporting station sits on one; never per person or per
 * station (Statuto dei Lavoratori art. 4). W2b (B-W2b-10): split bundles through their flows and the rework orders count
 * (an open rework holds its garments in rework where they were found; a DONE one gives back its good and scrapped).
 */

const OPEN = ['RELEASED', 'IN_PROGRESS'] as const

/**
 * The work order's bundles as WIP reads them (B-W2b-10): ACTIVE and VOID, as cut, with the bundle each was split from and
 * when it was made (factory-domain wipOf reads each through its flow: a split parent counts its live garments, a child
 * stands in its parent's place where the parent passed its garments before the split).
 */
const WIP_BUNDLE = { id: true, workOrderSizeId: true, part: true, quantity: true, status: true, parentBundleId: true, createdAt: true } as const satisfies Prisma.BundleSelect
async function wipBundles(db: Reader, workOrderId: string) {
  return db.bundle.findMany({ where: { workOrderId }, select: WIP_BUNDLE, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
}

/** The work order's rework orders that are not CANCELLED (B-W2b-10: WIP and progress count them). */
const WIP_REWORK = { id: true, workOrderSizeId: true, bundleId: true, sourceScanId: true, foundAtOperationId: true, reworkAtOperationId: true, status: true, quantity: true, goodQuantity: true, scrapQuantity: true, reasonCode: true, createdAt: true } as const satisfies Prisma.ReworkOrderSelect
export async function wipReworks(db: Reader, workOrderId: string): Promise<WipRework[]> {
  return db.reworkOrder.findMany({
    where: { workOrderId, status: { not: 'CANCELLED' } },
    select: WIP_REWORK,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
}

/** The WIP of one work order, as factory-domain counts it (its scans, its bundles through their flows, its rework orders). */
export async function wipFor(db: Reader, workOrder: Pick<ScanHeader, 'id' | 'siteId'>): Promise<Wip> {
  const operations = await readOperations(db, workOrder.id)
  const cells = await readCells(db, workOrder.id)
  const bundles = await wipBundles(db, workOrder.id)
  const scans = await readWorkOrderScans(db, workOrder.id)
  const reworks = await wipReworks(db, workOrder.id)
  const stations = await readStations(db, scans.map((scan) => scan.stationId))
  // owb-fl2: each basket placed by a hand move, at the step the move put it (its own route; with no move: none, today's WIP).
  const movesOf = await readMoves(db, bundles.map((bundle) => bundle.id))
  const editsOf = movesOf.size > 0 ? await readEdits(db, [...movesOf.keys()]) : new Map<string, EditRow[]>()
  return wipOfRead({ operations, cells, bundles, scans, reworks, stations, movesOf, editsOf })
}

/** A work order's WIP from what wipFor read (gh-s4 (speed sweep S4): wipFor and scanProgressOfMany count the same way). */
function wipOfRead(read: {
  readonly operations: OperationRow[]
  readonly cells: Awaited<ReturnType<typeof readCells>>
  readonly bundles: Awaited<ReturnType<typeof wipBundles>>
  readonly scans: ScanRow[]
  readonly reworks: WipRework[]
  readonly stations: ReadonlyMap<string, StationRow>
  readonly movesOf: ReadonlyMap<string, MoveRow[]>
  readonly editsOf: ReadonlyMap<string, EditRow[]>
}): Wip {
  const { operations, cells, bundles, scans, reworks, stations, movesOf, editsOf } = read
  const moved = new Map<string, string | null>()
  if (movesOf.size > 0) {
    const standing = standingOfScans(scans)
    for (const [bundleId, moves] of movesOf) {
      const place = basketPlace(basketRoute(operations, editsOf.get(bundleId) ?? []), standing, bundleId, moves)
      if (place.how === 'MOVE') moved.set(bundleId, place.operationId)
    }
  }
  return wipOf({ operations, cells, bundles, scans, reworks, lineOf: (stationId) => stations.get(stationId)?.lineId ?? null, ...(moved.size > 0 ? { moved } : {}) })
}

/** The work order's rework at a glance (B-W2b-10): open rework orders and their garments, and what DONE ones gave back. */
function reworkSummaryOf(reworks: readonly WipRework[]) {
  const open = reworks.filter((rework) => rework.status === 'OPEN' || rework.status === 'IN_PROGRESS')
  const done = reworks.filter((rework) => rework.status === 'DONE')
  return {
    open: open.length,
    inRework: open.reduce((sum, rework) => sum + rework.quantity, 0),
    done: done.length,
    good: done.reduce((sum, rework) => sum + rework.goodQuantity, 0),
    scrapped: done.reduce((sum, rework) => sum + rework.scrapQuantity, 0),
  }
}

/**
 * The size grid's bundled, sewn and finished garments per cell (the work order record's progress): bundled from the
 * ACTIVE whole-garment bundles, sewn and finished from the scans.
 */
export async function scanProgressOf(
  db: Reader,
  workOrder: Pick<ScanHeader, 'id' | 'siteId'>,
): Promise<Map<string, CellProgress>> {
  return progressOf(await wipFor(db, workOrder))
}

/** A cell's garments in progress: `finished` at the last scanned step; `checked` at the quality step before packing, or the last one. */
export interface CellProgress {
  readonly bundled: number
  readonly sewn: number | null
  readonly finished: number | null
  /** Good at the checked step (factory-domain scans/rules checkedOperationOf): garment labels and the final check count these. */
  readonly checked: number | null
}

function progressOf(wip: Wip): Map<string, CellProgress> {
  const checked = new Map(wip.checked.map((cell) => [cell.workOrderSizeId, cell.good]))
  return new Map(wip.cells.map((cell) => [cell.workOrderSizeId, { bundled: cell.bundled, sewn: cell.sewn, finished: cell.finished, checked: wip.checkedOperationId === null ? null : (checked.get(cell.workOrderSizeId) ?? 0) }]))
}

/**
 * gh-s4 (speed sweep S4): `scanProgressOf` of several work orders, by work order: each kind of row read once for all of them
 * (operations, cells, bundles, scans, rework orders, stations, basket moves and route edits), then each work order's WIP
 * counted from its own rows, in the order its own reads give them, as wipFor counts it.
 */
export async function scanProgressOfMany(db: Reader, workOrders: readonly Pick<ScanHeader, 'id' | 'siteId'>[]): Promise<Map<string, Map<string, CellProgress>>> {
  return new Map([...(await wipForWorkOrders(db, workOrders))].map(([id, wip]) => [id, progressOf(wip)]))
}

/**
 * gh-s4 (speed sweep S4, S1b): `wipFor` of several work orders, by work order (in the order asked): each kind of row read once for
 * all of them, then each work order's WIP counted from its own rows, in the order its own reads give them (wipOfRead).
 */
export async function wipForWorkOrders(db: Reader, workOrders: readonly Pick<ScanHeader, 'id' | 'siteId'>[]): Promise<Map<string, Wip>> {
  const ids = [...new Set(workOrders.map((workOrder) => workOrder.id))]
  const out = new Map<string, Wip>()
  if (ids.length === 0) return out
  const operations = await readOperationsOf(db, ids)
  const cells = await readCellsOfWorkOrders(db, ids)
  const bundles = await db.bundle.findMany({ where: { workOrderId: { in: ids } }, select: { ...WIP_BUNDLE, workOrderId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const scans = await readWorkOrderScansOf(db, ids)
  const reworks = await db.reworkOrder.findMany({ where: { workOrderId: { in: ids }, status: { not: 'CANCELLED' } }, select: { ...WIP_REWORK, workOrderId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const stations = await readStations(db, [...scans.values()].flatMap((rows) => rows.map((scan) => scan.stationId)))
  const movesOf = await readMoves(db, bundles.map((bundle) => bundle.id))
  const editsOf = movesOf.size > 0 ? await readEdits(db, [...movesOf.keys()]) : new Map<string, EditRow[]>()
  for (const id of ids) {
    const mine = bundles.filter((bundle) => bundle.workOrderId === id).map(({ workOrderId: _workOrderId, ...bundle }) => bundle)
    const own = new Set(mine.map((bundle) => bundle.id))
    out.set(
      id,
      wipOfRead({
        operations: operations.get(id) ?? [],
        cells: cells.get(id) ?? [],
        bundles: mine,
        scans: scans.get(id) ?? [],
        reworks: reworks.filter((rework) => rework.workOrderId === id).map(({ workOrderId: _workOrderId, ...rework }) => rework),
        stations,
        movesOf: new Map([...movesOf].filter(([bundleId]) => own.has(bundleId))),
        editsOf,
      }),
    )
  }
  return out
}

/** One work order's WIP for the office (SCR-072): operations × cells, lines, bundles, the size grid, corrections waiting. */
export async function workOrderWip(caller: CommandCaller, workOrderId: string) {
  officeOf(caller)
  const workOrder = await scanWorkOrder(caller, workOrderId, WORKORDERS_VIEW)
  return caller.withClient(async (db) => {
    const wip = await wipFor(db, workOrder)
    const cells = new Map((await readCells(db, workOrder.id)).map((cell) => [cell.id, cell]))
    const lines = await readLines(db, workOrder.siteId)
    const operations = await readOperations(db, workOrder.id)
    const waiting = await readCorrectionRequests(db, { siteIds: [workOrder.siteId], workOrderId: workOrder.id, status: 'PENDING' })
    const reworks = await wipReworks(db, workOrder.id)
    return {
      workOrder: { id: workOrder.id, number: workOrder.number, status: workOrder.status, siteId: workOrder.siteId },
      operations: wip.operations.map((row) => ({
        ...row,
        workCentreKind: operations.find((operation) => operation.id === row.operationId)?.workCentreKind ?? 'SEWING',
        lines: row.lines.map((line) => ({ ...line, code: lines.get(line.lineId)?.code ?? '', name: lines.get(line.lineId)?.name ?? '' })),
        cells: row.cells.map((cell) => ({ ...cell, colourwayCode: cells.get(cell.workOrderSizeId)?.colourwayCode ?? '', size: cells.get(cell.workOrderSizeId)?.size ?? '' })),
      })),
      cells: wip.cells.map((cell) => ({ ...cell, colourwayCode: cells.get(cell.workOrderSizeId)?.colourwayCode ?? '', size: cells.get(cell.workOrderSizeId)?.size ?? '' })),
      finalOperationId: wip.finalOperationId,
      sewnOperationId: wip.sewnOperationId,
      allFinished: wip.allFinished,
      /** Every cell finished and the work order in progress: the office completes it (POST /production/work-orders/:id/complete). */
      readyToComplete: wip.allFinished && workOrder.status === 'IN_PROGRESS',
      correctionsWaiting: waiting.length,
      /** B-W2b-10: the rework orders (open ones and what DONE ones gave back); the operations and cells count them too. */
      rework: reworkSummaryOf(reworks),
    }
  })
}

/**
 * Every open work order of the caller's sites with its operations' WIP (SCR-073 "Floor now"; no cells, no person, no
 * station): what it is (style, site, due date and days late, pieces and finished garments) and, per operation, the pieces
 * arrived, waiting, good, scrap and rework, its bundles, and the good per line (F2: output per line only). B-PR-03: only
 * the work orders of the customers the caller reaches (the brand wall), or one customer's when asked.
 */
export async function siteWip(caller: CommandCaller, query: { readonly siteId?: string | undefined; readonly partyId?: string | undefined; readonly limit: number; readonly offset?: number | undefined }) {
  const context = officeOf(caller)
  return caller.withClient(async (db) => {
    const today = await sitesToday(db, serverClock.now())
    // F-PR-17 (production plan §5 "Floor now: held work shown; no silent cap", 09-design R11): held work orders are on the floor
    // too (with their reason), and the answer says how many there are in all, so the page writes "100 of 143 · Show more".
    const where: Prisma.WorkOrderWhereInput = { AND: [workOrderWhere(actorOf(context), WORKORDERS_VIEW), { status: { in: [...OPEN, 'ON_HOLD' as const] } }, query.siteId ? { siteId: query.siteId } : {}, query.partyId ? { partyId: query.partyId } : {}] }
    const total = await db.workOrder.count({ where })
    // B-PR-33 (production plan §5 "held work orders in WIP"): how many of them are on hold, counted in full like the total.
    const held = await db.workOrder.count({ where: { AND: [where, { status: 'ON_HOLD' }] } })
    const workOrders = await db.workOrder.findMany({
      where,
      select: { ...SCAN_HEADER, dueDate: true, priority: true, holdReason: true, site: { select: { code: true } }, style: { select: { code: true, name: true } }, sizes: { select: { quantity: true } } },
      orderBy: [{ dueDate: 'asc' }, { number: 'asc' }, { id: 'asc' }],
      skip: query.offset ?? 0,
      take: query.limit,
    })
    const customers = await workOrderCustomers(db, workOrders.map((workOrder) => workOrder.id)) // F-PR-17: the Customer on each row
    const lines = new Map<string, Map<string, { id: string; code: string; name: string }>>()
    const rows = []
    for (const workOrder of workOrders) {
      const wip = await wipFor(db, workOrder)
      if (!lines.has(workOrder.siteId)) lines.set(workOrder.siteId, await readLines(db, workOrder.siteId))
      const siteLines = lines.get(workOrder.siteId)!
      const dueDate = dayOrNull(workOrder.dueDate)
      const finished = wip.cells.some((cell) => cell.finished !== null) ? wip.cells.reduce((sum, cell) => sum + (cell.finished ?? 0), 0) : null
      rows.push({
        workOrder: { id: workOrder.id, number: workOrder.number, status: workOrder.status, siteId: workOrder.siteId },
        // F-PR-17: why a held one waits (its hold's reason, as the work order keeps it), and its one customer.
        holdReason: workOrder.status === 'ON_HOLD' ? workOrder.holdReason : null,
        ...customerOfRow(customers, workOrder.id),
        siteCode: workOrder.site.code,
        style: { code: workOrder.style.code, name: workOrder.style.name },
        dueDate,
        daysLate: daysLate(workOrder.status, dueDate, today.of(workOrder.siteId)),
        priority: workOrder.priority,
        pieces: workOrder.sizes.reduce((sum, cell) => sum + cell.quantity, 0),
        finished,
        operations: wip.operations.map((row) => ({
          operationId: row.operationId,
          seq: row.seq,
          code: row.code,
          name: row.name,
          scanRequired: row.scanRequired,
          unplanned: row.unplanned,
          final: row.final,
          arrived: row.arrived,
          waiting: row.waiting,
          good: row.good,
          scrap: row.scrap,
          rework: row.rework,
          bundles: { ...row.bundles },
          lines: row.lines.map((line) => ({ ...line, code: siteLines.get(line.lineId)?.code ?? '', name: siteLines.get(line.lineId)?.name ?? '' })),
        })),
        allFinished: wip.allFinished,
      })
    }
    return { workOrders: rows, total, held }
  })
}
