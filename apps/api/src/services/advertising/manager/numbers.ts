/**
 * The numbers of a window, one row for each thing a shop's report names: campaign, ad, keyword, listing. Every list takes
 * its numbers from here (line-sql.ts puts them on the lines).
 *
 * This is the heavy half of a list: 5,000 campaigns with 90 days are 450,000 rows. It does not depend on the market, the
 * filters, the order or the page, so it is kept for five minutes (ads-cache.ts, as every ads read of a window), and the
 * reports of one list are read side by side. What a person or an engine can change (names, budgets, bids, who holds what)
 * is never kept: the lines read it each time.
 *
 * The days are asked as a list, not as "from … to": PostgreSQL then goes through the index (workspaceId, entityType, date)
 * day by day. With a from and a to in plain sight it counts the row policies once for every row, calls the read very costly
 * and compiles it first (JIT), which took longer than reading.
 */
import { createHash } from 'node:crypto'
import prisma from '../../../db.js'
import { cached } from '../ads-cache.js'
import { AMS_DAILY_MARKER } from '../../ads-core/ams-daily.js'
import { PARTS_JOIN, partOfSql, partSql } from '../../marketing/ebay-ads-report-parts.js'
import type { ManagerPlace } from './scope.js'

export const BASE = ['cost', 'sales', 'orders', 'clicks', 'views'] as const
/** Pieces, same-product and book numbers · numbers of new buyers. Read only when a person asks for them. */
export const ORDERS = ['units', 'ss', 'su', 'so', 'kp', 'km'] as const
export const FRESH = ['no', 'ns', 'nu'] as const
export type Measure = (typeof BASE)[number] | (typeof ORDERS)[number] | (typeof FRESH)[number]
export const WIDE: readonly Measure[] = [...BASE, ...ORDERS, ...FRESH]

export type Report = 'amazon_campaign' | 'amazon_ad' | 'amazon_target' | 'ebay_campaign' | 'ebay_listing' | 'ebay_keyword' | 'google_campaign' | 'meta_campaign'

/** Column by column: `k` the id in the report (Nexus' own id for ads and keywords), `x` its market, or `campaign|ad group` of a listing (eBay's own ids, empty where the row names none). */
export type Numbers = { k: string[]; x: string[]; c1: string[]; c2: string[] } & Partial<Record<Measure, Array<number | null>>>
export const NO_NUMBERS: Numbers = { k: [], x: [], c1: [], c2: [] }

/** `only`: of each place only these days (both sides of a comparison were read). */
export interface NumbersWindow { from: string; to: string; only?: { places: ManagerPlace[]; days: ReadonlyMap<string, readonly string[]> }; within?: Within }

/** Only these campaigns, or the campaigns of these portfolios: the page of one of them reads its own rows, not everybody's. */
export interface Within { campaigns?: readonly string[]; portfolios?: readonly string[] }
/** Few named ones are worth a read of their own; with many, the kept numbers of all are quicker. */
export function withinOf(f: { campaign?: string[]; portfolio?: string[] }): Within | undefined {
  if (f.campaign?.length && f.campaign.length <= 20) return { campaigns: [...f.campaign].sort() }
  if (f.portfolio?.length && f.portfolio.length <= 5 && !f.portfolio.includes('none')) return { portfolios: [...f.portfolio].sort() }
  return undefined
}

const sum = (column: string) => `SUM(${column})::float8`
/** A column the shop leaves empty when it does not count it: no value is not zero. */
const told = (column: string) => `CASE WHEN COUNT(${column}) > 0 THEN SUM(${column})::float8 END`
const none = 'NULL::float8'

/** Amazon's daily table. Sales count 7 days after a click, for every ad product (ads-core/ad-sales.ts). */
export const AMAZON: Record<Measure, string> = {
  cost: sum('p."costMicros"::float8'), sales: sum('p."sales7dCents"'), orders: sum('p."orders7d"'), clicks: sum('p.clicks'), views: sum('p.impressions'),
  units: told('p."units7d"'), ss: told('p."salesSameSku7dCents"'), su: told('p."unitsSameSku7d"'), so: told('p."ordersSameSku7d"'), kp: told('p."kenpRead14d"'), km: told('p."kenpRoyaltiesCents14d"'),
  no: told('p."ntbOrders14d"'), ns: told('p."ntbSalesCents14d"'), nu: told('p."ntbUnits14d"'),
}
/** Display's own report below the campaign: a purchase counts 14 days after a click or a view. */
const DISPLAY: Record<Measure, string> = {
  cost: sum('p."costMicros"::float8'), sales: sum('p."sales14dCents"'), orders: sum('p."orders14d"'), clicks: sum('p.clicks'), views: sum('p.impressions'),
  units: told('p."units14d"'), ss: none, su: none, so: none, kp: none, km: none, no: told('p."ntbOrders14d"'), ns: told('p."ntbSalesCents14d"'), nu: told('p."ntbUnits14d"'),
}
const EMPTY = { units: none, ss: none, su: none, so: none, kp: none, km: none, no: none, ns: none, nu: none }
/** eBay's orders are pieces sold. */
const EBAY: Record<Measure, string> = { ...EMPTY, cost: sum('p."adFeesCents"::float8 * 10000'), sales: sum('p."salesCents"'), orders: sum('p."soldQty"'), clicks: sum('p.clicks'), views: sum('p.impressions'), units: sum('p."soldQty"') }
/** Sales in micros: the line turns them into the smallest unit. */
const GOOGLE: Record<Measure, string> = { ...EMPTY, cost: sum('p."costMicros"::float8'), sales: sum('p."conversionsValueMicros"::float8'), orders: sum('p.conversions'), clicks: sum('p.clicks'), views: sum('p.impressions') }
const META: Record<Measure, string> = { ...EMPTY, cost: sum('p."spendMicros"::float8'), sales: sum('p."purchaseValueMicros"::float8'), orders: sum('p.purchases'), clicks: sum('p.clicks'), views: sum('p.impressions') }

/** The account the business chose (places/external.ts). */
export const GOOGLE_ACCOUNT = `(SELECT a."externalId" FROM "GoogleAccountLink" a WHERE a.product::text = 'ADS' LIMIT 1)`
export const META_ACCOUNT = `(SELECT a."externalId" FROM "MetaAccountLink" a WHERE a.product::text = 'AD_ACCOUNT' LIMIT 1)`

interface Source { channel: string; table: string; key: string; x: string; currency: string; measures: Record<Measure, string>; where: string; join?: string; rowsOf?: (pick: string) => string }
const notTheStream = ` AND p."reportRunId" IS DISTINCT FROM '${AMS_DAILY_MARKER}'` // its copy of the same days (ads-core/ams-daily.ts)
/** The keys of the rows that belong to some campaigns (`pick` names them by the alias `c`). */
const OF_AMAZON: Record<string, (pick: string) => string> = {
  CAMPAIGN: (pick) => `SELECT c."externalCampaignId" FROM "Campaign" c WHERE ${pick}`,
  PRODUCT_AD: (pick) => `SELECT a.id FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" WHERE ${pick}`,
  AD_TARGET: (pick) => `SELECT t.id FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" JOIN "Campaign" c ON c.id = g."campaignId" WHERE ${pick}`,
}
const OF_EBAY: Record<string, (pick: string) => string> = {
  CAMPAIGN: (pick) => `SELECT c."externalCampaignId" FROM "EbayCampaign" c WHERE ${pick}`,
  LISTING: (pick) => `SELECT a."listingId" FROM "EbayAd" a JOIN "EbayCampaign" c ON c.id = a."campaignId" WHERE a."listingId" IS NOT NULL AND ${pick}`,
  KEYWORD: (pick) => `SELECT k."externalKeywordId" FROM "EbayKeyword" k JOIN "EbayCampaign" c ON c.id = k."campaignId" WHERE ${pick}`,
}
const amazon = (entity: string, key: string, where = ''): Source => ({ rowsOf: OF_AMAZON[entity], channel: 'AMAZON', table: 'AmazonAdsDailyPerformance', key, x: 'MIN(p.marketplace)', currency: '"currencyCode"', measures: AMAZON, where: `p."entityType" = '${entity}'${notTheStream}${where}` })
const display = (entity: string): Source => ({ ...amazon(entity, '"localEntityId"'), table: 'AmazonAdsSdDailyPerformance', measures: DISPLAY, where: `p."entityType" = '${entity}' AND p."localEntityId" IS NOT NULL` })
const ebay = (entity: string, x = 'MIN(p.marketplace)'): Source => ({ rowsOf: OF_EBAY[entity], channel: 'EBAY', table: 'EbayAdsDailyPerformance', key: '"entityId"', x, currency: 'currency', measures: EBAY, where: `p."entityType" = '${entity}'` })
const SOURCES: Record<Report, Source[]> = {
  amazon_campaign: [amazon('CAMPAIGN', '"entityId"')],
  amazon_ad: [amazon('PRODUCT_AD', '"localEntityId"', ' AND p."localEntityId" IS NOT NULL'), display('PRODUCT_AD')],
  amazon_target: [amazon('AD_TARGET', '"localEntityId"', ' AND p."localEntityId" IS NOT NULL'), display('AD_TARGET')],
  ebay_campaign: [ebay('CAMPAIGN')],
  // The same listing can stand in two campaigns, or in two ad groups of one: its row has the part of each.
  ebay_listing: [{
    ...ebay('LISTING', `COALESCE(${partOfSql('campaign_id')}, '') || '|' || COALESCE(${partOfSql('ad_group_id')}, '')`), join: PARTS_JOIN,
    measures: { ...EBAY, cost: sum(`${partSql('adFeesCents')} * 10000`), sales: sum(partSql('salesCents')), orders: sum(partSql('soldQty')), clicks: sum(partSql('clicks')), views: sum(partSql('impressions')), units: sum(partSql('soldQty')) },
  }],
  ebay_keyword: [ebay('KEYWORD')],
  google_campaign: [{ channel: 'GOOGLE', table: 'GoogleAdsDailyMetric', key: '"campaignId"', x: `''`, currency: '"currencyCode"', measures: GOOGLE, where: `p."entityType" = 'CAMPAIGN' AND p."customerId" = ${GOOGLE_ACCOUNT}` }],
  meta_campaign: [{ channel: 'META', table: 'MetaAdsDailyMetric', key: '"campaignId"', x: `''`, currency: '"currencyCode"', measures: META, where: `p."entityType" = 'CAMPAIGN' AND p."adAccountId" = ${META_ACCOUNT}` }],
}

export const daysSql = (from: string, to: string) => `ANY(ARRAY(SELECT x::date FROM generate_series(${from}::date, ${to}::date, '1 day') x))`

/** The days of each place as raw market and day, for a comparison. */
function pairsOf(only: NonNullable<NumbersWindow['only']>, channel: string): { raws: string[]; days: string[] } {
  const pairs = only.places.filter((p) => p.channel === channel).flatMap((p) => (only.days.get(p.id) ?? []).flatMap((day) => p.raws.map((raw) => ({ raw, day }))))
  return { raws: pairs.map((x) => x.raw), days: pairs.map((x) => x.day) }
}

export function numbersSql(report: Report, w: NumbersWindow, measures: readonly Measure[]): { text: string; values: unknown[] } {
  const values: unknown[] = [w.from, w.to]
  const pairs = w.only && pairsOf(w.only, SOURCES[report][0]!.channel)
  if (pairs) values.push(pairs.raws, pairs.days)
  if (w.within) values.push(w.within.campaigns ?? w.within.portfolios)
  // As a list that is worked out first: PostgreSQL then goes through the index of the key, not through every row of the days.
  const near = (s: Source) => {
    if (!w.within || !s.rowsOf) return ''
    const asked = `$${values.length}::text[]`
    const pick = w.within.campaigns ? `c.id = ANY(${asked})` : s.channel === 'EBAY' ? `${asked} IS NULL` : `c."portfolioId" = ANY(${asked})`
    return ` AND p.${s.key} = ANY(ARRAY(${s.rowsOf(pick)}))`
  }
  const parts = SOURCES[report].map((s) => {
    const market = s.channel === 'GOOGLE' || s.channel === 'META' ? `''` : 'p.marketplace'
    return `SELECT p.${s.key} AS k, ${s.x} AS x, MIN(p.${s.currency}) AS c1, MAX(p.${s.currency}) AS c2, ${measures.map((m) => `${s.measures[m]} AS ${m}`).join(', ')}
              FROM "${s.table}" p${s.join ?? ''} WHERE ${s.where} AND p.date = ${daysSql('$1', '$2')}${pairs ? ` AND (${market}, p.date) IN (SELECT * FROM unnest($3::text[], $4::date[]))` : ''}${near(s)}
             GROUP BY p.${s.key}${s.x.startsWith('COALESCE') ? `, ${s.x}` : ''}`
  })
  const columns = ['k', 'x', 'c1', 'c2', ...measures]
  return { text: `SELECT json_build_object(${columns.map((c) => `'${c}', COALESCE(json_agg(${c}), '[]'::json)`).join(', ')}) AS numbers FROM (${parts.join(' UNION ALL ')}) u`, values }
}

/** `fresh`: read now, not from the last five minutes (a person pressed "Read again"). */
export async function readNumbers(report: Report, w: NumbersWindow, opts: { wide?: boolean; fresh?: boolean } = {}): Promise<Numbers> {
  const measures = opts.wide ? WIDE : BASE
  const { text, values } = numbersSql(report, w, measures)
  const days = w.only || w.within ? `:${createHash('sha1').update(JSON.stringify([values, !!w.within?.portfolios])).digest('hex')}` : ''
  return cached(`manager-numbers:${report}:${opts.wide ? 'wide' : 'base'}:${w.from}:${w.to}${days}`, 300, async () =>
    (await prisma.$queryRawUnsafe<Array<{ numbers: Numbers }>>(text, ...values))[0]!.numbers, { refresh: opts.fresh })
}
