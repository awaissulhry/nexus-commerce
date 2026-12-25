/**
 * Rank & share — what its page needs beside the read of its list (`share-of-voice-page`), each in ONE answer for the market:
 *
 *   readRankWeeks    twelve weeks of every search (searches, our share), our best product in it, what we bid on it, the money
 *                    of that week, which list holds it, what still waits for a yes, and how often our ads stood at the very top
 *   readRankTerm     one search: our products in it, every bid line behind it with what holds it, and each week
 *   readRankMarkets  "About these numbers": which week each market shows, how good it is, how much of us is in it, and the report
 *   readRankWords    words a list can take over: our exact keywords and the searches that were harvested, of one market
 *   readRankRules    the line above the rules, and what the share of views did after each rule's first change
 *
 * Reads only; the workspace-scoped client keeps every other business out. Money sits in RANK_MONEY, which the route hides from
 * a person who may not see ad spend. A share is null where Amazon sent no count, never 0 (pure.ts).
 */
import { FIELDS } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { microsToCents } from '../../ads-core/metrics-math.js'
import { adsReadMarkets } from '../ads-markets.service.js'
import { getSovStrip, SOV_SHARE_MAX_AGE_DAYS, type SovStrip } from '../ads-sov-keyword-share.service.js'
import { ARCHIVED_ADS_DOMAIN, isRankRule } from '../bid-rules/pure.js'
import { ruleActors } from '../bid-rules/read.js'
import { picturesOf } from '../harvest/numbers.js'
import { chooseViewPeriod, KT_TOS_MAX_AGE_DAYS, ktTopOfSearchFact, projectCliff, resolveScope, type KtTopOfSearchFact } from '../keyword-tracker.service.js'
import { loadRow } from '../kt6-proposal.service.js'
import { normalBidCents } from '../normal-bid.js'
import { SOV_DEFAULT_WEEKS } from '../share-of-voice.service.js'
import {
  bidSums, countsOf, lineState, marketState, part, productsOf, termKey, weekKey, weekState, weeksUntil, WEEKS_SHOWN,
  type BidSum, type CountRow, type LineState, type MarketState, type ProductShare, type WeekFact,
} from './pure.js'

const DAY = 86_400_000, WEEK = 7 * DAY
export const LOOKBACK = { lookbackDays: SOV_DEFAULT_WEEKS * 7 }
export const RANK_MONEY: Readonly<Record<string, string>> = Object.fromEntries(['spendCents', 'salesCents', 'bidCents', 'normalCents', 'maxCents', 'minCents', 'askCents'].map((k) => [k, FIELDS.financialsAdspendView]))
const COUNTS = {
  startDate: true, searchQuery: true, asin: true, searchQueryVolume: true, searchQueryRank: true, impressionsTotal: true, impressionsBrand: true,
  clicksTotal: true, clicksBrand: true, cartAddsTotal: true, cartAddsBrand: true, purchasesTotal: true, purchasesBrand: true,
} as const
const group = <T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> => {
  const out = new Map<string, T[]>()
  for (const r of rows) { const k = key(r), at = out.get(k); if (at) at.push(r); else out.set(k, [r]) }
  return out
}
/** The rows, or none without asking the database. */
const when = <T>(ok: unknown, read: () => PromiseLike<T[]>): PromiseLike<T[]> => (ok ? read() : Promise.resolve([]))
const day = (s: string) => new Date(`${s}T00:00:00.000Z`)

export interface RankProduct { id: string | null; sku: string | null; name: string | null; image: string | null }
/** The products behind these ASINs, as our ads name them; an ASIN of ours without an ad is found by its own number. */
export async function productsByAsin(asins: readonly string[]): Promise<Record<string, RankProduct>> {
  if (!asins.length) return {}
  const [ads, own] = await Promise.all([
    prisma.adProductAd.findMany({ where: { asin: { in: [...asins] }, productId: { not: null } }, distinct: ['asin'], select: { asin: true, product: { select: { id: true, sku: true, name: true } } } }),
    prisma.product.findMany({ where: { amazonAsin: { in: [...asins] } }, select: { id: true, sku: true, name: true, amazonAsin: true } }),
  ])
  const found = new Map<string, { id: string; sku: string; name: string }>()
  for (const p of own) if (p.amazonAsin) found.set(p.amazonAsin, p)
  for (const a of ads) if (a.asin && a.product) found.set(a.asin, a.product)
  const pictures = await picturesOf([...new Set([...found.values()].map((p) => p.id))])
  return Object.fromEntries(asins.map((asin) => { const p = found.get(asin); return [asin, { id: p?.id ?? null, sku: p?.sku ?? null, name: p?.name ?? null, image: p ? pictures[p.id] ?? null : null }] }))
}

/** The rows of each week of a market, and how many of them carry a count of ours: what decides which week the page shows. */
export async function weekRows(market: string) {
  const where = { marketplace: market, reportPeriod: 'WEEK' }
  const [all, ours, products] = await Promise.all([
    prisma.searchQueryPerformance.groupBy({ by: ['startDate'], where, _count: { _all: true } }),
    prisma.searchQueryPerformance.groupBy({ by: ['startDate'], where: { ...where, impressionsBrand: { gt: 0 } }, _count: { _all: true } }),
    prisma.searchQueryPerformance.findMany({ where: { ...where, asin: { not: null } }, select: { startDate: true, asin: true }, distinct: ['startDate', 'asin'] }),
  ])
  const oursOf = new Map(ours.map((g) => [+g.startDate, g._count._all]))
  return {
    periods: all.map((g) => ({ start: g.startDate, rows: g._count._all })),
    ours: (start: Date) => oursOf.get(+start) ?? 0,
    products: (start: Date) => products.filter((p) => +p.startDate === +start).map((p) => p.asin!),
  }
}

// ── the list ─────────────────────────────────────────────────────────────────

export interface RankWeekRow {
  /** Searches a week, the views of all sellers and our share of them (0 to 1), one number for each of `weeks`; null: no report, or none for this search. */
  searches: Array<number | null>
  views: Array<number | null>
  shares: Array<number | null>
  /** The part of the baskets and of the orders in the week shown. */
  cartShare: number | null
  orderShare: number | null
  products: number
  best: { asin: string; share: number | null; score: number | null } | null
}
export interface RankAsk { id: string; term: string; askCents: number; bids: number; campaigns: number; at: string; ageDays: number | null }
export interface RankWeeks {
  market: string
  weeks: WeekFact[]
  rows: Record<string, RankWeekRow>
  products: Record<string, RankProduct>
  bids: Record<string, BidSum>
  /** What the searches cost in the week shown; a search without a line had no click there. */
  spent: Record<string, { spendCents: number; clicks: number; orders: number }>
  /** Searches whose best product stands in none of the ad groups that bid on them. */
  other: string[]
  /** For words of a list without any line in these weeks: the newest week before them that had a share. */
  older: Record<string, { week: string; share: number }>
  lists: Array<{ id: string; name: string; isDefault: boolean; source: string; words: string[] }>
  waiting: RankAsk[]
  top: KtTopOfSearchFact | null
}

/** Only the products of one product line, one portfolio or one campaign: the narrowest one counts, as for the list itself. */
export interface RankScope { line?: string | null; portfolio?: string | null; campaign?: string | null }
async function reachOf(market: string, q: RankScope): Promise<Set<string> | null> {
  if (!q.line && !q.portfolio && !q.campaign) return null
  const [campaigns, ads] = await Promise.all([
    prisma.campaign.findMany({ select: { id: true, name: true, marketplace: true, portfolioId: true, status: true } }),
    prisma.adProductAd.findMany({ where: { asin: { not: null }, adGroup: { campaign: { marketplace: market } } }, select: { productId: true, asin: true, adGroup: { select: { campaignId: true } } } }),
  ])
  const ids = [...new Set(ads.map((a) => a.productId).filter((x): x is string => !!x))]
  const products = await when(ids.length, () => prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true } }))
  const scope = resolveScope({ campaigns: campaigns.map((c) => ({ ...c, status: String(c.status) })), ads: ads.map((a) => ({ productId: a.productId, asin: a.asin, campaignId: a.adGroup.campaignId })), products }, { market, ...q })
  return scope.asinScoped ? new Set(scope.asins) : null
}

export async function readRankWeeks(q: { market: string; week?: string | null; now?: Date } & RankScope): Promise<RankWeeks> {
  const now = q.now ?? new Date(), market = q.market, known = await weekRows(market)
  const gate = chooseViewPeriod(known.periods, { ...LOOKBACK, now: +now })
  const asked = q.week ? known.periods.find((p) => weekKey(p.start) === q.week)?.start : undefined, shown = asked ?? gate.start
  const [lists, proposals, targets, top, reach] = await Promise.all([
    prisma.keywordWatchlist.findMany({ where: { marketplace: market }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true, isDefault: true, source: true, terms: { select: { term: true }, orderBy: { term: 'asc' } } } }),
    prisma.keywordBidProposal.findMany({ where: { marketplace: market, status: 'PROPOSED' }, orderBy: { proposedAt: 'desc' }, take: 200, select: { id: true, term: true, requestedBidCents: true, actionableTargets: true, actionableCampaigns: true, proposedAt: true, shareAgeDays: true } }),
    prisma.adTarget.findMany({
      where: { isNegative: false, kind: 'KEYWORD', status: 'ENABLED', adGroup: { status: { not: 'ARCHIVED' }, campaign: { marketplace: market, status: { not: 'ARCHIVED' } } } },
      select: { expressionValue: true, adGroupId: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, adGroup: { select: { campaignId: true } } },
    }),
    topOfSearch(market, now), reachOf(market, q),
  ])
  const base = {
    market, lists: lists.map((l) => ({ id: l.id, name: l.name, isDefault: l.isDefault, source: l.source, words: l.terms.map((t) => termKey(t.term)) })), top,
    bids: Object.fromEntries(bidSums(targets.map((t) => ({ term: t.expressionValue, campaignId: t.adGroup.campaignId, bidCents: t.bidCents, suppressedFromBidCents: t.suppressedFromBidCents, baseBidFromCents: t.baseBidFromCents })))),
    waiting: proposals.map((p) => ({ id: p.id, term: termKey(p.term), askCents: p.requestedBidCents, bids: p.actionableTargets, campaigns: p.actionableCampaigns, at: p.proposedAt.toISOString(), ageDays: p.shareAgeDays })),
  }
  if (!shown) return { ...base, weeks: [], rows: {}, products: {}, spent: {}, other: [], older: {} }

  const keys = weeksUntil(shown), from = day(keys[0]!)
  const [lines, money] = await Promise.all([
    prisma.searchQueryPerformance.findMany({ where: { marketplace: market, reportPeriod: 'WEEK', startDate: { gte: from, lte: shown } }, select: COUNTS }) as Promise<CountRow[]>,
    prisma.amazonAdsSearchTerm.groupBy({ by: ['query'], where: { marketplace: market, date: { gte: shown, lt: new Date(+shown + WEEK) } }, _sum: { costMicros: true, clicks: true, orders7d: true } }),
  ])
  const rowsOf = new Map(known.periods.map((p) => [weekKey(p.start), p]))
  const weeks: WeekFact[] = keys.map((week) => {
    const p = rowsOf.get(week)
    return { week, state: p ? weekState(p.rows, known.ours(p.start), gate.threshold) : 'none', searches: new Set(lines.filter((l) => weekKey(l.startDate) === week).map((l) => termKey(l.searchQuery))).size, products: p ? known.products(p.start).length : 0 }
  })
  const at = new Map(keys.map((k, i) => [k, i])), last = weekKey(shown), rows: Record<string, RankWeekRow> = {}, seen = new Set<string>()
  for (const [term, mine] of group(lines, (l) => termKey(l.searchQuery))) {
    const row: RankWeekRow = { searches: keys.map(() => null), views: keys.map(() => null), shares: keys.map(() => null), cartShare: null, orderShare: null, products: 0, best: null }
    for (const [week, here] of group(mine, (l) => weekKey(l.startDate))) {
      const i = at.get(week), market = countsOf(here)
      if (i === undefined || !market) continue
      row.searches[i] = market.volume > 0 ? market.volume : null
      row.views[i] = market.views > 0 ? market.views : null
      const mineHere = reach ? here.filter((l) => l.asin && reach.has(l.asin)) : here, all = countsOf(mineHere)
      if (!all) continue
      // A week read in a wrong way has the market's count and nothing of ours: that is not "nobody saw us".
      row.shares[i] = weeks[i]!.state === 'broken' ? null : part(all.ourViews, all.views)
      if (week !== last) continue
      const ours = productsOf(mineHere), first = ours[0]
      row.cartShare = part(all.ourCarts, all.carts); row.orderShare = part(all.ourOrders, all.orders); row.products = ours.length
      if (first) { row.best = { asin: first.asin, share: first.share, score: first.score }; seen.add(first.asin) }
    }
    rows[term] = row
  }

  // Which products stand in the ad groups that bid on a search: when our best one is none of them, the share is another product's.
  const groups = new Map<string, Set<string>>()
  for (const t of targets) { const k = termKey(t.expressionValue); (groups.get(k) ?? groups.set(k, new Set()).get(k)!).add(t.adGroupId) }
  const bidOn = Object.keys(rows).filter((k) => rows[k]!.best && groups.has(k)), wanted = [...new Set(bidOn.flatMap((k) => [...groups.get(k)!]))]
  const inGroup = new Map<string, Set<string>>()
  if (wanted.length) for (const a of await prisma.adProductAd.findMany({ where: { adGroupId: { in: wanted }, asin: { not: null }, status: { not: 'ARCHIVED' } }, select: { adGroupId: true, asin: true } })) (inGroup.get(a.adGroupId) ?? inGroup.set(a.adGroupId, new Set()).get(a.adGroupId)!).add(a.asin!)
  const other = bidOn.filter((k) => { const mine = [...groups.get(k)!].filter((g) => inGroup.has(g)); return mine.length > 0 && !mine.some((g) => inGroup.get(g)!.has(rows[k]!.best!.asin)) })
  const spent: RankWeeks['spent'] = {}
  for (const m of money) { const k = termKey(m.query), was = spent[k] ?? { spendCents: 0, clicks: 0, orders: 0 }; spent[k] = { spendCents: was.spendCents + microsToCents(m._sum.costMicros), clicks: was.clicks + (m._sum.clicks ?? 0), orders: was.orders + (m._sum.orders7d ?? 0) } }
  // A word of a list that no line of these weeks holds: when was it seen before?
  const gone = [...new Set(base.lists.flatMap((l) => l.words))].filter((w) => !rows[w]), older: RankWeeks['older'] = {}
  const past = (await when(gone.length, () => prisma.searchQueryPerformance.findMany({ where: { marketplace: market, reportPeriod: 'WEEK', startDate: { lt: from }, searchQuery: { in: gone } }, select: COUNTS, orderBy: { startDate: 'desc' } }))) as CountRow[]
  for (const [, here] of group(past, (l) => `${termKey(l.searchQuery)}|${weekKey(l.startDate)}`)) {
    const word = termKey(here[0]!.searchQuery), all = countsOf(reach ? here.filter((l) => l.asin && reach.has(l.asin)) : here), share = all && known.ours(here[0]!.startDate) ? part(all.ourViews, all.views) : null
    if (share != null && !older[word]) older[word] = { week: weekKey(here[0]!.startDate), share }
  }
  return { ...base, weeks, rows, products: await productsByAsin([...seen]), spent, other, older }
}

/** Of all the times one of our ads could stand at the very top, how often it did: Amazon's number of each campaign, the last days. */
async function topOfSearch(market: string, now: Date): Promise<KtTopOfSearchFact | null> {
  const ids = (await prisma.campaign.findMany({ where: { marketplace: market, status: { not: 'ARCHIVED' }, externalCampaignId: { not: null } }, select: { externalCampaignId: true } })).map((c) => c.externalCampaignId!)
  const { campaignTopOfSearchReadings, weightedIS } = await import('../placement-grid.service.js')
  const since = new Date(now); since.setUTCHours(0, 0, 0, 0)
  return ktTopOfSearchFact(await campaignTopOfSearchReadings(ids, new Date(+since - KT_TOS_MAX_AGE_DAYS * DAY)), { campaignsInScope: ids.length, average: weightedIS, now: +now })
}

// ── one search ───────────────────────────────────────────────────────────────

export interface RankLine {
  id: string; campaignId: string; campaign: string; adGroupId: string; adGroup: string; match: string
  /** What it bids now, and the bid it comes back to when something holds it low. */
  bidCents: number; normalCents: number
  maxCents: number | null; minCents: number | null
  /** Nexus may write in this campaign, and nobody locked its bids. */
  open: boolean
  state: LineState
  /** The last 30 days with a report. */
  spendCents: number; clicks: number; orders: number
}
export interface RankTerm {
  term: string
  market: string
  week: string | null
  products: Array<ProductShare & RankProduct & { bidOn: boolean }>
  lines: RankLine[]
  weeks: Array<WeekFact & { volume: number | null; ourViews: number | null; views: number | null; share: number | null; clickShare: number | null; spendCents: number }>
  /** The first week Amazon ever sent this search, and the newest one with a share. */
  first: string | null
  last: { week: string; share: number } | null
}
const LINE_DAYS = 30

export async function readRankTerm(q: { market: string; term: string; week?: string | null; now?: Date } & RankScope): Promise<RankTerm> {
  const now = q.now ?? new Date(), { market } = q, term = termKey(q.term)
  const [known, row, lines0, reach] = await Promise.all([
    weekRows(market), loadRow(term, market),
    prisma.searchQueryPerformance.findMany({ where: { marketplace: market, reportPeriod: 'WEEK', searchQuery: { equals: term, mode: 'insensitive' } }, select: COUNTS, orderBy: { startDate: 'asc' } }) as Promise<CountRow[]>,
    reachOf(market, q),
  ])
  const mine = reach ? lines0.filter((r) => r.asin && reach.has(r.asin)) : lines0
  const gate = chooseViewPeriod(known.periods, { ...LOOKBACK, now: +now }), shown = (q.week ? known.periods.find((p) => weekKey(p.start) === q.week)?.start : undefined) ?? gate.start
  const here = shown ? productsOf(mine.filter((r) => +r.startDate === +shown)) : [], ids = row.targets.map((t) => t.id)
  const since = new Date(+now - LINE_DAYS * DAY), keys = shown ? weeksUntil(shown) : []
  const [facts, perf, costs, names] = await Promise.all([
    when(ids.length, () => prisma.adTarget.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, baseBidFromCents: true, adGroup: { select: { id: true, name: true, status: true, campaign: { select: { status: true, pinBids: true, bidsSuppressedAt: true } } } } } })),
    when(ids.length, () => prisma.amazonAdsDailyPerformance.findMany({ where: { entityType: 'AD_TARGET', localEntityId: { in: ids }, date: { gte: since } }, select: { localEntityId: true, costMicros: true, clicks: true, orders7d: true } })),
    when(shown, () => prisma.amazonAdsSearchTerm.findMany({ where: { marketplace: market, query: { equals: term, mode: 'insensitive' }, date: { gte: day(keys[0]!), lt: new Date(+shown! + WEEK) } }, select: { date: true, costMicros: true } })),
    productsByAsin(here.map((p) => p.asin)),
  ])
  const factOf = new Map(facts.map((f) => [f.id, f])), perfOf = group(perf, (p) => p.localEntityId ?? '')
  const groupIds = [...new Set(facts.map((f) => f.adGroup.id))]
  const advertised = new Set(groupIds.length ? (await prisma.adProductAd.findMany({ where: { adGroupId: { in: groupIds }, asin: { not: null }, status: { not: 'ARCHIVED' } }, select: { asin: true } })).map((a) => a.asin!) : [])
  const lines: RankLine[] = row.targets.flatMap((t) => {
    const f = factOf.get(t.id), days = perfOf.get(t.id) ?? []
    if (!f) return []
    const bid = { bidCents: t.bidCents ?? 0, suppressedFromBidCents: t.suppressedFromBidCents, baseBidFromCents: f.baseBidFromCents }
    return [{
      id: t.id, campaignId: t.campaignId, campaign: t.campaignName, adGroupId: f.adGroup.id, adGroup: f.adGroup.name, match: t.matchType.replace(/^_/, ''),
      bidCents: bid.bidCents, normalCents: normalBidCents(bid), maxCents: t.maxBidCents, minCents: t.minBidCents, open: t.writable && !f.adGroup.campaign.pinBids,
      state: lineState({ status: f.status, groupStatus: f.adGroup.status, campaignStatus: f.adGroup.campaign.status, ...bid, bidsSuppressedAt: f.adGroup.campaign.bidsSuppressedAt }),
      spendCents: days.reduce((n, d) => n + microsToCents(d.costMicros), 0), clicks: days.reduce((n, d) => n + (d.clicks ?? 0), 0), orders: days.reduce((n, d) => n + (d.orders7d ?? 0), 0),
    }]
  }).sort((a, b) => b.spendCents - a.spendCents || a.campaign.localeCompare(b.campaign) || a.id.localeCompare(b.id))
  const byWeek = group(mine, (r) => weekKey(r.startDate)), rowsOf = new Map(known.periods.map((p) => [weekKey(p.start), p]))
  const costOf = new Map(keys.map((k) => [k, costs.filter((c) => +c.date >= +day(k) && +c.date < +day(k) + WEEK).reduce((n, c) => n + microsToCents(c.costMicros), 0)]))
  const weeks = keys.map((week) => {
    const p = rowsOf.get(week), all = countsOf(byWeek.get(week) ?? []), state = p ? weekState(p.rows, known.ours(p.start), gate.threshold) : 'none' as const, broken = state === 'broken'
    return {
      week, state, searches: 0, products: p ? known.products(p.start).length : 0, volume: all && all.volume > 0 ? all.volume : null, views: all ? all.views : null, ourViews: all && !broken ? all.ourViews : null,
      share: all && !broken ? part(all.ourViews, all.views) : null, clickShare: all && !broken ? part(all.ourClicks, all.clicks) : null, spendCents: costOf.get(week) ?? 0,
    }
  })
  const measured = [...byWeek].flatMap(([week, r]) => { const all = countsOf(r)!, p = rowsOf.get(week), share = p && known.ours(p.start) ? part(all.ourViews, all.views) : null; return share == null ? [] : [{ week, share }] }).sort((a, b) => (a.week < b.week ? 1 : -1))
  return { term, market, week: shown ? weekKey(shown) : null, products: here.map((p) => ({ ...p, ...names[p.asin]!, bidOn: advertised.has(p.asin) })), lines, weeks, first: lines0[0] ? weekKey(lines0[0].startDate) : null, last: measured[0] ?? null }
}

// ── "About these numbers" ────────────────────────────────────────────────────

export interface RankMarket {
  market: string
  week: string | null
  /** Days since the last day of that week. */
  ageDays: number | null
  newest: string | null
  state: MarketState
  searches: number
  /** Searches a normal week holds, and the newest week. */
  normal: number
  newestSearches: number
  products: number
  advertised: number
  /** Products of ours that Amazon lists as on sale there: without one there is no report. */
  onSale: number
}
export interface RankReport {
  /** The newest line that came in, when Nexus asked last, and how many nights in a row nothing came. */
  lastLineAt: string | null; lastAskedAt: string | null; silentNights: number
  /** The day from which the week of the first market is too old to show, when no new one comes. */
  fallsOut: string | null
  /** Places in the normal results that a person loaded, not older than the rules read, and their newest day. */
  places: { count: number; newest: string | null }
}
export async function readRankMarkets(now: Date = new Date()): Promise<{ markets: RankMarket[]; mostDays: number; report: RankReport }> {
  const read = await adsReadMarkets()
  const facts = await Promise.all(read.map(async (market) => {
    const [known, ads, onSale] = await Promise.all([
      weekRows(market),
      prisma.adProductAd.findMany({ where: { asin: { not: null }, status: { not: 'ARCHIVED' }, adGroup: { campaign: { marketplace: market, status: { not: 'ARCHIVED' } } } }, select: { asin: true }, distinct: ['asin'] }),
      prisma.channelListing.count({ where: { channel: 'AMAZON', OR: [{ marketplace: market }, { region: market }], listingStatus: 'ACTIVE' } }),
    ])
    const gate = chooseViewPeriod(known.periods, { ...LOOKBACK, now: +now }), newest = known.periods.reduce<Date | null>((a, p) => (!a || p.start > a ? p.start : a), null), advertised = new Set(ads.map((a) => a.asin!))
    const searchesOf = async (start: Date | null) => (start ? (await prisma.searchQueryPerformance.findMany({ where: { marketplace: market, reportPeriod: 'WEEK', startDate: start }, select: { searchQuery: true }, distinct: ['searchQuery'] })).length : 0)
    const [searches, newestSearches] = await Promise.all([searchesOf(gate.start), newest && gate.start && +newest !== +gate.start ? searchesOf(newest) : null])
    const ageDays = gate.start ? Math.max(0, Math.floor((+now - (+gate.start + 6 * DAY)) / DAY)) : null, week = gate.start ? weekKey(gate.start) : null, normal = gate.rows ? Math.round((searches * gate.baselineRows) / gate.rows) : 0
    return {
      cliff: projectCliff(known.periods, { ...LOOKBACK, now: +now }).collapseOn,
      row: { market, week, ageDays, newest: newest ? weekKey(newest) : null, state: marketState({ week, newest: newest ? weekKey(newest) : null, thin: gate.truncated, ageDays, mostDays: SOV_SHARE_MAX_AGE_DAYS }), searches, normal, newestSearches: newestSearches ?? searches, products: gate.start ? known.products(gate.start).filter((a) => advertised.has(a)).length : 0, advertised: advertised.size, onSale },
    }
  }))
  return { markets: facts.map((f) => f.row), mostDays: SOV_SHARE_MAX_AGE_DAYS, report: { ...(await reportRuns(now)), fallsOut: facts.find((f) => f.row.week)?.cliff ?? null } }
}

/** How the report comes in. Read from the lines themselves: a run can be called good and have brought nothing. */
async function reportRuns(now: Date): Promise<Omit<RankReport, 'fallsOut'>> {
  const [last, run, places] = await Promise.all([
    prisma.searchQueryPerformance.aggregate({ _max: { ingestedAt: true } }),
    prisma.cronRun.findFirst({ where: { jobName: 'sqp-ingest' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } }),
    prisma.keywordRank.aggregate({ where: { organicRank: { not: null }, capturedAt: { gte: new Date(+now - SOV_SHARE_MAX_AGE_DAYS * DAY) } }, _count: { _all: true }, _max: { capturedAt: true } }),
  ])
  const line = last._max.ingestedAt, midnight = (d: Date) => Math.floor(+d / DAY)
  return { lastLineAt: line?.toISOString() ?? null, lastAskedAt: run?.startedAt.toISOString() ?? null, silentNights: line ? Math.max(0, midnight(now) - midnight(line)) : 0, places: { count: places._count._all, newest: places._max.capturedAt?.toISOString() ?? null } }
}

// ── words for a list ─────────────────────────────────────────────────────────

export async function readRankWords(market: string): Promise<{ exact: string[]; harvested: string[]; sets: Array<{ id: string; name: string; words: number }> }> {
  const { coverageSetsAsImportSources } = await import('../keyword-watchlist.service.js')
  const [exact, made, sets] = await Promise.all([
    prisma.adTarget.findMany({ where: { isNegative: false, kind: 'KEYWORD', status: 'ENABLED', expressionType: { in: ['EXACT', '_EXACT'] }, adGroup: { campaign: { marketplace: market, status: { not: 'ARCHIVED' } } } }, select: { expressionValue: true }, distinct: ['expressionValue'], take: 5000 }),
    prisma.adsBrainHarvest.findMany({ where: { marketplace: market, isAsin: false, status: { in: ['DONE', 'HALF_DONE'] } }, orderBy: { changedAt: 'desc' }, take: 2000, select: { term: true } }),
    coverageSetsAsImportSources(market),
  ])
  const words = (list: readonly string[]) => [...new Set(list.map(termKey).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  return { exact: words(exact.map((t) => t.expressionValue)), harvested: words(made.map((h) => h.term)), sets: sets.map((s) => ({ id: s.id, name: s.name, words: s.terms })) }
}

// ── the rules ────────────────────────────────────────────────────────────────

/** Our share of the searches a rule changed: in the last full week before its first change there, and in the newest one. */
export interface ShareEffect { from: number; to: number; searches: number; week: string }
const EFFECT_DAYS = 90, UNSENT = new Set(['FAILED', 'SKIPPED', 'CANCELLED', 'SUPERSEDED'])

export async function readRankRules(now: Date = new Date()): Promise<{ strip: SovStrip; effects: Record<string, ShareEffect>; bids30: number }> {
  const rules = (await prisma.automationRule.findMany({ where: { domain: { in: ['advertising', ARCHIVED_ADS_DOMAIN] } }, select: { id: true, actions: true } })).filter((r) => isRankRule(r.actions))
  const [strip, writes] = await Promise.all([
    getSovStrip(),
    when(rules.length, () => prisma.advertisingActionLog.findMany({ where: { userId: { in: rules.flatMap((r) => ruleActors(r.id)) }, actionType: 'AD_BID_UPDATE', entityType: 'AD_TARGET', createdAt: { gte: new Date(+now - EFFECT_DAYS * DAY) } }, orderBy: { createdAt: 'asc' }, select: { userId: true, entityId: true, createdAt: true, amazonResponseStatus: true, rolledBackAt: true } })),
  ])
  const went = writes.filter((w) => !UNSENT.has(String(w.amazonResponseStatus ?? '')) && !w.rolledBackAt), first = new Map<string, Map<string, Date>>()
  for (const w of went) { const rule = String(w.userId).replace(/^(automation:)+/, ''), at = first.get(rule) ?? new Map<string, Date>(); if (!at.has(w.entityId)) at.set(w.entityId, w.createdAt); first.set(rule, at) }
  const ids = [...new Set(went.map((w) => w.entityId))], targets = ids.length ? await prisma.adTarget.findMany({ where: { id: { in: ids } }, select: { id: true, expressionValue: true, adGroup: { select: { campaign: { select: { marketplace: true } } } } } }) : []
  const wordOf = new Map(targets.map((t) => [t.id, { term: termKey(t.expressionValue), market: t.adGroup.campaign.marketplace }])), effects: Record<string, ShareEffect> = {}
  const weekOf = new Map(strip.periods.map((p) => [p.marketplace, p.week])), markets = [...new Set([...wordOf.values()].map((w) => w.market).filter((m): m is string => !!m))], terms = [...new Set([...wordOf.values()].map((w) => w.term))]
  const lines = terms.length ? await prisma.searchQueryPerformance.findMany({ where: { marketplace: { in: markets }, reportPeriod: 'WEEK', startDate: { gte: new Date(+now - (EFFECT_DAYS + 28) * DAY) }, searchQuery: { in: terms } }, select: { ...COUNTS, marketplace: true } }) : []
  // A week that was read in a wrong way has nothing of ours in any line of its market: it is no "before".
  const right = new Set((await when(markets.length, () => prisma.searchQueryPerformance.findMany({ where: { marketplace: { in: markets }, reportPeriod: 'WEEK', impressionsBrand: { gt: 0 } }, select: { marketplace: true, startDate: true }, distinct: ['marketplace', 'startDate'] }))).map((w) => `${w.marketplace}|${weekKey(w.startDate)}`))
  const by = group(lines, (l) => `${l.marketplace}|${termKey(l.searchQuery)}|${weekKey(l.startDate)}`), shareAt = (market: string, term: string, week: string) => { const all = countsOf((by.get(`${market}|${term}|${week}`) ?? []) as CountRow[]); return all && all.views > 0 && right.has(`${market}|${week}`) ? all : null }
  for (const [rule, changed] of first) {
    const searches = new Map<string, { market: string; term: string; at: Date }>()
    for (const [id, at] of changed) { const w = wordOf.get(id); if (!w?.market) continue; const key = `${w.market}|${w.term}`, had = searches.get(key); if (!had || at < had.at) searches.set(key, { market: w.market, term: w.term, at }) }
    let ours0 = 0, all0 = 0, ours1 = 0, all1 = 0, n = 0, week = ''
    for (const s of searches.values()) {
      const newest = weekOf.get(s.market)
      // The week must have ended before the change, and the newest one must have begun after it.
      if (!newest || day(newest) < s.at) continue
      const before = Array.from({ length: 5 }, (_, i) => weekKey(new Date(+startOfWeek(s.at) - (i + 1) * WEEK))).map((w) => shareAt(s.market, s.term, w)).find((x) => !!x), after = shareAt(s.market, s.term, newest)
      if (!before || !after) continue
      ours0 += before.ourViews; all0 += before.views; ours1 += after.ourViews; all1 += after.views; n++; week = newest > week ? newest : week
    }
    const from = part(ours0, all0), to = part(ours1, all1)
    if (n && from != null && to != null) effects[rule] = { from, to, searches: n, week }
  }
  return { strip, effects, bids30: went.filter((w) => +w.createdAt >= +now - 30 * DAY).length }
}
/** The Sunday of the week a day falls in: Amazon's weeks of this report run from Sunday to Saturday. */
const startOfWeek = (d: Date): Date => { const t = new Date(d); t.setUTCHours(0, 0, 0, 0); return new Date(+t - t.getUTCDay() * DAY) }
export { WEEKS_SHOWN }
