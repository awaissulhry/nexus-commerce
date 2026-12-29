import type { Prisma } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { businessDayRange, toUtcIso, type BusinessDate } from '@nexus/factory-domain/core/time'
// N33: the filter bar above the list.
import { CUTTING_FILTERS, type CuttingState } from '@nexus/factory-domain/views/filters/lists/production'
import { dayPasses, type Ask, type DayAsk } from '@nexus/factory-domain/views/filters/spec'
import { quantityText } from '@nexus/factory-domain/inventory/ledger/moves'
import { fixedRatio, type Uom } from '@nexus/factory-domain/product/units/units'
import { PRODUCTION_CUTTING_VIEW } from '@nexus/factory-domain/production/cutting/permissions'
import { cellProgress, type PlannedPart } from '@nexus/factory-domain/production/cutting/rules'
import type { WorkOrderStatus } from '@nexus/factory-domain/production/work-orders/machine'
import { Dec, ZERO, type Decimal } from '@nexus/factory-domain/tax/decimal'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf, choiceOf, dayWhere, filterWhere } from '../../../platform/list-filters/where' // N33
import { workOrderYieldsOf } from '../yield/views'
import type { CUT_STATES, CUT_VIEWS } from './contract'
import { liveOf, readCellsOf, readEntriesOf, readPieces, readPlannedPartsOf, readStations, type CellRow, type EntryRow, type Reader } from './store'
import { workOrderWhere } from '../work-orders/scope' // B-PR-04b
import { customerOfRow, workOrderCustomers } from '../work-orders/customers' // F-PR-02
import { onItsClock, sitesToday, type GroupToday } from '../../../core/today'

/**
 * The cutting office (B-W2a-60; design production.cutting, SCR-238; MES-056, MES-057): one cut per work order whose parts
 * are cut from hides — W2a has no cut order of its own (a cut order that groups work orders comes with fabric lays,
 * MES-034, W2b) — with where it stands (waiting, cutting, cut, held), its leathers and shade lots, garments and pieces
 * planned and cut, the hides and area its live entries used, the hides allocated to it, its yield against the plan, the
 * tables it was cut at and its open recuts; and the tiles (waiting, cutting, held, pieces, hides and area cut today).
 * Office only, with production.cutting.view over the work orders' companies and sites. Per work order, table and lot:
 * never who cut (Statuto dei Lavoratori art. 4; SCM-255). No money.
 */

type CutState = (typeof CUT_STATES)[number]
type CutView = (typeof CUT_VIEWS)[number]

function officeOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context || context.audience !== 'office') throw new ForbiddenError()
  return context
}

const unique = (values: Iterable<string | null | undefined>): string[] => [...new Set([...values].filter((value): value is string => typeof value === 'string'))]
const text = (value: Decimal) => quantityText(value.toString())
const day = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null)

/** The statuses each view reads (a cut belongs to a released work order; a completed one only counts as cut). */
const STATUSES: Readonly<Record<CutView, readonly WorkOrderStatus[]>> = {
  open: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD'],
  waiting: ['RELEASED', 'IN_PROGRESS'],
  cutting: ['RELEASED', 'IN_PROGRESS'],
  cut: ['RELEASED', 'IN_PROGRESS', 'COMPLETED'],
  held: ['ON_HOLD'],
  all: ['RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED'],
}
const IN_VIEW: Readonly<Record<CutView, readonly CutState[]>> = {
  open: ['WAITING', 'CUTTING', 'HELD'],
  waiting: ['WAITING'],
  cutting: ['CUTTING'],
  cut: ['CUT'],
  held: ['HELD'],
  all: ['WAITING', 'CUTTING', 'CUT', 'HELD'],
}
/** N33: the open work orders are weighed so many at a time, every one of them (only the first 300 were: the rest was in no row, tile or filter). */
const CHUNK = 300

// ── N33 ──
/** A work order with a part cut from hides: this list's rows. */
export const HIDE_CUT: Prisma.WorkOrderWhereInput = { materials: { some: { bomLine: { is: { item: { is: { tracking: 'HIDE' } } } } } } }

/** The day a cut was last cut on (its newest entry, as the Date column). */
const lastCutIn = (days: { gte?: Date; lte?: Date; lt?: Date } | null): Prisma.WorkOrderWhereInput =>
  days === null ? { cutLogs: { none: {} } } : { AND: [{ cutLogs: { some: { serverTime: days } } }, ...(days.lt ? [{ cutLogs: { none: { serverTime: { gte: days.lt } } } }] : [])] }

/**
 * The filter bar's where for the work orders' cuts (the cut orders beside them in the list have their own: ../cutorders/read barWhere),
 * beside the list's wall. The state is computed (cutStateOf): it, and whether a late one is still to cut, is asked of the weighed rows.
 */
function barWhere(asks: ReadonlyMap<string, Ask>, today: BusinessDate, zone: string): Prisma.WorkOrderWhereInput {
  return filterWhere<typeof CUTTING_FILTERS, Prisma.WorkOrderWhereInput>(CUTTING_FILTERS, asks, {
    customer: ({ values }) => ({ partyId: { in: [...values] } }),
    state: null,
    // Every cut here is leather by hide: another kind is only a cut order's.
    kind: ({ values }) => (values.includes('LEATHER') ? {} : { id: { in: [] } }),
    material: ({ values }) => ({ materials: { some: { itemId: { in: [...values] }, bomLine: { is: { item: { is: { tracking: 'HIDE' } } } } } } }),
    lot: ({ values }) => ({ cutLogs: { some: { lotId: { in: [...values] }, reversalOfId: null, reversals: { none: {} } } } }),
    due: (ask) => dayWhere<Prisma.WorkOrderWhereInput>(ask, { today, column: (dueDate) => ({ dueDate }), open: { status: { in: [...STATUSES.open] } } }),
    date: (ask) => dayWhere<Prisma.WorkOrderWhereInput>(ask, { today, column: lastCutIn, zone }),
  })
}
// ── end N33 ──

/**
 * Where a work order's cutting stands: HELD while it is ON_HOLD; CUT when it is completed or every cell with hide-cut
 * parts has all its garments cut; WAITING while no live entry cut anything; else CUTTING.
 */
export function cutStateOf(status: WorkOrderStatus, progress: readonly { readonly toCut: number | null }[], liveEntries: number): CutState {
  if (status === 'ON_HOLD') return 'HELD'
  const counted = progress.filter((cell) => cell.toCut !== null)
  if (status === 'COMPLETED' || (counted.length > 0 && counted.every((cell) => cell.toCut === 0))) return 'CUT'
  return liveEntries === 0 ? 'WAITING' : 'CUTTING'
}

interface Weighed {
  readonly workOrder: HeaderRow
  readonly planned: PlannedPart[]
  readonly cells: CellRow[]
  readonly live: EntryRow[]
  readonly all: EntryRow[]
  readonly progress: ReturnType<typeof cellProgress>
  readonly pieces: Awaited<ReturnType<typeof readPieces>>
  readonly state: CutState
}

const HEADER = {
  id: true,
  companyId: true,
  siteId: true,
  number: true,
  batchNumber: true,
  status: true,
  styleId: true,
  styleRevisionId: true,
  dueDate: true,
  priority: true,
  holdReason: true,
} as const satisfies Prisma.WorkOrderSelect
type HeaderRow = Prisma.WorkOrderGetPayload<{ select: typeof HEADER }>

export interface CutsQuery {
  readonly siteId?: string | undefined
  readonly view: CutView
  readonly q?: string | undefined
  /** B-PR-04b: one customer's (inside the caller's reach). */
  readonly partyId?: string | undefined
  /** N33: the filter bar's term. */
  readonly f?: string | undefined
  readonly limit: number
}

/** Most urgent first, as the database orders them (a work order without a due date after the dated ones). */
const byUrgency = (a: { readonly workOrder: HeaderRow }, b: { readonly workOrder: HeaderRow }): number =>
  b.workOrder.priority - a.workOrder.priority || (a.workOrder.dueDate?.getTime() ?? Infinity) - (b.workOrder.dueDate?.getTime() ?? Infinity) || (a.workOrder.number < b.workOrder.number ? -1 : a.workOrder.number > b.workOrder.number ? 1 : 0)

/**
 * GET /production/cutting/cuts: the cuts of the view (most urgent first, at most `limit`), with the tiles of the scope. N33: the rows
 * and the tiles follow the filter bar; a tile picks its state itself, so it leaves out the bar's. `skip`: the Export file's pages.
 */
export async function cutsList(caller: CommandCaller, query: CutsQuery, skip = 0) {
  const context = officeOf(caller)
  // B-PR-04b (the brand wall): the work orders the caller reaches, by company, site and customer (the tiles too).
  const scope: Prisma.WorkOrderWhereInput = { AND: [workOrderWhere(actorOf(context), PRODUCTION_CUTTING_VIEW), query.partyId ? { partyId: query.partyId } : {}] }
  const q = query.q?.trim()
  const search: Prisma.WorkOrderWhereInput = q
    ? { OR: [{ number: { contains: q, mode: 'insensitive' } }, { batchNumber: { contains: q, mode: 'insensitive' } }, { style: { is: { OR: [{ code: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } } }] }
    : {}
  const site: Prisma.WorkOrderWhereInput = query.siteId ? { siteId: query.siteId } : {}
  const now = serverClock.now()
  // N33: the filter bar, beside the wall; the state and "late" are asked of the weighed rows below.
  const days = await caller.withClient((db) => sitesToday(db, now)) // cutting is late, and done today, on the clock of its plant
  const asks = asksOf(actorOf(context), CUTTING_FILTERS, query.f)
  const bar = onItsClock(days, (day, zone) => barWhere(asks, day, zone))
  const states = choiceOf(asks, 'state') as readonly CuttingState[] | undefined
  const due = asks.get('due') as DayAsk | undefined
  const asked = (state: CutState) => IN_VIEW[query.view].includes(state) && (!states || states.includes(state))
  const base: Prisma.WorkOrderWhereInput = { AND: [scope, site, search, bar, HIDE_CUT] }
  const orderBy = [{ priority: 'desc' as const }, { dueDate: 'asc' as const }, { number: 'asc' as const }]
  return caller.withClient(async (db) => {
    // The tiles weigh every open cut of the scope; the page takes its view's. A completed work order is cut (cutStateOf), so of those
    // only as many are read as the page may need.
    const openOrders = await db.workOrder.findMany({ where: { AND: [base, { status: { in: [...STATUSES.open] } }] }, orderBy, select: HEADER })
    const open: Weighed[] = []
    for (let at = 0; at < openOrders.length; at += CHUNK) open.push(...(await weigh(db, openOrders.slice(at, at + CHUNK))))
    // A late one is still to cut: where every garment is cut, the work order may be late, its cut is not.
    const rows = due ? open.filter((row) => dayPasses(due, day(row.workOrder.dueDate), days.of(row.workOrder.siteId), row.state !== 'CUT')) : open
    const wanted = skip + query.limit + 1
    const done =
      STATUSES[query.view].includes('COMPLETED') && asked('CUT')
        ? await weigh(db, await db.workOrder.findMany({ where: { AND: [base, { status: 'COMPLETED' }] }, orderBy, take: wanted, select: HEADER }))
        : []
    const inView = [...rows.filter((row) => STATUSES[query.view].includes(row.workOrder.status) && asked(row.state)), ...done].sort(byUrgency)
    const page = inView.slice(skip, skip + query.limit)
    return {
      cuts: await rowsOf(db, page),
      more: inView.length > skip + page.length,
      tiles: {
        waiting: rows.filter((row) => row.state === 'WAITING').length,
        cutting: rows.filter((row) => row.state === 'CUTTING').length,
        held: rows.filter((row) => row.state === 'HELD').length,
        ...(await today(db, { AND: [scope, bar] }, site, days)),
      },
      asOf: toUtcIso(now),
    }
  })
}

/** These work orders with their planned parts, cells, live entries, pieces and where their cutting stands. */
async function weigh(db: Reader, orders: readonly HeaderRow[]): Promise<Weighed[]> {
  // gh-s4 (speed sweep S7): the candidates' planned parts, cells, entries and pieces read once for all of them (one read of
  // each kind), not one work order after another; each weighed from its own rows as before.
  const plannedOf = await readPlannedPartsOf(db, orders.map((workOrder) => workOrder.id))
  const cut = orders.filter((workOrder) => (plannedOf.get(workOrder.id) ?? []).length > 0)
  const cellsOf = await readCellsOf(db, cut)
  const entriesOf = await readEntriesOf(db, cut.map((workOrder) => workOrder.id))
  const liveOfOrder = new Map(cut.map((workOrder) => [workOrder.id, liveOf(entriesOf.get(workOrder.id)!)]))
  const everyPiece = await readPieces(db, [...liveOfOrder.values()].flatMap((live) => live.map((entry) => entry.id)))
  const weighed: Weighed[] = []
  for (const workOrder of cut) {
    const planned = plannedOf.get(workOrder.id)!
    const cells = cellsOf.get(workOrder.id) ?? []
    const entries = entriesOf.get(workOrder.id)!
    const live = liveOfOrder.get(workOrder.id)!
    const mine = new Set(live.map((entry) => entry.id))
    const pieces = everyPiece.filter((piece) => mine.has(piece.cutLogId))
    const progress = cellProgress(cells, planned, pieces)
    weighed.push({ workOrder, planned, cells, live, all: entries.entries, progress, pieces, state: cutStateOf(workOrder.status, progress, live.length) })
  }
  return weighed
}

async function rowsOf(db: Reader, page: readonly Weighed[]) {
  const workOrderIds = page.map((row) => row.workOrder.id)
  const styles = new Map((await db.style.findMany({ where: { id: { in: unique(page.map((row) => row.workOrder.styleId)) } }, select: { id: true, code: true, name: true } })).map((row) => [row.id, row]))
  const items = new Map((await db.item.findMany({ where: { id: { in: unique(page.flatMap((row) => row.planned.map((part) => part.itemId))) } }, select: { id: true, code: true, name: true, baseUom: true } })).map((row) => [row.id, row]))
  const colours = new Map((await db.itemColour.findMany({ where: { id: { in: unique(page.flatMap((row) => row.planned.map((part) => part.itemColourId))) } }, select: { id: true, code: true } })).map((row) => [row.id, row.code]))
  const lots = new Map((await db.lot.findMany({ where: { id: { in: unique(page.flatMap((row) => row.live.map((entry) => entry.lotId))) } }, select: { id: true, code: true, dyeBatch: true } })).map((row) => [row.id, row]))
  const hides = new Map((await db.hide.findMany({ where: { id: { in: unique(page.flatMap((row) => row.live.map((entry) => entry.hideId))) } }, select: { id: true, itemId: true } })).map((row) => [row.id, row]))
  const stations = await readStations(db, unique(page.flatMap((row) => row.live.map((entry) => entry.stationId))))
  const allocated = await db.reservation.groupBy({ by: ['workOrderId'], where: { workOrderId: { in: workOrderIds }, status: 'ACTIVE', hideId: { not: null } }, _count: { _all: true } })
  const allocatedOf = new Map(allocated.map((row) => [row.workOrderId!, row._count._all]))
  const recuts = await db.replacementRequest.groupBy({ by: ['workOrderId'], where: { workOrderId: { in: workOrderIds }, kind: 'RECUT', status: 'OPEN' }, _count: { _all: true } })
  const recutsOf = new Map(recuts.map((row) => [row.workOrderId, row._count._all]))
  const customers = await workOrderCustomers(db, workOrderIds) // F-PR-02: the Customer column
  const yields = await workOrderYieldsOf(db, page.map((row) => row.workOrder)) // gh-s4 (speed sweep S7): every row's yield at once
  const rows = []
  for (const row of page) {
    const { workOrder } = row
    const counted = row.progress.filter((cell) => cell.cut !== null)
    const garmentsPlanned = counted.reduce((sum, cell) => sum + cell.quantity, 0)
    const garmentsCut = counted.reduce((sum, cell) => sum + (cell.cut ?? 0), 0)
    const piecesPlanned = row.cells.reduce((sum, cell) => sum + cell.quantity * new Set(row.planned.filter((part) => part.cellId === cell.id).map((part) => part.part)).size, 0)
    // Area used per unit (a leather's base unit): never added across units.
    const used = new Map<string, Decimal>()
    for (const entry of row.live) {
      const uom = items.get(hides.get(entry.hideId)?.itemId ?? '')?.baseUom ?? 'FT2'
      used.set(uom, (used.get(uom) ?? ZERO).plus(entry.baseAreaUsed.toString()))
    }
    const figures = yields.get(workOrder.id)!
    const materials = new Map<string, { itemId: string; itemColourId: string | null; code: string; name: string; baseUom: string; colourCode: string | null }>()
    for (const part of row.planned) {
      const item = items.get(part.itemId)
      materials.set(`${part.itemId}|${part.itemColourId ?? '-'}`, { itemId: part.itemId, itemColourId: part.itemColourId, code: item?.code ?? '', name: item?.name ?? '', baseUom: item?.baseUom ?? 'FT2', colourCode: part.itemColourId ? (colours.get(part.itemColourId) ?? null) : null })
    }
    const last = row.all.reduce<Date | null>((latest, entry) => (latest === null || entry.serverTime > latest ? entry.serverTime : latest), null)
    rows.push({
      workOrder: { id: workOrder.id, number: workOrder.number, batchNumber: workOrder.batchNumber, status: workOrder.status, companyId: workOrder.companyId, siteId: workOrder.siteId, dueDate: day(workOrder.dueDate), priority: workOrder.priority, holdReason: workOrder.status === 'ON_HOLD' ? workOrder.holdReason : null },
      style: styles.get(workOrder.styleId) ?? { id: workOrder.styleId, code: '', name: '' },
      kind: 'LEATHER' as const,
      state: row.state,
      materials: [...materials.values()],
      lots: unique(row.live.map((entry) => entry.lotId)).map((lotId) => ({ id: lotId, code: lots.get(lotId)?.code ?? '', dyeBatch: lots.get(lotId)?.dyeBatch ?? null })),
      garments: { planned: garmentsPlanned, cut: garmentsCut, toCut: Math.max(0, garmentsPlanned - garmentsCut) },
      pieces: { planned: piecesPlanned, cut: row.pieces.reduce((sum, piece) => sum + piece.pieces, 0) },
      hides: { count: unique(row.live.map((entry) => entry.hideId)).length, used: [...used.entries()].map(([uom, area]) => ({ uom, area: text(area) })) },
      allocated: allocatedOf.get(workOrder.id) ?? 0,
      yield: { yieldPct: figures.overall.yieldPct, plannedPct: figures.overall.plannedPct, variancePct: figures.overall.variancePct, plannedSource: figures.plannedSource },
      stations: unique(row.live.map((entry) => entry.stationId)).map((stationId) => ({ id: stationId, code: stations.get(stationId)?.code ?? '' })),
      lastCutAt: last ? toUtcIso(last) : null,
      recutsOpen: recutsOf.get(workOrder.id) ?? 0,
      ...customerOfRow(customers, workOrder.id), // F-PR-02
    })
  }
  return rows
}

/** Today's live entries of the scope (each plant's own day): pieces, hides, and the area in square metres. */
async function today(db: Reader, scope: Prisma.WorkOrderWhereInput, site: Prisma.WorkOrderWhereInput, days: GroupToday) {
  const entries = await db.cutLog.findMany({
    where: { AND: [{ workOrder: { is: { AND: [scope, site] } } }, { reversalOfId: null }, onItsClock<Prisma.CutLogWhereInput>(days, (day, zone) => { const { start, end } = businessDayRange(day, zone); return { serverTime: { gte: start, lt: end } } })] },
    select: { id: true, hideId: true, baseAreaUsed: true },
  })
  const reversed = new Set((await db.cutLog.findMany({ where: { reversalOfId: { in: entries.map((entry) => entry.id) } }, select: { reversalOfId: true } })).map((row) => row.reversalOfId!))
  const live = entries.filter((entry) => !reversed.has(entry.id))
  const pieces = live.length === 0 ? null : await db.cutLogPiece.aggregate({ where: { cutLogId: { in: live.map((entry) => entry.id) } }, _sum: { pieces: true } })
  const hides = new Map((await db.hide.findMany({ where: { id: { in: unique(live.map((entry) => entry.hideId)) } }, select: { id: true, itemId: true } })).map((row) => [row.id, row.itemId]))
  const units = new Map((await db.item.findMany({ where: { id: { in: unique(hides.values()) } }, select: { id: true, baseUom: true } })).map((row) => [row.id, row.baseUom as Uom]))
  let area = ZERO
  for (const entry of live) {
    const ratio = fixedRatio(units.get(hides.get(entry.hideId) ?? '') ?? 'FT2', 'M2')
    if (ratio) area = area.plus(new Dec(entry.baseAreaUsed.toString()).times(ratio.toString()))
  }
  return { piecesToday: pieces?._sum.pieces ?? 0, hidesToday: hides.size, areaTodayM2: text(area.toDecimalPlaces(4, Dec.ROUND_HALF_UP)) }
}
