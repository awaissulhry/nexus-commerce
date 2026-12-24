import type { FactoryClient } from '@nexus/factory-db'
import { freedFromHold, shareFreed } from '@nexus/factory-domain/shipping/shipments/stock'
import { Dec, ZERO } from '@nexus/factory-domain/tax/decimal'
import type { CommandTx } from '../../../core/command'
import { areasOf } from '../../inventory/locations-depth/areas'
import { itemsOf, shippedCells } from './stock'

/**
 * Garments of a parcel that the carrier brought back opened or damaged (./carrier-return.ts). They lie on a hold place, and their shipment holds
 * them no more: so they would count as ready to ship at once. They do not, until Quality moved as many of the same garment among the finished
 * goods. What Quality scraps never counts again. The ledger is the only memory: ADJUSTMENT moves in with this key.
 */
export const CARRIER_HOLD_KEY = 'shipping.carrierReturnHeld'

type Reader = FactoryClient | CommandTx

export interface HeldMove {
  readonly shipmentId: string
  readonly workOrderId: string
  readonly itemId: string
  /** Of the move's garments: those that still wait, and those that Quality moved among the good ones. */
  readonly held: number
  readonly freed: number
}

/** Every move onto a hold place of these garments, the oldest first, with what of it still waits. */
export async function heldMovesOf(db: Reader, itemIds: readonly string[]): Promise<HeldMove[]> {
  const items = [...new Set(itemIds)]
  if (items.length === 0) return []
  const came = await db.stockMove.findMany({
    where: { itemId: { in: items }, reason: 'ADJUSTMENT', reversalOfId: null, idempotencyKey: { startsWith: `${CARRIER_HOLD_KEY}:` } },
    select: { id: true, siteId: true, itemId: true, workOrderId: true, baseQuantity: true, createdAt: true, idempotencyKey: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  if (came.length === 0) return []
  const moved = await db.stockMove.findMany({
    where: { itemId: { in: [...new Set(came.map((move) => move.itemId))] }, reason: 'TRANSFER', createdAt: { gte: came[0]!.createdAt } },
    select: { siteId: true, itemId: true, fromLocationId: true, toLocationId: true, baseQuantity: true, createdAt: true },
  })
  const areas = await areasOf(db, moved.flatMap((move) => [move.fromLocationId, move.toLocationId]))
  const kindOf = (id: string | null): 'hold' | 'finished' | 'shelf' => (id && areas.get(id)?.hold ? 'hold' : id && areas.get(id)?.finished ? 'finished' : 'shelf')
  const result: HeldMove[] = []
  for (const place of new Set(came.map((move) => `${move.siteId}|${move.itemId}`))) {
    const parts = came.filter((move) => `${move.siteId}|${move.itemId}` === place)
    const net = (from: string, to: string): number =>
      moved
        .filter((move) => `${move.siteId}|${move.itemId}` === place && move.createdAt >= parts[0]!.createdAt)
        .reduce((sum, move) => {
          const way = `${kindOf(move.fromLocationId)}>${kindOf(move.toLocationId)}`
          const quantity = new Dec(move.baseQuantity.toString())
          return way === `${from}>${to}` ? sum.plus(quantity) : way === `${to}>${from}` ? sum.minus(quantity) : sum
        }, ZERO)
        .toNumber()
    const freed = freedFromHold({ holdToFinished: net('hold', 'finished'), holdToShelf: net('hold', 'shelf'), shelfToFinished: net('shelf', 'finished') })
    const shared = shareFreed(parts.map((move) => ({ key: move.id, garments: Number(move.baseQuantity) })), freed)
    parts.forEach((move, index) =>
      result.push({ shipmentId: move.idempotencyKey!.split(':')[1]!, workOrderId: move.workOrderId!, itemId: move.itemId, held: shared[index]!.held, freed: shared[index]!.freed }),
    )
  }
  return result
}

/** Per cell: its garments that came back opened and still wait for Quality (only cells that have some). */
export async function heldBackOf(db: Reader, cellIds: readonly string[]): Promise<Map<string, number>> {
  const asked = new Set(cellIds)
  const held = new Map<string, number>()
  if (asked.size === 0) return held
  // Almost every cell ends here: no parcel of it was received back.
  const back = await db.shipmentLine.findMany({
    where: { workOrderSizeId: { in: [...asked] }, shipment: { status: 'RETURNED', carrierReturnReceivedAt: { not: null } } },
    distinct: ['shipmentId'],
    select: { shipmentId: true },
  })
  if (back.length === 0) return held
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
      if (asked.has(cell.cellId)) held.set(cell.cellId, (held.get(cell.cellId) ?? 0) + garments)
    }
  }
  return held
}
