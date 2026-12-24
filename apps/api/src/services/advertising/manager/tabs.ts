/** How many lines each level has in the chosen places (the numbers on the tabs), and what the filters can offer. */
import type { AdsManagerChoices, AdsManagerLevel, AdsManagerTabs } from '@nexus/shared/ads-manager'
import prisma from '../../../db.js'
import { cached } from '../ads-cache.js'
import { adsMarketCode } from '../ads-markets.service.js'
import { storedPortfolioMarket } from '../ads-portfolio-picker.js'
import { chosenPlaces, windowOf, type ChoiceQuery, type WindowQuery } from '../places/places.service.js'
import { daysSql, GOOGLE_ACCOUNT, META_ACCOUNT } from './numbers.js'
import { FAMILIES, ebayFamilies } from './products.js'
import { read } from './run.js'
import { rawMarkets } from './scope.js'

/** Not archived and not over: the lines a list shows when no status is asked (line-sql.ts `gone`). */
const AMAZON_LIVE = `c.status <> 'ARCHIVED' AND NOT (c.status = 'ENABLED' AND COALESCE(c."endDate" < CURRENT_DATE, false))`
const EBAY_LIVE = `c.status NOT IN ('ENDED', 'DELETED') AND NOT COALESCE(c."endDate" < CURRENT_DATE, false)`
const EBAY_ON = (x: string) => `${x}.status NOT IN ('ARCHIVED', 'DELETED', 'STALE')`

async function countsOf(channel: string, raws: string[], from: string, to: string): Promise<Partial<Record<AdsManagerLevel, number>>> {
  const one = async (sql: string, values: unknown[] = [raws]) => Number((await read<{ n: bigint }>(`SELECT COUNT(*) AS n ${sql}`, values))[0]!.n)
  if (channel === 'AMAZON') {
    const inside = `JOIN "Campaign" c ON c.id = g."campaignId" WHERE c.marketplace = ANY($1::text[]) AND ${AMAZON_LIVE}`
    const [campaigns, groups, keywords, ads, searches] = await Promise.all([
      one(`FROM "Campaign" c WHERE c.marketplace = ANY($1::text[]) AND ${AMAZON_LIVE}`),
      one(`FROM "AdGroup" g ${inside} AND g.status <> 'ARCHIVED'`),
      one(`FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" ${inside} AND NOT t."isNegative" AND t.status <> 'ARCHIVED'`),
      one(`FROM "AdProductAd" t JOIN "AdGroup" g ON g.id = t."adGroupId" ${inside} AND t.status <> 'ARCHIVED'`),
      // The heavy one: every search of the window once. It does not change between two reports.
      cached(`manager-searches:${from}:${to}:${raws.join(',')}`, 300, () => one(`FROM (SELECT DISTINCT p.query, p."campaignId", p."adGroupId", COALESCE(p."matchType", '') FROM "AmazonAdsSearchTerm" p
        WHERE p.date = ${daysSql('$2', '$3')} AND p.marketplace = ANY($1::text[]) AND EXISTS (SELECT 1 FROM "Campaign" c WHERE c."externalCampaignId" = p."campaignId" AND c.marketplace = ANY($1::text[]))) s`, [raws, from, to])),
    ])
    return { campaigns, groups, keywords, searches, ads }
  }
  if (channel === 'EBAY') {
    const inside = `JOIN "EbayCampaign" c ON c.id = x."campaignId" WHERE c.marketplace = ANY($1::text[]) AND ${EBAY_LIVE}`
    const [campaigns, groups, keywords, ads, searches] = await Promise.all([
      one(`FROM "EbayCampaign" c WHERE c.marketplace = ANY($1::text[]) AND ${EBAY_LIVE}`),
      one(`FROM "EbayAdGroup" x ${inside} AND ${EBAY_ON('x')}`), one(`FROM "EbayKeyword" x ${inside} AND ${EBAY_ON('x')}`), one(`FROM "EbayAd" x ${inside} AND ${EBAY_ON('x')}`),
      one(`FROM (SELECT p.date, MAX(p.date) OVER (PARTITION BY SPLIT_PART(p."entityId", '::', 1)) AS newest FROM "EbayAdsDailyPerformance" p
                  WHERE p."entityType" = 'SEARCH_QUERY' AND p.marketplace = ANY($1::text[]) AND p.date BETWEEN $2::date AND $3::date) s WHERE s.date = s.newest`, [raws, from, to]),
    ])
    return { campaigns, groups, keywords, searches, ads }
  }
  if (channel === 'GOOGLE') return { campaigns: await one(`FROM "GoogleAdsCampaign" c WHERE c."customerId" = ${GOOGLE_ACCOUNT} AND c.status <> 'REMOVED' AND c."removedAt" IS NULL AND (c.status = 'PAUSED' OR NOT COALESCE(c."endDate" < CURRENT_DATE, false))`, []) }
  if (channel === 'META') return { campaigns: await one(`FROM "MetaAdsCampaign" c WHERE c."adAccountId" = ${META_ACCOUNT} AND c.status NOT IN ('DELETED', 'ARCHIVED') AND c."removedAt" IS NULL AND (c.status = 'PAUSED' OR NOT COALESCE(c."stopTime" < CURRENT_TIMESTAMP, false))`, []) }
  return {}
}

async function portfoliosIn(markets: readonly string[]): Promise<Array<{ id: string; name: string; market: string | null; state: string; readAt: Date | null; campaigns: number }>> {
  const [rows, connections, campaigns] = await Promise.all([
    prisma.amazonAdsPortfolio.findMany({ select: { externalPortfolioId: true, profileId: true, name: true, state: true, lastSyncedAt: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    prisma.amazonAdsConnection.findMany({ select: { profileId: true, marketplace: true } }),
    prisma.campaign.groupBy({ by: ['portfolioId', 'marketplace'], where: { portfolioId: { not: null }, status: { not: 'ARCHIVED' } }, _count: { _all: true } }),
  ])
  const profile = new Map(connections.map((c) => [c.profileId, c.marketplace]))
  return rows.flatMap((p) => {
    const own = campaigns.filter((c) => c.portfolioId === p.externalPortfolioId)
    const market = adsMarketCode(storedPortfolioMarket(p.profileId, profile) ?? own[0]?.marketplace) || null
    return market && markets.includes(market) ? [{ id: p.externalPortfolioId, name: p.name, market, state: (p.state ?? 'unknown').toLowerCase(), readAt: p.lastSyncedAt, campaigns: own.reduce((n, c) => n + c._count._all, 0) }] : []
  })
}

export async function managerTabs(q: WindowQuery & ChoiceQuery): Promise<AdsManagerTabs> {
  const { window } = windowOf(q)
  const { places, unknown, noMarket } = await chosenPlaces(q)
  const channels = [...new Set(places.map((p) => p.channel))]
  const amazon = places.filter((p) => p.channel === 'AMAZON').map((p) => p.market!)
  const [counts, portfolios, products] = await Promise.all([
    Promise.all(channels.map(async (channel) => [channel, await countsOf(channel, places.filter((p) => p.channel === channel).flatMap((p) => rawMarkets(channel, p.market)), window.from, window.to)] as const)),
    amazon.length ? portfoliosIn(amazon) : [],
    read<{ n: bigint }>(`WITH ${FAMILIES} SELECT COUNT(*) AS n FROM "Product" p WHERE p."productType" IS DISTINCT FROM 'EBAY_LISTING_SHELL' AND p.status::text = 'ACTIVE' AND p.id IN (SELECT f.family FROM fam f)`, []),
  ])
  const byChannel: AdsManagerTabs['byChannel'] = Object.fromEntries(counts)
  if (byChannel.AMAZON) byChannel.AMAZON.portfolios = portfolios.filter((p) => p.state !== 'archived').length
  const all = (level: AdsManagerLevel) => { const own = Object.values(byChannel).flatMap((c) => (c[level] == null ? [] : [c[level]!])); return own.length ? own.reduce((a, b) => a + b, 0) : null }
  return {
    choice: { places: places.map((p) => p.id), unknown, noMarket }, window, byChannel,
    tabs: { products: Number(products[0]!.n), portfolios: all('portfolios'), campaigns: all('campaigns'), groups: all('groups'), keywords: all('keywords'), searches: all('searches'), ads: all('ads') },
  }
}

/** What the filters can offer: from Nexus' own copy, no shop is asked. */
export async function managerChoices(q: ChoiceQuery): Promise<AdsManagerChoices> {
  const { places } = await chosenPlaces(q)
  const raws = (channel: string) => places.filter((p) => p.channel === channel).flatMap((p) => rawMarkets(channel, p.market).map((raw) => [raw, p.market] as const))
  const [amazon, ebay] = [new Map(raws('AMAZON')), new Map(raws('EBAY'))]
  const [portfolios, campaigns, ebayCampaigns, products, ebayAds] = await Promise.all([
    portfoliosIn(places.filter((p) => p.channel === 'AMAZON').map((p) => p.market!)),
    prisma.campaign.findMany({ where: { marketplace: { in: [...amazon.keys()] }, status: { not: 'ARCHIVED' } }, select: { id: true, name: true, marketplace: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    prisma.ebayCampaign.findMany({ where: { marketplace: { in: [...ebay.keys()] }, status: { notIn: ['ENDED', 'DELETED'] } }, select: { id: true, name: true, marketplace: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
    read<{ id: string; name: string; sku: string; campaigns: string[] | null }>(`WITH ${FAMILIES}
      SELECT p.id, p.name, p.sku, x.campaigns FROM "Product" p
        LEFT JOIN (SELECT f.family, array_agg(DISTINCT g."campaignId") AS campaigns FROM "AdProductAd" a JOIN fam f ON f.id = a."productId" JOIN "AdGroup" g ON g.id = a."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId"
                    WHERE c.status <> 'ARCHIVED' AND a.status <> 'ARCHIVED' AND c.marketplace = ANY($1::text[]) GROUP BY 1) x ON x.family = p.id
       WHERE p.id IN (SELECT f.family FROM fam f) AND p."productType" IS DISTINCT FROM 'EBAY_LISTING_SHELL' AND (p.status::text = 'ACTIVE' OR x.campaigns IS NOT NULL) ORDER BY p.name, p.id`, [[...amazon.keys()]]),
    ebayFamilies(),
  ])
  const inEbay = new Set(ebayCampaigns.map((c) => c.id))
  const ebayOf = new Map<string, Set<string>>()
  for (const a of ebayAds) if (a.family && inEbay.has(a.campaignId)) ebayOf.set(a.family, (ebayOf.get(a.family) ?? new Set()).add(a.campaignId))
  const newest = portfolios.map((p) => p.readAt?.getTime() ?? 0).sort((a, b) => b - a)[0]
  return {
    portfolios: portfolios.map((p) => ({ ...p, readAt: p.readAt?.toISOString() ?? null })), portfoliosReadAt: newest ? new Date(newest).toISOString() : null,
    products: products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, campaigns: (p.campaigns?.length ?? 0) + (ebayOf.get(p.id)?.size ?? 0) })),
    campaigns: [...campaigns.map((c) => ({ id: c.id, name: c.name, channel: 'AMAZON', market: amazon.get(c.marketplace ?? '') ?? null })), ...ebayCampaigns.map((c) => ({ id: c.id, name: c.name, channel: 'EBAY', market: ebay.get(c.marketplace) ?? null }))],
  }
}
