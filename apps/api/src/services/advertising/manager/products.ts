/**
 * The level Products: one line for each product family over all chosen channels.
 *
 *   ads cost, orders, clicks, views   the family's part of each campaign, as on the level Ads (line-sql.ts `av`): by the parts of
 *                                     the shop's product report; in equal parts only where the shop does not say more. A
 *                                     campaign that advertises one family belongs to it whole. `made` says which it was.
 *                                     Archived campaigns count too: the money is spent, and the sum is the sum of the places.
 *   sales of the ads                  one amount for each channel, never one sum
 *   all shop sales                    Amazon: DailySalesAggregate; eBay: its orders by the market of the listing (places/ebay.ts)
 *   profit after ads                  what the sales with a known cost leave (profit.ts, Amazon) minus the ads there
 *   stock                             pieces to sell of all variations, and how long they last at the pace of the last forecast
 */
import type { AdsManagerAnswer, AdsManagerMade, AdsManagerProductLine } from '@nexus/shared/ads-manager'
import { ADS_PROFIT_MIN_KNOWN_PCT, adsPlaceId } from '@nexus/shared/ads-places'
import prisma from '../../../db.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../../product-read-cache.service.js'
import { ebayListingLinks } from '../../marketing/ebay-ad-listing-links.service.js'
import { readProductStock } from '../ads-stock-risk.service.js'
import { ebaySales } from '../places/ebay.js'
import { dateOf } from '../places/source.js'
import { hundredthsToMinor } from '../places/sums.js'
import { LineSql, reportsOf, type SqlTotal } from './line-sql.js'
import { frameOf, narrowedBy, totalsOf } from './lines.service.js'
import { readNumbers, type NumbersWindow } from './numbers.js'
import { compareValues } from './portfolios.js'
import { moneyTogether, taxPair } from '../../ads-core/left-for-ads.js'
import { profitRows, saleLimit } from './profit.js'
import type { ManagerQuery, ManagerRights } from './query.js'
import { read } from './run.js'
import { managerScope, type ManagerPlace, type ManagerScope } from './scope.js'
import { round2 } from './words.js'

/** Under this many days of stock a product is low (the page's own filter). */
export const LOW_STOCK_DAYS = 14
const PLACEHOLDER = 'EBAY_LISTING_SHELL'

/**
 * fam: every live product with its family. A product without a parent that carries the ASIN of a variation is the same Amazon
 * product under a second SKU: it belongs to that variation's family (brain/ownership.ts familiesOf).
 */
export const FAMILIES = `
  fam AS MATERIALIZED (SELECT p.id, p.sku, p."amazonAsin" AS asin, COALESCE(p."parentId", v.family, p.id) AS family FROM "Product" p
      LEFT JOIN (SELECT x."amazonAsin" AS asin, MIN(x."parentId") AS family FROM "Product" x WHERE x."amazonAsin" IS NOT NULL AND x."parentId" IS NOT NULL AND x."deletedAt" IS NULL GROUP BY 1) v
             ON p."parentId" IS NULL AND v.asin = p."amazonAsin"
    WHERE p."deletedAt" IS NULL)`
/** The family of an ad `a`: its product; else the product of its SKU; else the one family its ASIN names. */
const AD_FAMILY = 'COALESCE(f1.family, f2.family, f3.family)'
const AD_FAMILY_JOIN = `LEFT JOIN fam f1 ON f1.id = a."productId" LEFT JOIN fam f2 ON f1.id IS NULL AND f2.sku = a.sku
      LEFT JOIN (SELECT f.asin, CASE WHEN COUNT(DISTINCT f.family) = 1 THEN MIN(f.family) END AS family FROM fam f WHERE f.asin IS NOT NULL GROUP BY 1) f3 ON f1.id IS NULL AND f2.id IS NULL AND f3.asin = a.asin`

/** The family each eBay ad promotes: by its listing (main or alias), else by the product the sync found. */
export async function ebayFamilies(): Promise<Array<{ id: string; campaignId: string; family: string | null }>> {
  const ads = await prisma.ebayAd.findMany({ select: { id: true, campaignId: true, marketplace: true, listingId: true, productId: true } })
  if (!ads.length) return []
  const [linkOf, products] = await Promise.all([
    ebayListingLinks(ads), prisma.product.findMany({ where: { id: { in: [...new Set(ads.flatMap((a) => (a.productId ? [a.productId] : [])))] } }, select: { id: true, parentId: true } }),
  ])
  const root = new Map(products.map((p) => [p.id, p.parentId ?? p.id]))
  return ads.map((a) => { const link = linkOf(a.marketplace, a.listingId); return { id: a.id, campaignId: a.campaignId, family: link.linked ? link.productId : (a.productId && root.get(a.productId)) || null } })
}

/** The family each eBay item sells, by its number: main listing or alias, with an ad or without. An item that no listing names goes by the products the sync found. */
export async function ebayItemFamilies(items: readonly string[]): Promise<Map<string, string>> {
  if (!items.length) return new Map()
  const rows = await prisma.ebayListingIndex.findMany({ where: { itemId: { in: [...items] } }, select: { itemId: true, marketplace: true, productIds: true } })
  const [linkOf, products] = await Promise.all([
    ebayListingLinks(rows.map((r) => ({ marketplace: r.marketplace, listingId: r.itemId }))), prisma.product.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => r.productIds))] } }, select: { id: true, parentId: true } }),
  ])
  const root = new Map(products.map((p) => [p.id, p.parentId ?? p.id]))
  return new Map(rows.flatMap((r) => {
    const link = linkOf(r.marketplace, r.itemId), found = new Set(r.productIds.flatMap((id) => root.get(id) ?? [])), family = link.linked ? link.productId : found.size === 1 ? [...found][0]! : null
    return family ? [[r.itemId, family] as const] : []
  }))
}

/** What advertises these products (families, or one variation), as ids for the other levels. */
export async function productIds(products: string[]): Promise<{ campaigns: string[]; groups: string[]; ads: string[]; ebayCampaigns: string[] }> {
  const [amazon, ebay] = await Promise.all([
    read<{ id: string; gid: string; cid: string }>(`WITH ${FAMILIES} SELECT x.id, x.gid, x.cid FROM (
        SELECT a.id, a."adGroupId" AS gid, g."campaignId" AS cid, a."productId" AS pid, ${AD_FAMILY} AS family FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId" ${AD_FAMILY_JOIN}) x
       WHERE x.family = ANY($1::text[]) OR x.pid = ANY($1::text[])`, [products]),
    ebayFamilies(),
  ])
  const own = ebay.filter((e) => e.family && products.includes(e.family))
  return { campaigns: [...new Set(amazon.map((a) => a.cid))], groups: [...new Set(amazon.map((a) => a.gid))], ads: [...amazon.map((a) => a.id), ...own.map((e) => e.id)], ebayCampaigns: [...new Set(own.map((e) => e.campaignId))] }
}

export interface FamilyAds {
  family: string | null; ch: string; place: string; cur: string | null
  spend: number | null; sales: number | null; orders: number | null; clicks: number | null; views: number | null
  /** The part of `spend` in equal parts, and the part the shop's report gave by its share. */
  equal: number; shared: number
  campaigns: number
}

/** The ads of each family by place, for a window. `family` null: campaigns whose product Nexus does not know. */
export async function familyAds(q: Pick<ManagerQuery, 'filters'> & { fresh?: boolean }, scope: ManagerScope, w: NumbersWindow): Promise<FamilyAds[]> {
  const shops = scope.places.filter((p) => p.channel === 'AMAZON' || p.channel === 'EBAY')
  if (!shops.length) return []
  const channels = [...new Set(shops.map((p) => p.channel))]
  const { portfolio, campaign, kind, may, who, rule } = q.filters
  const [narrowed, ebay, ...numbers] = await Promise.all([
    narrowedBy({ who, rule, ranges: {} }, 'products'), channels.includes('EBAY') ? ebayFamilies() : [],
    ...reportsOf('products', channels).map(async (r) => [r, await readNumbers(r, w, { fresh: q.fresh })] as const),
  ])
  const sql = new LineSql({ level: 'ads', places: shops, allAmazon: scope.allAmazon, numbers: Object.fromEntries(numbers), from: w.from, to: w.to, onlyDays: w.only?.days, filters: { portfolio, campaign, kind, may, ranges: {} }, narrowed, sort: 'name', dir: 'asc', limit: 0, offset: 0 })
  const start = sql.adsStart()
  const known = ebay.filter((e) => e.family)
  const parts = [
    ...(channels.includes('AMAZON') ? [`SELECT c.ch, c.place, COALESCE(m.c1, c.cur) AS cur, c.mu, c.rd, c.st, m.*, ${AD_FAMILY} AS family FROM av m JOIN c_amazon c ON c.id = m.cid JOIN "AdProductAd" a ON a.id = m.id ${AD_FAMILY_JOIN}`] : []),
    ...(channels.includes('EBAY') ? [`SELECT c.ch, c.place, COALESCE(m.c1, c.cur) AS cur, c.mu, c.rd, c.st, m.*, e.family FROM av m JOIN c_ebay c ON c.id = m.cid
       LEFT JOIN unnest(${sql.p.add(known.map((e) => e.id))}::text[], ${sql.p.add(known.map((e) => e.family))}::text[]) AS e(id, family) ON e.id = m.id`] : []),
  ]
  // A campaign without an ad Nexus knows: its cost belongs to no family.
  const lost = channels.map((ch) => { const x = ch.toLowerCase(); return `SELECT NULL, c.ch, c.place, COALESCE(m.c1, c.cur), m.cost / c.mu, m.sales, m.orders, m.clicks, m.views, 0::float8, 0::float8, c.id, c.st
      FROM c_${x} c JOIN cm_${x} m ON m.ext = c.ext AND m.place = c.place WHERE NOT EXISTS (SELECT 1 FROM av WHERE av.cid = c.id)` })
  const number = (m: string) => `CASE WHEN t.known THEN COALESCE(t.${m}, 0) WHEN t.rd THEN 0::float8 END`
  return (await read<FamilyAds & { campaigns: bigint }>(`${start}, ${FAMILIES},
    t AS (${parts.join(' UNION ALL ')}),
    one AS (SELECT t.cid, COUNT(DISTINCT t.family) = 1 AND COUNT(t.family) = COUNT(*) AS sole FROM t GROUP BY 1),
    s(family, ch, place, cur, spend, sales, orders, clicks, views, equal, shared, cid, st) AS (
      SELECT t.family, t.ch, t.place, t.cur, ${number('cost')} / t.mu, ${number('sales')}, ${number('orders')}, ${number('clicks')}, ${number('views')},
             CASE WHEN t.made = 'equal_parts' AND NOT one.sole THEN t.cost / t.mu ELSE 0 END, CASE WHEN t.made = 'by_report' AND NOT one.sole THEN t.cost / t.mu ELSE 0 END, t.cid, t.st
        FROM t JOIN one ON one.cid = t.cid
      UNION ALL ${lost.join(' UNION ALL ')})
    SELECT s.family, s.ch, s.place, s.cur, SUM(s.spend)::float8 AS spend, SUM(s.sales)::float8 AS sales, SUM(s.orders)::float8 AS orders, SUM(s.clicks)::float8 AS clicks, SUM(s.views)::float8 AS views,
           COALESCE(SUM(s.equal), 0)::float8 AS equal, COALESCE(SUM(s.shared), 0)::float8 AS shared, COUNT(DISTINCT s.cid) FILTER (WHERE s.st NOT IN ('archived', 'ended')) AS campaigns
      FROM s GROUP BY 1, 2, 3, 4`, sql.p.values)).map((r) => ({ ...r, campaigns: Number(r.campaigns) }))
}

interface Sold { family: string; place: string; cur: string; cents: number }

/** All shop sales of each family by place; and the places of which any sale is known. */
async function familySales(scope: ManagerScope): Promise<Sold[]> {
  const { from, to } = scope.window
  const [amazon, ebay] = [scope.places.filter((p) => p.channel === 'AMAZON' && p.currency), scope.places.filter((p) => p.channel === 'EBAY')]
  const [a, e] = await Promise.all([
    amazon.length ? read<{ family: string; market: string; cents: number }>(`WITH ${FAMILIES}
      SELECT f.family, d.marketplace AS market, ROUND(SUM(d."grossRevenue") * 100)::float8 AS cents FROM "DailySalesAggregate" d JOIN fam f ON f.sku = d.sku
       WHERE d.channel = 'AMAZON' AND d.marketplace = ANY($1::text[]) AND d.day BETWEEN $2::date AND $3::date GROUP BY 1, 2`, [amazon.map((p) => p.market), from, to]) : [],
    ebay.length ? ebaySales(from, to) : [],
  ])
  const placeOf = new Map(amazon.map((p) => [p.market, p]))
  const chosen = new Set(ebay.map((p) => p.id))
  const roots = e.length ? new Map((await read<{ id: string; family: string }>(`WITH ${FAMILIES} SELECT f.id, f.family FROM fam f WHERE f.id = ANY($1::text[])`, [[...new Set(e.flatMap((r) => (r.product ? [r.product] : [])))]])).map((r) => [r.id, r.family])) : new Map<string, string>()
  return [
    ...a.map((r) => ({ family: r.family, place: placeOf.get(r.market)!.id, cur: placeOf.get(r.market)!.currency!, cents: hundredthsToMinor(r.cents, placeOf.get(r.market)!.currency!) })),
    ...e.flatMap((r) => {
      const [family, place] = [r.product && roots.get(r.product), r.market && adsPlaceId('EBAY', r.market)]
      return family && place && chosen.has(place) ? [{ family, place, cur: r.currency ?? 'EUR', cents: r.cents }] : []
    }),
  ]
}

export interface Family { id: string; name: string; sku: string; type: string | null; active: boolean; members: string[] }
export const families = (): Promise<Family[]> => read<Family>(`WITH ${FAMILIES}
  SELECT p.id, p.name, p.sku, p."productType" AS type, p.status::text = 'ACTIVE' AS active, m.members FROM "Product" p
    JOIN (SELECT f.family, array_agg(f.id ORDER BY f.sku) AS members FROM fam f GROUP BY 1) m ON m.family = p.id
   WHERE p."productType" IS DISTINCT FROM '${PLACEHOLDER}'`, [])

const group = <T>(rows: readonly T[], key: (t: T) => string | null) => {
  const out = new Map<string, T[]>()
  for (const r of rows) { const k = key(r); if (k != null) { const at = out.get(k); if (at) at.push(r); else out.set(k, [r]) } }
  return out
}
const add = (rows: readonly FamilyAds[], key: 'spend' | 'sales' | 'orders' | 'clicks' | 'views') => (rows.length && rows.every((r) => r[key] == null) ? null : rows.reduce((n, r) => n + (r[key] ?? 0), 0))
const pct = (a: number, b: number) => (b > 0 ? round2((a / b) * 100) : null)

/** How a cost was made, of its parts. */
export function madeOf(spend: number, shared: number, equal: number): AdsManagerMade | null {
  if (spend <= 0.5) return null
  const [byReport, byEqual] = [shared > 0.5, equal > 0.5]
  return byReport && byEqual ? 'mixed' : byEqual ? (equal > spend - 0.5 ? 'equal_parts' : 'mixed') : byReport ? 'by_report' : 'read'
}

export interface Stocked { units: number; unitsPerDay: number | null }
/** Pieces of all variations together, and the days they last together. A variation nobody knows the pace of leaves the days unknown only when none is known. */
export function stockOf(members: readonly string[], stock: ReadonlyMap<string, Stocked>): AdsManagerProductLine['stock'] {
  const own = members.flatMap((id) => { const s = stock.get(id); return s ? [s] : [] })
  if (!own.length) return null
  const units = own.reduce((n, s) => n + s.units, 0)
  const pace = own.reduce((n, s) => n + (s.unitsPerDay ?? 0), 0)
  return { units, days: units <= 0 ? 0 : pace > 0 ? Math.floor(units / pace) : null }
}

/** A family with variations sells its variations; the parent row itself holds no stock. */
export const sellable = (f: Family) => (f.members.length > 1 ? f.members.filter((id) => id !== f.id) : f.members)

export async function productAnswer(q: ManagerQuery & { fresh?: boolean }, sorted: AdsManagerAnswer['sorted'], rights: ManagerRights): Promise<AdsManagerAnswer<AdsManagerProductLine>> {
  const scope = await managerScope(q, 'products')
  const [all, ads, sold, profit] = await Promise.all([families(), familyAds(q, scope, scope.window), familySales(scope), profitRows(scope.places, dateOf(scope.window.from), dateOf(scope.window.to))])
  const familyOf = new Map(all.flatMap((f) => f.members.map((id) => [id, f.id])))
  const place = new Map(scope.places.map((p) => [p.id, p]))
  // A place where no sale at all is known says nothing about a product: its ads do not count against the sales either.
  const shopKnown = new Set(sold.map((s) => s.place))
  const [adsOf, soldOf, profitOf] = [group(ads, (r) => r.family), group(sold, (r) => r.family), group(profit, (r) => familyOf.get(r.productId) ?? null)]
  const main = biggestCurrency(ads)

  type Draft = { f: Family; line: AdsManagerProductLine; ads: FamilyAds[] }
  let drafts: Draft[] = all.flatMap((f) => {
    const [a, s, p] = [adsOf.get(f.id) ?? [], soldOf.get(f.id) ?? [], profitOf.get(f.id) ?? []]
    return f.active || a.length || s.length ? [{ f, ads: a, line: lineOf(f, a, s, p, place, shopKnown) }] : []
  })
  const { filters } = q
  const has = (d: Draft) => Object.values(d.line.campaigns).some((n) => n > 0)
  const words = filters.q?.trim().toLowerCase()
  if (words) drafts = drafts.filter(({ f }) => f.name.toLowerCase().includes(words) || f.sku.toLowerCase().includes(words))
  if (filters.product?.length) drafts = drafts.filter(({ f }) => f.members.some((id) => filters.product!.includes(id)) || filters.product!.includes(f.id))
  if (filters.type?.length) drafts = drafts.filter(({ f }) => f.type != null && filters.type!.includes(f.type))
  // A filter about campaigns (a portfolio, a kind) leaves the products these campaigns advertise.
  if (filters.portfolio?.length || filters.campaign?.length || filters.kind?.length || filters.may?.length || filters.who?.length || filters.rule) drafts = drafts.filter((d) => d.ads.length > 0)
  drafts = drafts.filter(({ line }) => Object.entries(filters.ranges).every(([key, r]) => {
    const v = rangeValue(line, key, main)
    return v != null && (r!.min == null || v >= r!.min) && (r!.max == null || v <= r!.max)
  }))
  const goals = await goalsOf(filters.goal?.length ? drafts.map((d) => d.f.id) : [])
  if (filters.goal?.length) drafts = drafts.filter((d) => goals.get(d.f.id)?.some((g) => g.goal && filters.goal!.includes(g.goal.toLowerCase())))
  // Any of them, as the values of every filter.
  const show = filters.show ?? []
  if (show.length) {
    if (show.includes('low_stock')) await withStock(drafts)
    drafts = drafts.filter((d) => (show.includes('no_ads') && !has(d)) || (show.includes('loses_money') && losesMoney(d.line)) || (show.includes('low_stock') && d.line.stock != null && (d.line.stock.units <= 0 || (d.line.stock.days ?? Infinity) < LOW_STOCK_DAYS)))
  }
  if (sorted.by === 'stock' && !show.includes('low_stock')) await withStock(drafts)

  drafts.sort((a, b) => compareValues(sortValue(a.line, sorted.by, main), sortValue(b.line, sorted.by, main), sorted.dir) || a.f.name.localeCompare(b.f.name) || a.f.id.localeCompare(b.f.id))
  const page = drafts.slice((q.page - 1) * q.size, q.page * q.size)
  const ids = page.map((d) => d.f.id)
  const [images, ownGoals] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, images: { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY } } }), goalsOf(ids),
    ...(page.some((d) => d.line.stock) ? [] : [withStock(page)]),
  ])
  const image = new Map(images.map((p) => [p.id, pickFaceImage(p.images)]))
  const total = new Map<string, SqlTotal>()
  for (const d of drafts) for (const [key, rows] of group(d.ads, (r) => `${r.ch}|${r.cur}`)) {
    const at = total.get(key) ?? { ch: rows[0]!.ch, cur: rows[0]!.cur, n: 0, spend: null, sales: null, orders: null, clicks: null, views: null, budgets: null }
    at.n++
    for (const k of ['spend', 'sales', 'orders', 'clicks', 'views'] as const) { const v = add(rows, k); if (v != null) at[k] = (at[k] ?? 0) + v }
    total.set(key, at)
  }
  return {
    ...frameOf(scope, 'products'), page: { number: q.page, size: q.size, pages: Math.max(1, Math.ceil(drafts.length / q.size)), lines: drafts.length }, sorted,
    lines: page.map(({ f, line }) => ({ ...line, imageUrl: image.get(f.id) ?? null, goals: ownGoals.get(f.id) ?? [] })),
    totals: totalsOf([...total.values()], { level: 'products', sets: [] }, rights), hidden: { lines: 0, cost: [] },
    withoutProduct: ads.filter((r) => r.family == null && (r.spend ?? 0) >= 0.5).map((r) => ({ channel: r.ch, currency: r.cur ?? '', spendCents: Math.round(r.spend!), campaigns: r.campaigns })),
  }
}

const biggestCurrency = (ads: readonly FamilyAds[]): string | null => {
  const sum = new Map<string, number>()
  for (const r of ads) if (r.cur) sum.set(r.cur, (sum.get(r.cur) ?? 0) + (r.spend ?? 0))
  return [...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}

function lineOf(f: Family, ads: FamilyAds[], sold: Sold[], profit: Awaited<ReturnType<typeof profitRows>>, places: Map<string, ManagerPlace>, shopKnown: Set<string>): AdsManagerProductLine {
  const spend = add(ads, 'spend')
  const cost = [...group(ads.filter((r) => r.spend != null), (r) => r.cur)].map(([currency, rows]) => ({ currency, spendCents: Math.round(add(rows, 'spend')!) })).sort((a, b) => b.spendCents - a.spendCents)
  const [equal, shared] = [ads.reduce((n, r) => n + r.equal, 0), ads.reduce((n, r) => n + r.shared, 0)]
  const campaigns: Record<string, number> = {}
  for (const r of ads) campaigns[r.ch] = (campaigns[r.ch] ?? 0) + r.campaigns
  const round = (n: number | null) => (n == null ? null : round2(n))
  const costIn = (rows: FamilyAds[]) => rows.reduce((n, r) => n + (r.spend ?? 0), 0)
  const shop = [...group(sold, (s) => s.cur)].map(([currency, rows]) => {
    const gross = rows.reduce((n, r) => n + r.cents, 0)
    return { currency, grossRevenueCents: Math.round(gross), tacos: pct(costIn(ads.filter((r) => r.cur === currency && shopKnown.has(r.place))), gross) }
  }).sort((a, b) => b.grossRevenueCents - a.grossRevenueCents)
  // Only Amazon's fees are known for each sale, so only there a profit can be said.
  const amazon = [...places.values()].filter((p) => p.channel === 'AMAZON' && p.currency && shopKnown.has(p.id))
  const profits = [...group(amazon, (p) => p.currency)].flatMap(([currency, own]) => {
    const inside = new Set(own.map((p) => p.id))
    const here = profit.filter((r) => inside.has(r.place)), known = here.reduce((n, r) => n + r.knownCents, 0)
    const gross = Math.max(known, sold.filter((s) => inside.has(s.place)).reduce((n, s) => n + s.cents, 0))
    const paid = costIn(ads.filter((r) => inside.has(r.place)))
    if (!gross && !paid) return []
    // Without a sale the ads are the whole loss, and that is known.
    const knownPct = gross ? pct(known, gross)! : 100
    const left = moneyTogether(here.map((r) => ({ leftCents: r.leftCents, taxCents: r.taxCents, on: r.taxOut }))), said = knownPct >= ADS_PROFIT_MIN_KNOWN_PCT, limit = saleLimit(here, gross)
    const [afterTax, overTax] = [said && known > 0 ? taxPair(left, (x) => Math.round(x - paid)) : undefined, limit?.tax]
    return [{ currency, profitAfterAdsCents: said ? Math.round(left.inForce - paid) : null, ...(afterTax ? { profitAfterAdsTax: afterTax } : {}), knownPct, losesOverPct: limit?.pct ?? null, ...(overTax ? { losesOverTax: overTax } : {}) }]
  })
  return {
    level: 'products', key: f.id, id: f.id, name: f.name, sku: f.sku, imageUrl: null, variations: f.members.length > 1 ? f.members.length - 1 : 0, campaigns, cost,
    made: { how: madeOf(spend ?? 0, shared, equal), sharedPct: spend ? Math.min(100, pct(equal, spend) ?? 0) : 0 },
    orders: ads.length ? round(add(ads, 'orders')) : null, clicks: ads.length ? Math.round(add(ads, 'clicks') ?? 0) : null, views: ads.length ? Math.round(add(ads, 'views') ?? 0) : null,
    sales: [...group(ads.filter((r) => r.sales != null), (r) => `${r.ch}|${r.cur}`)].map(([, rows]) => {
      const [salesOf, paid] = [add(rows, 'sales')!, add(rows, 'spend') ?? 0]
      return { channel: rows[0]!.ch, currency: rows[0]!.cur ?? '', salesCents: Math.round(salesOf), spendCents: Math.round(paid), acos: pct(paid, salesOf) }
    }).sort((a, b) => a.channel.localeCompare(b.channel) || a.currency.localeCompare(b.currency)),
    shop, profit: profits, stock: null, goals: [],
  }
}

const losesMoney = (l: AdsManagerProductLine): boolean => l.profit.some((p) => (p.profitAfterAdsCents ?? 0) < 0 || (p.losesOverPct != null && l.sales.some((s) => s.channel === 'AMAZON' && s.currency === p.currency && s.acos != null && s.acos > p.losesOverPct!)))

const inCurrency = <T extends { currency: string }>(rows: T[], main: string | null) => rows.find((r) => r.currency === main)
/** In the currency most is paid in: money of two currencies has no order. */
function sortValue(l: AdsManagerProductLine, by: string, main: string | null): number | string | null {
  const [cost, sale] = [inCurrency(l.cost, main)?.spendCents ?? null, l.sales.filter((s) => s.currency === main).sort((a, b) => b.salesCents - a.salesCents)[0]]
  const clicks = l.clicks || null
  return ({
    name: l.name.toLowerCase(), spend: cost, sales: sale?.salesCents ?? null, acos: sale?.acos ?? null, roas: sale?.spendCents ? sale.salesCents / sale.spendCents : null, orders: l.orders, clicks: l.clicks, views: l.views,
    cpc: cost != null && clicks ? cost / clicks : null, ctr: l.views ? (l.clicks ?? 0) / l.views : null, cvr: clicks ? (l.orders ?? 0) / clicks : null, cpa: cost != null && l.orders ? cost / l.orders : null,
    tacos: inCurrency(l.shop, main)?.tacos ?? null, profit: inCurrency(l.profit, main)?.profitAfterAdsCents ?? null, stock: l.stock?.days ?? null,
  } as Record<string, number | string | null>)[by] ?? null
}
/** A range is written in whole money and in points. */
function rangeValue(l: AdsManagerProductLine, key: string, main: string | null): number | null {
  const v = sortValue(l, key, main)
  return typeof v !== 'number' ? null : key === 'spend' || key === 'sales' || key === 'cpc' ? v / 100 : key === 'ctr' || key === 'cvr' ? v * 100 : v
}

async function withStock(drafts: Array<{ f: Family; line: AdsManagerProductLine }>): Promise<void> {
  const stock = await readProductStock(drafts.flatMap((d) => sellable(d.f)))
  for (const d of drafts) d.line.stock = stockOf(sellable(d.f), stock)
}

/** What a person wrote down for the product in the ads strategy (ads-strategy/fields.ts), by market. */
export async function goalsOf(families: string[]): Promise<Map<string, AdsManagerProductLine['goals']>> {
  const rows = families.length ? await prisma.adsStrategy.findMany({ where: { channel: 'AMAZON', level: 'PRODUCT', scopeId: { in: families } }, select: { scopeId: true, market: true, goal: true, targetKind: true, targetPct: true }, orderBy: { market: 'asc' } }) : []
  return new Map([...group(rows, (r) => r.scopeId)].map(([id, own]) => [id, own.map((r) => ({ market: r.market, goal: r.goal, targetAcosPct: r.targetKind === 'ACOS' ? r.targetPct : null }))]))
}
