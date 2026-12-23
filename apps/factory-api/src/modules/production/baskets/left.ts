import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import { basketFacts, type BasketFact } from './board-store'

/**
 * What left the house: a work order stays open after its shipment, and its baskets would stand at "Ready to ship" for ever. ONE rule for Production now, the
 * baskets' board, its number in the menu and the leader's list. A shipment that came back to being packed counts no more.
 *
 *   all of a size left    all its baskets are gone, also one that nobody scanned on to the end: a parcel handed over by hand leaves its basket where it was
 *   a part of it left     the ready baskets that hold so many garments: the ones Quality released first, then the oldest. Counted once over the whole size,
 *                         whoever asks: two teams with baskets of one size are told of different ones, and a basket that is still here stays
 */
type Db = FactoryClient | CommandTx

/** Of these sizes of work orders: how many garments left, and the ones that left whole. */
async function sentOf(db: Db, cells: readonly string[]): Promise<{ readonly sent: Map<string, number>; readonly gone: Set<string> }> {
  const rows = cells.length === 0 ? [] : await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: [...new Set(cells)] }, shipment: { status: { in: ['SHIPPED', 'DELIVERED'] } } }, _sum: { quantity: true } })
  const sent = new Map(rows.flatMap((row) => ((row._sum.quantity ?? 0) > 0 ? [[row.workOrderSizeId, row._sum.quantity!] as const] : [])))
  if (sent.size === 0) return { sent, gone: new Set() }
  // A part that was split off is counted in its parent.
  const made = await db.bundle.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: [...sent.keys()] }, status: 'ACTIVE', parentBundleId: null }, _sum: { quantity: true } })
  return { sent, gone: new Set(made.flatMap((row) => (sent.get(row.workOrderSizeId)! >= (row._sum.quantity ?? 0) ? [row.workOrderSizeId] : []))) }
}

/** Without the baskets whose garments left. */
export async function notLeft<Fact extends Pick<BasketFact, 'bundleId' | 'workOrderSizeId'>>(db: Db, facts: readonly Fact[], now: Date): Promise<Fact[]> {
  const { sent, gone } = await sentOf(db, facts.map((fact) => fact.workOrderSizeId))
  const partly = [...sent.keys()].filter((cell) => !gone.has(cell))
  // The whole size, not only what this reader was given.
  const whole = partly.length === 0 ? [] : (await basketFacts(db as FactoryClient, { workOrderSizeId: { in: partly } }, now, {}, true)).facts
  const left = new Set<string>()
  const released = (fact: BasketFact): number => (fact.waitsRelease || fact.orderCheck !== null ? 1 : 0)
  for (const cell of partly) {
    let open = sent.get(cell)!
    for (const basket of whole.filter((fact) => fact.workOrderSizeId === cell && fact.ready && fact.garments > 0).sort((a, b) => released(a) - released(b))) {
      if (basket.garments > open) continue
      left.add(basket.bundleId)
      open -= basket.garments
    }
  }
  return facts.filter((fact) => !gone.has(fact.workOrderSizeId) && !left.has(fact.bundleId))
}

/** The same for baskets that are counted while they are at work: only a size that left whole takes them away. */
export async function idsNotLeft(db: Db, bundleIds: readonly string[]): Promise<string[]> {
  if (bundleIds.length === 0) return []
  const cellOf = new Map((await db.bundle.findMany({ where: { id: { in: [...bundleIds] } }, select: { id: true, workOrderSizeId: true } })).map((row) => [row.id, row.workOrderSizeId]))
  const { gone } = await sentOf(db, [...cellOf.values()])
  return bundleIds.filter((id) => !gone.has(cellOf.get(id) ?? ''))
}
