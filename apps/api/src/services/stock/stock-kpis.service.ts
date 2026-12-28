import prisma from '../../db.js'
import { loadPoolSources, unitsForState } from '../stock-pool/pool-sources.js'
import { stockStateOf } from './stock-status.js'
import { inTransitTotals } from './stock-transfer.service.js'

/**
 * The KPI strip of the stock page (GET /api/stock/kpis). Product-level counts ("how many SKUs are in trouble"),
 * and the numbers contract of plan §2: units, value, reserved and available are own WAREHOUSE shelves only.
 * Amazon FBA is returned apart (`fbaOnHand`, `fbaAvailable`) and never added in; before, reserved and available
 * summed every StockLevel, FBA and the Shopify mirrors included, while units counted the warehouse alone. Units and
 * value are summed from those shelves too, not from the stored `Product.totalStock`: one stale total made On hand differ
 * from Reserved + Available, Valuation and Locations. On hand, reserved, available and value add up the same shelves:
 * those of products that are sold. Units left on a parent row are in none of them (they made Available pass On hand):
 * `unitsOnParents` says how many there are, and GET /api/stock?parents=1 lists them.
 */
export async function readStockKpis() {
  const [buyables, shelves] = await Promise.all([
    prisma.product.findMany({
      where: { isParent: false, deletedAt: null },
      select: { id: true, totalStock: true, lowStockThreshold: true, costPrice: true },
    }),
    prisma.stockLevel.groupBy({ by: ['productId'], where: { location: { type: 'WAREHOUSE' } }, _sum: { quantity: true, reserved: true, available: true } }),
  ])
  const onShelf = new Map(shelves.map((l) => [l.productId, l._sum]))

  // Shared stock: units and value are this business's own; the state of a product that sells from a
  // pool is judged by the pool's free units (unitsForState), so it is not a stockout while the pool has stock.
  const pools = await loadPoolSources(prisma, buyables.map((p) => p.id))
  let totalStockUnits = 0
  let totalStockValueCents = 0
  let totalReserved = 0
  let totalAvailable = 0
  let skusWithoutCost = 0
  const states = { OUT_OF_STOCK: 0, CRITICAL: 0, LOW: 0, IN_STOCK: 0 }
  for (const p of buyables) {
    const shelf = onShelf.get(p.id)
    const units = shelf?.quantity ?? 0
    totalStockUnits += units
    totalReserved += shelf?.reserved ?? 0
    totalAvailable += shelf?.available ?? 0
    const costCents = Math.round(Number(p.costPrice ?? 0) * 100)
    totalStockValueCents += units * costCents
    if (units > 0 && costCents <= 0) skusWithoutCost++
    states[stockStateOf(unitsForState(p.id, p.totalStock, pools), p.lowStockThreshold)]++
  }

  const shopifyActive = { type: 'SHOPIFY_LOCATION', isActive: true } as const
  const [fba, activeLocations, inTransit, shopify, shopifyLocations] = await Promise.all([
    prisma.stockLevel.aggregate({ where: { location: { type: 'AMAZON_FBA' } }, _sum: { quantity: true, available: true } }),
    prisma.stockLocation.count({ where: { isActive: true } }),
    inTransitTotals(prisma),
    prisma.stockLevel.aggregate({ where: { location: shopifyActive }, _sum: { quantity: true }, _max: { lastUpdatedAt: true } }),
    prisma.stockLocation.count({ where: shopifyActive }),
  ])

  const sold = new Set(buyables.map((p) => p.id))
  const unitsOnParents = shelves.reduce((sum, l) => (sold.has(l.productId) ? sum : sum + (l._sum.quantity ?? 0)), 0)

  return {
    totalStockUnits,
    /** Own units left on a parent row, in none of the numbers here: somebody must move them to a size. */
    unitsOnParents,
    totalStockValue: Math.round(totalStockValueCents) / 100,
    /** Products with units on the shelf and no cost price (none, or 0): the value above misses them. */
    skusWithoutCost,
    totalReserved,
    totalAvailable,
    /** Amazon's number at FBA: shown apart, never added to the own numbers above. */
    fbaOnHand: fba._sum.quantity ?? 0,
    fbaAvailable: fba._sum.available ?? 0,
    /**
     * Shopify's number at its active locations: read only, shown apart, never added to the own numbers above.
     * `asOf` is the latest write to one of those levels (null when there is none).
     */
    shopifyMirror: {
      units: shopify._sum.quantity ?? 0,
      locations: shopifyLocations,
      asOf: shopify._max.lastUpdatedAt?.toISOString() ?? null,
    },
    /** W2-7 — units on open Stock transfers (shipped, not received): its own number, never in the units above. */
    inTransitUnits: inTransit.units,
    /** Open transfers carrying them. */
    inTransitTransfers: inTransit.transfers,
    stockouts: states.OUT_OF_STOCK,
    critical: states.CRITICAL,
    low: states.LOW,
    healthy: states.IN_STOCK,
    totalSkus: buyables.length,
    /** Products whose state above is the pool's, not their own shelf. */
    sharedSkus: pools.size,
    activeLocations,
  }
}
