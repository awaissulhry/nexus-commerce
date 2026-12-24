import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { waitsSince, type HoldMove } from '@nexus/factory-domain/shipping/shipments/on-hold-numbers'
import { freedFromHold, shareFreed } from '@nexus/factory-domain/shipping/shipments/stock'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'
import { areasOf, placesWithArea } from '../../inventory/locations-depth/areas'
import { itemsOf, shippedCells } from './stock'

/**
 * Garments of a work order that lie on a hold place until Quality says that they are good, though Quality released them once:
 *
 *   a parcel that the carrier brought back opened or damaged   (./carrier-return.ts: ADJUSTMENT moves in, CARRIER_HOLD_KEY)
 *   "It is ours" on a return, by the garment's number          (sales/returns/decide.ts: the move of its row)
 *
 * No shipment holds them, so they would count as ready to ship at once. They do not, until Quality moved as many of the same garment among the
 * finished goods. What Quality scraps never counts again. The ledger is the only memory.
 */
export const CARRIER_HOLD_KEY = 'shipping.carrierReturnHeld'
/** The move of a row of a return (sales/returns/store.ts moveKeyPrefix). */
const ROW_KEY = 'return-line'

type Reader = FactoryClient | CommandTx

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

const MOVE = { id: true, siteId: true, itemId: true, workOrderId: true, fromLocationId: true, baseQuantity: true, createdAt: true, idempotencyKey: true } as const satisfies Prisma.StockMoveSelect

/** Every such move onto a hold place of these garments, the oldest first, with what of it still waits. */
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
  if (found.length === 0) return []
  const about = (key: string): { readonly kind: string; readonly id: string } => ({ kind: key.split(':')[0]!, id: key.split(':')[1]! })
  const rowIds = [...new Set(found.flatMap((move) => (about(move.idempotencyKey).kind === ROW_KEY ? [about(move.idempotencyKey).id] : [])))]
  const numbered = new Set(rowIds.length > 0 ? (await db.returnLine.findMany({ where: { id: { in: rowIds }, disposition: 'OURS', garmentSerial: { not: null } }, select: { id: true } })).map((line) => line.id) : [])
  const came = found.filter((move) => about(move.idempotencyKey).kind !== ROW_KEY || numbered.has(about(move.idempotencyKey).id))
  if (came.length === 0) return []
  const own = new Set(came.map((move) => move.id))
  const moved = (
    await db.stockMove.findMany({
      where: { itemId: { in: [...new Set(came.map((move) => move.itemId))] }, reason: 'TRANSFER', createdAt: { gte: came[0]!.createdAt } },
      select: { ...MOVE, toLocationId: true },
    })
  ).filter((move) => !own.has(move.id))
  const areas = await areasOf(db, moved.flatMap((move) => [move.fromLocationId, move.toLocationId]))
  const kindOf = (id: string | null): 'hold' | 'finished' | 'shelf' => (id && areas.get(id)?.hold ? 'hold' : id && areas.get(id)?.finished ? 'finished' : 'shelf')
  const result: HeldMove[] = []
  for (const stock of new Set(came.map((move) => `${move.siteId}|${move.itemId}`))) {
    const parts = came.filter((move) => `${move.siteId}|${move.itemId}` === stock)
    const net = (from: string, to: string): number =>
      moved
        .filter((move) => `${move.siteId}|${move.itemId}` === stock && move.createdAt >= parts[0]!.createdAt)
        .reduce((sum, move) => {
          const way = `${kindOf(move.fromLocationId)}>${kindOf(move.toLocationId)}`
          const quantity = new Dec(move.baseQuantity.toString())
          return way === `${from}>${to}` ? sum.plus(quantity) : way === `${to}>${from}` ? sum.minus(quantity) : sum
        }, ZERO)
        .toNumber()
    const freed = freedFromHold({ holdToFinished: net('hold', 'finished'), holdToShelf: net('hold', 'shelf'), shelfToFinished: net('shelf', 'finished') })
    shareFreed(parts.map((move) => ({ key: move.id, garments: Number(move.baseQuantity) })), freed).forEach((part, index) => {
      const { itemId, workOrderId, idempotencyKey } = parts[index]!
      const { kind, id } = about(idempotencyKey)
      result.push({ shipmentId: kind === ROW_KEY ? null : id, returnLineId: kind === ROW_KEY ? id : null, workOrderId, itemId, held: part.held, freed: part.freed })
    })
  }
  return result
}

interface HeldNumber {
  readonly serial: string
  readonly cellId: string
  readonly returnLineId: string
  readonly siteId: string
  readonly itemId: string
  /** When it came onto the hold place. */
  readonly at: Date
}

/** These numbers, as far as they were taken back as ours. */
async function numbersTaken(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<HeldNumber[]> {
  const lines = await db.returnLine.findMany({ where: { disposition: 'OURS', serialOfOurs: { is: where } }, select: { id: true, serialOfOurs: { select: { serial: true, workOrderSizeId: true } } } })
  if (lines.length === 0) return []
  const moves = await db.stockMove.findMany({ where: { idempotencyKey: { in: lines.map((line) => `${ROW_KEY}:${line.id}:1`) } }, select: { idempotencyKey: true, siteId: true, itemId: true, createdAt: true } })
  const moveOf = new Map(moves.map((move) => [move.idempotencyKey.split(':')[1]!, move]))
  return lines.flatMap((line) => {
    const move = moveOf.get(line.id)
    return move && line.serialOfOurs ? [{ serial: line.serialOfOurs.serial, cellId: line.serialOfOurs.workOrderSizeId, returnLineId: line.id, siteId: move.siteId, itemId: move.itemId, at: move.createdAt }] : []
  })
}

/** The rows of returns whose garment still counts as held: a count (the first that came is free first), it does not say which number it is. */
export async function heldRows(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<HeldNumber[]> {
  const taken = await numbersTaken(db, where)
  if (taken.length === 0) return []
  const held = new Set((await heldMovesOf(db, taken.map((entry) => entry.itemId))).flatMap((move) => (move.returnLineId && move.held > 0 ? [move.returnLineId] : [])))
  return taken.filter((entry) => held.has(entry.returnLineId))
}

/** Of these numbers, those that nobody packs or takes back again now (factory-domain shipping/shipments/on-hold-numbers says which). */
export async function waitingNumbers(db: Reader, where: Prisma.GarmentSerialWhereInput): Promise<HeldNumber[]> {
  const taken = await numbersTaken(db, where)
  const kinds = new Map<string, (came: Date) => boolean>()
  const waits: HeldNumber[] = []
  for (const entry of taken) {
    const kind = `${entry.siteId}|${entry.itemId}`
    if (!kinds.has(kind)) kinds.set(kind, waitsSince(await holdMovesOf(db, entry.siteId, entry.itemId)))
    if (kinds.get(kind)!(entry.at)) waits.push(entry)
  }
  return waits
}

/** The garment's moves at the site that say something about its stays on the hold places: onto and off them, and off a shelf that is not of the finished goods. */
async function holdMovesOf(db: Reader, siteId: string, itemId: string): Promise<HoldMove[]> {
  const places = await placesWithArea(db, { siteId })
  const areaOf = new Map(places.map((place) => [place.id, place.area.hold ? ('hold' as const) : place.area.finished ? ('finished' as const) : ('shelf' as const)]))
  const known = (id: string | null) => (id === null ? null : (areaOf.get(id) ?? 'shelf'))
  const hold = places.flatMap((place) => (place.area.hold ? [place.id] : []))
  const finished = places.flatMap((place) => (place.area.finished ? [place.id] : []))
  const moves = await db.stockMove.findMany({
    where: { itemId, siteId, OR: [{ toLocationId: { in: hold } }, { fromLocationId: { in: hold } }, { fromLocationId: { not: null, notIn: finished } }] },
    select: { id: true, fromLocationId: true, toLocationId: true, baseQuantity: true, createdAt: true, idempotencyKey: true, reversalOfId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  return moves.map((move) => ({ id: move.id, at: move.createdAt, pieces: Number(move.baseQuantity), from: known(move.fromLocationId), to: known(move.toLocationId), ofReturn: move.idempotencyKey.startsWith(`${ROW_KEY}:`), reversalOfId: move.reversalOfId }))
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
