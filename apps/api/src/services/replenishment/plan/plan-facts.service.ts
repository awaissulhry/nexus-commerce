/**
 * Replenishment › Plan — the facts behind the weeks of a what-if, the 12-month plan and Open-to-buy, read once and by the same rules as the
 * suggestions:
 *
 *   to order now   the stored suggestion of the last night (lead time, safety stock, speed, number of pieces, cost in euro)
 *   here, coming   resolveAtp: own warehouses and Amazon, open deliveries and sent orders with their day. A draft that has a supplier comes
 *                  too (it will be sent), as `orderGap` counts it; so does an open work order
 *   sales ahead    the forecast, then last year (demand-curve.ts)
 *
 * Only reads. Costs are euro cents without VAT; null = nobody knows the cost.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { resolveAtp, type ProductAtp } from '../../atp.service.js'
import { addDays, addMonths, businessPlace, dayOf, daysBetween } from '../../numbers/period.js'
import { DISMISS_SNOOZE_DAYS } from '../../replenishment-recommendation.service.js'
import { effectiveLeadTimeDays } from '../../replenishment-math.service.js'
import { lenderPoolDemand } from '../../stock-pool/pool-demand.js'
import { storedFxRate } from '../../fx-rate.service.js'
import { landedEuroCents, suggestionEuroCents } from '../landed-cost.js'
import { orderGap } from '../order-gap.js'
import { skuTrend, trendOf, TREND_DAYS, type DemandFacts, type Trend } from './demand-curve.js'

export interface Arrival {
  /** Days from today; 0 = today, or its day is over and it did not come. */
  inDays: number
  units: number
  supplierId: string | null
  /** It did not arrive yet, so a delay of the supplier moves it. */
  movable: boolean
}
export interface PlanSku {
  /** The stored suggestion. */
  recId: string
  productId: string
  sku: string
  velocity: number
  leadTimeDays: number
  /** Days the supplier makes the goods; null: only the whole lead time is known. */
  makingDays: number | null
  safetyUnits: number
  /** The pieces still to order today, after the drafts (order-gap.ts); 0 = nothing. */
  orderNow: number
  /** What a later order is made of: a person's own quantity and level, else the usual size of an order. */
  own: { quantity: number | null; level: number | null }
  usualUnits: number
  moq: number
  casePack: number | null
  /** The reorder setting is switched off, or somebody said "not now" until that day: no order before it (days from today; Infinity = never). */
  waitDays: number
  onHand: number
  arrivals: Arrival[]
  unitCents: number | null
  supplierId: string | null
  supplierName: string | null
  supplierCountry: string | null
  paymentTerms: string | null
  isManufactured: boolean
  demand: DemandFacts
}
export interface PlanFacts { today: string; timeZone: string; trend: Trend; /** The last day of the sales forecast; null: there is none. */ forecastUntil: string | null; skus: PlanSku[] }

/** The pieces a stored suggestion still has to order, after the drafts that hold some of them (order-gap.ts, the one rule). */
export function stillToOrder(rec: { needsReorder: boolean; reorderQuantity: number; preferredSupplierId: string | null; isManufactured: boolean }, price: { moq: number | null; casePack: number | null } | null | undefined, openOrders: ProductAtp['openPurchaseOrders']): number {
  const gap = orderGap({ needsReorder: rec.needsReorder, reorderQuantity: rec.reorderQuantity, preferredSupplierId: rec.preferredSupplierId, isManufactured: rec.isManufactured, moq: price?.moq ?? null, casePack: price?.casePack ?? null, openOrders })
  return gap.raise ? gap.raise.to - gap.raise.from : gap.ask
}

/** Goods between two of our places, or on the way into Amazon: nobody knows the day, about a week. */
const ON_THE_ROAD_DAYS = 7
/** These are here already: a late supplier changes nothing about them. */
const HERE = new Set(['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'])
const day = (d: Date) => d.toISOString().slice(0, 10)

/** Everything of this SKU that comes, with its day. No date: within the lead time (the rule of atp.service.ts), so on its last day. */
function arrivalsOf(atp: ProductAtp | undefined, today: string, leadTimeDays: number, preferred: string | null): Arrival[] {
  if (!atp) return []
  const inDays = (d: Date | null) => (d ? Math.max(0, daysBetween(today, day(d))) : leadTimeDays)
  const road = atp.transferInTransit + atp.fbaInbound
  return [
    ...atp.openShipments.filter((s) => s.countsAsSupply).map((s) => ({ inDays: inDays(s.expectedAt), units: s.remainingUnits, supplierId: preferred, movable: !HERE.has(s.status) })),
    ...atp.openPurchaseOrders.filter((o) => o.countsAsSupply).map((o) => ({ inDays: inDays(o.expectedAt), units: o.remainingUnits, supplierId: o.supplierId, movable: true })),
    // A draft goes out one day: its goods come a lead time from now. One without a supplier reaches nobody.
    ...atp.openPurchaseOrders.filter((o) => !o.countsAsSupply && o.supplierId).map((o) => ({ inDays: Math.max(leadTimeDays, inDays(o.expectedAt)), units: o.remainingUnits, supplierId: o.supplierId, movable: true })),
    ...(road ? [{ inDays: ON_THE_ROAD_DAYS, units: road, supplierId: null, movable: false }] : []),
  ].filter((a) => a.units > 0)
}

/** The sales of the past, for the months after the forecast. The trend of the shop counts every SKU, also when only some are asked for. */
async function pastSales(today: string, skus: readonly string[] | null) {
  const from = `${addMonths(today, -12).slice(0, 7)}-01`, near = addDays(today, -TREND_DAYS), yearAgo = addDays(today, -365), farthest = addDays(yearAgo, -TREND_DAYS)
  const only = skus ? Prisma.sql`AND sku = ANY(${skus})` : Prisma.empty
  const [months, spans, pool] = await Promise.all([
    prisma.$queryRaw<Array<{ sku: string; month: string; units: number }>>`
      SELECT sku, to_char(day, 'YYYY-MM') AS month, SUM("unitsSold")::int AS units FROM "DailySalesAggregate"
      WHERE day >= ${from}::date AND day < ${today}::date ${only} GROUP BY 1, 2`,
    prisma.$queryRaw<Array<{ sku: string; first: Date | null; now: number; before: number }>>`
      SELECT sku, MIN(day) FILTER (WHERE "unitsSold" > 0) AS first,
        COALESCE(SUM("unitsSold") FILTER (WHERE day >= ${near}::date AND day < ${today}::date), 0)::int AS now,
        COALESCE(SUM("unitsSold") FILTER (WHERE day >= ${farthest}::date AND day < ${yearAgo}::date), 0)::int AS before
      FROM "DailySalesAggregate" GROUP BY 1`,
    // What other businesses sold from our stock is demand on it too, as in the suggestions.
    lenderPoolDemand(prisma, { since: new Date(`${farthest}T00:00:00Z`), until: new Date(`${today}T00:00:00Z`) }),
  ])
  const monthsOf = new Map<string, Map<string, number>>(), spanOf = new Map(spans.map((s) => [s.sku, { first: s.first ? day(new Date(s.first)) : null, now: Number(s.now), before: Number(s.before) }]))
  const addMonth = (sku: string, month: string, units: number) => { const own = monthsOf.get(sku) ?? new Map<string, number>(); own.set(month, (own.get(month) ?? 0) + units); monthsOf.set(sku, own) }
  for (const m of months) addMonth(m.sku, m.month, Number(m.units))
  for (const p of pool) {
    if (p.day >= from) addMonth(p.sku, p.day.slice(0, 7), p.units)
    const own = spanOf.get(p.sku) ?? { first: null, now: 0, before: 0 }
    spanOf.set(p.sku, { first: own.first && own.first < p.day ? own.first : p.day, now: own.now + (p.day >= near ? p.units : 0), before: own.before + (p.day < yearAgo ? p.units : 0) })
  }
  const all = [...spanOf.values()].reduce((sum, s) => ({ now: sum.now + s.now, before: sum.before + s.before }), { now: 0, before: 0 })
  return { monthsOf, spanOf, trend: trendOf(all.now, all.before) }
}

/** The forecast of each SKU as pieces a day, by week. The same rows, summed the same way, as the suggestions. */
async function forecasts(today: string, skus: readonly string[] | null) {
  const rows = await prisma.$queryRaw<Array<{ sku: string; week: Date; units: number; until: Date }>>`
    SELECT sku, ("horizonDay" - (EXTRACT(ISODOW FROM "horizonDay")::int - 1)) AS week,
      (SUM("forecastUnits") / COUNT(DISTINCT "horizonDay"))::float8 AS units, MAX("horizonDay") AS until
    FROM "ReplenishmentForecast" WHERE "horizonDay" >= ${today}::date ${skus ? Prisma.sql`AND sku = ANY(${skus})` : Prisma.empty} GROUP BY 1, 2`
  const out = new Map<string, { weeks: Map<string, number>; until: string }>()
  for (const r of rows) {
    const own = out.get(r.sku) ?? { weeks: new Map<string, number>(), until: '' }, until = day(new Date(r.until))
    own.weeks.set(day(new Date(r.week)), Number(r.units))
    if (until > own.until) own.until = until
    out.set(r.sku, own)
  }
  return out
}

/**
 * Who makes or sends the goods of a stored suggestion now: its reorder setting, else what the suggestion says. A suggestion is stored again
 * only when its number of pieces moves, so a supplier somebody set since stands in the setting alone.
 */
export const sourceNow = <R extends { preferredSupplierId: string | null; isManufactured: boolean }>(rec: R, rule: { preferredSupplierId: string | null; isManufactured: boolean } | null | undefined) => ({
  preferredSupplierId: rule ? rule.preferredSupplierId : rec.preferredSupplierId, isManufactured: rule ? rule.isManufactured : rec.isManufactured,
})

/** `productIds`: only these; null = everything that is sold here. */
export async function loadPlanFacts(productIds: readonly string[] | null = null, now = new Date()): Promise<PlanFacts> {
  const { timeZone } = await businessPlace(), today = dayOf(now, timeZone)
  // The last word on each product: its open suggestion, else the one somebody ordered from or put aside.
  const stored = await prisma.replenishmentRecommendation.findMany({
    where: {
      status: { in: ['ACTIVE', 'ACTED', 'DISMISSED'] }, ...(productIds ? { productId: { in: [...productIds] } } : {}),
      product: { isParent: false, deletedAt: null, status: { not: 'INACTIVE' }, stockPoolLinks: { none: { status: 'active' } } },
    },
    orderBy: { generatedAt: 'desc' }, distinct: ['productId'],
    select: {
      id: true, productId: true, sku: true, status: true, needsReorder: true, reorderQuantity: true, velocity: true, leadTimeDays: true, safetyDays: true, safetyStockUnits: true, eoqUnits: true,
      unitCostCents: true, unitCostCurrency: true, fxRateUsed: true, landedCostPerUnitCents: true, preferredSupplierId: true, isManufactured: true, dismissedAt: true,
      product: { select: { sku: true, totalStock: true } },
    },
  })
  const ids = stored.map((r) => r.productId), skus = productIds ? stored.map((r) => r.product.sku) : null
  const rules = await prisma.replenishmentRule.findMany({ where: { productId: { in: ids } }, select: { productId: true, isActive: true, reorderPoint: true, reorderQuantity: true, preferredSupplierId: true, isManufactured: true } })
  const ruleOf = new Map(rules.map((r) => [r.productId, r])), recs = stored.map((r) => ({ ...r, ...sourceNow(r, ruleOf.get(r.productId)) }))
  const supplierIds = [...new Set(recs.flatMap((r) => r.preferredSupplierId ?? []))]
  const [atps, past, ahead, suppliers, prices, workOrders] = await Promise.all([
    resolveAtp({ products: recs.map((r) => ({ id: r.productId, sku: r.product.sku, totalStock: r.product.totalStock })) }),
    pastSales(today, skus), forecasts(today, skus),
    prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true, country: true, paymentTerms: true, productionTimeDays: true, productionUnitsPerDay: true, shippingTimeDays: true } }),
    prisma.supplierProduct.findMany({ where: { supplierId: { in: supplierIds }, productId: { in: ids } }, select: { supplierId: true, productId: true, moq: true, casePack: true, productionTimeDaysOverride: true, productionUnitsPerDayOverride: true, shippingTimeDaysOverride: true } }),
    // A work order whose goods stand on a delivery is counted there.
    prisma.workOrder.findMany({ where: { productId: { in: ids }, status: { in: ['PLANNED', 'IN_PROGRESS'] }, inboundShipments: { none: {} } }, select: { productId: true, quantity: true, createdAt: true } }),
  ])
  const supplierOf = new Map(suppliers.map((s) => [s.id, s])), priceOf = new Map(prices.map((p) => [`${p.supplierId}:${p.productId}`, p]))
  const madeHere = new Map<string, typeof workOrders>()
  for (const w of workOrders) madeHere.set(w.productId, [...(madeHere.get(w.productId) ?? []), w])
  let forecastUntil: string | null = null
  for (const f of ahead.values()) if (!forecastUntil || f.until > forecastUntil) forecastUntil = f.until

  return {
    today, timeZone, trend: past.trend, forecastUntil,
    skus: recs.map((r): PlanSku => {
      const sku = r.product.sku, atp = atps.get(r.productId), rule = ruleOf.get(r.productId), supplier = r.preferredSupplierId ? supplierOf.get(r.preferredSupplierId) : undefined
      const price = r.preferredSupplierId ? priceOf.get(`${r.preferredSupplierId}:${r.productId}`) : undefined
      const velocity = Number(r.velocity), span = past.spanOf.get(sku), forecast = ahead.get(sku)
      const parts = effectiveLeadTimeDays({
        productionTimeDays: price?.productionTimeDaysOverride ?? supplier?.productionTimeDays ?? null, productionUnitsPerDay: price?.productionUnitsPerDayOverride ?? supplier?.productionUnitsPerDay ?? null,
        shippingTimeDays: price?.shippingTimeDaysOverride ?? supplier?.shippingTimeDays ?? null, expectedQty: r.reorderQuantity, legacyLeadTimeDays: r.leadTimeDays,
      })
      const moq = Math.max(1, price?.moq ?? 1), casePack = price?.casePack ?? null
      const sinceNo = r.status === 'DISMISSED' && r.dismissedAt ? daysBetween(today, addDays(day(r.dismissedAt), DISMISS_SNOOZE_DAYS)) : 0
      return {
        recId: r.id, productId: r.productId, sku, velocity, leadTimeDays: r.leadTimeDays, makingDays: parts.productionDays > 0 ? Math.min(parts.productionDays, r.leadTimeDays) : null,
        safetyUnits: r.safetyStockUnits ?? Math.round(velocity * r.safetyDays), orderNow: stillToOrder({ ...r, needsReorder: r.status === 'ACTIVE' && r.needsReorder }, price, atp?.openPurchaseOrders ?? []),
        own: { quantity: rule?.reorderQuantity ?? null, level: rule?.reorderPoint ?? null }, usualUnits: r.eoqUnits && r.eoqUnits > 0 ? r.eoqUnits : Math.max(1, Math.ceil(velocity * 30)), moq, casePack,
        waitDays: rule?.isActive === false ? Infinity : Math.max(0, sinceNo),
        onHand: Math.max(0, atp?.totalAvailable ?? r.product.totalStock ?? 0),
        arrivals: [...arrivalsOf(atp, today, r.leadTimeDays, r.preferredSupplierId), ...(madeHere.get(r.productId) ?? []).map((w) => ({ inDays: Math.max(0, r.leadTimeDays - daysBetween(day(w.createdAt), today)), units: w.quantity, supplierId: null, movable: false }))],
        unitCents: above0(suggestionEuroCents(r)),
        supplierId: r.preferredSupplierId, supplierName: supplier?.name ?? null, supplierCountry: supplier?.country ?? null, paymentTerms: supplier?.paymentTerms ?? null, isManufactured: r.isManufactured,
        demand: {
          today, forecast: forecast?.weeks ?? new Map(), forecastUntil: forecast?.until ?? null, months: past.monthsOf.get(sku) ?? new Map(), firstSoldOn: span?.first ?? null, velocity,
          trend: skuTrend(span?.now ?? 0, span?.before ?? 0, past.trend),
        },
      }
    }),
  }
}

/** A cost of 0 is a cost nobody typed. */
const above0 = (cents: number | null) => (cents != null && cents > 0 ? cents : null)

export interface OtherSupplier { id: string; name: string; country: string | null; paymentTerms: string | null; of: Map<string, { unitCents: number | null; leadTimeDays: number; makingDays: number | null }>; leadTimeDays: number }
/** The supplier a what-if swaps to: their price of each product in euro (the rule of `landedEuroCents`), their days and their payment terms. */
export async function loadOtherSupplier(supplierId: string, productIds: readonly string[]): Promise<OtherSupplier | null> {
  const [supplier, prices] = await Promise.all([
    prisma.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, country: true, paymentTerms: true, leadTimeDays: true, productionTimeDays: true, productionUnitsPerDay: true, shippingTimeDays: true } }),
    prisma.supplierProduct.findMany({ where: { supplierId, productId: { in: [...productIds] } }, select: { productId: true, costCents: true, currencyCode: true, lastLandedCostCents: true, leadTimeDaysOverride: true, productionTimeDaysOverride: true, productionUnitsPerDayOverride: true, shippingTimeDaysOverride: true } }),
  ])
  if (!supplier) return null
  const perEuro = new Map<string, number | null>()
  for (const code of new Set(prices.map((p) => (p.currencyCode ?? 'EUR').toUpperCase()))) perEuro.set(code, await storedFxRate(prisma, 'EUR', code))
  return {
    id: supplier.id, name: supplier.name, country: supplier.country, paymentTerms: supplier.paymentTerms, leadTimeDays: supplier.leadTimeDays,
    of: new Map(prices.map((p) => {
      const parts = effectiveLeadTimeDays({
        productionTimeDays: p.productionTimeDaysOverride ?? supplier.productionTimeDays, productionUnitsPerDay: p.productionUnitsPerDayOverride ?? supplier.productionUnitsPerDay,
        shippingTimeDays: p.shippingTimeDaysOverride ?? supplier.shippingTimeDays, legacyLeadTimeDays: p.leadTimeDaysOverride ?? supplier.leadTimeDays,
      })
      const code = (p.currencyCode ?? 'EUR').toUpperCase()
      return [p.productId, { unitCents: above0(landedEuroCents({ realCents: p.lastLandedCostCents, unitCostCents: p.costCents, currency: code, perEuro: perEuro.get(code), freightEuroCents: 0 })), leadTimeDays: parts.leadTimeDays, makingDays: parts.productionDays > 0 ? parts.productionDays : null }] as const
    })),
  }
}
