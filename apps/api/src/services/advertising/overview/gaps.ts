/**
 * What is not set up yet, and money that waits behind it: listings of eBay without an ad, missing product costs, listings that belong
 * to no product, campaigns that nobody watches. And whether a rate of eBay is higher than what the sale earns. Read only: each
 * window of the page writes through the route that always took it.
 *
 *   GET /advertising/overview/gaps        how many of each, by shop
 *   GET /advertising/overview/gaps/:id    the lines of one of them
 */
import type { AdsManagerAnswer, AdsManagerCampaignLine } from '@nexus/shared/ads-manager'
import type { AdsOverviewGap, AdsOverviewGapId, AdsOverviewGapLine, AdsOverviewGapLines, AdsOverviewGaps } from '@nexus/shared/ads-overview'
import { LIMIT_COLUMNS, storedLimit } from '../../ads-core/ebay-margin.js'
import { openTax, type TaxView } from '../../ads-core/market-tax.js'
import prisma from '../../../db.js'
import { EBAY_MANAGED_STATUSES } from '../../ads-core/campaign-status.js'
import { managerLines } from '../manager/lines.service.js'
import { FAMILIES } from '../manager/products.js'
import type { ManagerRights } from '../manager/query.js'
import { read } from '../manager/run.js'
import { rawMarkets } from '../manager/scope.js'
import { ebayMarketCode } from '../places/ebay.js'
import { chosenPlaces, windowOf, type ChoiceQuery } from '../places/places.service.js'
import { hundredthsToMinor, type PlaceRow } from '../places/sums.js'

/** The most lines a window lists. The number on the page counts all. */
export const GAP_LINES = 200
const num = (v: { toString(): string } | null | undefined): number | null => (v == null ? null : Number(v.toString()))

/** Pure: a rule without campaigns of its own is for its market, or for all. */
export function watchedBy(c: { id: string; marketplace: string }, rules: ReadonlyArray<{ marketplace: string | null; scope: unknown }>): boolean {
  return rules.some((r) => { const own = ((r.scope as { campaignIds?: string[] } | null)?.campaignIds ?? []).filter(Boolean); return own.length ? own.includes(c.id) : !r.marketplace || r.marketplace === c.marketplace })
}

/** What a sale of a listing leaves for ads: the limit in force, and both numbers beside it. */
type Earns = Pick<AdsOverviewGapLine, 'earnsTax'> & { earnsPct: number | null }
const earnsOf = (row: Parameters<typeof storedLimit>[0], tax: TaxView): Earns => { const l = storedLimit(row, tax); return { earnsPct: l.pct, ...(l.tax ? { earnsTax: l.tax } : {}) } }
/**
 * Pure: one line for each product whose cost is missing. A product can have several live eBay items on purpose; its cost is one, and
 * saving it at one item gives it to all. The item with the most sizes stands for those that sell only some of them.
 */
export function onceForEachProduct(lines: readonly AdsOverviewGapLine[], productsOf: (l: AdsOverviewGapLine) => readonly string[]): AdsOverviewGapLine[] {
  const kept: Array<{ line: AdsOverviewGapLine; of: ReadonlySet<string> }> = []
  for (const l of [...lines].sort((a, b) => productsOf(b).length - productsOf(a).length || (b.sold ?? 0) - (a.sold ?? 0))) {
    const own = productsOf(l), at = own.length ? kept.find((k) => own.every((id) => k.of.has(id))) : undefined
    if (at) { at.line.sold = (at.line.sold ?? 0) + (l.sold ?? 0); at.line.spendCents = (at.line.spendCents ?? 0) + (l.spendCents ?? 0); at.line.listings! += 1 } else kept.push({ line: { ...l, listings: 1 }, of: new Set(own) })
  }
  return kept.map((k) => k.line)
}

interface EbayFacts { lines: Record<AdsOverviewGapId, AdsOverviewGapLine[]>; covered: AdsOverviewGaps['covered']; rates: NonNullable<AdsOverviewGaps['rates']> }
async function ebayFacts(places: readonly PlaceRow[]): Promise<EbayFacts | null> {
  const here = new Set(places.filter((p) => p.channel === 'EBAY').map((p) => p.market))
  if (!here.size) return null
  const { window } = windowOf({}), [tax, ads, live, eco, campaigns, rules, sold] = await Promise.all([
    openTax('EBAY'),
    prisma.ebayAd.findMany({ where: { listingId: { not: null }, status: { notIn: ['STALE'] }, campaign: { status: { in: [...EBAY_MANAGED_STATUSES] } } }, select: { listingId: true, marketplace: true, bidPercentage: true, campaign: { select: { status: true, fundingModel: true, bidPercentage: true } } } }),
    prisma.ebayListingIndex.findMany({ where: { endedAt: null }, select: { itemId: true, marketplace: true, title: true, imageUrl: true, price: true, currency: true, productIds: true } }),
    prisma.ebayListingEconomics.findMany({ select: { itemId: true, dataStatus: true, ...LIMIT_COLUMNS, productId: true } }),
    prisma.ebayCampaign.findMany({ where: { status: 'RUNNING' }, select: { id: true, externalCampaignId: true, name: true, marketplace: true } }), prisma.ebayAdsRule.findMany({ where: { enabled: true }, select: { marketplace: true, scope: true } }),
    read<{ kind: string; id: string; sold: number; cost: number; sales: number }>(`SELECT p."entityType" AS kind, p."entityId" AS id, SUM(p."soldQty")::float8 AS sold, SUM(p."adFeesCents")::float8 AS cost, SUM(p."salesCents")::float8 AS sales FROM "EbayAdsDailyPerformance" p
      WHERE p."entityType" IN ('LISTING', 'CAMPAIGN') AND p.date BETWEEN $1::date AND $2::date GROUP BY 1, 2`, [window.from, window.to]),
  ])
  const at = (market: string | null, item: string) => `${market}|${item}`, codeOf = (m: string) => ebayMarketCode(m), mine = live.filter((l) => here.has(codeOf(l.marketplace))), listing = new Map(mine.map((l) => [at(codeOf(l.marketplace), l.itemId), l])), money = new Map(eco.map((e) => [at(codeOf(e.marketplace), e.itemId), e]))
  const soldOf = new Map(sold.map((s) => [`${s.kind}|${s.id}`, s])), withAd = new Set<string>(), general = new Set<string>(), rates: Array<{ name: string; ratePct: number } & Earns> = []
  for (const a of ads) {
    const k = at(codeOf(a.marketplace), a.listingId!), l = listing.get(k); if (!l) continue
    withAd.add(k); if (a.campaign.fundingModel !== 'COST_PER_SALE') continue
    general.add(k); const rate = num(a.bidPercentage) ?? num(a.campaign.bidPercentage)
    if (rate != null && a.campaign.status === 'RUNNING') rates.push({ name: l.title ?? a.listingId!, ratePct: rate, ...earnsOf(money.get(k), tax) })
  }
  const lineOf = (k: string): AdsOverviewGapLine => {
    const l = listing.get(k)!, e = money.get(k), s = soldOf.get(`LISTING|${l.itemId}`), market = codeOf(l.marketplace)
    return { key: `ebay|${market}|${l.itemId}`, channel: 'EBAY', market, id: l.itemId, name: l.title ?? l.itemId, sku: null, imageUrl: l.imageUrl, currency: l.currency ?? 'EUR', priceCents: l.price == null ? null : Math.round(num(l.price)! * 100), ...earnsOf(e, tax), sold: s?.sold ?? 0, spendCents: s ? Math.round(s.cost) : 0, acos: s?.sales ? (s.cost / s.sales) * 100 : null, nearCents: null }
  }
  const bySold = (a: AdsOverviewGapLine, b: AdsOverviewGapLine) => (b.sold ?? 0) - (a.sold ?? 0) || (b.priceCents ?? 0) - (a.priceCents ?? 0) || a.name.localeCompare(b.name), pick = (keys: Iterable<string>) => [...keys].map(lineOf).sort(bySold)
  const over = rates.filter((r) => r.earnsPct != null && r.ratePct > r.earnsPct + 0.05).sort((a, b) => b.ratePct - b.earnsPct! - (a.ratePct - a.earnsPct!)), top = [...rates].sort((a, b) => b.ratePct - a.ratePct)[0] ?? null
  return {
    lines: {
      no_ad: pick([...listing.keys()].filter((k) => !general.has(k))), match: pick([...withAd].filter((k) => !listing.get(k)!.productIds.length)), cost: await withNear(onceForEachProduct(pick([...withAd].filter((k) => money.get(k)?.dataStatus === 'MISSING_COGS')), (l) => listing.get(l.key.slice('ebay|'.length))?.productIds ?? []).sort(bySold), new Map([...listing].map(([k, l]) => [`ebay|${k}`, l.productIds[0] ?? null]))),
      rules: campaigns.filter((c) => here.has(codeOf(c.marketplace)) && !watchedBy(c, rules)).map((c): AdsOverviewGapLine => { const s = soldOf.get(`CAMPAIGN|${c.externalCampaignId}`); return { key: `ebay|${c.id}`, channel: 'EBAY', market: codeOf(c.marketplace), id: c.id, name: c.name, sku: null, imageUrl: null, currency: 'EUR', priceCents: null, earnsPct: null, sold: s?.sold ?? 0, spendCents: s ? Math.round(s.cost) : 0, acos: s?.sales ? (s.cost / s.sales) * 100 : null, nearCents: null } }).sort((a, b) => (b.spendCents ?? 0) - (a.spendCents ?? 0)),
    },
    covered: { withAd: general.size, live: mine.length },
    rates: { over: over.length, worst: over[0] ? { ...over[0], earnsPct: over[0].earnsPct! } : null, highest: top },
  }
}

/** What the other sizes of the same product cost: a hint in the empty box, never saved by itself. */
async function withNear(lines: AdsOverviewGapLine[], productOf: ReadonlyMap<string, string | null>): Promise<AdsOverviewGapLine[]> {
  const ids = [...new Set(lines.flatMap((l) => productOf.get(l.key) ?? []))]
  if (!ids.length) return lines
  const near = new Map((await read<{ id: string; cost: number }>(`WITH ${FAMILIES} SELECT f.id, percentile_disc(0.5) WITHIN GROUP (ORDER BY o."costPrice")::float8 AS cost FROM fam f JOIN fam s ON s.family = f.family JOIN "Product" o ON o.id = s.id
     WHERE f.id = ANY($1::text[]) AND o."costPrice" > 0 GROUP BY 1`, [ids])).map((r) => [r.id, Math.round(r.cost * 100)]))
  return lines.map((l) => ({ ...l, nearCents: near.get(productOf.get(l.key) ?? '') ?? null }))
}

/** Products of Amazon with a sale or an ad in 30 days, whose profit is not known because nobody entered what they cost. */
async function amazonCosts(places: readonly PlaceRow[]): Promise<AdsOverviewGapLine[]> {
  const own = places.filter((p) => p.channel === 'AMAZON' && p.market), { window } = windowOf({})
  if (!own.length) return []
  const rows = await read<{ id: string; name: string; sku: string; price: number | null; img: string | null; ads: number; units: number; market: string }>(`
    SELECT p.id, p.name, p.sku, p."basePrice"::float8 AS price, (SELECT i.url FROM "ProductImage" i WHERE i."productId" IN (p.id, p."parentId") ORDER BY (i.type = 'MAIN') DESC, i."sortOrder" LIMIT 1) AS img, x.ads, x.units, x.market
      FROM (SELECT d."productId", SUM(d."advertisingSpendCents")::float8 AS ads, SUM(d."unitsSold")::float8 AS units, MIN(d.marketplace) AS market FROM "ProductProfitDaily" d
             WHERE d.marketplace = ANY($1::text[]) AND d.date BETWEEN $2::date AND $3::date AND d."trueProfitCents" IS NULL GROUP BY 1) x
      JOIN "Product" p ON p.id = x."productId" WHERE p."deletedAt" IS NULL AND COALESCE(p."costPrice", 0) <= 0 ORDER BY x.ads DESC, x.units DESC, p.name`, [own.map((p) => p.market), window.from, window.to])
  const currency = new Map(own.map((p) => [p.market!, p.currency ?? 'EUR']))
  return withNear(rows.map((r) => ({ key: `amazon|${r.id}`, channel: 'AMAZON' as const, market: null, id: r.id, name: r.name, sku: r.sku, imageUrl: r.img, currency: currency.get(r.market) ?? 'EUR', priceCents: r.price == null ? null : Math.round(r.price * 100), earnsPct: null, sold: r.units, spendCents: hundredthsToMinor(r.ads, currency.get(r.market) ?? 'EUR'), acos: null, nearCents: null })), new Map(rows.map((r) => [`amazon|${r.id}`, r.id])))
}

/** Campaigns of Amazon that are on, and whose bids nobody sets: the filter "Nobody" of the Ad Manager. Nexus changes only Sponsored Products. */
async function amazonAlone(places: readonly PlaceRow[], rights: ManagerRights): Promise<{ n: number; lines: AdsOverviewGapLine[] }> {
  const own = places.filter((p) => p.channel === 'AMAZON' && p.hasAds)
  if (!own.length) return { n: 0, lines: [] }
  const a = await managerLines({ at: own.map((p) => p.id), level: 'campaigns', page: 1, size: 200, ...(rights.adSpend ? { sort: 'spend' as const, dir: 'desc' as const } : {}), sets: [], filters: { status: ['on'], who: ['nobody'], kind: ['sp_auto', 'sp_manual'], ranges: {} } }, rights) as AdsManagerAnswer<AdsManagerCampaignLine>
  return { n: a.page.lines, lines: a.lines.map((l) => ({ key: `amazon|${l.id}`, channel: 'AMAZON', market: l.market, id: l.id, name: l.name, sku: null, imageUrl: null, currency: l.currency, priceCents: null, earnsPct: null, sold: l.numbers.orders, spendCents: l.numbers.spendCents, acos: l.numbers.acos, nearCents: null })) }
}

const STATES: ReadonlyArray<{ channel: string; table: string; on: string; paused: string }> = [{ channel: 'AMAZON', table: 'Campaign', on: 'ENABLED', paused: 'PAUSED' }, { channel: 'EBAY', table: 'EbayCampaign', on: 'RUNNING', paused: 'PAUSED' }]
/** How many campaigns are on and how many are paused. */
async function campaignStates(places: readonly PlaceRow[]): Promise<AdsOverviewGaps['campaigns']> {
  const rows = await Promise.all(STATES.map(async ({ channel, table, on, paused }) => {
    const raws = places.filter((p) => p.channel === channel).flatMap((p) => rawMarkets(channel, p.market)); if (!raws.length) return []
    const [n] = await read<{ on: number; paused: number }>(`SELECT COUNT(*) FILTER (WHERE status::text = '${on}')::int AS on, COUNT(*) FILTER (WHERE status::text = '${paused}')::int AS paused FROM "${table}" WHERE marketplace = ANY($1::text[])`, [raws])
    return [{ channel, on: n?.on ?? 0, paused: n?.paused ?? 0 }]
  }))
  return rows.flat()
}

export async function overviewGaps(q: ChoiceQuery, rights: ManagerRights): Promise<AdsOverviewGaps> {
  const { places } = await chosenPlaces(q), [ebay, costs, alone, campaigns] = await Promise.all([ebayFacts(places), amazonCosts(places), amazonAlone(places, rights), campaignStates(places)])
  const gap = (id: AdsOverviewGapId, amazon: number, lines: readonly AdsOverviewGapLine[]): AdsOverviewGap => ({ id, amazon, ebay: ebay?.lines[id].length ?? 0, names: lines.slice(0, 3).map((l) => l.name) })
  return {
    gaps: [gap('no_ad', 0, ebay?.lines.no_ad ?? []), gap('cost', costs.length, [...(ebay?.lines.cost ?? []), ...costs]), gap('match', 0, ebay?.lines.match ?? []), gap('rules', alone.n, [...alone.lines, ...(ebay?.lines.rules ?? [])])],
    campaigns, covered: ebay?.covered ?? null, rates: ebay?.rates ?? null,
  }
}
export async function overviewGapLines(q: ChoiceQuery & { id: AdsOverviewGapId }, rights: ManagerRights): Promise<AdsOverviewGapLines> {
  const { places } = await chosenPlaces(q), [ebay, amazon] = await Promise.all([ebayFacts(places), q.id === 'cost' ? amazonCosts(places).then((lines) => ({ n: lines.length, lines })) : q.id === 'rules' ? amazonAlone(places, rights) : { n: 0, lines: [] }])
  const own = ebay?.lines[q.id] ?? []
  return { id: q.id, total: own.length + amazon.n, lines: [...own, ...amazon.lines].slice(0, GAP_LINES) }
}
