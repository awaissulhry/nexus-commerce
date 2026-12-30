/**
 * What a campaign line says beside its numbers: products, portfolio, who sets it, who holds it low — and the sets a person
 * asks for: settings, delivery, automation. Read for the lines of one page, each fact in one query for all of them.
 */
import type {
  AdsManagerAccess, AdsManagerAuto, AdsManagerCampaignLine, AdsManagerDelivery, AdsManagerKind, AdsManagerRef, AdsManagerSet, AdsManagerSetBy, AdsManagerSettings,
  AdsManagerShopState, AdsManagerStatus,
} from '@nexus/shared/ads-manager'
import prisma from '../../../db.js'
import { budgetDayStart } from '@nexus/shared/ads-budget-day'
import { ruleMatchesScope } from '../../automation-rule-scope.js'
import { averageBudgetUse, topOfSearchPoints } from '../ads-campaign-list.service.js'
import { readBudgetUsageHours, readCurrentBudgetUsage } from '../ads-budget-usage.service.js'
import { adsMode } from '../ads-api-client.js'
import { resolveAssignedCampaignIds } from '../ads-rule-scope-resolver.js'
import { expandProductScope } from '../ads-scope-reach.js'
import { mutationDelivery } from '../bid-delivery.js'
import { weightedIS } from '../placement-grid.service.js'
import { dateOf, dayOf } from '../places/source.js'
import { addDays } from '../places/sums.js'
import { limitStopOf } from '../limit-pause.js'
import { asksItself } from '../rule-runs-as.js'
import type { SqlLine } from './line-sql.js'
import type { ManagerScope } from './scope.js'
import { ebayFacts, lowOf, NOBODY, setByOfCampaigns, stopOf } from './setters.js'
import { newOf, notReadOf, numbersOf, ordersOf, round2 } from './words.js'

const by = <T, K>(rows: T[], key: (t: T) => K) => new Map(rows.map((r) => [key(r), r]))
const idsOf = (rows: SqlLine[], channel: string) => rows.filter((r) => r.ch === channel).map((r) => r.cid!)
const cents = (v: unknown): number | null => (v == null ? null : Math.round(Number(v) * 100))

export const NOT_ON_THE_LIST = 'It is not on the list of campaigns Nexus may change by itself. A person can still change it.'
const PROTECTED = 'It is protected: kept out of all automation. A person can still change it.'

export function accessOf(r: Pick<SqlLine, 'may' | 'place' | 'ch'>, scope: Pick<ManagerScope, 'places'>): AdsManagerAccess {
  if (r.may === 'yes') return { mayWrite: 'yes', why: null }
  if (r.may === 'only_you') return { mayWrite: 'only_you', why: r.ch === 'EBAY' ? PROTECTED : NOT_ON_THE_LIST }
  return { mayWrite: 'read', why: scope.places.find((p) => p.id === r.place)?.whyReadOnly ?? null }
}

/** Portfolio names from Nexus' own copy: Amazon is not asked. */
export async function portfolioNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))]
  const rows = wanted.length ? await prisma.amazonAdsPortfolio.findMany({ where: { externalPortfolioId: { in: wanted } }, select: { externalPortfolioId: true, name: true } }) : []
  return new Map(rows.map((p) => [p.externalPortfolioId, p.name]))
}

/** The rules that reach each campaign, by the evaluator's own scope test. Switched-on rules only, unless `off` is asked too. */
export async function rulesOf(campaigns: Array<{ id: string; marketplace: string | null; portfolioId: string | null }>, o: { off?: boolean } = {}): Promise<Map<string, AdsManagerRef[]>> {
  if (!campaigns.length) return new Map()
  const rules = await prisma.automationRule.findMany({
    where: { domain: 'advertising', ...(o.off ? {} : { enabled: true }) },
    select: { id: true, name: true, actions: true, scopeMarketplace: true, scopePortfolioId: true, scopeCampaignId: true, scopeProductId: true }, orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }],
  })
  if (!rules.length) return new Map()
  const productRules = rules.filter((r) => r.scopeProductId)
  const [assigned, expanded, ads] = await Promise.all([
    resolveAssignedCampaignIds(rules),
    Promise.all(productRules.map(async (r) => [r.scopeProductId!, await expandProductScope(r.scopeProductId!)] as const)),
    productRules.length ? prisma.adProductAd.findMany({ where: { productId: { not: null }, adGroup: { campaignId: { in: campaigns.map((c) => c.id) } } }, select: { productId: true, adGroup: { select: { campaignId: true } } } }) : [],
  ])
  const products = new Map<string, string[]>()
  for (const a of ads) products.set(a.adGroup.campaignId, [...(products.get(a.adGroup.campaignId) ?? []), a.productId!])
  const productIds = new Map(expanded)
  const members = new Map([...assigned].map(([id, list]) => [id, new Set(list)]))
  return new Map(campaigns.map((c) => [c.id, rules.filter((r) => {
    if (members.has(r.id) && !members.get(r.id)!.has(c.id)) return false
    return ruleMatchesScope({
      scopeMarketplace: r.scopeMarketplace, scopePortfolioId: r.scopePortfolioId, scopeCampaignId: r.scopeCampaignId,
      scopeProductIds: r.scopeProductId ? productIds.get(r.scopeProductId) ?? [r.scopeProductId] : null,
    }, { marketplace: c.marketplace, campaignId: c.id, portfolioId: c.portfolioId, productIds: products.get(c.id) ?? [] })
  }).map((r) => ({ id: r.id, name: r.name }))]))
}

/** The rules of eBay's campaigns: every switched-on rule that reaches it. */
async function ebayRulesOf(ids: string[]) {
  const rows = ids.length ? await prisma.ebayCampaign.findMany({ where: { id: { in: ids } }, select: { id: true, marketplace: true, adRateStrategy: true, status: true } }) : []
  const facts = await ebayFacts(rows)
  return new Map(rows.map((c) => [c.id, facts.of(c.id)]))
}

/** Every campaign with (or without) a rule: a filter. */
export async function withRules(want: 'yes' | 'no'): Promise<string[]> {
  const [amazon, ebay] = await Promise.all([
    prisma.campaign.findMany({ select: { id: true, marketplace: true, portfolioId: true } }),
    prisma.ebayCampaign.findMany({ select: { id: true } }),
  ])
  const [a, e] = await Promise.all([rulesOf(amazon), ebayRulesOf(ebay.map((c) => c.id))])
  return [
    ...amazon.filter((c) => !!a.get(c.id)?.length === (want === 'yes')).map((c) => c.id),
    ...ebay.filter((c) => !!e.get(c.id)?.allRules.length === (want === 'yes')).map((c) => c.id),
  ]
}

type AmazonRow = Awaited<ReturnType<typeof amazonRows>>[number]
const amazonRows = (ids: string[]) => prisma.campaign.findMany({
  where: { id: { in: ids } },
  select: {
    id: true, externalCampaignId: true, marketplace: true, status: true, type: true, costType: true, portfolioId: true, adProduct: true, dailyBudget: true, dynamicBidding: true, biddingStrategy: true, startDate: true, endDate: true,
    minBidCents: true, maxBidCents: true, minBudgetCents: true, maxBudgetCents: true, bidsSuppressedAt: true, bidsSuppressedBy: true, bidsSuppressedFloorCents: true, bidsGiveBackAt: true, bidsGiveBackBy: true,
    deliveryReasons: true, servingStatus: true, lastSyncedAt: true, lastSyncStatus: true, lastSyncError: true, liveBidWritesEnabled: true, pinPlacement: true, pinBids: true, pinBudget: true,
  },
})
type EbayRow = Awaited<ReturnType<typeof ebayRows>>[number]
const ebayRows = (ids: string[]) => prisma.ebayCampaign.findMany({
  where: { id: { in: ids } },
  select: {
    id: true, externalCampaignId: true, marketplace: true, status: true, fundingModel: true, bidPercentage: true, dailyBudget: true, adRateStrategy: true, isRulesBased: true, startDate: true, endDate: true,
    automationPolicy: { select: { posture: true, protected: true, bidCapCents: true, bidFloorCents: true } },
  },
})

/** Names of the products in each campaign: the families, at most three by name. */
async function productsIn(amazon: string[], ebay: string[]): Promise<Map<string, { count: number; first: AdsManagerRef[]; ads: number }>> {
  const product = { select: { id: true, name: true, parent: { select: { id: true, name: true } } } } as const
  const [ads, listings] = await Promise.all([
    amazon.length ? prisma.adProductAd.findMany({ where: { status: { not: 'ARCHIVED' }, adGroup: { campaignId: { in: amazon } } }, select: { product, adGroup: { select: { campaignId: true } } }, orderBy: { id: 'asc' } }) : [],
    ebay.length ? prisma.ebayAd.findMany({ where: { campaignId: { in: ebay }, status: { notIn: ['STALE', 'ARCHIVED'] } }, select: { campaignId: true, productId: true }, orderBy: { id: 'asc' } }) : [],
  ])
  const names = by(await prisma.product.findMany({ where: { id: { in: [...new Set(listings.flatMap((l) => (l.productId ? [l.productId] : [])))] } }, ...product }), (p) => p.id)
  const found = new Map<string, { ads: number; families: Map<string, string> }>()
  const add = (campaignId: string, p: { id: string; name: string; parent: { id: string; name: string } | null } | null | undefined) => {
    const at = found.get(campaignId) ?? { ads: 0, families: new Map<string, string>() }
    at.ads++
    const root = p?.parent ?? p
    if (root) at.families.set(root.id, root.name)
    found.set(campaignId, at)
  }
  for (const a of ads) add(a.adGroup.campaignId, a.product)
  for (const l of listings) add(l.campaignId, l.productId ? names.get(l.productId) : null)
  return new Map([...found].map(([id, f]) => [id, { ads: f.ads, count: f.families.size, first: [...f.families].slice(0, 3).map(([pid, name]) => ({ id: pid, name })) }]))
}

const BIDDING: Record<string, string> = { LEGACY_FOR_SALES: 'down_only', AUTO_FOR_SALES: 'up_and_down', MANUAL: 'fixed' }

function amazonSettings(c: AmazonRow, products: number): AdsManagerSettings {
  const d = (c.dynamicBidding ?? {}) as { placementBidding?: Array<{ placement?: string; percentage?: number }>; targetAcos?: unknown; bidAutomation?: boolean; bidAlgorithm?: string }
  const lane = (word: string) => d.placementBidding?.find((p) => p.placement?.toLowerCase().includes(word))?.percentage ?? 0
  return {
    budgetCents: cents(c.dailyBudget), ratePct: null, rateBy: null, minBidCents: c.minBidCents, maxBidCents: c.maxBidCents, minBudgetCents: c.minBudgetCents, maxBudgetCents: c.maxBudgetCents,
    targetAcosPct: typeof d.targetAcos === 'number' ? round2(d.targetAcos * 100) : null,
    // Places are a thing of Sponsored Products.
    places: (c.adProduct ?? 'SPONSORED_PRODUCTS') === 'SPONSORED_PRODUCTS' ? { top: lane('top'), rest: lane('rest'), page: lane('product') } : null,
    biddingType: BIDDING[c.biddingStrategy] ?? null, bidGoal: d.bidAlgorithm ?? null, bidsByItself: d.bidAutomation ?? false,
    starts: dayOf(c.startDate), ends: c.endDate ? dayOf(c.endDate) : null, products,
  }
}

function ebaySettings(c: EbayRow, kind: string | null, products: number): AdsManagerSettings {
  const general = kind === 'ebay_general'
  return {
    budgetCents: general ? null : cents(c.dailyBudget), ratePct: general && c.bidPercentage != null ? Number(c.bidPercentage) : null,
    rateBy: !general ? null : c.adRateStrategy === 'DYNAMIC' ? 'shop' : c.isRulesBased ? 'by_rule' : 'fixed',
    minBidCents: c.automationPolicy?.bidFloorCents ?? null, maxBidCents: c.automationPolicy?.bidCapCents ?? null, minBudgetCents: null, maxBudgetCents: null, targetAcosPct: null, places: null,
    biddingType: general ? 'rate' : 'click', bidGoal: null, bidsByItself: null, starts: dayOf(c.startDate), ends: c.endDate ? dayOf(c.endDate) : null, products,
  }
}

async function deliveries(rows: SqlLine[], amazon: Map<string, AmazonRow>, ebay: Map<string, EbayRow>, scope: ManagerScope): Promise<Map<string, AdsManagerDelivery>> {
  const now = new Date()
  const a = [...amazon.values()]
  const usage = a.map((c) => ({ id: c.id, adProduct: c.adProduct ?? 'SPONSORED_PRODUCTS', dailyBudget: c.dailyBudget }))
  const ext = a.flatMap((c) => (c.externalCampaignId ? [c.externalCampaignId] : []))
  const [since, until] = [dateOf(scope.window.from), dateOf(scope.window.to)]
  const yesterday = dateOf(addDays(dayOf(budgetDayStart(now)), -1))
  const [current, hours, average, tops, changes, fees, actions] = await Promise.all([
    readCurrentBudgetUsage(usage, now), readBudgetUsageHours(usage, now), averageBudgetUse(a.map((c) => c.id), since, until), topOfSearchPoints(ext, { gte: since, lte: until }),
    a.length ? prisma.adMutation.findMany({ where: { entityType: 'CAMPAIGN', entityId: { in: a.map((c) => c.id) }, state: { not: 'SUPERSEDED' }, /* stopped by a person: as if it had never been (one that was refused says why) */ NOT: { state: 'CANCELLED', lastError: null } }, orderBy: { createdAt: 'desc' }, distinct: ['entityId'], select: { entityId: true, state: true, createdAt: true, lastError: true } }) : [],
    ebay.size ? prisma.ebayAdsDailyPerformance.groupBy({ by: ['entityId'], where: { entityType: 'CAMPAIGN', date: yesterday, entityId: { in: [...ebay.values()].map((c) => c.externalCampaignId) } }, _sum: { adFeesCents: true } }) : [],
    ebay.size ? prisma.campaignAction.findMany({ where: { channel: 'EBAY', entityType: 'CAMPAIGN', entityId: { in: [...ebay.values()].map((c) => c.externalCampaignId) } }, orderBy: { createdAt: 'desc' }, distinct: ['entityId'], select: { entityId: true, channelResponseStatus: true, createdAt: true } }) : [],
  ])
  const [avg, change, fee, action] = [by(average, (x) => x.cid), by(changes, (x) => x.entityId), by(fees, (x) => x.entityId), by(actions, (x) => x.entityId)]
  const test = adsMode() === 'sandbox'
  return new Map(rows.flatMap((r): Array<[string, AdsManagerDelivery]> => {
    const shop = (r.shop ?? 'unknown') as AdsManagerShopState
    const nothing = { budgetUsed: null, budgetUsedNotRead: null, budgetUsedOnAverage: null, hoursToday: null, topShare: null }
    const c = amazon.get(r.id)
    if (c) {
      const [u, h, mean, points] = [current.get(c.id), hours.get(c.id), avg.get(c.id), tops.get(c.externalCampaignId ?? '') ?? []]
      const m = change.get(c.id)
      const word = m ? mutationDelivery(m.state) : null
      const lastChange: AdsManagerDelivery['lastChange'] = test ? { state: 'test_mode', at: null, why: null }
        : m && (word === 'waiting' || word === 'sent') ? { state: 'on_its_way', at: m.createdAt.toISOString(), why: null }
        : m && (word === 'failed' || word === 'cancelled') ? { state: 'refused', at: m.createdAt.toISOString(), why: m.lastError ?? c.lastSyncError }
        : m && word === 'live' ? { state: 'arrived', at: m.createdAt.toISOString(), why: null }
        : c.lastSyncStatus === 'FAILED' ? { state: 'refused', at: c.lastSyncedAt?.toISOString() ?? null, why: c.lastSyncError }
        : c.lastSyncStatus === 'SUCCESS' && c.lastSyncedAt ? { state: 'arrived', at: c.lastSyncedAt.toISOString(), why: null }
        : { state: 'nothing_sent', at: null, why: null }
      return [[r.id, {
        shop, reasons: [...c.deliveryReasons, ...(c.servingStatus ? [c.servingStatus] : [])], lastChange,
        budgetUsed: u?.fraction != null ? { pct: round2(u.fraction * 100), day: 'today', at: u.asOf } : null,
        budgetUsedNotRead: u?.fraction != null ? null : u?.state === 'unsupported' ? 'only_products' : 'not_reported',
        budgetUsedOnAverage: mean?.util != null ? { pct: round2(mean.util * 100), days: Number(mean.days) } : null,
        hoursToday: h?.supported && h.observed ? { watched: h.observed, on: h.actBid, withoutMoney: h.outOfBudget } : null,
        topShare: points.length ? { pct: round2(weightedIS(points)! * 100), days: points.length } : null,
      }]]
    }
    const e = ebay.get(r.id)
    if (!e) return [[r.id, { ...nothing, shop, reasons: [], lastChange: { state: 'nothing_sent', at: null, why: null } }]]
    const did = action.get(e.externalCampaignId)
    const said = did?.channelResponseStatus?.toUpperCase()
    const budget = r.kind === 'ebay_general' ? null : cents(e.dailyBudget)
    return [[r.id, {
      ...nothing, shop, reasons: [e.status],
      lastChange: !did ? { state: 'nothing_sent', at: null, why: null } : { state: said === 'FAILED' ? 'refused' : said === 'SUCCESS' ? 'arrived' : 'on_its_way', at: did.createdAt.toISOString(), why: null },
      budgetUsed: budget ? { pct: round2(((fee.get(e.externalCampaignId)?._sum.adFeesCents ?? 0) / budget) * 100), day: 'yesterday', at: null } : null,
      budgetUsedNotRead: budget ? null : 'no_budget',
    }]]
  }))
}

/** Who sets the daily budget: a budget schedule, the Budget Manager's own pace, a rule at Auto, a person who locked it, or nobody. */
async function budgetSetters(amazon: AmazonRow[]): Promise<Map<string, AdsManagerSetBy>> {
  if (!amazon.length) return new Map()
  const month = dayOf(new Date()).slice(0, 7)
  const [schedules, plans, links] = await Promise.all([
    prisma.budgetSchedule.findMany({ where: { enabled: true }, select: { id: true, name: true, campaigns: true } }),
    prisma.adBudgetPlan.findMany({ where: { month, autoPacing: true }, select: { id: true, marketplace: true } }),
    prisma.campaignRuleAssignment.findMany({ where: { kind: 'budget', campaignId: { in: amazon.map((c) => c.id) }, rule: { enabled: true, autonomyLevel: 'AUTO' } }, select: { campaignId: true, rule: { select: { id: true, name: true, actions: true } } } }),
  ])
  return new Map(amazon.map((c) => {
    if (c.pinBudget) return [c.id, { ...NOBODY, kind: 'person' as const }]
    if (!c.liveBidWritesEnabled) return [c.id, NOBODY]
    const [first, ...also] = [
      ...schedules.filter((s) => Array.isArray(s.campaigns) && (s.campaigns as Array<{ id?: string }>).some((x) => x?.id === c.id)).map((s) => ({ kind: 'plan' as const, name: s.name, id: s.id })),
      ...plans.filter((p) => p.marketplace === c.marketplace).map((p) => ({ kind: 'engine' as const, name: 'Budget Manager', id: p.id })),
      // A rule whose own switch says "ask" sets nothing by itself.
      ...links.filter((l) => l.campaignId === c.id && !asksItself(l.rule.actions)).map((l) => ({ kind: 'rule' as const, name: l.rule.name, id: l.rule.id })),
    ]
    return [c.id, first ? { ...first, also } : NOBODY]
  }))
}

export async function campaignLines(rows: SqlLine[], scope: ManagerScope, sets: readonly AdsManagerSet[]): Promise<AdsManagerCampaignLine[]> {
  const [aIds, eIds] = [idsOf(rows, 'AMAZON'), idsOf(rows, 'EBAY')]
  const has = (s: AdsManagerSet) => sets.includes(s)
  const [amazonList, ebayList, products, setBy] = await Promise.all([aIds.length ? amazonRows(aIds) : [], eIds.length ? ebayRows(eIds) : [], productsIn(aIds, eIds), setByOfCampaigns({ amazon: aIds, ebay: eIds })])
  const [amazon, ebay] = [by(amazonList, (c) => c.id), by(ebayList, (c) => c.id)]
  const isLow = new Set(rows.filter((r) => r.low).map((r) => r.id))
  const brands = amazonList.filter((c) => c.status === 'PAUSED' && limitStopOf(c) === 'pause').map((c) => c.id)
  const [held, names, low, delivery, rules, ebayRules, budgets] = await Promise.all([
    brands.length ? import('../limit-pause.service.js').then((m) => m.limitPausesNow(new Date(), brands)).then((all) => by(all, (h) => h.campaignId)) : null,
    portfolioNames(amazonList.map((c) => c.portfolioId)),
    lowOf(amazonList.filter((c) => isLow.has(c.id)).flatMap((c) => stopOf(c.id, null, c))),
    has('delivery') ? deliveries(rows, amazon, ebay, scope) : null,
    has('auto') ? rulesOf(amazonList) : null, has('auto') ? ebayRulesOf(eIds) : null, has('auto') ? budgetSetters(amazonList) : null,
  ])
  return rows.map((r): AdsManagerCampaignLine => {
    const [a, e, p] = [amazon.get(r.id), ebay.get(r.id), products.get(r.id)]
    const settings = a ? amazonSettings(a, p?.ads ?? 0) : e ? ebaySettings(e, r.kind, p?.ads ?? 0)
      : { budgetCents: r.budget == null ? null : Math.round(r.budget), ratePct: null, rateBy: null, minBidCents: null, maxBidCents: null, minBudgetCents: null, maxBudgetCents: null, targetAcosPct: null, places: null, biddingType: null, bidGoal: null, bidsByItself: null, starts: null, ends: null, products: 0 }
    const auto = (): AdsManagerAuto => {
      const own = ebayRules?.get(r.id)
      return {
        rules: rules?.get(r.id) ?? own?.allRules ?? [], locks: a ? [...(a.pinPlacement ? ['places' as const] : []), ...(a.pinBids ? ['bids' as const] : []), ...(a.pinBudget ? ['budget' as const] : [])] : [],
        budgetSetBy: budgets?.get(r.id) ?? NOBODY, ebay: own ? { posture: own.posture, protected: own.protected } : null,
      }
    }
    return {
      level: 'campaigns', ...lineOf(r, scope), status: r.st as AdsManagerStatus, kind: r.kind as AdsManagerKind, shopId: a?.externalCampaignId ?? e?.externalCampaignId ?? null,
      setBy: setBy.get(r.id) ?? null, low: low.get(r.id) ?? null,
      ...(held?.has(r.id) ? { limitPause: { since: held.get(r.id)!.since.toISOString(), backOn: held.get(r.id)!.backOn, ...(held.get(r.id)!.backAt ? { coming: true as const } : {}), ...(held.get(r.id)!.asks ? { asks: true as const } : {}) } } : {}),
      portfolio: a?.portfolioId ? { id: a.portfolioId, name: names.get(a.portfolioId) ?? a.portfolioId } : null, products: { count: p?.count ?? 0, first: p?.first ?? [] },
      ...(has('settings') ? { settings } : {}), ...(delivery ? { delivery: delivery.get(r.id)! } : {}), ...(has('auto') ? { auto: auto() } : {}),
      ...(has('orders') ? { orders: ordersOf(r) } : {}), ...(has('new') ? { new: newOf(r) } : {}),
    }
  })
}

/** What every line says of itself. */
export function lineOf(r: SqlLine, scope: ManagerScope) {
  return {
    key: `${r.ch.toLowerCase()}:${r.id}`, id: r.id, channel: r.ch, market: scope.places.find((p) => p.id === r.place)?.market ?? null, place: r.place, currency: r.cur, name: r.name ?? r.id,
    numbers: numbersOf(r), notRead: notReadOf(r), access: accessOf(r, scope),
  }
}
