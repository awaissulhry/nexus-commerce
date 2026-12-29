/**
 * Slow movers (GET /fulfillment/replenishment/slow-movers): reads them and turns one raw SQL row into the JSON row.
 *
 * Postgres answers `EXTRACT(...)::bigint / 86400` and products of int columns as BIGINT, which Prisma's $queryRaw
 * returns as a JS `bigint`. Fastify cannot serialize a bigint (500 "Do not know how to serialize a BigInt"), so every
 * numeric column becomes a plain number here.
 *
 * ISR v2 D3 A — each row also carries where its units are: `shelves` = the own WAREHOUSE levels that hold some (on hand,
 * reserved, bins), `fbaUnits` = what Amazon holds (read only, never a shelf). Stock › Insights writes off from them.
 *
 * The unit cost is the product's cost price, as in "value at cost" on Stock › Overview, Valuation and the stock value KPI;
 * without one its average cost, then the cost on its active suggestion. None of them = not known (null), never 0:
 * a cost of 0 in any of them is a cost nobody filled in.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { SUGGESTION_EURO_CENTS } from './landed-cost.js'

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
  /** null = no cost known; never 0 for that. */
  capitalTiedUpCents: number | null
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
    capitalTiedUpCents: num(r.capital_cents),
    lastMovementAt: r.last_movement_at,
    daysSinceLastMovement: days,
    bucket: slowMoverBucket(days),
  }
}

export interface SlowMoversQuery {
  bucket: SlowMoverBucket | 'ALL'
  limit: number
  /** Above 0: a product with no known cost is left out. */
  minCapitalCents?: number
  /** Only what did not move for at least this many days (never moved counts). */
  minDays?: number
}

export interface SlowMoversTotals {
  /** Every product that matches, also those past the limit. */
  rows: number
  /** The known costs only; `withoutCost` = how many products are missing from it. */
  totalCapitalTiedUpCents: number
  withoutCost: number
  totalUnits: number
  /** All own units, moved or not: no filter narrows it. */
  allUnits: number
}

/** The slow movers, most capital first (no known cost last). Every filter runs before the limit. */
export async function readSlowMovers(o: SlowMoversQuery): Promise<{ totals: SlowMoversTotals; rows: SlowMoverRow[] }> {
  const minDays = o.minDays ?? 0
  const minCapital = o.minCapitalCents ?? 0
  // The same edges as slowMoverBucket.
  const inBucket = o.bucket === 'DORMANT' ? Prisma.sql`(days_since_last_movement IS NULL OR days_since_last_movement > 180)`
    : o.bucket === 'SLOW' ? Prisma.sql`(days_since_last_movement > 90 AND days_since_last_movement <= 180)`
      : o.bucket === 'OK' ? Prisma.sql`days_since_last_movement <= 90`
        : Prisma.sql`TRUE`
  const longEnough = minDays > 0 ? Prisma.sql`(days_since_last_movement IS NULL OR days_since_last_movement >= ${minDays}::int)` : Prisma.sql`TRUE`
  const dearEnough = minCapital > 0 ? Prisma.sql`capital_cents >= ${minCapital}::bigint` : Prisma.sql`TRUE`
  const matches = Prisma.sql`(${inBucket} AND ${longEnough} AND ${dearEnough})`
  const held = Prisma.sql`
    SELECT
      p.id,
      p.sku,
      p.name,
      p."abcClass",
      p."totalStock",
      cost.cents AS unit_cost_cents,
      moved.last_at AS last_movement_at,
      EXTRACT(EPOCH FROM (NOW() - moved.last_at))::bigint / 86400 AS days_since_last_movement,
      p."totalStock"::bigint * cost.cents AS capital_cents
    FROM "Product" p
    LEFT JOIN LATERAL (
      SELECT ${SUGGESTION_EURO_CENTS} AS cents
      FROM "ReplenishmentRecommendation"
      WHERE "productId" = p.id AND status = 'ACTIVE'
      ORDER BY "generatedAt" DESC
      LIMIT 1
    ) suggestion ON true
    CROSS JOIN LATERAL (
      SELECT COALESCE(NULLIF(ROUND(p."costPrice" * 100)::int, 0), NULLIF(p."weightedAvgCostCents", 0), NULLIF(suggestion.cents, 0)) AS cents
    ) cost
    LEFT JOIN (
      SELECT "productId", MAX("createdAt") AS last_at
      FROM "StockMovement"
      GROUP BY "productId"
    ) moved ON moved."productId" = p.id
    WHERE p."isParent" = false
      AND p.status = 'ACTIVE'
      AND p."totalStock" > 0`

  const [rows, [sum]] = await Promise.all([
    prisma.$queryRaw<SlowMoverSqlRow[]>`
      SELECT * FROM (${held}) held
      WHERE ${matches}
      ORDER BY capital_cents DESC NULLS LAST, sku
      LIMIT ${o.limit}`,
    prisma.$queryRaw<Array<Record<'matching' | 'capital' | 'without_cost' | 'units' | 'all_units', bigint | null>>>`
      SELECT
        COUNT(*) FILTER (WHERE ${matches}) AS matching,
        (SUM(capital_cents) FILTER (WHERE ${matches}))::bigint AS capital,
        COUNT(*) FILTER (WHERE ${matches} AND capital_cents IS NULL) AS without_cost,
        (SUM("totalStock") FILTER (WHERE ${matches}))::bigint AS units,
        SUM("totalStock")::bigint AS all_units
      FROM (${held}) held`,
  ])
  return {
    totals: {
      rows: Number(sum?.matching ?? 0),
      totalCapitalTiedUpCents: Number(sum?.capital ?? 0),
      withoutCost: Number(sum?.without_cost ?? 0),
      totalUnits: Number(sum?.units ?? 0),
      allUnits: Number(sum?.all_units ?? 0),
    },
    rows: rows.map(toSlowMoverRow),
  }
}
