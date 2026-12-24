/**
 * MCP full control P3 — the dashboard's Global Snapshot (GS.1) and Amazon market health (MS.4), read in one place:
 * GET /api/dashboard/global-snapshot and GET /api/dashboard/market-health (dashboard.routes.ts) call these, and
 * Claude's `insights-report` read (report: snapshot) can call the same code instead of a copy.
 *
 * Moved from the route without a change in behaviour; global-snapshot.service.vitest.test.ts holds the routes' answers
 * byte for byte (every period, a marketplace filter, the EUR-equivalent basis, market health), with business profiles
 * off and on.
 */

import prisma from '../../db.js'
import { readBook, tally, total } from '../numbers/numbers.js'
import { addDays, dayOf, daysOf, periodOf, rangeOfDays, startOf } from '../numbers/period.js'
import { readingContext } from '../numbers/sales.js'
import { vatPercentOn } from '../numbers/vat.js'

/** The query the route reads, as it arrives: every field optional and parsed here, as the route parsed it. */
export interface GlobalSnapshotQuery {
  /** today (default) | yesterday | 7d | 30d | 90d — any other value reads as today. */
  period?: string
  /** One marketplace code (trimmed, upper-cased); empty or absent means every marketplace. */
  marketplace?: string
  /** Read no more: the sum is always in euro at the stored rate, as on every other page. */
  baseCurrency?: string
}

/**
 * GS.1 — the Global Snapshot: sales, the last 7 days and the open orders per market. Sales come from the one book
 * (services/numbers): without VAT, no cancelled orders, every currency in euro at the stored rate. An order without a price
 * yet or without a rate stands apart (`pending`, `fx`), never in the sum. The estimate of the prices Amazon holds back is
 * shown beside the sum, not added to it.
 */
export async function globalSnapshot(query: GlobalSnapshotQuery) {
  const asked = query.period ?? 'today'
  const period = (['today', 'yesterday', '7d', '30d', '90d'] as const).find((key) => key === asked) ?? 'today'
  const marketplaceFilter = (query.marketplace ?? '').trim().toUpperCase() || null
  const now = new Date()
  const ctx = await readingContext()
  const zone = ctx.place.timeZone
  const range = periodOf({ key: period, compare: 'none' }, zone, now)
  const { from } = range
  const to = range.until ?? range.to
  const today = dayOf(now, zone)
  const todayStart = startOf(today, zone)

  // Region grouping mirrors Amazon Seller Central's home-page
  // table. The "marketplaces Xavia sells on" set lives in
  // CLAUDE memory; we group by region for the panel UI.
  const REGION: Record<string, string> = {
    IT: 'Europe', DE: 'Europe', FR: 'Europe', ES: 'Europe', UK: 'Europe',
    NL: 'Europe', SE: 'Europe', PL: 'Europe', BE: 'Europe', IE: 'Europe',
    TR: 'Europe', AE: 'Middle East', SA: 'Middle East',
    US: 'Americas', CA: 'Americas', MX: 'Americas',
    JP: 'Asia',
  }

  // ── Sales ─────────────────────────────────────────────────────
  const filter = { channels: [], markets: marketplaceFilter ? [marketplaceFilter] : [] }
  const week = rangeOfDays(addDays(today, -6), today, zone)
  // Today and yesterday stand against the same day a week ago, up to the same time of the day.
  const weekAgo = period === 'today' || period === 'yesterday'
    ? { ...rangeOfDays(addDays(range.firstDay, -7), addDays(range.lastDay, -7), zone), to: new Date(to.getTime() - (from.getTime() - startOf(addDays(range.firstDay, -7), zone).getTime())) }
    : null
  const [book, weekBook, before] = await Promise.all([
    readBook({ ...range, to }, filter, { ctx, costs: false, now }),
    readBook(week, filter, { ctx, costs: false, now }),
    weekAgo ? readBook(weekAgo, filter, { ctx, costs: false, now }) : null,
  ])
  const all = total(book)
  const perDay = tally(weekBook, (f) => (f.kind === 'SALE' ? f.day : null))
  const sparkline = daysOf(week.firstDay, week.lastDay).map((date) => ({ date, valueCents: perDay.get(date)?.sales ?? 0 }))

  // ── Open Orders aggregation ─────────────────────────────────
  // Cluster the same way the /orders status tabs do (OX.2):
  //   FBM unshipped → PROCESSING/ON_HOLD on FBM rows
  //   FBM pending   → PENDING/AWAITING_PAYMENT on FBM rows
  //   FBA pending   → PENDING/AWAITING_PAYMENT on FBA rows
  const openOrdersGroups = await prisma.order.groupBy({
    by: ['marketplace', 'fulfillmentMethod', 'status'],
    where: {
      deletedAt: null,
      status: {
        in: ['PROCESSING', 'ON_HOLD', 'PENDING', 'AWAITING_PAYMENT'] as any,
      },
      ...(marketplaceFilter ? { marketplace: marketplaceFilter } : {}),
    },
    _count: { _all: true },
  })

  type MarketStats = {
    marketplace: string
    region: string
    fbmUnshipped: number
    fbmPending: number
    fbaPending: number
  }
  const openByMarket = new Map<string, MarketStats>()
  const ensureMarket = (mkt: string): MarketStats => {
    let existing = openByMarket.get(mkt)
    if (!existing) {
      existing = {
        marketplace: mkt,
        region: REGION[mkt] ?? 'Other',
        fbmUnshipped: 0,
        fbmPending: 0,
        fbaPending: 0,
      }
      openByMarket.set(mkt, existing)
    }
    return existing
  }
  let openTotal = 0
  let totalFbmUnshipped = 0
  let totalFbmPending = 0
  let totalFbaPending = 0
  for (const g of openOrdersGroups) {
    const mkt = g.marketplace ?? 'UNKNOWN'
    const m = ensureMarket(mkt)
    const count = g._count?._all ?? 0
    const isFBA = g.fulfillmentMethod === 'FBA'
    const isFBM = g.fulfillmentMethod === 'FBM'
    const isUnshipped = g.status === 'PROCESSING' || g.status === 'ON_HOLD'
    const isPending = g.status === 'PENDING' || g.status === 'AWAITING_PAYMENT'
    if (isFBM && isUnshipped) { m.fbmUnshipped += count; totalFbmUnshipped += count }
    if (isFBM && isPending) { m.fbmPending += count; totalFbmPending += count }
    if (isFBA && isPending) { m.fbaPending += count; totalFbaPending += count }
    openTotal += count
  }

  // One row for each market and its money: pounds stay pounds, `eurEquivCents` is what the sum holds.
  interface SalesRow {
    marketplace: string
    region: string
    currency: string
    valueCents: number
    units: number
    orderCount: number
    pendingEstimateCents?: number
    pendingCount?: number
    eurEquivCents?: number
  }
  const rowsByMarket = new Map<string, SalesRow & { ids: Set<string> }>()
  for (const l of book.lines) {
    const key = `${l.market}|${l.currency}`
    let row = rowsByMarket.get(key)
    if (!row) rowsByMarket.set(key, (row = { marketplace: l.market, region: REGION[l.market] ?? 'Other', currency: l.currency, valueCents: 0, units: 0, orderCount: 0, ids: new Set(), ...(l.currency !== 'EUR' && l.apart !== 'NO_RATE' ? { eurEquivCents: 0 } : {}) }))
    row.valueCents += l.netCents ?? 0
    if (row.eurEquivCents !== undefined) row.eurEquivCents += l.netEur ?? 0
    row.units += l.pieces
    if (l.orderId) row.ids.add(l.orderId); else row.orderCount += l.orders
  }
  const salesRows: SalesRow[] = [...rowsByMarket.values()].map(({ ids, ...row }) => ({ ...row, orderCount: row.orderCount + ids.size }))
  const additionalByCurrency = new Map<string, { valueCents: number; units: number; orderCount: number }>()
  for (const row of salesRows) {
    if (row.currency === 'EUR') continue
    const sum = additionalByCurrency.get(row.currency) ?? { valueCents: 0, units: 0, orderCount: 0 }
    additionalByCurrency.set(row.currency, { valueCents: sum.valueCents + row.valueCents, units: sum.units + row.units, orderCount: sum.orderCount + row.orderCount })
  }
  const additionalCurrencies = [...additionalByCurrency.entries()].map(([currency, v]) => ({ currency, ...v }))
  const comparePrevValueCents = before ? total(before).sales : null
  const compareDeltaPct = comparePrevValueCents !== null && comparePrevValueCents > 0 ? ((all.sales - comparePrevValueCents) / comparePrevValueCents) * 100 : null

  // ── Orders Amazon holds the price of back: an estimate from our own prices, beside the sum ──
  const pendingInWindow = await prisma.order.findMany({
    where: {
      deletedAt: null,
      channel: 'AMAZON',
      totalPrice: 0,
      purchaseDate: { gte: from, lt: to },
      // GS-RT.6 — exclude CANCELLED (their €0 is correct, no
      // estimate needed). PENDING + SHIPPED + every other status
      // with €0 + units → ALL flow through estimate.
      status: { notIn: ['CANCELLED'] as any },
      items: { some: { quantity: { gt: 0 } } },
      ...(marketplaceFilter ? { marketplace: marketplaceFilter } : {}),
    },
    select: {
      id: true,
      purchaseDate: true,
      marketplace: true,
      currencyCode: true,
      status: true,
      items: {
        select: {
          quantity: true,
          productId: true,
        },
      },
    },
    orderBy: { purchaseDate: 'asc' },
    take: 100,
  })
  // GS-RT.6 — keep pendingCount semantics aligned with the
  // original SA.1 tile copy: count of orders Amazon-withheld
  // OrderTotal on. PENDING-only is the typical case; broader
  // €0+units captures the long-tail too.
  const pendingCount = pendingInWindow.length
  const oldestPendingAt = pendingInWindow[0]?.purchaseDate?.toISOString() ?? null

  // SR.1 — estimate the value of PENDING+€0 orders so the
  // headline matches Amazon Seller Central's UI. Amazon withholds
  // OrderTotal from SP-API for PENDING, but their internal UI
  // knows the price. We approximate by looking up each item's
  // ChannelListing price (per channel+marketplace) and summing
  // qty × price. Falls back to Product.basePrice when no
  // ChannelListing row exists for the marketplace.
  let pendingEstimateCents = 0
  // GS-RT.1 — per-marketplace rollups for the byMarketplace UI.
  // Populated alongside the global accumulator in the same loop
  // below; emitted on each salesRows entry so the table + the
  // headline use the same source of truth and the `*` annotation
  // surfaces in every row that holds an estimate, not just the
  // tile total.
  const pendingEstimateByMarketplace = new Map<string, number>()
  const pendingCountByMarketplace = new Map<string, number>()
  if (pendingInWindow.length > 0) {
    const productIds = Array.from(
      new Set(
        pendingInWindow.flatMap((o) =>
          o.items.map((i) => i.productId).filter((p): p is string => !!p),
        ),
      ),
    )
    if (productIds.length > 0) {
      const listings = await prisma.channelListing.findMany({
        where: {
          productId: { in: productIds },
          channel: 'AMAZON',
          marketplace: { in: ['IT', 'DE', 'FR', 'ES', 'UK', 'NL', 'PL', 'SE', 'BE', 'IE', 'TR', 'AE', 'SA', 'US', 'CA', 'JP'] },
        },
        select: { productId: true, marketplace: true, price: true, salePrice: true },
      })
      const products = await prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, basePrice: true },
      })
      const basePriceByProduct = new Map(products.map((p) => [p.id, Number(p.basePrice)]))
      const priceByPair = new Map<string, number>()
      for (const l of listings) {
        const eff = l.salePrice != null ? Number(l.salePrice) : l.price != null ? Number(l.price) : null
        if (eff != null && eff > 0) {
          priceByPair.set(`${l.productId}|${l.marketplace}`, eff)
        }
      }
      for (const o of pendingInWindow) {
        let orderCents = 0
        for (const it of o.items) {
          if (!it.productId) continue
          const pairKey = `${it.productId}|${o.marketplace ?? 'DEFAULT'}`
          const unit = priceByPair.get(pairKey) ?? basePriceByProduct.get(it.productId) ?? 0
          orderCents += Math.round(unit * 100) * it.quantity
        }
        // Without VAT and in euro, as the sum beside it.
        const day = dayOf(o.purchaseDate ?? now, zone)
        const vat = vatPercentOn(ctx.rates, o.marketplace ?? ctx.home, null, day)
        orderCents = Math.round(orderCents / (1 + (vat.percent ?? vat.usualPercent ?? 0) / 100) / (ctx.perEuro(o.currencyCode ?? 'EUR', day) ?? 1))
        pendingEstimateCents += orderCents
        // GS-RT.1 — per-marketplace pending estimate. Previously
        // the estimate lived as a single global number that the
        // headline used + the table ignored, so the FR row (or
        // any market with a PENDING order) showed €0 while the
        // headline showed €651.99* — visible split-brain. Now we
        // accumulate per-marketplace so the row + the headline
        // share the same number, with the same `*` annotation
        // marking it as estimated.
        const mkt = o.marketplace ?? 'UNKNOWN'
        pendingEstimateByMarketplace.set(
          mkt,
          (pendingEstimateByMarketplace.get(mkt) ?? 0) + orderCents,
        )
        pendingCountByMarketplace.set(
          mkt,
          (pendingCountByMarketplace.get(mkt) ?? 0) + 1,
        )
      }
    }
  }

  // GS-RT.1 — fold per-marketplace pending estimate into each
  // SalesRow now that both passes (orders groupBy + pendingInWindow)
  // have completed. For a marketplace that has ONLY a PENDING
  // order (e.g. France yesterday: 1 unit at €0), the row already
  // exists from salesByMarketplace because we DON'T exclude
  // PENDING from the gross-sales semantic — so we always have
  // a row to attach the estimate to. Only attach when there's
  // genuinely a non-zero estimate to share with the UI.
  for (const row of salesRows) {
    const est = pendingEstimateByMarketplace.get(row.marketplace) ?? 0
    const cnt = pendingCountByMarketplace.get(row.marketplace) ?? 0
    if (est > 0) row.pendingEstimateCents = est
    if (cnt > 0) row.pendingCount = cnt
  }

  // SA.3 — distinct list of marketplaces with order activity in
  // the rolling 90 days, so the UI dropdown can show only what
  // the seller actually sells on (not the full 17-marketplace map).

  const ninetyDaysAgo = new Date(todayStart.getTime() - 90 * 24 * 60 * 60 * 1000)
  const activeMktRows = await prisma.order.findMany({
    where: {
      deletedAt: null,
      marketplace: { not: null },
      purchaseDate: { gte: ninetyDaysAgo },
    },
    distinct: ['marketplace'],
    select: { marketplace: true },
  })
  const availableMarketplaces = activeMktRows
    .map((r) => r.marketplace)
    .filter((m): m is string => !!m)
    .sort()

  return {
    period: { key: period, from: from.toISOString(), to: to.toISOString(), timezone: zone },
    marketplace: marketplaceFilter,
    availableMarketplaces,
    sales: {
      total: {
        valueCents: all.sales,
        currency: 'EUR',
        units: all.pieces,
        comparePrevValueCents,
        compareDeltaPct,
        compareLabel: comparePrevValueCents !== null ? 'vs. same day last week' : null,
        pending: {
          count: pendingCount,
          oldestAt: oldestPendingAt,
          estimateCents: pendingEstimateCents,
        },
        additionalCurrencies,
        fx: {
          basis: 'EUR_EQUIV',
          convertedCents: salesRows.reduce((sum, row) => sum + (row.eurEquivCents ?? 0), 0),
          fxMissingCount: all.apart.noRate.reduce((sum, x) => sum + x.orders, 0),
          fxMissingCurrencies: all.apart.noRate.map((x) => x.currency).sort(),
          rateAsOf: null,
        },
      },
      sparkline,
      byMarketplace: salesRows.sort((a, b) => (b.eurEquivCents ?? b.valueCents) - (a.eurEquivCents ?? a.valueCents)),
    },
    openOrders: {
      total: openTotal,
      fbmUnshipped: totalFbmUnshipped,
      fbmPending: totalFbmPending,
      fbaPending: totalFbaPending,
      byMarketplace: [...openByMarket.values()].sort((a, b) => {
        const sumA = a.fbmUnshipped + a.fbmPending + a.fbaPending
        const sumB = b.fbmUnshipped + b.fbmPending + b.fbaPending
        return sumB - sumA
      }),
    },
    lastUpdatedAt: new Date().toISOString(),
  }
}

/**
 * MS.4 — per Amazon EU marketplace: the last order, orders in the last 24 hours and 7 days, and a status (active in
 * the last hour, quiet in the last day, silent beyond, never).
 */
export async function marketHealth() {
  // MS.5 — list ALL Amazon EU marketplaces from the Marketplace
  // table, including inactive ones, so the admin UI can show
  // toggles. Active=true rows are what the cron sweeps.
  const dbMarkets = await prisma.marketplace.findMany({
    where: { channel: 'AMAZON', region: 'EU', marketplaceId: { not: null } },
    orderBy: { code: 'asc' },
    select: {
      id: true,
      code: true,
      name: true,
      marketplaceId: true,
      currency: true,
      isActive: true,
      isParticipating: true,
    },
  })
  const now = Date.now()
  const oneHourAgo = new Date(now - 60 * 60 * 1000)
  const yesterday = new Date(now - 24 * 60 * 60 * 1000)
  const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000)

  // One query per axis is cheaper than per-market loops.
  const [lastByMarket, last24hByMarket, last7dByMarket] = await Promise.all([
    prisma.order.groupBy({
      by: ['marketplace'],
      where: { channel: 'AMAZON', deletedAt: null },
      _max: { purchaseDate: true },
    }),
    prisma.order.groupBy({
      by: ['marketplace'],
      where: { channel: 'AMAZON', deletedAt: null, purchaseDate: { gte: yesterday } },
      _count: { _all: true },
    }),
    prisma.order.groupBy({
      by: ['marketplace'],
      where: { channel: 'AMAZON', deletedAt: null, purchaseDate: { gte: sevenDaysAgo } },
      _count: { _all: true },
    }),
  ])

  const lastMap = new Map(lastByMarket.map((r) => [r.marketplace, r._max.purchaseDate]))
  const c24Map = new Map(last24hByMarket.map((r) => [r.marketplace, r._count._all]))
  const c7Map = new Map(last7dByMarket.map((r) => [r.marketplace, r._count._all]))

  const markets = dbMarkets.map((m) => {
    const lastAt = lastMap.get(m.code) ?? null
    const ordersLast24h = c24Map.get(m.code) ?? 0
    const ordersLast7d = c7Map.get(m.code) ?? 0
    const seconds = lastAt ? Math.floor((now - lastAt.getTime()) / 1000) : null
    let status: 'active' | 'quiet' | 'silent' | 'never'
    if (!lastAt) status = 'never'
    else if (lastAt.getTime() >= oneHourAgo.getTime()) status = 'active'
    else if (lastAt.getTime() >= yesterday.getTime()) status = 'quiet'
    else status = 'silent'
    return {
      id: m.id,
      marketplaceId: m.marketplaceId!,
      code: m.code,
      name: m.name,
      currency: m.currency,
      isActive: m.isActive,
      isParticipating: m.isParticipating,
      lastOrderAt: lastAt?.toISOString() ?? null,
      ordersLast24h,
      ordersLast7d,
      secondsSinceLastOrder: seconds,
      status,
    }
  })
  const configuredIds = dbMarkets.filter((m) => m.isActive).map((m) => m.marketplaceId!)

  // Aggregate rollup so the UI can show "11 configured, 4 active,
  // 7 quiet, 0 silent" without re-aggregating client-side.
  const rollup = markets.reduce(
    (acc, m) => {
      acc[m.status] = (acc[m.status] ?? 0) + 1
      return acc
    },
    { active: 0, quiet: 0, silent: 0, never: 0 } as Record<string, number>,
  )

  return {
    configured: configuredIds.length,
    rollup,
    markets,
    checkedAt: new Date().toISOString(),
  }
}
