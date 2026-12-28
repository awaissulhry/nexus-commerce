/**
 * Moves between our own warehouses that would help (GET /api/stock/insights → allocationGaps; Stock › Transfers › Suggested moves and the
 * Overview's "Allocation gaps"). A product is one when one own warehouse holds 5 or fewer and another more than four times its low-stock
 * alert: a move helps without a new order. Reads only; a suggestion reserves and moves nothing.
 *
 * ISR v2 K (SK-4a) — own warehouses only, BEFORE the cap: a transfer runs WAREHOUSE → WAREHOUSE, never from or to Amazon FBA, a Shopify
 * location or a channel mirror. In the order of the SKUs, so the first ones of a long list are the same at every read.
 */
import prisma from '../../db.js'

const FEW = 5
/** Products read at once while looking for gaps. */
const CHUNK = 200

export interface AllocationGap {
  productId: string; sku: string; name: string; thumbnailUrl: string | null
  surplusLocation: { id: string; code: string; quantity: number }
  deficitLocation: { id: string; code: string; quantity: number }
  suggestedTransfer: number
}

export async function allocationGaps(limit: number): Promise<AllocationGap[]> {
  const location = { type: 'WAREHOUSE' as const, isActive: true }
  // The short side first: only a product that is short at one of two warehouses can be a gap.
  const inTwo = await prisma.stockLevel.groupBy({
    by: ['productId'], where: { location }, having: { productId: { _count: { gt: 1 } } }, _min: { quantity: true },
  })
  const ids = inTwo.filter((p) => (p._min.quantity ?? 0) <= FEW).map((p) => p.productId)
  const gaps: AllocationGap[] = []
  for (let skip = 0; skip < ids.length && gaps.length < limit; skip += CHUNK) {
    const products = await prisma.product.findMany({
      where: { id: { in: ids } },
      select: {
        id: true, sku: true, name: true, lowStockThreshold: true,
        images: { select: { url: true }, take: 1 },
        stockLevels: { where: { location }, select: { quantity: true, location: { select: { id: true, code: true } } } },
      },
      orderBy: [{ sku: 'asc' }, { id: 'asc' }], skip, take: CHUNK,
    })
    for (const p of products) {
      if (gaps.length >= limit) break
      const levels = [...p.stockLevels].sort((a, b) => b.quantity - a.quantity)
      const [surplus, deficit] = [levels[0], levels[levels.length - 1]]
      if (levels.length < 2 || deficit.quantity > FEW || surplus.quantity <= 4 * p.lowStockThreshold) continue
      // Fill the short side up to its alert, without taking the other below twice its own; half of it at most.
      const units = Math.min(p.lowStockThreshold - deficit.quantity, Math.max(0, surplus.quantity - 2 * p.lowStockThreshold), Math.floor(surplus.quantity / 2))
      if (units <= 0) continue
      gaps.push({
        productId: p.id, sku: p.sku, name: p.name, thumbnailUrl: p.images[0]?.url ?? null,
        surplusLocation: { ...surplus.location, quantity: surplus.quantity },
        deficitLocation: { ...deficit.location, quantity: deficit.quantity },
        suggestedTransfer: units,
      })
    }
  }
  return gaps
}
