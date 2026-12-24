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

const MOVE = { id: true, siteId: true, itemId: true, workOrderId: true, fromLocationId: true, toLocationId: true, baseQuantity: true, createdAt: true, idempotencyKey: true, reversalOfId: true, garmentSerial: true, ofMoveId: true, returnLineId: true } as const satisfies Prisma.StockMoveSelect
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
  const trace = traceHold(
    moves.map((move): TraceMove => ({ id: move.id, pieces: Number(move.baseQuantity), from: move.fromLocationId, to: move.toLocationId, of: move.ofMoveId, named: numberOf(move) !== null, reversalOfId: move.reversalOfId })),
    (place) => areas.get(place) ?? 'shelf',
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
    held.push({ shipmentId: kind === ROW_KEY ? null : id, returnLineId: kind === ROW_KEY ? id : null, workOrderId: move.workOrderId, itemId: move.itemId, held: Number(move.baseQuantity) - freed, freed })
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

/** The moves that brought these numbers onto a hold place. */
async function movesOfNumbers(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<(HeldNumber & { readonly moveId: string; readonly siteId: string; readonly itemId: string; readonly at: Date })[]> {
  const rows = await db.returnLine.findMany({ where: { disposition: 'OURS', serialOfOurs: { is: where } }, select: { id: true, serialOfOurs: { select: NUMBER } } })
  const ofRows = rows.length > 0 ? await db.stockMove.findMany({ where: { idempotencyKey: { in: rows.map((row) => `${ROW_KEY}:${row.id}:1`) } }, select: { id: true, siteId: true, itemId: true, idempotencyKey: true, createdAt: true } }) : []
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

/** The rows of returns whose garment still counts as held (a count). A number that came more than once counts as it came the last time. */
export async function heldRows(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<HeldNumber[]> {
  const bookOf = books(db)
  const held: HeldNumber[] = []
  const last = new Map((await movesOfNumbers(db, where)).map((entry) => [entry.serial, entry]))
  for (const entry of last.values()) if (entry.returnLineId && (await bookOf(entry.siteId, entry.itemId)).trace.good(entry.moveId) === 0) held.push(entry)
  return held
}

/** Of these numbers, those that nobody packs or takes back again now: they wait for Quality, or nobody knows yet that they do not. */
export async function waitingNumbers(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<HeldNumber[]> {
  const bookOf = books(db)
  const waits = new Map<string, HeldNumber>()
  for (const entry of await movesOfNumbers(db, where)) if ((await bookOf(entry.siteId, entry.itemId)).trace.waits(entry.moveId)) waits.set(entry.serial, entry)
  return [...waits.values()]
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

/** What waits at this place, the oldest first. `asks`: it matters which one leaves, and more than one could be meant. */
export async function waitingAt(db: Reader, at: { readonly siteId: string; readonly itemId: string; readonly locationId: string }): Promise<{ readonly pieces: number; readonly asks: boolean; readonly garments: WaitingGarment[] }> {
  const book = await holdBookOf(db, at.siteId, at.itemId)
  const lying = book.trace.lying(at.locationId)
  const garments = lying.origins.map((origin): WaitingGarment => {
    const move = book.moves.get(origin.id)!
    const { kind, id } = about(move.idempotencyKey)
    return { moveId: origin.id, atMost: origin.atMost, number: book.numberOf(move), since: move.createdAt, returnLineId: move.returnLineId ?? (kind === ROW_KEY ? id : null), shipmentId: kind === CARRIER_HOLD_KEY ? id : null }
  })
  return { pieces: lying.pieces, asks: garments.length > 1 && garments.some((garment) => garment.number !== null || garment.shipmentId !== null), garments }
}

/** Per cell: its released garments that wait on a hold place for Quality (only cells that have some). */
export async function heldBackOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, number>> {
  const asked = new Set(cellIds)
  const held = new Map<string, number>()
  if (asked.size === 0) return held
  const add = (cellId: string, garments: number) => held.set(cellId, (held.get(cellId) ?? 0) + garments)
  // One that was never released does not count for its cell anyway.
  for (const garment of await heldRows(db, { workOrderSizeId: { in: [...asked] }, status: 'RELEASED' })) add(garment.cellId, 1)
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
    for (const move of moves) waits.set(`${move.workOrderId}|${move.itemId}`, (waits.get(`${move.workOrderId}|${move.itemId}`) ?? 0) + move.held)
    for (const cell of cells) {
      const key = `${cell.workOrderId}|${items.get(cell.cellId) ?? ''}`
      const garments = Math.min(cell.garments, waits.get(key) ?? 0)
      if (garments === 0) continue
      waits.set(key, waits.get(key)! - garments)
      if (asked.has(cell.cellId)) add(cell.cellId, garments)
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
