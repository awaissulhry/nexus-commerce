import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { traceHold, type HoldTrace, type TraceMove } from '@nexus/factory-domain/shipping/shipments/hold-trace'
import type { CommandTx } from '../../../core/command'
import { placesWithArea } from '../../inventory/locations-depth/areas'
import { itemsOf, shippedCells } from './stock'

/**
 * Garments of a work order that lie on a hold place until Quality says that they are good, though Quality released them once:
 *
 *   a parcel that the carrier brought back opened or damaged   (./carrier-return.ts: ADJUSTMENT moves in, CARRIER_HOLD_KEY)
 *   "It is ours" on a return, by the garment's number          (sales/returns/decide.ts: the move of its row)
 *
 * No shipment holds them, so they would count as ready to ship at once. They do not, until Quality moved them among the finished goods. What Quality
 * scraps never counts again. The ledger is the only memory: each garment is followed from the move that brought it (factory-domain
 * shipping/shipments/hold-trace), and a move away may name it (StockMove.ofMoveId, garmentSerial).
 */
export const CARRIER_HOLD_KEY = 'shipping.carrierReturnHeld'
/** The move of a row of a return (sales/returns/store.ts moveKeyPrefix). */
const ROW_KEY = 'return-line'
const about = (key: string): { readonly kind: string; readonly id: string } => ({ kind: key.split(':')[0]!, id: key.split(':')[1] ?? '' })

type Reader = FactoryClient | CommandTx

const MOVE = { id: true, siteId: true, itemId: true, reason: true, workOrderId: true, fromLocationId: true, toLocationId: true, baseQuantity: true, createdAt: true, idempotencyKey: true, reversalOfId: true, garmentSerial: true, ofMoveId: true, returnLineId: true } as const satisfies Prisma.StockMoveSelect
type Move = Prisma.StockMoveGetPayload<{ select: typeof MOVE }>

/** One kind of garment at one site: its moves onto, off and between the places that are not of the finished goods, and what they say. */
export interface HoldBook {
  readonly trace: HoldTrace
  readonly moves: ReadonlyMap<string, Move>
  /** The number of the garment that a move is about, as far as somebody said it. */
  readonly numberOf: (move: Pick<Move, 'garmentSerial' | 'idempotencyKey'>) => string | null
}

export async function holdBookOf(db: Reader, siteId: string, itemId: string): Promise<HoldBook> {
  const places = await placesWithArea(db, { siteId })
  const areas = new Map(places.map((place) => [place.id, place.area.hold ? ('hold' as const) : place.area.finished ? ('finished' as const) : ('shelf' as const)]))
  const finished = places.flatMap((place) => (place.area.finished ? [place.id] : []))
  const moves = await db.stockMove.findMany({
    where: { itemId, siteId, OR: [{ toLocationId: { not: null, notIn: finished } }, { fromLocationId: { not: null, notIn: finished } }] },
    select: MOVE,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // The number stands on the move; on a row of a return from before that, on the row.
  const rowIds = [...new Set(moves.flatMap((move) => (move.garmentSerial === null && about(move.idempotencyKey).kind === ROW_KEY ? [about(move.idempotencyKey).id] : [])))]
  const rows = new Map(rowIds.length > 0 ? (await db.returnLine.findMany({ where: { id: { in: rowIds }, disposition: 'OURS', garmentSerial: { not: null } }, select: { id: true, garmentSerial: true } })).map((line) => [line.id, line.garmentSerial!]) : [])
  const numberOf: HoldBook['numberOf'] = (move) => move.garmentSerial ?? (about(move.idempotencyKey).kind === ROW_KEY ? (rows.get(about(move.idempotencyKey).id) ?? null) : null)
  // One number that was shipped since, or came back once more after this time, does not lie there any more: nobody is asked about it.
  const undone = new Set(moves.flatMap((move) => move.reversalOfId ?? []))
  const brought = moves.flatMap((move) => {
    const number = move.ofMoveId === null && move.reversalOfId === null && move.toLocationId !== null && !undone.has(move.id) ? numberOf(move) : null
    return number === null ? [] : [{ id: move.id, number }]
  })
  const lastOf = new Map(brought.map((move) => [move.number, move.id]))
  const shipped = new Set(brought.length > 0 ? (await db.garmentSerial.findMany({ where: { serial: { in: [...lastOf.keys()] }, status: 'SHIPPED' }, select: { serial: true } })).map((garment) => garment.serial) : [])
  const gone = new Set(brought.flatMap((move) => (shipped.has(move.number) || lastOf.get(move.number) !== move.id ? [move.id] : [])))
  const trace = traceHold(
    moves.map((move): TraceMove => ({ id: move.id, pieces: Number(move.baseQuantity), from: move.fromLocationId, to: move.toLocationId, of: move.ofMoveId, named: numberOf(move) !== null || about(move.idempotencyKey).kind === CARRIER_HOLD_KEY, reversalOfId: move.reversalOfId })),
    (place) => areas.get(place) ?? 'shelf',
    gone,
  )
  return { trace, moves: new Map(moves.map((move) => [move.id, move])), numberOf }
}

/** Each kind is read once for one question. */
const books = (db: Reader): ((siteId: string, itemId: string) => Promise<HoldBook>) => {
  const read = new Map<string, HoldBook>()
  return async (siteId, itemId) => {
    const kind = `${siteId}|${itemId}`
    if (!read.has(kind)) read.set(kind, await holdBookOf(db, siteId, itemId))
    return read.get(kind)!
  }
}

export interface HeldMove {
  /** The shipment that came back, or the row of the return. */
  readonly shipmentId: string | null
  readonly returnLineId: string | null
  /** The work order that the piece came into stock for with this move; null: the stock had counted it before. */
  readonly workOrderId: string | null
  readonly itemId: string
  /** Of the move's garments: those that still wait, and those that Quality moved among the good ones. */
  readonly held: number
  readonly freed: number
  /** Of the held ones, those that were scrapped: they never come back, and nobody waits for them. */
  readonly scrapped: number
}

/** Every such move onto a hold place of these garments, the oldest first, with what of it still waits (a count: in doubt, the first that came is free). */
export async function heldMovesOf(db: Reader, itemIds: readonly string[]): Promise<HeldMove[]> {
  const items = [...new Set(itemIds)]
  if (items.length === 0) return []
  const found = await db.stockMove.findMany({
    where: {
      itemId: { in: items },
      reversalOfId: null,
      OR: [
        { reason: 'ADJUSTMENT', idempotencyKey: { startsWith: `${CARRIER_HOLD_KEY}:` } },
        { reason: { in: ['CUSTOMER_RETURN', 'TRANSFER'] }, idempotencyKey: { startsWith: `${ROW_KEY}:` } },
      ],
    },
    select: MOVE,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const bookOf = books(db)
  const held: HeldMove[] = []
  for (const move of found) {
    const { kind, id } = about(move.idempotencyKey)
    const book = await bookOf(move.siteId, move.itemId)
    // A row of a return holds a garment of a work order only when its number was said.
    if (kind === ROW_KEY && book.numberOf(move) === null) continue
    const freed = book.trace.good(move.id)
    held.push({ shipmentId: kind === ROW_KEY ? null : id, returnLineId: kind === ROW_KEY ? id : null, workOrderId: move.workOrderId, itemId: move.itemId, held: Number(move.baseQuantity) - freed, freed, scrapped: book.trace.scrapped(move.id) })
  }
  return held
}

export interface HeldNumber {
  readonly serial: string
  readonly cellId: string
  /** The row of the return that brought it; null: a parcel that came back, or a hand. */
  readonly returnLineId: string | null
}

const NUMBER = { serial: true, workOrderSizeId: true } as const satisfies Prisma.GarmentSerialSelect

/** The moves that brought these numbers onto a hold place. A row of a return whose move was taken back never brought it. */
async function movesOfNumbers(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<(HeldNumber & { readonly moveId: string; readonly siteId: string; readonly itemId: string; readonly at: Date })[]> {
  const rows = await db.returnLine.findMany({ where: { disposition: 'OURS', serialOfOurs: { is: where } }, select: { id: true, serialOfOurs: { select: NUMBER } } })
  const ofRows = rows.length > 0 ? await db.stockMove.findMany({ where: { idempotencyKey: { in: rows.map((row) => `${ROW_KEY}:${row.id}:1`) }, reversals: { none: {} } }, select: { id: true, siteId: true, itemId: true, idempotencyKey: true, createdAt: true } }) : []
  const rowOf = new Map(rows.map((row) => [row.id, row]))
  const said = await db.stockMove.findMany({ where: { garment: { is: where }, ofMoveId: null, reversalOfId: null, toLocationId: { not: null }, NOT: { idempotencyKey: { startsWith: `${ROW_KEY}:` } } }, select: { id: true, siteId: true, itemId: true, createdAt: true, garment: { select: NUMBER } } })
  return [
    ...ofRows.map((move) => {
      const row = rowOf.get(about(move.idempotencyKey).id)!
      return { moveId: move.id, siteId: move.siteId, itemId: move.itemId, serial: row.serialOfOurs!.serial, cellId: row.serialOfOurs!.workOrderSizeId, returnLineId: row.id, at: move.createdAt }
    }),
    ...said.map((move) => ({ moveId: move.id, siteId: move.siteId, itemId: move.itemId, serial: move.garment!.serial, cellId: move.garment!.workOrderSizeId, returnLineId: null, at: move.createdAt })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime())
}

/** How each number came the last time, with the book that it stands in. */
async function lastTimes(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<(HeldNumber & { readonly moveId: string; readonly trace: HoldTrace })[]> {
  const bookOf = books(db)
  const last = new Map((await movesOfNumbers(db, where)).map((entry) => [entry.serial, entry]))
  const times: (HeldNumber & { readonly moveId: string; readonly trace: HoldTrace })[] = []
  for (const { serial, cellId, returnLineId, moveId, siteId, itemId } of last.values()) times.push({ serial, cellId, returnLineId, moveId, trace: (await bookOf(siteId, itemId)).trace })
  return times
}

/** The rows of returns whose garment still counts as held (a count), and if it was scrapped. A number that came more than once counts as it came the last time. */
export async function heldRows(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<(HeldNumber & { readonly scrapped: boolean })[]> {
  return (await lastTimes(db, where)).flatMap(({ trace, moveId, ...entry }) => (entry.returnLineId && trace.good(moveId) === 0 ? [{ ...entry, scrapped: trace.scrapped(moveId) > 0 }] : []))
}

/** Of these numbers, those that nobody packs or takes back again now: they wait for Quality, or nobody knows yet that they do not. */
export async function waitingNumbers(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<HeldNumber[]> {
  return (await lastTimes(db, where)).flatMap(({ trace, moveId, ...entry }) => (trace.waits(moveId) ? [entry] : []))
}

/** Of these numbers, those that were written off: it is known of each. */
export async function scrappedNumbers(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<string[]> {
  return (await lastTimes(db, where)).flatMap(({ trace, moveId, serial }) => (trace.surelyScrapped(moveId) ? [serial] : []))
}

export interface CardNumbers {
  /** Numbers that the card never takes: they wait, were scrapped, or are one of several of which nobody said which. */
  readonly leftOut: ReadonlySet<string>
  /** A garment of this size whose number nobody knows waits for Quality, or was scrapped: then each garment in the hand says its own number. */
  readonly unknown: 'WAITS' | 'SCRAPPED' | null
}

/** What the card of a basket may take by itself: it says a size, and the app picks the numbers. */
export async function cardNumbers(db: Reader, cellId: string): Promise<CardNumbers> {
  const leftOut = new Set((await lastTimes(db, { workOrderSizeId: cellId })).flatMap(({ trace, moveId, serial }) => (trace.surelyGood(moveId) ? [] : [serial])))
  const cell = await db.workOrderSize.findUnique({ where: { id: cellId }, select: { id: true, size: true, colourwayId: true, workOrderId: true, workOrder: { select: { styleId: true } } } })
  const itemId = cell ? (await itemsOf(db, [{ cellId, styleId: cell.workOrder.styleId, colourwayId: cell.colourwayId, size: cell.size }])).get(cellId) : undefined
  if (!cell || !itemId) return { leftOut, unknown: null }
  // A parcel that came back, a good one that a hand put back, one that a count found there, one of ours that came back under its item code only. (The number
  // of what a customer bought and sent back is still "shipped", and that of what the work sent there is not released: no card takes them.)
  const nameless = { itemId, garmentSerial: null, reversalOfId: null, reason: { in: ['ADJUSTMENT', 'COUNT', 'TRANSFER', 'CUSTOMER_RETURN'] } } as const satisfies Prisma.StockMoveWhereInput
  const sites = await db.stockMove.findMany({ where: nameless, distinct: ['siteId'], select: { siteId: true } })
  const oursOf = async (moves: Iterable<Move>): Promise<ReadonlySet<string>> => {
    const lineIds = [...moves].flatMap((move) => (move.reason === 'CUSTOMER_RETURN' && move.returnLineId ? [move.returnLineId] : []))
    return new Set(lineIds.length > 0 ? (await db.returnLine.findMany({ where: { id: { in: lineIds }, disposition: 'OURS' }, select: { id: true } })).map((line) => line.id) : [])
  }
  let unknown: CardNumbers['unknown'] = null
  for (const { siteId } of sites) {
    const { trace, moves, numberOf } = await holdBookOf(db, siteId, itemId)
    const ours = await oursOf(moves.values())
    for (const move of moves.values()) {
      const { kind } = about(move.idempotencyKey)
      if (numberOf(move) !== null || !(nameless.reason.in as readonly string[]).includes(move.reason) || (move.workOrderId !== null && move.workOrderId !== cell.workOrderId)) continue
      if (move.reason === 'CUSTOMER_RETURN' && !ours.has(move.returnLineId ?? '')) continue
      if (trace.waits(move.id)) return { leftOut, unknown: 'WAITS' }
      // From before the numbers were kept: one of the parcel was scrapped, or it can be one that was, and nobody said which.
      if (kind === CARRIER_HOLD_KEY && !trace.surelyGood(move.id)) unknown = 'SCRAPPED'
    }
  }
  return { leftOut, unknown }
}

/** One of those that may lie at a place: how the person who looks at the garment knows it. */
export interface WaitingGarment {
  readonly moveId: string
  readonly atMost: number
  readonly number: string | null
  readonly since: Date
  readonly returnLineId: string | null
  readonly shipmentId: string | null
}

/** What waits at this place, the oldest first. `asks`: several lie there, it matters which one leaves, and more than one could be meant. */
export async function waitingAt(db: Reader, at: { readonly siteId: string; readonly itemId: string; readonly locationId: string }): Promise<{ readonly pieces: number; readonly asks: boolean; readonly garments: WaitingGarment[] }> {
  const book = await holdBookOf(db, at.siteId, at.itemId)
  const lying = book.trace.lying(at.locationId)
  const garments = lying.origins.map((origin): WaitingGarment => {
    const move = book.moves.get(origin.id)!
    const { kind, id } = about(move.idempotencyKey)
    return { moveId: origin.id, atMost: origin.atMost, number: book.numberOf(move), since: move.createdAt, returnLineId: move.returnLineId ?? (kind === ROW_KEY ? id : null), shipmentId: kind === CARRIER_HOLD_KEY ? id : null }
  })
  return { pieces: lying.pieces, asks: lying.pieces > 1 && garments.length > 1 && garments.some((garment) => garment.number !== null || garment.shipmentId !== null), garments }
}

/** Of a cell's released garments: those that no shipment gets (`garments`), and how many of them were scrapped; the others wait for Quality. */
export interface HeldBack {
  readonly garments: number
  readonly scrapped: number
}

/** Per cell (only cells that have some). */
export async function heldBackOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, HeldBack>> {
  const asked = new Set(cellIds)
  const held = new Map<string, HeldBack>()
  if (asked.size === 0) return held
  const add = (cellId: string, garments: number, scrapped: number) => held.set(cellId, { garments: (held.get(cellId)?.garments ?? 0) + garments, scrapped: (held.get(cellId)?.scrapped ?? 0) + scrapped })
  // One that was never released does not count for its cell anyway.
  for (const garment of await heldRows(db, { workOrderSizeId: { in: [...asked] }, status: 'RELEASED' })) add(garment.cellId, 1, garment.scrapped ? 1 : 0)
  // Almost every cell ends here: no parcel of it was received back.
  const back = await db.shipmentLine.findMany({
    where: { workOrderSizeId: { in: [...asked] }, shipment: { status: 'RETURNED', carrierReturnReceivedAt: { not: null } } },
    distinct: ['shipmentId'],
    select: { shipmentId: true },
  })
  for (const { shipmentId } of back) {
    const cells = await shippedCells(db, shipmentId)
    const items = await itemsOf(db, cells)
    const moves = (await heldMovesOf(db, [...items.values()])).filter((move) => move.shipmentId === shipmentId)
    // One work order may have two cells of one size and colour: their garments are the same, the first cell takes what waits first.
    const waits = new Map<string, number>()
    const scrap = new Map<string, number>()
    for (const move of moves) {
      const key = `${move.workOrderId}|${move.itemId}`
      waits.set(key, (waits.get(key) ?? 0) + move.held)
      scrap.set(key, (scrap.get(key) ?? 0) + move.scrapped)
    }
    for (const cell of cells) {
      const key = `${cell.workOrderId}|${items.get(cell.cellId) ?? ''}`
      const garments = Math.min(cell.garments, waits.get(key) ?? 0)
      if (garments === 0) continue
      const scrapped = Math.min(garments, scrap.get(key)!)
      waits.set(key, waits.get(key)! - garments)
      scrap.set(key, scrap.get(key)! - scrapped)
      if (asked.has(cell.cellId)) add(cell.cellId, garments, scrapped)
    }
  }
  return held
}

/**
 * Per item: this work order's released garments that came into stock by a return instead of its report "finished" ("It is ours", by the number). One
 * that was never passed takes no place of a released one: it counts from the day that Quality passes it.
 */
export async function cameByReturn(db: Reader, workOrderId: string): Promise<Map<string, number>> {
  const rows = await db.stockMove.findMany({ where: { reason: 'CUSTOMER_RETURN', workOrderId, returnLine: { is: { serialOfOurs: { is: { status: { in: ['RELEASED', 'SHIPPED'] } } } } } }, select: { itemId: true, baseQuantity: true, reversalOfId: true } })
  const net = new Map<string, number>()
  for (const row of rows) net.set(row.itemId, (net.get(row.itemId) ?? 0) + Number(row.baseQuantity) * (row.reversalOfId ? -1 : 1))
  return net
}
