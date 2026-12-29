/**
 * Amazon's places: one per market with an Amazon Ads account Nexus reads, or with campaigns.
 *
 *   ads numbers   AmazonAdsDailyPerformance, campaign rows (all ad products), without the stream's copies of the same days.
 *                 Days are Amazon's own days of that market. Sales count 7 days after a click.
 *   read days     the campaign reports that were taken in (AmazonAdsReportJob); a day with a row was read anyway
 *   shop sales    DailySalesAggregate (all orders of the market, days of Rome), in the market's own currency
 *   profit        ProductProfitDaily, only rows with a known product cost. It holds one line per product, market and day of
 *                 the orders that name a two-letter market, which are Amazon's
 */
import prisma from '../../../db.js'
import { channelLabel } from '@nexus/shared/channel-label'
import { adsPlaceId, adsSwitchedOff, type AdsChannelCard } from '@nexus/shared/ads-places'
import { excludeAmsDailySql } from '../../ads-core/ams-daily.js'
import { taxInside } from '../../ads-core/left-for-ads.js'
import { openTax } from '../../ads-core/market-tax.js'
import { marketCurrency, marketCurrencyRows, type MarketCurrencyRow } from '../../pim/market-currency.js'
import { adsMode } from '../ads-api-client.js'
import { adsMarketCode, adsMarketLists } from '../ads-markets.service.js'
import { dateOf, dayOf, daysInside, placeRow, quietUntil, type AdsPlaceSource, type PlaceAccess, type PlaceDetail } from './source.js'
import { hundredthsToMinor, type DayFact, type PlaceRow } from './sums.js'

const CHANNEL = 'AMAZON'
const CAMPAIGN_REPORTS = ['spCampaigns', 'sbCampaigns', 'sdCampaigns']

const card: AdsChannelCard = {
  channel: CHANNEL, label: channelLabel(CHANNEL), salesRule: 'amazon_7_days_after_click', ordersAre: 'orders', hasOwnShop: true,
}

export function currencyOf(channel: string, market: string, rows: readonly MarketCurrencyRow[]): string | null {
  try { return marketCurrency(channel, market, rows) } catch { return null }
}

async function places(): Promise<PlaceRow[]> {
  const [accounts, campaigns, currencies] = await Promise.all([
    prisma.amazonAdsConnection.findMany({ where: { isActive: true }, select: { marketplace: true } }),
    prisma.campaign.groupBy({ by: ['marketplace'], _count: { _all: true } }),
    marketCurrencyRows(CHANNEL),
  ])
  const withAds = new Set(campaigns.map((c) => adsMarketCode(c.marketplace)).filter(Boolean))
  // An account without a campaign is a place without ads: its reports are empty because there is nothing to report.
  const markets = new Set([...accounts.map((a) => adsMarketCode(a.marketplace)).filter(Boolean), ...withAds])
  return [...markets].map((market) => placeRow(CHANNEL, market, currencyOf(CHANNEL, market, currencies), withAds.has(market)))
}

/** The report jobs that were taken in, by market. */
async function takenIn(where: { from?: string; to?: string; reports?: readonly string[] } = {}) {
  const profiles = new Map((await prisma.amazonAdsConnection.findMany({ select: { profileId: true, marketplace: true } })).map((p) => [p.profileId, adsMarketCode(p.marketplace)]))
  const jobs = await prisma.amazonAdsReportJob.groupBy({
    by: ['profileId', 'startDate', 'endDate'],
    where: {
      reportTypeId: { in: [...(where.reports ?? CAMPAIGN_REPORTS)] }, ingestedAt: { not: null },
      ...(where.from ? { endDate: { gte: dateOf(where.from) } } : {}), ...(where.to ? { startDate: { lte: dateOf(where.to) } } : {}),
    },
    _max: { ingestedAt: true },
  })
  return jobs.flatMap((j) => {
    const market = profiles.get(j.profileId)
    return market ? [{ place: adsPlaceId(CHANNEL, market), from: dayOf(j.startDate), to: dayOf(j.endDate), at: j._max.ingestedAt }] : []
  })
}

async function access(places: PlaceRow[]): Promise<Map<string, PlaceAccess>> {
  const markets = new Map((await adsMarketLists({ currency: false })).markets.map((m) => [m.code, m]))
  const off = adsMode() === 'sandbox' ? adsSwitchedOff('Amazon') : null
  return new Map(places.map((p) => {
    const m = markets.get(p.market!)
    return [p.id, {
      access: m?.write && !off ? 'write' as const : 'read' as const,
      whyReadOnly: m ? m.whyNoWrite ?? off : `No Amazon Ads account of ${p.market} is connected, so Nexus changes nothing there.`,
    }]
  }))
}

async function details(places: PlaceRow[]): Promise<Map<string, PlaceDetail>> {
  const [may, jobs, newest] = await Promise.all([
    access(places),
    takenIn(),
    prisma.amazonAdsDailyPerformance.groupBy({ by: ['marketplace'], where: { entityType: 'CAMPAIGN' }, _max: { reportedAt: true, date: true } }),
  ])
  return new Map(places.map((p) => {
    const own = jobs.filter((j) => j.place === p.id)
    const rows = newest.filter((n) => adsMarketCode(n.marketplace) === p.market)
    const times = [...own.map((j) => j.at), ...rows.map((r) => r._max.reportedAt)].filter((d): d is Date => !!d)
    const days = [...own.map((j) => j.to), ...rows.map((r) => (r._max.date ? dayOf(r._max.date) : ''))].filter(Boolean).sort()
    return [p.id, {
      ...may.get(p.id)!,
      lastReadAt: times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null,
      readThrough: days.at(-1) ?? null,
    }]
  }))
}

/** The days of a report (the campaign reports when none is named) that were taken in, by place. */
export async function amazonReadDays(places: readonly PlaceRow[], from: string, to: string, reports?: readonly string[]): Promise<Map<string, Set<string>>> {
  const jobs = await takenIn({ from, to, reports })
  return new Map(places.map((p) => [p.id, daysInside(jobs.filter((j) => j.place === p.id), from, to)]))
}

/** The same by market code, as a report names its markets. */
export async function amazonDaysSent(markets: readonly string[], from: string, to: string, reports?: readonly string[]): Promise<Map<string, Set<string>>> {
  const jobs = await takenIn({ from, to, reports })
  return new Map(markets.map((m) => [m, daysInside(jobs.filter((j) => j.place === adsPlaceId(CHANNEL, adsMarketCode(m) || null)), from, to)]))
}

interface AdsRow { marketplace: string; currency: string; date: Date; views: bigint; clicks: bigint; cost: bigint; sales: bigint; orders: bigint }

async function ads(places: PlaceRow[], from: string, to: string) {
  const [rows, readDays] = await Promise.all([
    // One read through (workspaceId, entityType, date): every campaign's days of the window, added up per market and day. By a
    // list of days, not "from … to": why is said in ../manager/numbers.ts.
    prisma.$queryRawUnsafe<AdsRow[]>(`
      SELECT p.marketplace, p."currencyCode" AS currency, p.date,
             SUM(p.impressions)::bigint AS views, SUM(p.clicks)::bigint AS clicks, SUM(p."costMicros")::bigint AS cost,
             COALESCE(SUM(p."sales7dCents"), 0)::bigint AS sales, COALESCE(SUM(p."orders7d"), 0)::bigint AS orders
        FROM "AmazonAdsDailyPerformance" p
       WHERE p."entityType" = 'CAMPAIGN' AND p.date = ANY(ARRAY(SELECT x::date FROM generate_series($1::date, $2::date, '1 day') x)) AND ${excludeAmsDailySql('p')}
       GROUP BY 1, 2, 3`, from, to),
    amazonReadDays(places, from, to),
  ])
  const wanted = new Set(places.map((p) => p.id))
  const facts: DayFact[] = rows.map((r) => ({
    place: adsPlaceId(CHANNEL, adsMarketCode(r.marketplace) || null), date: dayOf(r.date), currency: r.currency,
    costMicros: BigInt(r.cost), clicks: Number(r.clicks), views: Number(r.views), orders: Number(r.orders), salesCents: hundredthsToMinor(Number(r.sales), r.currency),
  })).filter((f) => wanted.has(f.place))
  return { rows: facts, readDays }
}

interface ProfitRow { marketplace: string; date: Date; known: bigint; estimated: bigint; left: bigint }

async function shop(places: PlaceRow[], from: string, to: string) {
  const markets = places.map((p) => p.market!)
  const [sales, span, profit, currencies, tax] = await Promise.all([
    prisma.dailySalesAggregate.groupBy({
      by: ['marketplace', 'day'], where: { channel: CHANNEL, marketplace: { in: markets }, day: { gte: dateOf(from), lte: dateOf(to) } }, _sum: { grossRevenue: true },
    }),
    prisma.dailySalesAggregate.groupBy({ by: ['marketplace'], where: { channel: CHANNEL }, _min: { day: true }, _max: { day: true } }),
    prisma.$queryRaw<ProfitRow[]>`
      SELECT d.marketplace, d.date,
             COALESCE(SUM(d."grossRevenueCents"), 0)::bigint AS known,
             COALESCE(SUM(d."grossRevenueCents") FILTER (WHERE d.coverage->>'costEstimated' = 'true'), 0)::bigint AS estimated,
             COALESCE(SUM(d."grossRevenueCents" - d."cogsCents" - d."referralFeesCents" - d."fbaFulfillmentFeesCents"
                          - d."fbaStorageFeesCents" - d."returnsRefundsCents" - d."otherFeesCents"), 0)::bigint AS left
        FROM "ProductProfitDaily" d
       WHERE d.marketplace = ANY(${markets}) AND d.date BETWEEN ${from}::date AND ${to}::date AND d."trueProfitCents" IS NOT NULL
       GROUP BY 1, 2`,
    marketCurrencyRows(CHANNEL),
    openTax('AMAZON'),
  ])
  const last = span.map((s) => s._max.day).filter((d): d is Date => !!d).map(dayOf).sort().at(-1)
  const known = new Map(span.flatMap((s) => (s._min.day && last ? [[adsPlaceId(CHANNEL, s.marketplace), { from: dayOf(s._min.day), through: quietUntil(last) }] as const] : [])))
  return {
    // A market whose currency nobody set up has no amount that could be named: left out, as "no sales read".
    rows: sales.flatMap((r) => {
      const currency = currencyOf(CHANNEL, r.marketplace, currencies)
      return currency ? [{ channel: CHANNEL, place: adsPlaceId(CHANNEL, r.marketplace), date: dayOf(r.day), currency, grossRevenueCents: hundredthsToMinor(Number(r._sum.grossRevenue ?? 0) * 100, currency) }] : []
    }),
    known: new Map([...known].filter(([id]) => places.some((p) => p.id === id && p.currency))),
    profit: profit.map((r) => {
      const inUnits = (hundredths: bigint) => hundredthsToMinor(Number(hundredths), currencyOf(CHANNEL, r.marketplace, currencies) ?? 'EUR')
      const knownSalesCents = inUnits(r.known)
      return {
        place: adsPlaceId(CHANNEL, r.marketplace), date: dayOf(r.date), profitBeforeAdsCents: inUnits(r.left), knownSalesCents, estimatedSalesCents: inUnits(r.estimated),
        taxCents: taxInside(knownSalesCents, tax.rate(r.marketplace)), taxOut: tax.on, limitOut: tax.onIn(r.marketplace), counts: tax.counts(r.marketplace),
      }
    }),
    feesKnown: true,
  }
}

export const amazonPlaces: AdsPlaceSource = { card, places, access, details, ads, readDays: amazonReadDays, shop }
