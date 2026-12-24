/**
 * GET /advertising/one/campaign/:id, /group/:id, /portfolio/:id — what stands above the lists of one page: the line as the Ad
 * Manager has it, its days, how many of each stand in it. And …/about: what its products say, read after the page stands.
 */
import { ADS_MANAGER_STATUSES, type AdsManagerCampaignLine, type AdsManagerGroupLine, type AdsManagerPortfolioLine } from '@nexus/shared/ads-manager'
import type { AdsOneAbout, AdsOneCampaign, AdsOneCounts, AdsOneEbay, AdsOneGroup, AdsOneListingRule, AdsOnePortfolio, AdsOneProducts } from '@nexus/shared/ads-one'
import prisma from '../../../db.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../../product-read-cache.service.js'
import { lastCompleteDay } from '../../ads-core/date-range.js'
import { managerLines } from '../manager/lines.service.js'
import { daysSql, readNumbers } from '../manager/numbers.js'
import { capWindow } from '../manager/portfolios.js'
import { productIds } from '../manager/products.js'
import type { ManagerQuery, ManagerRights } from '../manager/query.js'
import { read } from '../manager/run.js'
import { managerScope } from '../manager/scope.js'
import { losesOver } from '../manager/profit.js'
import { round2 } from '../manager/words.js'
import { dateOf } from '../places/source.js'
import { windowOf, type WindowQuery } from '../places/places.service.js'
import { summaryOf } from './days.js'
import { campaignAt, groupAt, portfolioAt, type OneAt } from './where.js'

export interface OneQuery extends WindowQuery { fresh?: boolean }

/** Every state: the page of an archived campaign shows it too. */
const ANY = [...ADS_MANAGER_STATUSES]
const ask = (q: OneQuery, place: string, level: ManagerQuery['level'], filters: Partial<ManagerQuery['filters']>, more: Partial<ManagerQuery> = {}): ManagerQuery & { fresh?: boolean } =>
  ({ from: q.from, to: q.to, fresh: q.fresh, at: [place], level, page: 1, size: 25, sets: [], filters: { status: ANY, ranges: {}, ...filters }, ...more })

const campaignLine = async (q: OneQuery, at: OneAt, rights: ManagerRights): Promise<AdsManagerCampaignLine | null> =>
  ((await managerLines(ask(q, at.place, 'campaigns', { campaign: [at.campaignId] }, { sets: ['settings', 'delivery', 'auto'] }), rights)).lines[0] as AdsManagerCampaignLine | undefined) ?? null

async function countsOf(at: OneAt, q: OneQuery): Promise<AdsOneCounts> {
  const { window } = windowOf(q), g = at.groupId ?? null
  if (at.channel === 'AMAZON') {
    const ext = g ? (await prisma.adGroup.findUnique({ where: { id: g }, select: { externalAdGroupId: true } }))?.externalAdGroupId ?? '-' : null
    const [n] = await read<Record<string, bigint>>(`SELECT
        (SELECT COUNT(*) FROM "AdGroup" g WHERE g."campaignId" = $1 AND g.status <> 'ARCHIVED') AS groups,
        (SELECT COUNT(*) FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE g."campaignId" = $1 AND ($2::text IS NULL OR g.id = $2) AND NOT t."isNegative" AND t.status <> 'ARCHIVED') AS keywords,
        (SELECT COUNT(*) FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE g."campaignId" = $1 AND ($2::text IS NULL OR (g.id = $2 AND t."negativeLevel" IS DISTINCT FROM 'CAMPAIGN')) AND t."isNegative" AND t.status <> 'ARCHIVED') AS blocked,
        (SELECT COUNT(*) FROM "AdProductAd" a JOIN "AdGroup" g ON g.id = a."adGroupId" WHERE g."campaignId" = $1 AND ($2::text IS NULL OR g.id = $2) AND a.status <> 'ARCHIVED') AS products,
        (SELECT COUNT(*) FROM (SELECT DISTINCT p.query, p."adGroupId", COALESCE(p."matchType", '') FROM "AmazonAdsSearchTerm" p WHERE p."campaignId" = $3 AND ($4::text IS NULL OR p."adGroupId" = $4) AND p.date = ${daysSql('$5', '$6')}) s) AS searches`,
    [at.campaignId, g, at.shopId ?? '-', ext, window.from, window.to])
    return { keywords: Number(n!.keywords), searches: Number(n!.searches), blocked: Number(n!.blocked), products: Number(n!.products), groups: g ? null : Number(n!.groups) }
  }
  const on = (x: string) => `${x}.status NOT IN ('ARCHIVED', 'DELETED', 'STALE')`
  const [n] = await read<Record<string, bigint>>(`SELECT
      (SELECT COUNT(*) FROM "EbayAdGroup" x WHERE x."campaignId" = $1 AND ${on('x')}) AS groups,
      (SELECT COUNT(*) FROM "EbayKeyword" x WHERE x."campaignId" = $1 AND ($2::text IS NULL OR x."adGroupId" = $2) AND ${on('x')}) AS keywords,
      (SELECT COUNT(*) FROM "EbayNegativeKeyword" x WHERE x."campaignId" = $1 AND ($2::text IS NULL OR x."adGroupId" = $2) AND x.status <> 'ARCHIVED') AS blocked,
      (SELECT COUNT(*) FROM "EbayAd" x WHERE x."campaignId" = $1 AND ($2::text IS NULL OR x."adGroupId" = $2) AND ${on('x')}) AS products,
      (SELECT COUNT(*) FROM (SELECT p.date, MAX(p.date) OVER () AS newest FROM "EbayAdsDailyPerformance" p WHERE p."entityType" = 'SEARCH_QUERY' AND SPLIT_PART(p."entityId", '::', 1) = $3 AND p.date BETWEEN $4::date AND $5::date) s WHERE s.date = s.newest) AS searches`,
  [at.campaignId, g, at.shopId ?? '-', window.from, window.to])
  return { keywords: Number(n!.keywords), searches: g ? null : Number(n!.searches), blocked: Number(n!.blocked), products: Number(n!.products), groups: g ? null : Number(n!.groups) }
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : [])
const num = (v: unknown): number | null => { const n = typeof v === 'object' && v ? Number((v as { value?: unknown }).value) : Number(v); return v == null || !Number.isFinite(n) ? null : n }

async function ebayFacts(id: string): Promise<AdsOneEbay> {
  const [c, rates] = await Promise.all([
    prisma.ebayCampaign.findUniqueOrThrow({ where: { id }, select: { budgetUpdatesToday: true, budgetUpdatesDay: true, dynamicAdRatePrefs: true, campaignCriterion: true, isRulesBased: true, nexusManaged: true, adRateStrategy: true } }),
    prisma.ebayAd.aggregate({ where: { campaignId: id, bidPercentage: { not: null }, status: { notIn: ['ARCHIVED', 'DELETED', 'STALE'] } }, _min: { bidPercentage: true }, _max: { bidPercentage: true } }),
  ])
  const prefs = (Array.isArray(c.dynamicAdRatePrefs) ? c.dynamicAdRatePrefs[0] : c.dynamicAdRatePrefs) as { adRateCapPercent?: unknown } | null
  const rule = (c.campaignCriterion ?? {}) as { selectionRules?: Array<Record<string, unknown>>; autoSelectFutureInventory?: unknown }
  const today = new Date().toISOString().slice(0, 10)
  return {
    budgetChangesToday: c.budgetUpdatesDay?.toISOString().slice(0, 10) === today ? c.budgetUpdatesToday : 0,
    rateCapPct: c.adRateStrategy === 'DYNAMIC' ? num(prefs?.adRateCapPercent) : null,
    rates: rates._min.bidPercentage != null ? { min: Number(rates._min.bidPercentage), max: Number(rates._max.bidPercentage) } : null,
    maxClickCents: null, madeInNexus: c.nexusManaged,
    picksBy: !c.isRulesBased ? null : (rule.selectionRules ?? []).map((r): AdsOneListingRule => ({ brands: texts(r.brands), categories: texts(r.categoryIds), conditions: texts(r.listingConditionIds), minPrice: num(r.minPrice), maxPrice: num(r.maxPrice) })),
    picksNew: String(rule.autoSelectFutureInventory) === 'true',
  }
}

const byCampaign = (at: OneAt) => ({ channel: at.channel, entity: 'CAMPAIGN' as const, keys: at.shopId ? [at.shopId] : [] })

export async function oneCampaign(id: string, q: OneQuery, rights: ManagerRights): Promise<AdsOneCampaign | null> {
  const at = await campaignAt(id)
  if (!at) return null
  const [line, summary, counts, ebay] = await Promise.all([campaignLine(q, at, rights), summaryOf(at.place, byCampaign(at), q), countsOf(at, q), at.channel === 'EBAY' ? ebayFacts(at.campaignId) : null])
  return line && summary ? { of: 'campaign', line, summary, counts, ebay, readAt: at.readAt?.toISOString() ?? null } : null
}

/** The rows of the report below the campaign that belong to one ad group; the campaign's own rows when it is the only one. */
async function groupDays(at: OneAt) {
  const alone = at.channel === 'AMAZON' ? await prisma.adGroup.count({ where: { campaignId: at.campaignId } }) : await prisma.ebayAdGroup.count({ where: { campaignId: at.campaignId } })
  if (alone === 1) return byCampaign(at)
  if (at.channel === 'EBAY') return { channel: at.channel, entity: 'KEYWORD' as const, keys: (await prisma.ebayKeyword.findMany({ where: { adGroupId: at.groupId }, select: { externalKeywordId: true } })).map((k) => k.externalKeywordId) }
  return { channel: at.channel, entity: 'PRODUCT_AD' as const, keys: (await prisma.adProductAd.findMany({ where: { adGroupId: at.groupId }, select: { id: true } })).map((a) => a.id) }
}

export async function oneGroup(id: string, q: OneQuery, rights: ManagerRights): Promise<AdsOneGroup | null> {
  const at = await groupAt(id)
  if (!at) return null
  const [campaign, groups, counts, days, own] = await Promise.all([
    campaignLine(q, at, rights), managerLines(ask(q, at.place, 'groups', { campaign: [at.campaignId], group: [at.groupId!] }), rights), countsOf(at, q), groupDays(at),
    at.channel === 'AMAZON' ? prisma.adGroup.findUnique({ where: { id: at.groupId }, select: { defaultBidCents: true } }) : null,
  ])
  const [summary, onStartBid] = await Promise.all([
    summaryOf(at.place, days, q), own ? prisma.adTarget.count({ where: { adGroupId: at.groupId, isNegative: false, status: { not: 'ARCHIVED' }, bidCents: own.defaultBidCents } }) : null,
  ])
  const line = groups.lines[0] as AdsManagerGroupLine | undefined
  return line && campaign && summary ? { of: 'group', line, campaign, summary, counts, onStartBid, readAt: at.readAt?.toISOString() ?? null } : null
}

export async function onePortfolio(id: string, q: OneQuery, rights: ManagerRights): Promise<AdsOnePortfolio | null> {
  const at = await portfolioAt(id)
  if (!at) return null
  const [stored, campaigns, products] = await Promise.all([
    prisma.amazonAdsPortfolio.findFirst({ where: { externalPortfolioId: id }, orderBy: { updatedAt: 'desc' }, select: { budgetAmount: true, budgetPolicy: true, startDate: true, endDate: true } }),
    prisma.campaign.findMany({ where: { portfolioId: id }, select: { externalCampaignId: true, status: true } }),
    prisma.adProductAd.findMany({ where: { status: { not: 'ARCHIVED' }, adGroup: { campaign: { portfolioId: id, status: { not: 'ARCHIVED' } } } }, distinct: ['productId', 'asin'], select: { productId: true, asin: true } }),
  ])
  // Archived campaigns stand in no list and no sum of the portfolio.
  const keys = campaigns.filter((c) => c.status !== 'ARCHIVED').flatMap((c) => (c.externalCampaignId ? [c.externalCampaignId] : []))
  const cap = stored?.budgetAmount == null ? null : capWindow(stored, lastCompleteDay())
  const [answer, summary, spent] = await Promise.all([
    managerLines(ask(q, at.place, 'portfolios', { portfolio: [id], status: undefined, show: undefined }), rights).then(async (a) => (a.lines.length ? a : managerLines(ask(q, at.place, 'portfolios', { portfolio: [id], status: ['on', 'paused', 'archived'] }), rights))),
    summaryOf(at.place, { channel: 'AMAZON', entity: 'CAMPAIGN', keys }, q),
    // All campaigns count for the cap, also an archived one that spent this month.
    cap && cap.from <= cap.to ? summaryOf(at.place, { channel: 'AMAZON', entity: 'CAMPAIGN', keys: campaigns.flatMap((c) => (c.externalCampaignId ? [c.externalCampaignId] : [])) }, cap) : null,
  ])
  const line = answer.lines[0] as AdsManagerPortfolioLine | undefined
  if (!line || !summary) return null
  const monthly = line.cap?.policy === 'month', day = Number(lastCompleteDay().slice(8, 10)), month = lastCompleteDay().slice(0, 7)
  const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1
  const of = monthly ? new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate() : line.cap?.from && line.cap.to ? days(line.cap.from, line.cap.to) : null
  return {
    of: 'portfolio', line, summary, products: new Set(products.map((p) => p.productId ?? p.asin)).size, readAt: at.readAt?.toISOString() ?? null,
    spentOfCap: spent && cap && of ? { spendCents: spent.total.numbers.cost[0]?.spendCents ?? 0, day: monthly ? day : days(cap.from, cap.to), of } : null,
  }
}

/** The product most ads are for, its other campaigns, and over which ACoS its products lose money. */
export async function oneAbout(of: 'campaign' | 'portfolio', id: string, q: OneQuery, rights: ManagerRights): Promise<AdsOneAbout | null> {
  const at = of === 'campaign' ? await campaignAt(id) : await portfolioAt(id).then((p) => p && { channel: 'AMAZON' as const, place: p.place, campaignId: '', shopId: null })
  if (!at) return null
  const inside = of === 'campaign' ? { campaignId: at.campaignId } : { campaign: { portfolioId: id, status: { not: 'ARCHIVED' as const } } }
  const ads = at.channel === 'AMAZON'
    ? await prisma.adProductAd.findMany({ where: { adGroup: inside }, select: { productId: true, product: { select: { parentId: true } } } })
    : await prisma.ebayAd.findMany({ where: { campaignId: at.campaignId }, select: { productId: true } }).then(async (list) => {
      const parents = new Map((await prisma.product.findMany({ where: { id: { in: list.flatMap((a) => (a.productId ? [a.productId] : [])) } }, select: { id: true, parentId: true } })).map((p) => [p.id, p.parentId]))
      return list.map((a) => ({ productId: a.productId, product: { parentId: (a.productId && parents.get(a.productId)) || null } }))
    })
  const known = ads.flatMap((a) => (a.productId ? [{ id: a.productId, family: a.product?.parentId ?? a.productId }] : []))
  const count = new Map<string, number>()
  for (const a of known) count.set(a.family, (count.get(a.family) ?? 0) + 1)
  const family = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
  if (!family) return { product: null, campaigns: [], sharePct: null, losesOver: null }
  const [scope, product, ids] = await Promise.all([managerScope({ from: q.from, to: q.to, at: [at.place] }, 'campaigns'), prisma.product.findUnique({ where: { id: family }, select: { id: true, name: true } }), productIds([family])])
  const w = { from: scope.window.from, to: scope.window.to }
  const own = at.channel === 'AMAZON' ? ids.campaigns : ids.ebayCampaigns
  const [rows, over] = await Promise.all([
    at.channel === 'AMAZON'
      ? prisma.campaign.findMany({ where: { id: { in: own }, status: { not: 'ARCHIVED' }, marketplace: { in: scope.places[0]?.raws ?? [] } }, select: { id: true, name: true, externalCampaignId: true, portfolioId: true } })
      : prisma.ebayCampaign.findMany({ where: { id: { in: own }, status: { notIn: ['ENDED', 'DELETED'] }, marketplace: { in: scope.places[0]?.raws ?? [] } }, select: { id: true, name: true, externalCampaignId: true } }).then((l) => l.map((c) => ({ ...c, portfolioId: null as string | null }))),
    losesOver([...new Set(known.map((k) => k.id))], scope.places, dateOf(w.from), dateOf(w.to)),
  ])
  const numbers = await readNumbers(at.channel === 'AMAZON' ? 'amazon_campaign' : 'ebay_campaign', { ...w, within: { campaigns: rows.map((r) => r.id).sort() } })
  const cost = new Map(numbers.k.map((k, i) => [k, numbers.cost?.[i] ?? 0])), costOf = (r: (typeof rows)[number]) => cost.get(r.externalCampaignId ?? '') ?? 0
  const all = rows.reduce((n, r) => n + costOf(r), 0), mine = rows.filter((r) => (of === 'campaign' ? r.id === at.campaignId : r.portfolioId === id)).reduce((n, r) => n + costOf(r), 0)
  const limits = known.flatMap((k) => over(k.id, at.place) ?? [])
  return {
    product: product && { id: product.id, name: product.name },
    campaigns: rows.sort((a, b) => (rights.adSpend ? costOf(b) - costOf(a) : 0) || a.name.localeCompare(b.name)).map((r) => ({ id: r.id, name: r.name })),
    sharePct: all > 0 ? round2((mine / all) * 100) : null, losesOver: limits.length ? { min: Math.min(...limits), max: Math.max(...limits) } : null,
  }
}

/** The advertised variations of a portfolio over all its campaigns, the largest ads cost first. */
export async function portfolioProducts(id: string, q: OneQuery, rights: ManagerRights): Promise<AdsOneProducts | null> {
  const at = await portfolioAt(id)
  if (!at) return null
  type Ad = import('@nexus/shared/ads-manager').AdsManagerAdLine
  const page = async (n: number) => managerLines(ask(q, at.place, 'ads', { portfolio: [id], status: undefined }, { size: 1000, page: n }), rights)
  const first = await page(1), ads = first.lines as Ad[]
  for (let n = 2; n <= Math.min(first.page.pages, 10); n++) ads.push(...((await page(n)).lines as Ad[]))
  const by = new Map<string, Ad[]>()
  for (const a of ads) { const key = a.product?.id ?? a.shopItem ?? a.sku ?? a.id; by.set(key, [...(by.get(key) ?? []), a]) }
  // A variation without a picture of its own shows the one of its product.
  const face = { images: { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY } }
  const images = new Map((await prisma.product.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, ...face, parent: { select: face } } })).map((p) => [p.id, pickFaceImage(p.images) ?? (p.parent && pickFaceImage(p.parent.images)) ?? null]))
  const add = (list: Ad[], of: (a: Ad) => number | null) => (list.every((a) => of(a) == null) ? null : list.reduce((n, a) => n + (of(a) ?? 0), 0))
  return {
    currency: ads[0]?.currency ?? null, campaigns: new Set(ads.map((a) => a.campaign.id)).size,
    products: [...by].map(([key, list]) => {
      const a = list[0]!, spend = add(list, (x) => x.numbers.spendCents), sales = add(list, (x) => x.numbers.salesCents)
      return { id: key, name: a.product?.name ?? a.name, sku: a.product?.sku ?? a.sku, shopItem: a.shopItem, imageUrl: images.get(key) ?? null, campaigns: new Set(list.map((x) => x.campaign.id)).size, spendCents: spend, salesCents: sales, acos: spend != null && sales ? round2((spend / sales) * 100) : null, orders: add(list, (x) => x.numbers.orders), stock: a.stock, losesOverPct: a.losesOverPct }
    }).sort((x, y) => (rights.adSpend ? (y.spendCents ?? -1) - (x.spendCents ?? -1) : 0) || x.name.localeCompare(y.name)),
  }
}
