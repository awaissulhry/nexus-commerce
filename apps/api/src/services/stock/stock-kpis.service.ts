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
 * from Reserved + Available, Valuation and Locations.
 *
 * On hand, reserved, available and value add up the same shelves: EVERY piece in an own warehouse, also one that stands on
 * a parent or on a deleted product (it is there, and the year-end counts it). So On hand and value are those of Valuation ›
 * Value now. The Overview's table has no row for such pieces, so they are named apart and listed: `unitsOnParents`
 * (GET /api/stock?parents=1) and `unitsOnDeleted` (?deleted=1); a parent that is deleted counts as deleted. A parent's row
 * shows the sum of its sizes; that sum is no shelf and is never read here. The states (out, critical, low, in stock) and
 * `totalSkus` stay those of the products that are sold.
 */
export async function readStockKpis() {
  const own = { location: { type: 'WAREHOUSE' } } as const
  const [products, shelves] = await Promise.all([
    prisma.product.findMany({
      where: { OR: [{ isParent: false, deletedAt: null }, { stockLevels: { some: own } }] },
      select: { id: true, totalStock: true, lowStockThreshold: true, costPrice: true, isParent: true, deletedAt: true },
    }),
    prisma.stockLevel.groupBy({ by: ['productId'], where: own, _sum: { quantity: true, reserved: true, available: true } }),
  ])
  const buyables = products.filter((p) => !p.isParent && !p.deletedAt)
  const onShelf = new Map(shelves.map((l) => [l.productId, l._sum]))

  // Shared stock: units and value are this business's own; the state of a product that sells from a
  // pool is judged by the pool's free units (unitsForState), so it is not a stockout while the pool has stock.
  const pools = await loadPoolSources(prisma, buyables.map((p) => p.id))
  let totalStockUnits = 0
  let totalStockValueCents = 0
  let totalReserved = 0
  let totalAvailable = 0
  let skusWithoutCost = 0
  let unitsOnParents = 0
  let unitsOnDeleted = 0
  const states = { OUT_OF_STOCK: 0, CRITICAL: 0, LOW: 0, IN_STOCK: 0 }
  for (const p of products) {
    const shelf = onShelf.get(p.id)
    const units = shelf?.quantity ?? 0
    totalStockUnits += units
    totalReserved += shelf?.reserved ?? 0
    totalAvailable += shelf?.available ?? 0
    const costCents = Math.round(Number(p.costPrice ?? 0) * 100)
    totalStockValueCents += units * costCents
    if (units > 0 && costCents <= 0) skusWithoutCost++
    if (p.deletedAt) unitsOnDeleted += units
    else if (p.isParent) unitsOnParents += units
    else states[stockStateOf(unitsForState(p.id, p.totalStock, pools), p.lowStockThreshold)]++
  }

  const shopifyActive = { type: 'SHOPIFY_LOCATION', isActive: true } as const
  const [fba, activeLocations, inTransit, shopify, shopifyLocations] = await Promise.all([
    prisma.stockLevel.aggregate({ where: { location: { type: 'AMAZON_FBA' } }, _sum: { quantity: true, available: true } }),
    prisma.stockLocation.count({ where: { isActive: true } }),
    inTransitTotals(prisma),
    prisma.stockLevel.aggregate({ where: { location: shopifyActive }, _sum: { quantity: true }, _max: { lastUpdatedAt: true } }),
    prisma.stockLocation.count({ where: shopifyActive }),
  ])

  return {
    totalStockUnits,
    /** Of these, the units that stand on a parent: somebody must move them to a size. */
    unitsOnParents,
    /** Of these, the units that stand on a deleted product. */
    unitsOnDeleted,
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
