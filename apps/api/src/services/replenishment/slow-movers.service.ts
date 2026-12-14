/**
 * Slow movers (GET /fulfillment/replenishment/slow-movers): turns one raw SQL row into the JSON row.
 *
 * Postgres answers `EXTRACT(...)::bigint / 86400` and products of int columns as BIGINT, which Prisma's $queryRaw
 * returns as a JS `bigint`. Fastify cannot serialize a bigint (500 "Do not know how to serialize a BigInt"), so every
 * numeric column becomes a plain number here.
 */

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
