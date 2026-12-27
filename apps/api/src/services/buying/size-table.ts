/**
 * Buying — the numbers under each size: what sold in 30 days, what is here, what is on the way. READ ONLY.
 *
 *   sold    units sold in the last 30 days on all channels, and what other businesses sold from this stock (the same sums
 *           Replenishment counts with)
 *   here    free pieces in our own warehouses + at Amazon FBA (`own` and `fba` apart; an FBA quantity is only read)
 *   toFba   pieces between us and Amazon
 *   way     open deliveries and orders the supplier has, or that are approved (services/atp.service.ts); never a draft, a
 *           cancelled or a deleted order. `without` leaves out the order that is open on the screen
 *   lasts   days until the size is empty at this speed: with what is here and on the way, and the pieces of this order
 */
import prisma from '../../db.js'
import { ON_ORDER_PO_STATUSES, resolveAtp } from '../atp.service.js'
import { lenderPoolDemand } from '../stock-pool/pool-demand.js'

export const SOLD_DAYS = 30
export interface SizeFacts { sold: number; here: number; own: number; fba: number; toFba: number; way: number; nextArrival: string | null }

export async function sizeFacts(products: ReadonlyArray<{ productId: string; sku: string }>, options: { without?: string | null; now?: Date } = {}): Promise<Map<string, SizeFacts>> {
  if (!products.length) return new Map()
  const now = options.now ?? new Date()
  const since = new Date(now.getTime() - SOLD_DAYS * 86_400_000)
  since.setUTCHours(0, 0, 0, 0) // whole days, as Replenishment counts them
  const skus = products.map((p) => p.sku)
  const [sold, pool, atp, own] = await Promise.all([
    prisma.dailySalesAggregate.groupBy({ by: ['sku'], where: { sku: { in: skus }, day: { gte: since } }, _sum: { unitsSold: true } }),
    lenderPoolDemand(prisma, { since, skus }),
    resolveAtp({ products: products.map((p) => ({ id: p.productId, sku: p.sku })) }),
    options.without ? prisma.purchaseOrderItem.findMany({ where: { purchaseOrderId: options.without, purchaseOrder: { deletedAt: null, status: { in: [...ON_ORDER_PO_STATUSES] } } }, select: { productId: true, sku: true, quantityOrdered: true, quantityReceived: true, quantityCancelled: true } }) : [],
  ])
  const soldBySku = new Map(sold.map((s) => [s.sku, s._sum.unitsSold ?? 0]))
  for (const p of pool) soldBySku.set(p.sku, (soldBySku.get(p.sku) ?? 0) + p.units)
  return new Map(products.map(({ productId, sku }) => {
    const a = atp.get(productId)
    const at = (type: string) => (a?.byLocation ?? []).filter((l) => l.locationType === type).reduce((n, l) => n + l.available, 0)
    const mine = own.filter((i) => i.productId === productId || (!i.productId && i.sku === sku)).reduce((n, i) => n + Math.max(0, i.quantityOrdered - i.quantityReceived - i.quantityCancelled), 0)
    const dates = [...(a?.openShipments ?? []), ...(a?.openPurchaseOrders ?? [])].filter((x) => x.countsAsSupply && x.remainingUnits > 0 && x.expectedAt).map((x) => x.expectedAt!.getTime())
    return [productId, {
      sold: Math.max(0, soldBySku.get(sku) ?? 0), here: a?.totalAvailable ?? 0, own: at('WAREHOUSE'), fba: at('AMAZON_FBA'), toFba: a?.fbaInbound ?? 0,
      way: Math.max(0, (a?.totalOpenInbound ?? 0) + (a?.totalOnOrder ?? 0) - mine), nextArrival: dates.length ? new Date(Math.min(...dates)).toISOString() : null,
    }]
  }))
}

/** Days until it is empty; null when nothing sells ("Not known", never "for ever"). */
export const daysItLasts = (f: Pick<SizeFacts, 'sold' | 'here' | 'toFba' | 'way'>, added = 0): number | null =>
  f.sold > 0 ? Math.floor(((Math.max(0, f.here) + f.toFba + f.way + added) / f.sold) * SOLD_DAYS) : null

/**
 * A total split over the sizes by what sold; with no sales, evenly. Whole pieces, and they add up. The page does the same sum
 * while a person types; it is here for the robots and Claude.
 */
export function splitBySold(total: number, sold: readonly number[]): number[] {
  if (!sold.length) return []
  const all = sold.reduce((a, b) => a + Math.max(0, b), 0)
  const parts = sold.map((s) => (all > 0 ? (Math.max(0, s) / all) * total : total / sold.length))
  const out = parts.map(Math.floor)
  let left = Math.round(total) - out.reduce((a, b) => a + b, 0)
  for (const i of parts.map((p, i) => [p - Math.floor(p), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(([, i]) => i)) { if (left-- <= 0) break; out[i]++ }
  return out
}
