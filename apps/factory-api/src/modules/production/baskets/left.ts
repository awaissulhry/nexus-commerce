import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'
import type { BasketFact } from './board-store'

/**
 * Without the baskets whose garments left the house: a work order stays open after its shipment, and its baskets would stand at "Ready to ship" for ever.
 * A cell's sent garments take its ready baskets away, one after the other. When every garment of the cell is gone, all its baskets are, also one that nobody
 * scanned on to the end: a parcel handed over by hand leaves its basket where it was. A shipment that came back to being packed counts no more.
 */
export async function notLeft<Fact extends Pick<BasketFact, 'workOrderSizeId' | 'quantity' | 'ready'>>(db: FactoryClient | CommandTx, facts: readonly Fact[]): Promise<Fact[]> {
  const cells = [...new Set(facts.map((fact) => fact.workOrderSizeId))]
  if (cells.length === 0) return [...facts]
  const sent = await db.shipmentLine.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: cells }, shipment: { status: { in: ['SHIPPED', 'DELIVERED'] } } }, _sum: { quantity: true } })
  if (sent.length === 0) return [...facts]
  const leftOf = new Map(sent.map((row) => [row.workOrderSizeId, row._sum.quantity ?? 0]))
  // All the cell's garments, also those in baskets this reader was not given (another team's): a part that was split off is counted in its parent.
  const made = await db.bundle.groupBy({ by: ['workOrderSizeId'], where: { workOrderSizeId: { in: sent.map((row) => row.workOrderSizeId) }, status: 'ACTIVE', parentBundleId: null }, _sum: { quantity: true } })
  const gone = new Set(made.flatMap((row) => ((leftOf.get(row.workOrderSizeId) ?? 0) > 0 && leftOf.get(row.workOrderSizeId)! >= (row._sum.quantity ?? 0) ? [row.workOrderSizeId] : [])))
  return facts.filter((fact) => {
    if (gone.has(fact.workOrderSizeId)) return false
    const left = fact.ready ? (leftOf.get(fact.workOrderSizeId) ?? 0) : 0
    if (left < fact.quantity) return true
    leftOf.set(fact.workOrderSizeId, left - fact.quantity)
    return false
  })
}
