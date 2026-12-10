/**
 * Facts the replenishment rule templates check, loaded in batches for the
 * automation rule evaluator (jobs/automation-rule-evaluator.job.ts): one query
 * per fact for the whole batch, never one per recommendation or per rule.
 *
 * Unknown is always `undefined`, never `null`. The condition DSL turns `null`
 * into 0 (`Number(null) === 0`), so a null would pass "less than" checks; an
 * undefined fails every comparison, so an unknown fact never lets a rule act.
 *
 * Template field paths served here (automation-rule-templates.service.ts):
 *   supplier.onTimeRate, supplier.relationshipMonths, supplier.backupAvailable,
 *   product.daysOfHistory, product.velocityTrend,
 *   product.daysSinceLastMovement, product.forecastedDemand90d
 */

import prisma from '../../db.js'
import { countOnTimeArrivals, type ArrivalDates } from '../supply/supplier-on-time.js'

const DAY_MS = 86_400_000
/** Average month length in days, for "months with the supplier". */
const MONTH_DAYS = 30.4375
/** The supplier scorecard's default window; the on-time rate uses the same one. */
export const ON_TIME_WINDOW_DAYS = 365
export const VELOCITY_SHORT_DAYS = 7
export const VELOCITY_LONG_DAYS = 30
export const FORECAST_HORIZON_DAYS = 90

function startOfUtcDay(d: Date): Date {
  const x = new Date(d)
  x.setUTCHours(0, 0, 0, 0)
  return x
}

// ─── The supplier a purchase order would go to ───────────────────────

export interface PoSupplierChoice {
  supplierId: string | null
  isManufactured: boolean
}

/**
 * The supplier a purchase order for each product goes to: the product's
 * ReplenishmentRule.preferredSupplierId. The rule context and the
 * `create_po_from_recommendation` handler both use this, so a rule's supplier
 * checks look at the same supplier the PO is drafted for. A product with no
 * rule is absent from the map.
 */
export async function poSupplierForProducts(productIds: readonly string[]): Promise<Map<string, PoSupplierChoice>> {
  const out = new Map<string, PoSupplierChoice>()
  if (productIds.length === 0) return out
  const rules = await prisma.replenishmentRule.findMany({
    where: { productId: { in: [...productIds] } },
    select: { productId: true, preferredSupplierId: true, isManufactured: true },
  })
  for (const r of rules) out.set(r.productId, { supplierId: r.preferredSupplierId ?? null, isManufactured: r.isManufactured })
  return out
}

// ─── Pure helpers (exported for tests) ───────────────────────────────

/** Signed change of the 7-day daily rate against the 30-day daily rate; undefined without 30-day sales. */
export function velocityTrendFrom(unitsShort: number, unitsLong: number): number | undefined {
  const vShort = unitsShort / VELOCITY_SHORT_DAYS
  const vLong = unitsLong / VELOCITY_LONG_DAYS
  if (!(vLong > 0)) return undefined
  return Number(((vShort - vLong) / vLong).toFixed(4))
}

export function wholeDaysSince(then: Date | null | undefined, now: Date): number | undefined {
  if (!then) return undefined
  return Math.max(0, Math.floor((now.getTime() - then.getTime()) / DAY_MS))
}

export function wholeMonthsSince(then: Date | null | undefined, now: Date): number | undefined {
  const days = wholeDaysSince(then, now)
  return days === undefined ? undefined : Math.floor(days / MONTH_DAYS)
}

/**
 * Whether the product can be bought from another active supplier than the PO supplier.
 * Without a PO supplier, it needs two active suppliers (one to order from, one as backup).
 */
export function backupAvailableFrom(activeSupplierIds: readonly string[], poSupplierId: string | null | undefined): boolean {
  const distinct = new Set(activeSupplierIds)
  if (poSupplierId) {
    distinct.delete(poSupplierId)
    return distinct.size >= 1
  }
  return distinct.size >= 2
}

// ─── Supplier facts ──────────────────────────────────────────────────

export interface SupplierContext {
  id: string | undefined
  name: string | undefined
  autoTriggerEnabled: boolean | undefined
  backupAvailable: boolean
  onTimeRate: number | undefined
  relationshipMonths: number | undefined
}

/** The supplier rows, arrived shipments (scorecard window) and first real PO, for the given suppliers. */
async function loadSupplierRows(supplierIds: string[], since: Date) {
  const [suppliers, shipments, firstPos] = await Promise.all([
    prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true, autoTriggerEnabled: true } }),
    // Same set the scorecard counts: shipments of the supplier's POs created in the window.
    prisma.inboundShipment.findMany({
      where: { arrivedAt: { not: null }, purchaseOrder: { supplierId: { in: supplierIds }, createdAt: { gte: since } } },
      select: { expectedAt: true, arrivedAt: true, purchaseOrder: { select: { supplierId: true } } },
    }),
    prisma.purchaseOrder.groupBy({
      by: ['supplierId'],
      where: { supplierId: { in: supplierIds }, deletedAt: null, status: { not: 'CANCELLED' } },
      _min: { createdAt: true },
    }),
  ])
  return { suppliers, shipments, firstPos }
}

/**
 * The `supplier` object of a recommendation context, per product. Five queries for
 * the whole batch: the PO supplier, the suppliers' rows, the active supplier links,
 * the arrived inbound shipments and the first real PO per supplier.
 */
export async function loadSupplierContexts(productIds: readonly string[], now = new Date()): Promise<Map<string, SupplierContext>> {
  const out = new Map<string, SupplierContext>()
  if (productIds.length === 0) return out
  const ids = [...productIds]

  const [choices, links] = await Promise.all([
    poSupplierForProducts(ids),
    prisma.supplierProduct.findMany({
      where: { productId: { in: ids }, supplier: { isActive: true } },
      select: { productId: true, supplierId: true },
    }),
  ])
  const supplierIds = [...new Set([...choices.values()].map((c) => c.supplierId).filter((s): s is string => !!s))]

  const since = new Date(now.getTime() - ON_TIME_WINDOW_DAYS * DAY_MS)
  const rows = supplierIds.length > 0 ? await loadSupplierRows(supplierIds, since) : null
  const suppliers = rows?.suppliers ?? []
  const shipments = rows?.shipments ?? []
  const firstPos = rows?.firstPos ?? []

  const supplierById = new Map(suppliers.map((s) => [s.id, s]))
  const shipsBySupplier = new Map<string, ArrivalDates[]>()
  for (const s of shipments) {
    const sid = s.purchaseOrder?.supplierId
    if (!sid) continue
    const arr = shipsBySupplier.get(sid) ?? []
    arr.push({ expectedAt: s.expectedAt, arrivedAt: s.arrivedAt })
    shipsBySupplier.set(sid, arr)
  }
  const firstPoBySupplier = new Map<string, Date | null>()
  for (const g of firstPos) if (g.supplierId) firstPoBySupplier.set(g.supplierId, g._min?.createdAt ?? null)
  const linkedByProduct = new Map<string, string[]>()
  for (const l of links) {
    const arr = linkedByProduct.get(l.productId) ?? []
    arr.push(l.supplierId)
    linkedByProduct.set(l.productId, arr)
  }

  for (const productId of ids) {
    const sid = choices.get(productId)?.supplierId ?? null
    const supplier = sid ? supplierById.get(sid) : undefined
    const ships = sid ? shipsBySupplier.get(sid) : undefined
    out.set(productId, {
      id: supplier?.id,
      name: supplier?.name,
      autoTriggerEnabled: supplier?.autoTriggerEnabled,
      backupAvailable: backupAvailableFrom(linkedByProduct.get(productId) ?? [], sid),
      onTimeRate: ships ? countOnTimeArrivals(ships).rate : undefined,
      relationshipMonths: supplier ? wholeMonthsSince(firstPoBySupplier.get(supplier.id), now) : undefined,
    })
  }
  return out
}

// ─── Product facts ───────────────────────────────────────────────────

export interface ProductFacts {
  velocityTrend: number | undefined
  daysOfHistory: number | undefined
  daysSinceLastMovement?: number | undefined
  forecastedDemand90d?: number | undefined
}

/**
 * Product facts by product id. One raw query over DailySalesAggregate gives the
 * velocity trend and the first day with sales; with `withDisposal`, one groupBy
 * on StockMovement (last movement) and one on ReplenishmentForecast (next 90 days).
 */
export async function loadProductFacts(
  products: ReadonlyArray<{ id: string; sku: string }>,
  opts: { withDisposal?: boolean; now?: Date } = {},
): Promise<Map<string, ProductFacts>> {
  const out = new Map<string, ProductFacts>()
  if (products.length === 0) return out
  const now = opts.now ?? new Date()
  const today = startOfUtcDay(now)
  const shortStart = new Date(today.getTime() - VELOCITY_SHORT_DAYS * DAY_MS)
  const longStart = new Date(today.getTime() - VELOCITY_LONG_DAYS * DAY_MS)
  const skus = [...new Set(products.map((p) => p.sku))]
  const productIds = products.map((p) => p.id)

  const horizonEnd = new Date(today.getTime() + FORECAST_HORIZON_DAYS * DAY_MS)
  const [salesRows, movements, forecasts] = await Promise.all([
    prisma.$queryRaw<Array<{ sku: string; short_units: bigint | null; long_units: bigint | null; first_sale: Date | null }>>`
      SELECT
        sku,
        SUM("unitsSold") FILTER (WHERE day >= ${shortStart}::date)::bigint AS short_units,
        SUM("unitsSold") FILTER (WHERE day >= ${longStart}::date)::bigint AS long_units,
        MIN(day) FILTER (WHERE "unitsSold" > 0) AS first_sale
      FROM "DailySalesAggregate"
      WHERE sku = ANY(${skus}::text[])
      GROUP BY sku
    `,
    opts.withDisposal
      ? prisma.stockMovement.groupBy({ by: ['productId'], where: { productId: { in: productIds } }, _max: { createdAt: true } })
      : Promise.resolve([] as Array<{ productId: string; _max: { createdAt: Date | null } | null }>),
    opts.withDisposal
      ? prisma.replenishmentForecast.groupBy({
          by: ['sku'],
          where: { sku: { in: skus }, horizonDay: { gte: today, lt: horizonEnd } },
          _sum: { forecastUnits: true },
        })
      : Promise.resolve([] as Array<{ sku: string; _sum: { forecastUnits: unknown } | null }>),
  ])

  const salesBySku = new Map(salesRows.map((r) => [r.sku, r]))
  const lastMoveByProduct = new Map(movements.map((m) => [m.productId, m._max?.createdAt ?? null]))
  const forecastBySku = new Map(forecasts.map((f) => [f.sku, f._sum?.forecastUnits]))

  for (const p of products) {
    const sales = salesBySku.get(p.sku)
    const facts: ProductFacts = {
      velocityTrend: sales ? velocityTrendFrom(Number(sales.short_units ?? 0), Number(sales.long_units ?? 0)) : undefined,
      daysOfHistory: wholeDaysSince(sales?.first_sale ?? null, now),
    }
    if (opts.withDisposal) {
      facts.daysSinceLastMovement = wholeDaysSince(lastMoveByProduct.get(p.id) ?? null, now)
      // No forecast row = unknown, not "no demand".
      const sum = forecastBySku.get(p.sku)
      facts.forecastedDemand90d = sum == null ? undefined : Number(sum)
    }
    out.set(p.id, facts)
  }
  return out
}
