/**
 * FBA v3 FB-8 — the facts the FBA send's daily demand is built from, read in a few batched queries (never one per SKU),
 * and the join into `fbaDemand` (@nexus/shared/fba-send-demand), which holds the maths and the words.
 *
 * Used by the ONE FBA reader (`computeFbaSendQty`, replenishment/fba-send-qty.service.ts), so R08 / FBA › SKUs
 * (GET /fulfillment/replenishment/fba), the SKU window and the FBA automation's proposal sizing all get the same basis.
 *
 * Reads (all on the business's client, all bounded by the SKUs asked for):
 *  1. Forecast  ReplenishmentForecast (HOLT_WINTERS_V1, channel AMAZON, the pool's markets), horizon days
 *               [today, today + cover target): one groupBy → Σ units, days covered, oldest generatedAt per SKU × market.
 *  2. OOS days  StockoutEvent at the FBA pool (or product-wide) overlapping the window + DailySalesAggregate rows
 *               (AMAZON, the pool's markets) flagged isStockOut: the distinct UTC days in the window.
 *  3. Split     OrderItem × Order (AMAZON, the pool's markets, not cancelled, bought in the window): units by
 *               fulfilment (FBA/AFN vs FBM/MFN) per SKU × market.
 *  4. Season    the product's category (own → parent → grandparent productType) and the category's monthly index
 *               (category-seasonality.service), read only when some SKU has no fresh forecast; a failure → no season.
 *
 * Read only: nothing is written, sent, scheduled or queued. No Amazon call.
 */
import type { Prisma } from '@prisma/client'
import { fbaDemand, fbaForecastState, type FbaDemandBasis, type FbaDemandMarketInput } from '@nexus/shared/fba-send-demand'
import prisma from '../../db.js'
import { computeCategorySeasonalIndices, type SeasonalIndexMap } from '../category-seasonality.service.js'

type Db = Prisma.TransactionClient | typeof prisma

const DAY_MS = 24 * 60 * 60 * 1000
/** The forecaster's model the send reads (forecast.service writes this one; a challenger model is never read here). */
export const FBA_FORECAST_MODEL = 'HOLT_WINTERS_V1'

export interface SendDemandScope {
  products: ReadonlyArray<{ id: string; sku: string }>
  /** The FBA pool location (StockoutEvent scope). */
  poolLocationId: string
  /** The pool's Amazon markets (upper case); empty = every market. */
  poolMarkets: readonly string[]
  /** Start of the trailing window (the reader's `since`). */
  since: Date
  windowDays: number
  coverTargetDays: number
  now: Date
}

export interface SendDemandFacts {
  /** sku → market → the forecast over the cover target days. */
  forecast: Map<string, Map<string, { units: number; daysCovered: number; generatedAt: Date }>>
  /** productId → distinct OOS days in the window. */
  oosDays: Map<string, number>
  /** sku → market → Amazon order units by fulfilment in the window. */
  split: Map<string, Map<string, { fba: number; fbm: number }>>
  /** sku → the category's 12 monthly factors; absent = no trusted curve. */
  season: Map<string, readonly number[]>
}

export interface SendDemandDeps {
  seasonalIndex: () => Promise<SeasonalIndexMap>
}
const DEFAULT_DEPS: SendDemandDeps = { seasonalIndex: async () => (await computeCategorySeasonalIndices()).map }

const utcDay = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
const dayKey = (d: Date): string => d.toISOString().slice(0, 10)
const methodOf = (value: string | null | undefined): 'FBA' | 'FBM' | null => {
  const v = (value ?? '').trim().toUpperCase()
  if (v === 'FBA' || v === 'AFN' || v === 'AMAZON') return 'FBA'
  if (v === 'FBM' || v === 'MFN' || v === 'MERCHANT') return 'FBM'
  return null
}

/** The facts for every SKU in the scope, in four batched reads (three when every SKU has a fresh forecast). */
export async function readSendDemandFacts(scope: SendDemandScope, db: Db = prisma, deps: SendDemandDeps = DEFAULT_DEPS): Promise<SendDemandFacts> {
  const facts: SendDemandFacts = { forecast: new Map(), oosDays: new Map(), split: new Map(), season: new Map() }
  const skus = [...new Set(scope.products.map((p) => p.sku))]
  const ids = scope.products.map((p) => p.id)
  if (skus.length === 0) return facts

  const markets = scope.poolMarkets.map((m) => m.toUpperCase())
  const marketWhere = markets.length ? { in: [...markets] } : undefined
  const today = utcDay(scope.now)
  const horizonEnd = new Date(today.getTime() + Math.max(1, scope.coverTargetDays) * DAY_MS)
  const firstDay = utcDay(scope.since)

  const [forecastRows, events, oosRows, lines] = await Promise.all([
    db.replenishmentForecast.groupBy({
      by: ['sku', 'marketplace'],
      where: {
        sku: { in: skus }, channel: { equals: 'AMAZON', mode: 'insensitive' }, model: FBA_FORECAST_MODEL,
        horizonDay: { gte: today, lt: horizonEnd }, ...(marketWhere ? { marketplace: marketWhere } : {}),
      },
      _sum: { forecastUnits: true }, _count: { _all: true }, _min: { generatedAt: true },
    }),
    db.stockoutEvent.findMany({
      where: {
        productId: { in: ids },
        AND: [
          { OR: [{ locationId: scope.poolLocationId }, { locationId: null }] },
          { startedAt: { lt: scope.now } },
          { OR: [{ endedAt: null }, { endedAt: { gte: scope.since } }] },
        ],
      },
      select: { productId: true, startedAt: true, endedAt: true },
    }),
    db.dailySalesAggregate.findMany({
      where: { sku: { in: skus }, day: { gte: firstDay }, isStockOut: true, channel: { equals: 'AMAZON', mode: 'insensitive' }, ...(marketWhere ? { marketplace: marketWhere } : {}) },
      select: { sku: true, day: true },
    }),
    db.orderItem.findMany({
      where: {
        sku: { in: skus },
        order: {
          channel: 'AMAZON', status: { notIn: ['CANCELLED'] },
          ...(marketWhere ? { marketplace: marketWhere } : {}),
          OR: [{ purchaseDate: { gte: scope.since } }, { purchaseDate: null, createdAt: { gte: scope.since } }],
        },
      },
      select: { sku: true, quantity: true, order: { select: { marketplace: true, fulfillmentMethod: true } } },
    }),
  ])

  for (const r of forecastRows) {
    const at = r._min?.generatedAt
    if (!at) continue
    const bySku = facts.forecast.get(r.sku) ?? new Map()
    bySku.set(r.marketplace.toUpperCase(), { units: Number(r._sum?.forecastUnits ?? 0), daysCovered: (r._count as { _all?: number } | undefined)?._all ?? 0, generatedAt: at })
    facts.forecast.set(r.sku, bySku)
  }

  // OOS days: distinct UTC days in [first window day, today].
  const days = new Map<string, Set<string>>() // productId → day keys
  const add = (productId: string, d: Date) => {
    if (d < firstDay || d > today) return
    days.set(productId, (days.get(productId) ?? new Set()).add(dayKey(d)))
  }
  for (const e of events) {
    const from = utcDay(e.startedAt > scope.since ? e.startedAt : scope.since)
    const to = utcDay(e.endedAt && e.endedAt < scope.now ? e.endedAt : scope.now)
    for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) add(e.productId, new Date(t))
  }
  const idsBySku = new Map<string, string[]>()
  for (const p of scope.products) idsBySku.set(p.sku, [...(idsBySku.get(p.sku) ?? []), p.id])
  for (const r of oosRows) for (const id of idsBySku.get(r.sku) ?? []) add(id, utcDay(r.day))
  for (const [id, set] of days) facts.oosDays.set(id, set.size)

  for (const l of lines) {
    const method = methodOf(l.order.fulfillmentMethod)
    const m = (l.order.marketplace ?? '').toUpperCase()
    if (!method || !m) continue
    const bySku = facts.split.get(l.sku) ?? new Map<string, { fba: number; fbm: number }>()
    const cur = bySku.get(m) ?? { fba: 0, fbm: 0 }
    if (method === 'FBA') cur.fba += Math.max(0, l.quantity)
    else cur.fbm += Math.max(0, l.quantity)
    bySku.set(m, cur)
    facts.split.set(l.sku, bySku)
  }

  // Season: only for SKUs without a fresh forecast (the forecaster already carries the season).
  const needsSeason = scope.products.filter((p) => {
    const f = facts.forecast.get(p.sku)
    if (!f || f.size === 0) return true
    return [...f.values()].some((x) => fbaForecastState(x, scope.now, scope.coverTargetDays) !== 'FRESH')
  })
  if (needsSeason.length) {
    const [types, index] = await Promise.all([
      db.product.findMany({
        where: { id: { in: needsSeason.map((p) => p.id) } },
        select: { id: true, sku: true, productType: true, parent: { select: { productType: true, parent: { select: { productType: true } } } } },
      }),
      deps.seasonalIndex().catch(() => new Map() as SeasonalIndexMap),
    ])
    for (const t of types) {
      const type = t.productType ?? t.parent?.productType ?? t.parent?.parent?.productType ?? null
      const curve = type ? index.get(type) : undefined
      if (curve && curve.length === 12) facts.season.set(t.sku, curve)
    }
  }
  return facts
}

/**
 * One SKU's basis: the reader's trailing Amazon units per market (already summed over the window, pool markets only)
 * joined with the facts. Markets = every pool market with sales, a forecast or order lines for the SKU.
 */
export function sendDemandBasis(i: {
  productId: string
  sku: string
  trailingByMarket: ReadonlyMap<string, number>
  facts: SendDemandFacts
  windowDays: number
  coverTargetDays: number
  now: Date
}): FbaDemandBasis {
  const forecast = i.facts.forecast.get(i.sku)
  const split = i.facts.split.get(i.sku)
  const marketSet = new Set<string>([...i.trailingByMarket.keys(), ...(forecast?.keys() ?? []), ...(split?.keys() ?? [])].map((m) => m.toUpperCase()))
  const markets: FbaDemandMarketInput[] = [...marketSet].sort().map((m) => ({
    market: m,
    trailingUnits: i.trailingByMarket.get(m) ?? 0,
    forecast: forecast?.get(m) ?? null,
    fbaUnits: split?.get(m)?.fba ?? 0,
    fbmUnits: split?.get(m)?.fbm ?? 0,
  }))
  return fbaDemand({
    now: i.now, coverTargetDays: i.coverTargetDays, windowDays: i.windowDays,
    oosDays: i.facts.oosDays.get(i.productId) ?? 0, season: i.facts.season.get(i.sku) ?? null, markets,
  })
}
