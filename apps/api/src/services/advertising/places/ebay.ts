/**
 * eBay's places: one per market the business has campaigns or live listings in.
 *
 *   ads numbers   EbayAdsDailyPerformance, campaign rows (General and Priority). Days are the days of eBay's reports.
 *                 Sales count 30 days after any click; "orders" are items sold.
 *   read days     the listing reports that were taken in (EbayAdsReportTask); a day with a row was read anyway
 *   shop sales    eBay orders. An order does not name a market in Nexus ("EBAY-GLOBAL"), but each line names its listing,
 *                 and a listing belongs to one market. A line whose listing nobody knows has no market: it is said so
 *   profit        not known: what eBay keeps of each sale is not in Nexus per order and market yet
 */
import prisma from '../../../db.js'
import { channelLabel } from '@nexus/shared/channel-label'
import { adsPlaceId, adsSwitchedOff, isAdsMarketCode, type AdsChannelCard } from '@nexus/shared/ads-places'
import { EBAY_MARKETPLACE_SHORT } from '../../ads-core/ebay-marketplace.js'
import { listActiveConnections } from '../../connection-resolver.service.js'
import { checkMarketingWriteGate } from '../../marketing/marketing-write-gate.js'
import { marketCurrencyRows } from '../../pim/market-currency.js'
import { currencyOf } from './amazon.js'
import { dateOf, dayOf, daysInside, placeRow, quietUntil, type AdsPlaceSource, type PlaceAccess, type PlaceDetail } from './source.js'
import { hundredthsToMinor, type PlaceRow, type ShopFact } from './sums.js'

const CHANNEL = 'EBAY'
const LISTING_REPORT = 'LISTING_PERFORMANCE_REPORT'

const card: AdsChannelCard = {
  channel: CHANNEL, label: channelLabel(CHANNEL), salesRule: 'ebay_30_days_after_any_click', ordersAre: 'items_sold', hasOwnShop: true,
}

/** `EBAY_GB`, `UK`, `EBAY_DE` → UK, UK, DE; null for a code that is no market. */
export function ebayMarketCode(marketplace: string | null | undefined): string | null {
  const raw = (marketplace ?? '').trim().toUpperCase()
  const code = EBAY_MARKETPLACE_SHORT[raw] ?? raw.replace(/^EBAY[_-]/, '')
  const market = code === 'GB' ? 'UK' : code
  return isAdsMarketCode(market) ? market : null
}
const placeOf = (marketplace: string) => adsPlaceId(CHANNEL, ebayMarketCode(marketplace))

async function places(): Promise<PlaceRow[]> {
  const [campaigns, listings, currencies] = await Promise.all([
    prisma.ebayCampaign.groupBy({ by: ['marketplace'], _count: { _all: true } }),
    prisma.ebayListingIndex.groupBy({ by: ['marketplace'], where: { endedAt: null }, _count: { _all: true } }),
    marketCurrencyRows(CHANNEL),
  ])
  const codes = (rows: Array<{ marketplace: string }>) => new Set(rows.map((r) => ebayMarketCode(r.marketplace)).filter((m): m is string => !!m))
  const withAds = codes(campaigns)
  return [...new Set([...withAds, ...codes(listings)])].map((market) => placeRow(CHANNEL, market, currencyOf(CHANNEL, market, currencies), withAds.has(market)))
}

const takenIn = (where: { from?: string; to?: string } = {}) => prisma.ebayAdsReportTask.findMany({
  where: {
    reportType: LISTING_REPORT, status: 'INGESTED',
    ...(where.from ? { dateTo: { gte: dateOf(where.from) } } : {}), ...(where.to ? { dateFrom: { lte: dateOf(where.to) } } : {}),
  },
  select: { marketplaces: true, dateFrom: true, dateTo: true, ingestedAt: true },
}).then((tasks) => tasks.flatMap((t) => (t.marketplaces[0] ? [{ place: placeOf(t.marketplaces[0]), from: dayOf(t.dateFrom), to: dayOf(t.dateTo), at: t.ingestedAt }] : [])))

async function access(places: PlaceRow[]): Promise<Map<string, PlaceAccess>> {
  const accounts = await listActiveConnections(CHANNEL)
  return new Map(places.map((p) => {
    // The same gate every eBay ads change goes through, asked with a change that costs nothing.
    const live = checkMarketingWriteGate({ channel: CHANNEL, marketplace: p.market, payloadValueCents: 0 }).mode === 'live'
    const why = !accounts.length ? 'No eBay account is connected, so Nexus changes nothing there.' : live ? null : adsSwitchedOff('eBay')
    return [p.id, { access: why ? 'read' as const : 'write' as const, whyReadOnly: why }]
  }))
}

async function details(places: PlaceRow[]): Promise<Map<string, PlaceDetail>> {
  const [tasks, newest, may] = await Promise.all([
    takenIn(),
    prisma.ebayAdsDailyPerformance.groupBy({ by: ['marketplace'], where: { entityType: 'CAMPAIGN' }, _max: { reportedAt: true, date: true } }),
    access(places),
  ])
  return new Map(places.map((p) => {
    const own = tasks.filter((t) => t.place === p.id)
    const rows = newest.filter((n) => placeOf(n.marketplace) === p.id)
    const times = [...own.map((t) => t.at), ...rows.map((r) => r._max.reportedAt)].filter((d): d is Date => !!d)
    const days = [...own.map((t) => t.to), ...rows.map((r) => (r._max.date ? dayOf(r._max.date) : ''))].filter(Boolean).sort()
    return [p.id, {
      ...may.get(p.id)!,
      lastReadAt: times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null,
      readThrough: days.at(-1) ?? null,
    }]
  }))
}

async function readDays(places: PlaceRow[], from: string, to: string): Promise<Map<string, Set<string>>> {
  const tasks = await takenIn({ from, to })
  return new Map(places.map((p) => [p.id, daysInside(tasks.filter((t) => t.place === p.id), from, to)]))
}

async function ads(places: PlaceRow[], from: string, to: string) {
  const [rows, days] = await Promise.all([
    prisma.ebayAdsDailyPerformance.groupBy({
      by: ['marketplace', 'currency', 'date'],
      where: { entityType: 'CAMPAIGN', date: { gte: dateOf(from), lte: dateOf(to) } },
      _sum: { impressions: true, clicks: true, adFeesCents: true, salesCents: true, soldQty: true },
    }),
    readDays(places, from, to),
  ])
  const wanted = new Set(places.map((p) => p.id))
  return {
    rows: rows.map((r) => ({
      place: placeOf(r.marketplace), date: dayOf(r.date), currency: r.currency,
      costMicros: BigInt(r._sum.adFeesCents ?? 0) * 10_000n, clicks: r._sum.clicks ?? 0, views: r._sum.impressions ?? 0,
      orders: r._sum.soldQty ?? 0, salesCents: r._sum.salesCents ?? 0,
    })).filter((f) => wanted.has(f.place)),
    readDays: days,
  }
}

/**
 * Pure: the market of each listing. eBay's own word first (the listing index, once its details were read), then the
 * listing rows of the studio, then the shared listings. Two markets for one listing: nobody knows.
 */
export function listingMarkets(...tiers: Array<Array<{ itemId: string | null; marketplace: string }>>): Map<string, string> {
  const out = new Map<string, string>()
  for (const tier of tiers) {
    const found = new Map<string, Set<string>>()
    for (const r of tier) {
      const market = ebayMarketCode(r.marketplace)
      if (r.itemId && market && !out.has(r.itemId)) found.set(r.itemId, (found.get(r.itemId) ?? new Set()).add(market))
    }
    for (const [itemId, markets] of found) if (markets.size === 1) out.set(itemId, [...markets][0]!)
  }
  return out
}

interface SaleRow { day: Date; currency: string | null; item: string | null; product: string | null; cents: bigint }

/** eBay's sales of the days, by listing and product, each with the market of its listing (null: nobody knows). */
export async function ebaySales(from: string, to: string): Promise<Array<Omit<SaleRow, 'cents'> & { /** In the smallest unit of the currency. */ cents: number; market: string | null }>> {
  // The order's total shared over its lines by pieces, on the day of Rome: as DailySalesAggregate counts a sale.
  const sales = await prisma.$queryRaw<SaleRow[]>`
      SELECT s.day, s.currency, s.item, s.product, ROUND(SUM(s.amount) * 100)::bigint AS cents FROM (
        SELECT date_trunc('day', o."purchaseDate" AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Rome')::date AS day, o."currencyCode" AS currency,
               i."ebayMetadata"->>'legacyItemId' AS item, i."productId" AS product,
               CASE WHEN o."totalPrice" > 0 AND SUM(i.quantity) OVER (PARTITION BY o.id) > 0
                    THEN o."totalPrice" * i.quantity / SUM(i.quantity) OVER (PARTITION BY o.id) ELSE i.price END AS amount
          FROM "Order" o JOIN "OrderItem" i ON i."orderId" = o.id
         WHERE o.channel = 'EBAY' AND o.status <> 'CANCELLED'
           AND o."purchaseDate" >= ${from}::date - 1 AND o."purchaseDate" < ${to}::date + 2) s
       WHERE s.day BETWEEN ${from}::date AND ${to}::date
       GROUP BY 1, 2, 3, 4`
  const items = [...new Set(sales.map((r) => r.item).filter((i): i is string => !!i))]
  const [index, listings, shared] = items.length ? await Promise.all([
    prisma.ebayListingIndex.findMany({ where: { itemId: { in: items }, detailSyncAt: { not: null } }, select: { itemId: true, marketplace: true } }),
    prisma.channelListing.findMany({ where: { channel: CHANNEL, externalListingId: { in: items } }, select: { externalListingId: true, marketplace: true } }),
    prisma.sharedListingMembership.findMany({ where: { itemId: { in: items } }, select: { itemId: true, marketplace: true } }),
  ]) : [[], [], []]
  const market = listingMarkets(index, listings.map((l) => ({ itemId: l.externalListingId, marketplace: l.marketplace })), shared)
  return sales.map((r) => ({ ...r, cents: hundredthsToMinor(Number(r.cents), r.currency ?? 'EUR'), market: (r.item && market.get(r.item)) || null }))
}

async function shop(places: PlaceRow[], from: string, to: string) {
  const [sales, span] = await Promise.all([
    ebaySales(from, to),
    prisma.dailySalesAggregate.aggregate({ where: { channel: CHANNEL }, _min: { day: true }, _max: { day: true } }),
  ])
  const byPlace = new Map<string, ShopFact>()
  for (const r of sales) {
    const place = r.market ? adsPlaceId(CHANNEL, r.market) : null
    const fact = { channel: CHANNEL, place, date: dayOf(r.day), currency: r.currency ?? 'EUR', grossRevenueCents: 0 }
    const key = `${place}|${fact.date}|${fact.currency}`
    const sum = byPlace.get(key) ?? fact
    sum.grossRevenueCents += r.cents
    byPlace.set(key, sum)
  }
  const known = new Map<string, { from: string; through: string }>()
  if (span._min.day && span._max.day) known.set(CHANNEL, { from: dayOf(span._min.day), through: quietUntil(dayOf(span._max.day)) })
  return { rows: [...byPlace.values()], known, profit: [], feesKnown: false }
}

export const ebayPlaces: AdsPlaceSource = { card, places, access, details, ads, readDays, shop }
