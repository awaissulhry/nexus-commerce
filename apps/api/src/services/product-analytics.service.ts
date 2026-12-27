/**
 * PA.1 — Product Analytics service.
 *
 * Aggregates all available signals for a product into a unified intelligence
 * object: sales velocity, inventory health, pricing context, listing quality,
 * and review signals. Powers the per-SKU analytics tab (PA.3) and the
 * portfolio intelligence view (PA.4).
 *
 * A FAMILY is read as a whole (2026-12-24): sales, stock and prices are kept per variant, so a parent row alone said
 * "Available 0" and no sales while its variants held stock and sold. Money is never added across currencies.
 *
 * Data sources, over the product and, for a family, its variants:
 *   - Sales:     DailySalesAggregate (grouped by channel/marketplace; the market's own currency), without the parcels of swaps
 *   - Inventory: StockLevel.available (sum; no stock row = not known, never 0)
 *   - Pricing:   ChannelListing + BuyBoxHistory + RepricingDecision
 *   - Quality:   ListingQualitySnapshot (latest per channel, from PA.2)
 *   - Reviews:   Review (visible rows of the product and its variants: average + count per channel — Amazon stars only
 *                from reviews a person imported, eBay seller feedback as % positive) + ReviewSpike (OPEN count)
 */

import type { PrismaClient } from '@nexus/database'
import { Prisma } from '@prisma/client'
import { countsAsStars, ratingInMeasure, ratingMeasureOf, ratingOf } from './reviews/review-rating.js'
import { visibleReviewWhere } from './reviews/review-visibility.js'
import { swapPieces, type SwapPieces } from './sales-aggregate.service.js'

// ── Types ──────────────────────────────────────────────────────────────────

export interface CurrencyAmount { currency: string | null; amount: number }

export interface SalesChannel {
  channel: string
  marketplace: string | null
  units: number
  /** In `currency`; two markets in two currencies are never one number. */
  revenue: number
  /** The market's currency; null = the market is not known and the channel sells in more than one. */
  currency: string | null
  orders: number
  avgConversionRate: number
  avgBuyBoxPct: number
  avgSessionCount: number
}

export type StockoutRisk = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN'

export interface ProductAnalytics {
  productId: string
  sku: string
  days: number
  /** How many variants the figures cover; 0 = this product alone. */
  variantCount: number
  sales: {
    totalUnits: number
    /** One currency: its sum. More than one: null — read `revenue`. */
    totalRevenue: number | null
    /** One amount per currency, the largest first. */
    revenue: CurrencyAmount[]
    /** Distinct orders: an order with two variants of the family is one. */
    totalOrders: number
    avgDailyUnits: number
    /** Days on which the product (for a family: at least one variant) was out of stock. */
    stockoutDays: number
    byChannel: SalesChannel[]
  }
  inventory: {
    /** null = Nexus holds no stock row for it: not known, which is not 0. */
    totalAvailable: number | null
    /** Of those, the units in the business's own warehouses and at Amazon (FBA). */
    ownAvailable: number | null
    amazonAvailable: number | null
    daysOfInventory: number | null
    stockoutRisk: StockoutRisk
  }
  pricing: {
    /** One row per listing (its place, account and name). `price`…`priceTo` is the range over a family's variants. */
    currentPrices: ProductListingPrice[]
    latestBuyBoxPrices: Array<{ channel: string; marketplace: string | null; buyBoxPrice: number | null; buyBoxPriceTo?: number | null }>
    latestRepricingDecision: { newPrice: number; reason: string; applied: boolean } | null
  }
  quality: {
    latestScore: number | null
    latestScoreAt: string | null
    byChannel: Array<{ channel: string; score: number; dimensions: Record<string, number> }>
  }
  reviews: {
    /** Average stars of the product's reviews (not eBay seller feedback; Amazon only from imported reviews). */
    avgRating: number | null
    /** The reviews that average counts. */
    reviewCount: number
    /** Open review alerts of the product (any age) — the card says "Open alerts". */
    recentSpikeCount: number
    /** Per channel: stars (product reviews) or % positive (eBay seller feedback). Absent where nothing was read. */
    byChannel?: ProductReviewChannel[]
  }
  /** A family's variants, the best seller first; empty for a product without variants. */
  variants: ProductVariantFigures[]
}

export interface ProductListingPrice {
  channel: string
  marketplace: string | null
  /** The listing's own name when it is not the main one; the account when the channel has more than one. */
  listing: string | null
  account: string | null
  currency: string | null
  /** null = no price is set on it (never 0). */
  price: number | null
  priceTo: number | null
}

export interface ProductVariantFigures {
  id: string
  sku: string
  name: string
  units: number
  revenue: CurrencyAmount[]
  available: number | null
}

export interface ProductReviewChannel {
  channel: string
  kind: 'stars' | 'positive'
  /** Stars (one decimal) or % positive (one decimal); null when no rated row. */
  rating: number | null
  count: number
}

/**
 * The studio card's review numbers from the product's visible Review rows — the ONE rating (reviews/review-rating.ts,
 * audit C3): stars of product reviews, Amazon's only from reviews a person imported (no API gives Amazon's rating);
 * eBay seller feedback listed per channel as % positive, never mixed into the star average; Amazon's 1–3 star seller
 * feedback never averaged.
 */
export function productReviewSummary(rows: ReadonlyArray<{ channel: string; rating: number | null; ingestSource: string | null; kind?: string | null }>): { avgRating: number | null; reviewCount: number; byChannel: ProductReviewChannel[] } {
  const rating = ratingOf(rows)
  const byChannel = new Map<string, { kind: 'stars' | 'positive'; rows: typeof rows[number][] }>()
  for (const r of rows) {
    const measure = ratingMeasureOf(r)
    if (!measure) continue
    const key = `${r.channel.toUpperCase()}|${measure}`
    const slot = byChannel.get(key) ?? { kind: measure, rows: [] }
    slot.rows.push(r)
    byChannel.set(key, slot)
  }
  return {
    avgRating: rating.stars == null ? null : Math.round(rating.stars * 10) / 10,
    reviewCount: rows.filter(countsAsStars).length,
    byChannel: [...byChannel.entries()]
      .map(([key, slot]) => {
        const value = ratingInMeasure(slot.rows, slot.kind)
        return { channel: key.split('|')[0], kind: slot.kind, rating: value == null ? null : Math.round(value * 10) / 10, count: slot.rows.length }
      })
      .sort((a, b) => b.count - a.count || a.channel.localeCompare(b.channel)),
  }
}

export interface TrendPoint {
  day: string        // ISO date string
  units: number
  sessions: number | null
  conversionRate: number | null
  buyBoxPct: number | null
}

// ── Health score ───────────────────────────────────────────────────────────

export function computeHealthScore(
  analytics: { quality: { latestScore: number | null }; sales: { avgDailyUnits: number }; inventory: { daysOfInventory: number | null } },
  benchmarkDailyUnits = 5,
): number {
  const qualityScore = analytics.quality.latestScore ?? 50
  const salesIndex = Math.min(analytics.sales.avgDailyUnits / Math.max(benchmarkDailyUnits, 0.1), 1) * 100
  const stockScore = analytics.inventory.daysOfInventory == null
    ? 50
    : Math.min(analytics.inventory.daysOfInventory / 60, 1) * 100
  return Math.round(qualityScore * 0.4 + salesIndex * 0.4 + stockScore * 0.2)
}

export function stockoutRisk(daysOfInventory: number | null): StockoutRisk {
  if (daysOfInventory == null) return 'UNKNOWN'
  if (daysOfInventory < 14) return 'HIGH'
  if (daysOfInventory < 30) return 'MEDIUM'
  return 'LOW'
}

// ── Main aggregator ────────────────────────────────────────────────────────

/** The rows a product's figures are kept on: a family's variants, else the product itself. */
async function figureRows(prisma: PrismaClient, productId: string) {
  const product = await prisma.product.findUnique({ where: { id: productId }, select: { id: true, sku: true, name: true } })
  if (!product) return null
  const variants = await prisma.product.findMany({ where: { parentId: productId, deletedAt: null }, select: { id: true, sku: true, name: true }, orderBy: { sku: 'asc' } })
  // The parent's own rows count too: older sales and stock can be recorded on it.
  return { product, variants, ids: [product.id, ...variants.map((v) => v.id)], skus: [product.sku, ...variants.map((v) => v.sku)] }
}

type CurrencyRow = { channel: string; code: string; currency: string | null; isActive?: boolean }
/**
 * The currency of one sales bucket: its market's own. A bucket of a whole channel (eBay does not say which site an order
 * came from) has one only when every market the channel sells on shares it; otherwise null — not known, never a guess.
 */
export function salesCurrency(channel: string, marketplace: string | null, rows: readonly CurrencyRow[]): string | null {
  const mine = rows.filter((r) => r.channel.toUpperCase() === channel.toUpperCase())
  const exact = mine.find((r) => r.code.toUpperCase() === (marketplace ?? '').toUpperCase())
  if (exact?.currency) return exact.currency
  const active = mine.filter((r) => r.isActive !== false)
  const found = [...new Set((active.length ? active : mine).map((r) => r.currency).filter((c): c is string => !!c))]
  return found.length === 1 ? found[0] : null
}

/** Amounts per currency, the largest first. Money of two currencies is never one number. */
export function revenuePerCurrency(rows: ReadonlyArray<{ currency: string | null; revenue: number }>): CurrencyAmount[] {
  const by = new Map<string | null, number>()
  for (const r of rows) by.set(r.currency, (by.get(r.currency) ?? 0) + r.revenue)
  return [...by].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 })).sort((a, b) => b.amount - a.amount)
}

/** The pieces of these rows that a swap sent: they left, and nobody bought them. */
const swapped = (rows: readonly SwapPieces[], of: (row: SwapPieces) => boolean): number => rows.reduce((n, row) => n + (of(row) ? row.pieces : 0), 0)

export async function getProductAnalytics(
  prisma: PrismaClient,
  productId: string,
  days = 30,
): Promise<ProductAnalytics | null> {
  const rows = await figureRows(prisma, productId)
  if (!rows) return null
  const { product, variants, ids, skus } = rows
  const family = variants.length > 0

  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - days)

  // ── Sales aggregation ────────────────────────────────────────────────────
  const inWindow = { sku: { in: skus }, day: { gte: cutoff } }
  const [salesRows, skuRows, stockoutRows, currencies, swaps] = await Promise.all([
    prisma.dailySalesAggregate.groupBy({
      by: ['channel', 'marketplace'],
      where: inWindow,
      _sum: { unitsSold: true, grossRevenue: true, ordersCount: true, sessions: true },
      _avg: { conversionRate: true, buyBoxPct: true },
    }),
    family
      ? prisma.dailySalesAggregate.groupBy({ by: ['sku', 'channel', 'marketplace'], where: inWindow, _sum: { unitsSold: true, grossRevenue: true } })
      : Promise.resolve([]),
    // A day counts once, however many channels (or variants) were out of stock on it.
    prisma.dailySalesAggregate.groupBy({ by: ['day'], where: { ...inWindow, isStockOut: true } }),
    prisma.marketplace.findMany({ select: { channel: true, code: true, currency: true, isActive: true } }),
    swapPieces(prisma, skus, cutoff),
  ])

  // `ordersCount` is per SKU: over a family, an order with two of its variants was counted twice.
  const orderRows = family
    ? await prisma.$queryRaw<Array<{ channel: string | null; marketplace: string | null; orders: number }>>(Prisma.sql`
        SELECT o.channel::text AS channel, COALESCE(o.marketplace, 'GLOBAL') AS marketplace, COUNT(DISTINCT o.id)::int AS orders
        FROM "OrderItem" i JOIN "Order" o ON o.id = i."orderId"
        WHERE i.sku IN (${Prisma.join(skus)}) AND o.status::text <> 'CANCELLED' AND o."replacesReturnId" IS NULL
          AND COALESCE(o."purchaseDate", o."createdAt") >= ${cutoff}
        GROUP BY o.channel, COALESCE(o.marketplace, 'GLOBAL')`)
    : []
  // Sales that came from a channel's report have no order rows here: those keep the report's own count.
  const ordersOf = (channel: string, marketplace: string | null, counted: number) =>
    orderRows.find((r) => r.channel === channel && r.marketplace === marketplace)?.orders ?? counted

  const byChannel: SalesChannel[] = salesRows.map((r) => ({
    channel: r.channel,
    marketplace: r.marketplace,
    units: (r._sum.unitsSold ?? 0) - swapped(swaps, (s) => s.channel === r.channel && s.marketplace === r.marketplace),
    revenue: Number(r._sum.grossRevenue ?? 0),
    currency: salesCurrency(r.channel, r.marketplace, currencies),
    orders: ordersOf(r.channel, r.marketplace, r._sum.ordersCount ?? 0),
    avgConversionRate: Number(r._avg.conversionRate ?? 0),
    avgBuyBoxPct: Number(r._avg.buyBoxPct ?? 0),
    avgSessionCount: Math.round((r._sum.sessions ?? 0) / days),
    // A place where nothing but parcels of swaps left sold nothing.
  })).filter((c) => c.units > 0 || c.orders > 0 || !swaps.some((s) => s.channel === c.channel && s.marketplace === c.marketplace)).sort((a, b) => b.units - a.units || a.channel.localeCompare(b.channel) || (a.marketplace ?? '').localeCompare(b.marketplace ?? ''))

  const totalUnits = byChannel.reduce((s, c) => s + c.units, 0)
  const revenue = revenuePerCurrency(byChannel)
  const totalOrders = byChannel.reduce((s, c) => s + c.orders, 0)
  const avgDailyUnits = totalUnits / days

  // ── Inventory ────────────────────────────────────────────────────────────
  const stockRows = await prisma.stockLevel.findMany({ where: { productId: { in: ids } }, select: { productId: true, available: true, location: { select: { type: true } } } })
  const sumOf = (list: typeof stockRows) => (list.length ? list.reduce((s, r) => s + r.available, 0) : null)
  const totalAvailable = sumOf(stockRows)
  const isAmazon = (r: (typeof stockRows)[number]) => r.location?.type === 'AMAZON_FBA'
  // How long the stock lasts counts every piece that leaves, a swap too.
  const leaving = totalUnits + swapped(swaps, () => true)
  const daysOfInventory = totalAvailable !== null && leaving > 0
    ? Math.round(totalAvailable / (leaving / days))
    : null

  // ── Pricing ──────────────────────────────────────────────────────────────
  // A family's prices are its variants' (the parent is not buyable): one row per listing, with the range.
  const priceIds = family ? variants.map((v) => v.id) : [product.id]
  const [listings, latestRepricingRule, aliases, accounts] = await Promise.all([
    prisma.channelListing.findMany({
      where: { productId: { in: priceIds } },
      select: { channel: true, marketplace: true, price: true, priceOverride: true, aliasKey: true, channelConnectionId: true },
      orderBy: [{ channel: 'asc' }, { marketplace: 'asc' }, { aliasKey: 'asc' }],
    }),
    prisma.repricingRule.findFirst({
      where: { productId: { in: ids } },
      select: { id: true },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.productListingAlias.findMany({ select: { id: true, label: true, position: true }, where: { productId: { in: ids } } }),
    prisma.channelConnection.findMany({ select: { id: true, channelType: true, displayName: true, accountLabel: true } }),
  ])
  const aliasName = new Map(aliases.map((a) => [a.id, a.label]))
  const accountName = new Map(accounts.map((a) => [a.id, a.accountLabel?.trim() || a.displayName?.trim() || null]))
  const accountsOn = new Map<string, Set<string>>()
  for (const l of listings) if (l.channelConnectionId) accountsOn.set(l.channel, (accountsOn.get(l.channel) ?? new Set()).add(l.channelConnectionId))
  const priceRows = new Map<string, ProductListingPrice>()
  for (const l of listings) {
    const key = JSON.stringify([l.channel, l.marketplace, l.channelConnectionId, l.aliasKey])
    const own = l.priceOverride ?? l.price
    const price = own == null ? null : Number(own as unknown as Prisma.Decimal)
    const row = priceRows.get(key) ?? {
      channel: l.channel, marketplace: l.marketplace,
      listing: l.aliasKey ? aliasName.get(l.aliasKey) ?? 'Another listing' : null,
      account: (accountsOn.get(l.channel)?.size ?? 0) > 1 && l.channelConnectionId ? accountName.get(l.channelConnectionId) ?? null : null,
      currency: salesCurrency(l.channel, l.marketplace, currencies), price: null, priceTo: null,
    }
    if (price !== null) { row.price = row.price === null ? price : Math.min(row.price, price); row.priceTo = row.priceTo === null ? price : Math.max(row.priceTo, price) }
    priceRows.set(key, row)
  }
  const currentPrices = [...priceRows.values()]

  // Latest buy box price per product and place (last 7 days), then the range over the family.
  const bbCutoff = new Date()
  bbCutoff.setDate(bbCutoff.getDate() - 7)
  const observations = await prisma.buyBoxHistory.findMany({
    where: { productId: { in: priceIds }, observedAt: { gte: bbCutoff }, buyBoxPrice: { not: null } },
    orderBy: { observedAt: 'desc' },
    distinct: ['productId', 'channel', 'marketplace'],
    select: { channel: true, marketplace: true, buyBoxPrice: true },
  })
  const bbHistories = [...new Set(listings.map((l) => JSON.stringify([l.channel, l.marketplace])))].map((key) => {
    const [channel, marketplace] = JSON.parse(key) as [string, string | null]
    const seen = observations.filter((o) => o.channel === channel && o.marketplace === marketplace).map((o) => Number(o.buyBoxPrice as unknown as Prisma.Decimal))
    return { channel, marketplace, buyBoxPrice: seen.length ? Math.min(...seen) : null, buyBoxPriceTo: seen.length ? Math.max(...seen) : null }
  })

  let latestRepricingDecision = null
  if (latestRepricingRule) {
    const dec = await prisma.repricingDecision.findFirst({
      where: { ruleId: latestRepricingRule.id },
      orderBy: { createdAt: 'desc' },
      select: { newPrice: true, reason: true, applied: true },
    })
    if (dec) {
      latestRepricingDecision = {
        newPrice: Number(dec.newPrice as unknown as Prisma.Decimal),
        reason: dec.reason,
        applied: dec.applied,
      }
    }
  }

  // ── Quality ──────────────────────────────────────────────────────────────
  const qualitySnapshots = await prisma.listingQualitySnapshot.findMany({
    where: { productId: { in: ids } },
    orderBy: { createdAt: 'desc' },
    distinct: ['productId', 'channel'],
    select: { channel: true, overallScore: true, dimensions: true, createdAt: true },
  })

  // One score per channel: the newest snapshot's (over a family, the average of its rows' newest).
  const latestPerChannel = new Map<string, typeof qualitySnapshots[0]>()
  for (const snap of qualitySnapshots) {
    const first = latestPerChannel.get(snap.channel)
    if (!first) {
      const mine = qualitySnapshots.filter((s) => s.channel === snap.channel)
      latestPerChannel.set(snap.channel, { ...snap, overallScore: Math.round(mine.reduce((s, m) => s + m.overallScore, 0) / mine.length) })
    }
  }

  const qualityByChannel = [...latestPerChannel.values()].map((s) => ({
    channel: s.channel,
    score: s.overallScore,
    dimensions: s.dimensions as Record<string, number>,
  }))

  const latestSnap = qualitySnapshots[0] ?? null
  const overallQuality = latestSnap
    ? Math.round(qualityByChannel.reduce((s, c) => s + c.score, 0) / qualityByChannel.length)
    : null

  // ── Reviews ──────────────────────────────────────────────────────────────
  const [spikeCount, reviewRows] = await Promise.all([
    prisma.reviewSpike.count({
      where: { productId: { in: ids }, status: 'OPEN' },
    }),
    // The product's own reviews and its variants' (reviews are often imported per SKU); fixtures never count.
    prisma.review.findMany({
      where: visibleReviewWhere({ OR: [{ productId }, { product: { parentId: productId } }] }),
      select: { channel: true, rating: true, ingestSource: true, kind: true },
      take: 50_000,
    }),
  ])

  const variantFigures: ProductVariantFigures[] = variants.map((v) => {
    const sold = skuRows.filter((r) => r.sku === v.sku)
    return {
      id: v.id, sku: v.sku, name: v.name,
      units: sold.reduce((s, r) => s + (r._sum.unitsSold ?? 0), 0) - swapped(swaps, (s) => s.sku === v.sku),
      revenue: revenuePerCurrency(sold.map((r) => ({ currency: salesCurrency(r.channel, r.marketplace, currencies), revenue: Number(r._sum.grossRevenue ?? 0) }))),
      available: sumOf(stockRows.filter((r) => r.productId === v.id)),
    }
  }).sort((a, b) => b.units - a.units || a.sku.localeCompare(b.sku))

  return {
    productId,
    sku: product.sku,
    days,
    variantCount: variants.length,
    sales: { totalUnits, totalRevenue: revenue.length > 1 ? null : revenue[0]?.amount ?? 0, revenue, totalOrders, avgDailyUnits, stockoutDays: stockoutRows.length, byChannel },
    inventory: {
      totalAvailable, ownAvailable: sumOf(stockRows.filter((r) => !isAmazon(r))), amazonAvailable: sumOf(stockRows.filter(isAmazon)),
      daysOfInventory, stockoutRisk: stockoutRisk(daysOfInventory),
    },
    pricing: { currentPrices, latestBuyBoxPrices: bbHistories, latestRepricingDecision },
    quality: {
      latestScore: overallQuality,
      latestScoreAt: latestSnap?.createdAt.toISOString() ?? null,
      byChannel: qualityByChannel,
    },
    reviews: { ...productReviewSummary(reviewRows), recentSpikeCount: spikeCount },
    variants: variantFigures,
  }
}

// ── Trend time series ──────────────────────────────────────────────────────

/** The calendar days of the window, oldest first, in the business day the aggregate is kept in (Europe/Rome). */
function windowDays(days: number, now = new Date()): string[] {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
  const end = Date.parse(`${today}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) => new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10))
}

/**
 * Units per day over the product and, for a family, its variants. EVERY day of the window is there: the aggregate keeps a
 * row only for a day with a sale, and a line drawn over those alone ran straight over the quiet days between them.
 * No sale at all in the window = an empty list.
 */
export async function getProductTrend(
  prisma: PrismaClient,
  productId: string,
  days = 30,
): Promise<TrendPoint[]> {
  const rows = await figureRows(prisma, productId)
  if (!rows) return []

  const calendar = windowDays(days)
  const since = new Date(`${calendar[0]}T00:00:00Z`)
  const [left, swaps] = await Promise.all([
    prisma.dailySalesAggregate.groupBy({
      by: ['day'],
      where: { sku: { in: rows.skus }, day: { gte: since } },
      _sum: { unitsSold: true, sessions: true },
      _avg: { conversionRate: true, buyBoxPct: true },
      orderBy: { day: 'asc' },
    }),
    swapPieces(prisma, rows.skus, since),
  ])
  const sold = left.flatMap((r) => {
    const day = r.day.toISOString().slice(0, 10)
    const swap = swapped(swaps, (s) => s.day === day)
    const units = (r._sum.unitsSold ?? 0) - swap
    // Nothing but the parcel of a swap: no sale on this day.
    return swap && units <= 0 && !r._sum.sessions ? [] : [{ ...r, day, units }]
  })
  if (!sold.length) return []
  const byDay = new Map(sold.map((r) => [r.day, r]))

  return calendar.map((day) => {
    const r = byDay.get(day)
    return {
      day,
      units: r?.units ?? 0,
      sessions: r?._sum.sessions ?? null,
      conversionRate: r?._avg.conversionRate ? Number(r._avg.conversionRate) : null,
      buyBoxPct: r?._avg.buyBoxPct ? Number(r._avg.buyBoxPct) : null,
    }
  })
}

// ── Quality history ────────────────────────────────────────────────────────

export async function getQualityHistory(
  prisma: PrismaClient,
  productId: string,
  channel: string,
  days = 90,
): Promise<Array<{ createdAt: string; overallScore: number; dimensions: Record<string, number> }>> {
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - days)

  const snaps = await prisma.listingQualitySnapshot.findMany({
    where: { productId, channel: channel.toUpperCase(), createdAt: { gte: cutoff } },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true, overallScore: true, dimensions: true },
  })

  return snaps.map((s) => ({
    createdAt: s.createdAt.toISOString(),
    overallScore: s.overallScore,
    dimensions: s.dimensions as Record<string, number>,
  }))
}
