/**
 * W2-6 — on hand at the END of a past day, from the StockMovement ledger (GET /api/stock/as-of).
 * docs/fulfillment-redesign/stock/plan.md §2 (numbers contract) and §4 row W2-6.
 *
 * HOW IT IS COMPUTED — backwards from today:
 *
 *     on hand at the end of D  =  StockLevel.quantity  −  Σ movement.change after the end of D
 *
 * per level (location × product × variation), then added up per product. Every quantity write books a movement whose
 * `change` is the signed difference at that level (holds book change 0), so walking back from today's number undoes
 * exactly the writes made since D. Backwards was chosen over a forward sum (Σ change up to D) because:
 *   - it is right for levels whose first units predate the ledger: a forward sum starts at 0 and misses that
 *     opening stock for ever, a backward walk never needs to know it;
 *   - it reads only the movements AFTER D, so a recent day (the usual question) reads a few rows, not the history.
 *
 * GAP CHECK. A level whose quantity the ledger cannot explain (Σ all its movements ≠ its quantity — opening stock from
 * before the ledger, or a write that bypassed it) is reported in `gaps`, and its product is `exact: false`. The
 * figure is still given (best estimate), but we cannot know whether the unexplained units arrived before or after D.
 * The check covers the products on the returned page.
 *
 * VALUE. With `value=1`, and only for a person who may see costs (the route says so), each product carries the cost of one piece on that
 * day and how sure it is (past-costs.service.ts). The page multiplies: Amazon FBA pieces are never valued here.
 *
 * Scope (plan §2): own WAREHOUSE locations (active or not: stock may have been there on D). Amazon FBA only with
 * `includeFba`, returned apart under `fba` and never added to `onHand`. Reads only; the workspace-scoped client.
 * Legacy movements written before T.5 carry `warehouseId` instead of `locationId`; they are mapped through
 * StockLocation.warehouseId so old history counts too.
 */
import prisma from '../../db.js'
import { costsOnDay } from './past-costs.service.js'
import { PRODUCT_PHOTO, photoUrl } from './product-photo.js'
import { OPERATOR_TIMEZONE, zonedMidnight } from '../dashboard/zoned-time.js'

/** A query the reader refuses (the route answers 400 with the message). */
export class StockQueryError extends Error {
  code = 'INVALID_QUERY' as const
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** A calendar day `YYYY-MM-DD` in the operator's zone → its start instant and the start of the next day. */
export function dayBounds(value: unknown, field: string): { start: Date; end: Date } {
  const m = typeof value === 'string' ? DAY.exec(value) : null
  if (!m) throw new StockQueryError(`${field} must be a date as YYYY-MM-DD`)
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const probe = new Date(Date.UTC(y, mo - 1, d))
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) {
    throw new StockQueryError(`${field} is not a real date: ${value}`)
  }
  return { start: zonedMidnight(y, mo - 1, d, OPERATOR_TIMEZONE), end: zonedMidnight(y, mo - 1, d + 1, OPERATOR_TIMEZONE) }
}

/** A page size from the query: whole, 1..max; `fallback` when absent or not a number (as the stock routes read it). */
export function pageSize(value: unknown, fallback: number, max: number): number {
  const n = value == null || value === '' ? Number.NaN : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(1, Math.min(max, Math.floor(n)))
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim().length > 0 ? v.trim() : undefined)
const flag = (v: unknown): boolean => v === '1' || v === 'true' || v === true

type Loc = { id: string; code: string; name: string; type: string; warehouseId: string | null }
type LocationLine = { locationId: string; code: string; name: string; type: string; onHand: number }
type GapLine = { locationId: string; code: string; type: string; quantity: number; ledgerSum: number; unexplained: number }

export type StockAsOfItem = {
  productId: string
  sku: string | null
  name: string | null
  thumbnailUrl: string | null
  /** Own WAREHOUSE on hand at the end of the day. */
  onHand: number
  locations: LocationLine[]
  /** Only with includeFba: Amazon's number, apart, never in `onHand`. */
  fba?: { onHand: number; locations: LocationLine[] }
  /** false when a level of this product has a ledger gap (see `gaps`). */
  exact: boolean
  /** Only with `value=1` and the right to see costs: one piece on that day; null = no cost is known. TODAY = nobody noted that day's cost. */
  cost?: { unitCostCents: number; how: 'DAY' | 'TODAY' } | null
}

export type StockAsOfResult = {
  date: string
  /** The instant the figures stand at: the end of `date` in `timeZone`. */
  asOf: string
  timeZone: string
  items: StockAsOfItem[]
  gaps: { count: number; scope: 'page'; products: Array<{ productId: string; sku: string | null; levels: GapLine[] }> }
  nextCursor: string | null
}

/** GET /api/stock/as-of — query: date (required), locationId, productId, includeFba, value, cursor, limit (default 100, max 500). `costs`: the person may see them. */
export async function readStockAsOf(query: Record<string, unknown>, opts: { costs: boolean } = { costs: false }): Promise<StockAsOfResult> {
  const date = query.date
  const { end: asOf } = dayBounds(date, 'date')
  if (asOf.getTime() - 24 * 3600_000 > Date.now()) throw new StockQueryError('date is in the future')
  const limit = pageSize(query.limit, 100, 500)
  const includeFba = flag(query.includeFba)
  const locationId = text(query.locationId)
  const productId = text(query.productId)
  const cursor = text(query.cursor)

  const types = includeFba ? ['WAREHOUSE', 'AMAZON_FBA'] : ['WAREHOUSE']
  const locations: Loc[] = await prisma.stockLocation.findMany({
    where: { type: { in: types }, ...(locationId ? { id: locationId } : {}) },
    select: { id: true, code: true, name: true, type: true, warehouseId: true },
  })
  const empty: StockAsOfResult = {
    date: String(date), asOf: asOf.toISOString(), timeZone: OPERATOR_TIMEZONE, items: [],
    gaps: { count: 0, scope: 'page', products: [] }, nextCursor: null,
  }
  if (locations.length === 0) return empty
  const locById = new Map(locations.map((l) => [l.id, l]))
  const locIds = locations.map((l) => l.id)
  const locByWarehouse = new Map(locations.filter((l) => l.warehouseId).map((l) => [l.warehouseId as string, l]))
  const warehouseIds = [...locByWarehouse.keys()]

  // The page: products with a level at these locations, in id order, after the cursor.
  const pageRows: Array<{ productId: string }> = await prisma.stockLevel.findMany({
    where: {
      locationId: { in: locIds },
      ...(productId ? { productId } : cursor ? { productId: { gt: cursor } } : {}),
    },
    distinct: ['productId'],
    orderBy: { productId: 'asc' },
    select: { productId: true },
    take: limit + 1,
  })
  const more = pageRows.length > limit
  const productIds = pageRows.slice(0, limit).map((r) => r.productId)
  if (productIds.length === 0) return empty

  const [products, levels, after, all, legacyAfter, legacyAll] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, sku: true, name: true, ...PRODUCT_PHOTO } }),
    prisma.stockLevel.findMany({
      where: { productId: { in: productIds }, locationId: { in: locIds } },
      select: { productId: true, variationId: true, locationId: true, quantity: true },
    }),
    sumMovements({ productId: { in: productIds }, locationId: { in: locIds }, createdAt: { gte: asOf } }),
    sumMovements({ productId: { in: productIds }, locationId: { in: locIds } }),
    warehouseIds.length ? sumLegacy({ productId: { in: productIds }, locationId: null, warehouseId: { in: warehouseIds }, createdAt: { gte: asOf } }) : [],
    warehouseIds.length ? sumLegacy({ productId: { in: productIds }, locationId: null, warehouseId: { in: warehouseIds } }) : [],
  ])

  // One entry per level (location × product × variation): today's quantity, Σ after D, Σ all.
  type Acc = { productId: string; locationId: string; quantity: number; after: number; all: number }
  const acc = new Map<string, Acc>()
  const keyOf = (p: string, v: string | null, l: string) => `${p}|${v ?? ''}|${l}`
  const entry = (p: string, v: string | null, l: string): Acc => {
    const k = keyOf(p, v, l)
    let a = acc.get(k)
    if (!a) { a = { productId: p, locationId: l, quantity: 0, after: 0, all: 0 }; acc.set(k, a) }
    return a
  }
  for (const lv of levels) entry(lv.productId, lv.variationId, lv.locationId).quantity += lv.quantity
  for (const r of after) if (r.locationId) entry(r.productId, r.variationId, r.locationId).after += r.sum
  for (const r of all) if (r.locationId) entry(r.productId, r.variationId, r.locationId).all += r.sum
  for (const r of legacyAfter) { const l = r.warehouseId ? locByWarehouse.get(r.warehouseId) : undefined; if (l) entry(r.productId, r.variationId, l.id).after += r.sum }
  for (const r of legacyAll) { const l = r.warehouseId ? locByWarehouse.get(r.warehouseId) : undefined; if (l) entry(r.productId, r.variationId, l.id).all += r.sum }

  const costs = opts.costs && flag(query.value) ? await costsOnDay(productIds, asOf) : null
  const productById = new Map(products.map((p) => [p.id, p]))
  const byProduct = new Map<string, { own: Map<string, number>; fba: Map<string, number>; gaps: GapLine[] }>()
  for (const id of productIds) byProduct.set(id, { own: new Map(), fba: new Map(), gaps: [] })
  for (const a of acc.values()) {
    const loc = locById.get(a.locationId)
    const bucket = byProduct.get(a.productId)
    if (!loc || !bucket) continue
    const side = loc.type === 'AMAZON_FBA' ? bucket.fba : bucket.own
    side.set(loc.id, (side.get(loc.id) ?? 0) + (a.quantity - a.after))
    if (a.all !== a.quantity) {
      bucket.gaps.push({ locationId: loc.id, code: loc.code, type: loc.type, quantity: a.quantity, ledgerSum: a.all, unexplained: a.quantity - a.all })
    }
  }

  const lines = (m: Map<string, number>): LocationLine[] =>
    [...m.entries()]
      .map(([id, onHand]) => { const l = locById.get(id) as Loc; return { locationId: id, code: l.code, name: l.name, type: l.type, onHand } })
      .sort((x, y) => x.code.localeCompare(y.code))
  const total = (ls: LocationLine[]) => ls.reduce((s, l) => s + l.onHand, 0)

  const items: StockAsOfItem[] = []
  const gapProducts: StockAsOfResult['gaps']['products'] = []
  for (const id of productIds) {
    const b = byProduct.get(id)!
    const p = productById.get(id)
    const own = lines(b.own)
    const item: StockAsOfItem = { productId: id, sku: p?.sku ?? null, name: p?.name ?? null, thumbnailUrl: photoUrl(p), onHand: total(own), locations: own, exact: b.gaps.length === 0 }
    if (costs) { const c = costs.get(id); item.cost = c ? { unitCostCents: c.cents, how: c.how } : null }
    if (includeFba) { const f = lines(b.fba); item.fba = { onHand: total(f), locations: f } }
    items.push(item)
    if (b.gaps.length) gapProducts.push({ productId: id, sku: p?.sku ?? null, levels: b.gaps })
  }

  return {
    ...empty,
    items,
    gaps: { count: gapProducts.length, scope: 'page', products: gapProducts },
    nextCursor: more && !productId ? productIds[productIds.length - 1] : null,
  }
}

type Sum = { productId: string; variationId: string | null; locationId: string | null; warehouseId: string | null; sum: number }

async function sumMovements(where: Record<string, unknown>): Promise<Sum[]> {
  const rows = await prisma.stockMovement.groupBy({ by: ['productId', 'variationId', 'locationId'], where, _sum: { change: true } })
  return rows.map((r: any) => ({ productId: r.productId, variationId: r.variationId, locationId: r.locationId, warehouseId: null, sum: r._sum.change ?? 0 }))
}

async function sumLegacy(where: Record<string, unknown>): Promise<Sum[]> {
  const rows = await prisma.stockMovement.groupBy({ by: ['productId', 'variationId', 'warehouseId'], where, _sum: { change: true } })
  return rows.map((r: any) => ({ productId: r.productId, variationId: r.variationId, locationId: null, warehouseId: r.warehouseId, sum: r._sum.change ?? 0 }))
}
