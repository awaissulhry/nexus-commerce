/**
 * Slow movers (GET /fulfillment/replenishment/slow-movers): turns one raw SQL row into the JSON row.
 *
 * Postgres answers `EXTRACT(...)::bigint / 86400` and products of int columns as BIGINT, which Prisma's $queryRaw
 * returns as a JS `bigint`. Fastify cannot serialize a bigint (500 "Do not know how to serialize a BigInt"), so every
 * numeric column becomes a plain number here.
 *
 * ISR v2 D3 A — each row also carries where its units are: `shelves` = the own WAREHOUSE levels that hold some (on hand,
 * reserved, bins), `fbaUnits` = what Amazon holds (read only, never a shelf). Stock › Insights writes off from them.
 */
import prisma from '../../db.js'

export type SlowMoverBucket = 'DORMANT' | 'SLOW' | 'OK'

export interface SlowMoverSqlRow {
  id: string
  sku: string
  name: string | null
  abcClass: string | null
  totalStock: number | bigint
  unit_cost_cents: number | bigint | null
  last_movement_at: Date | null
  days_since_last_movement: number | bigint | null
  capital_cents: number | bigint | null
}

export interface SlowMoverRow {
  id: string
  sku: string
  name: string | null
  abcClass: string | null
  totalStock: number
  unitCostCents: number | null
  capitalTiedUpCents: number
  lastMovementAt: Date | null
  daysSinceLastMovement: number | null
  bucket: SlowMoverBucket
}

export interface SlowMoverShelf {
  levelId: string
  locationId: string
  code: string
  onHand: number
  reserved: number
  /** The bins of this shelf that hold some, biggest first. */
  bins: Array<{ code: string; units: number }>
}
export interface SlowMoverPlaces { shelves: SlowMoverShelf[]; fbaUnits: number }

export interface SlowMoverLevel {
  id: string
  productId: string
  locationId: string
  quantity: number
  reserved: number
  location: { code: string; type: string }
  binQuantities: Array<{ quantity: number; bin: { code: string } }>
}

/** Per product: own warehouse shelves with units (code A–Z), Amazon's units apart. Other locations are left out. */
export function slowMoverPlaces(levels: readonly SlowMoverLevel[]): Map<string, SlowMoverPlaces> {
  const out = new Map<string, SlowMoverPlaces>()
  for (const l of [...levels].sort((a, b) => a.location.code.localeCompare(b.location.code))) {
    const at = out.get(l.productId) ?? { shelves: [], fbaUnits: 0 }
    out.set(l.productId, at)
    if (l.location.type === 'AMAZON_FBA') at.fbaUnits += l.quantity
    else if (l.location.type === 'WAREHOUSE' && l.quantity > 0) {
      at.shelves.push({
        levelId: l.id, locationId: l.locationId, code: l.location.code, onHand: l.quantity, reserved: l.reserved,
        bins: l.binQuantities.map((b) => ({ code: b.bin.code, units: b.quantity })).sort((a, b) => b.units - a.units || a.code.localeCompare(b.code)),
      })
    }
  }
  return out
}

/** The product's own levels (no variation row: Adjust writes the product's row only). */
export async function readSlowMoverPlaces(productIds: string[]): Promise<Map<string, SlowMoverPlaces>> {
  if (!productIds.length) return new Map()
  return slowMoverPlaces(await prisma.stockLevel.findMany({
    where: { productId: { in: productIds }, variationId: null, location: { type: { in: ['WAREHOUSE', 'AMAZON_FBA'] } } },
    select: {
      id: true, productId: true, locationId: true, quantity: true, reserved: true,
      location: { select: { code: true, type: true } },
      binQuantities: { where: { quantity: { gt: 0 } }, select: { quantity: true, bin: { select: { code: true } } } },
    },
  }))
}

function num(v: number | bigint): number
function num(v: number | bigint | null): number | null
function num(v: number | bigint | null): number | null {
  return v == null ? null : Number(v)
}

/** No movement at all counts as DORMANT; > 180 days DORMANT; > 90 days SLOW; else OK. */
export function slowMoverBucket(days: number | null): SlowMoverBucket {
  if (days == null || days > 180) return 'DORMANT'
  return days > 90 ? 'SLOW' : 'OK'
}

export function toSlowMoverRow(r: SlowMoverSqlRow): SlowMoverRow {
  const days = num(r.days_since_last_movement)
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    abcClass: r.abcClass,
    totalStock: num(r.totalStock),
    unitCostCents: num(r.unit_cost_cents),
    capitalTiedUpCents: num(r.capital_cents) ?? 0,
    lastMovementAt: r.last_movement_at,
    daysSinceLastMovement: days,
    bucket: slowMoverBucket(days),
  }
}
