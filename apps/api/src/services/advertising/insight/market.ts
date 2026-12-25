/**
 * Analytics, the market (GET /api/advertising/insight/market): every search Amazon sent for one week in the chosen markets, our part at
 * each of the four steps, our keywords, our ads and what to do; and the twelve weeks behind it. One answer for the whole choice.
 *
 * The counts come from `sqp-once.ts` (the market of a search once, ours added), the week from the rule of Rank & share, so that the two
 * pages show the same week with the same numbers. Reads only.
 */
import { Prisma } from '@nexus/database'
import type { AdsMarketAnswer, AdsMarketOf, AdsSearchRow, AdsStepCount } from '@nexus/shared/ads-insight'
import prisma from '../../../db.js'
import { microsToCents } from '../../ads-core/metrics-math.js'
import { marketCurrencyRows } from '../../pim/market-currency.js'
import { measurePositionWeight, placesByWord } from '../ads-coverage.service.js'
import { adsReadMarkets } from '../ads-markets.service.js'
import { positionWeightedScore, positionMultiplier, topMixOf } from '../ads-position-weight.js'
import { openStrategy } from '../ads-strategy/effective.js'
import { targetOf } from '../ads-strategy/bids.js'
import { familiesOfAsins } from '../brain/ownership.js'
import { chooseViewPeriod } from '../keyword-tracker.service.js'
import { currencyOf } from '../places/amazon.js'
import { bidSums, termKey, weekKey, weeksUntil, weekState } from '../rank-share/pure.js'
import { LOOKBACK, productsByAsin, weekRows } from '../rank-share/read.js'
import { sqpBySearch } from '../sqp-once.js'
import { peopleOf } from '../today/people.js'
import { actOf, partOf, stateOf, weekFor, weeksOf, type MarketWeeks } from './market-pure.js'

const DAY = 86_400_000, AD_DAYS = 30, WEEKS_TO_CHOOSE = 26
export const searchIdOf = (market: string, word: string): string => `${market}|${termKey(word)}`
/** The key of the mark "Not for me". */
export const awayKey = (id: string): string => `search:${id}`
const day = (s: string) => new Date(`${s}T00:00:00.000Z`)

type Counts = Record<`${'impressions' | 'clicks' | 'cartadds' | 'purchases'}_${'market' | 'ours'}`, bigint | null>
const COLS = ['impressions', 'clicks', 'cartadds', 'purchases'] as const
const stepsOf = (r: Counts, broken: boolean): AdsStepCount[] => COLS.map((c) => ({ ours: broken ? null : Number(r[`${c}_ours`] ?? 0), all: Number(r[`${c}_market`] ?? 0) }))

type Away = NonNullable<AdsSearchRow['away']>
/** What a person put away or left so, by its key. Null: the marks could not be read, and then nothing is hidden. */
export async function marksOf(state: 'away' | 'left', prefix: string, now: Date): Promise<Map<string, Away> | null> {
  try {
    const rows = (await prisma.adsAlertMark.findMany({ where: { state, key: { startsWith: prefix } }, select: { key: true, until: true, markedBy: true, markedAt: true } })).filter((r) => !r.until || r.until > now), people = await peopleOf(rows.map((r) => r.markedBy))
    return new Map(rows.map((r) => [r.key, { at: r.markedAt.toISOString(), by: people(r.markedBy), until: r.until?.toISOString() ?? null }]))
  } catch { return null }
}

/** The weeks of a market with their state, and the one it would show by itself. */
async function weeksIn(market: string, now: Date) {
  const known = await weekRows(market), gate = chooseViewPeriod(known.periods, { ...LOOKBACK, now: +now })
  const of: MarketWeeks = {
    market, periods: known.periods.map((p) => ({ week: weekKey(p.start), state: weekState(p.rows, known.ours(p.start), gate.threshold) })),
    best: gate.start ? { week: weekKey(gate.start), whole: !gate.truncated } : null,
  }
  return { ...of, products: known.products }
}

/** The ACoS goal of each campaign: its own, else the one Ads settings give its products. */
async function goalsOf(market: string, campaigns: ReadonlyArray<{ id: string; dynamicBidding: unknown }>): Promise<Map<string, number>> {
  const own = (c: { dynamicBidding: unknown }) => { const t = (c.dynamicBidding as { targetAcos?: unknown } | null)?.targetAcos; return typeof t === 'number' && t > 0 ? t * 100 : null }
  const rest = campaigns.filter((c) => own(c) === null).map((c) => c.id), view = await openStrategy(market), set = rest.length ? await view.forCampaigns(rest) : new Map()
  return new Map(campaigns.flatMap((c) => { const pct = own(c) ?? targetOf(set.get(c.id) ?? view.forMarket())?.targetAcosPct ?? null; return pct === null ? [] : [[c.id, pct] as const] }))
}

async function wordsOf(market: string, week: string, broken: boolean, lowPlace: number, away: Map<string, Away> | null, now: Date): Promise<AdsSearchRow[]> {
  const [found, seen, targets, blocks, spent, places, lists] = await Promise.all([
    prisma.$queryRawUnsafe<Array<Counts & { term: string; volume: number; our_asins: bigint }>>(sqpBySearch('s."marketplace" = $1 AND s."startDate" = $2::date'), market, week),
    prisma.searchQueryPerformance.findMany({ where: { marketplace: market, reportPeriod: 'WEEK', startDate: day(week), asin: { not: null }, impressionsBrand: { gt: 0 } }, orderBy: [{ impressionsBrand: 'desc' }, { asin: 'asc' }], select: { searchQuery: true, asin: true } }),
    prisma.adTarget.findMany({
      where: { isNegative: false, kind: 'KEYWORD', status: { not: 'ARCHIVED' }, adGroup: { status: { not: 'ARCHIVED' }, campaign: { marketplace: market, status: { not: 'ARCHIVED' } } } },
      select: { expressionValue: true, status: true, bidCents: true, suppressedFromBidCents: true, baseBidFromCents: true, adGroup: { select: { status: true, campaignId: true, campaign: { select: { status: true, dynamicBidding: true } } } } },
    }),
    prisma.adTarget.findMany({ where: { isNegative: true, status: 'ENABLED', expressionType: { contains: 'EXACT' }, adGroup: { campaign: { marketplace: market, status: 'ENABLED' } } }, select: { expressionValue: true, adGroup: { select: { campaignId: true } } } }),
    prisma.$queryRaw<Array<{ term: string; micros: bigint | null; clicks: bigint; orders: bigint | null; sales: bigint | null }>>(Prisma.sql`
      SELECT LOWER(x.query) AS term, SUM(x."costMicros") AS micros, SUM(x.clicks) AS clicks, SUM(x."orders7d") AS orders, SUM(x."sales7dCents") AS sales
      FROM "AmazonAdsSearchTerm" x WHERE x.marketplace = ${market} AND x.date >= ${new Date(+now - AD_DAYS * DAY)}
        AND LOWER(x.query) IN (SELECT DISTINCT LOWER(s."searchQuery") FROM "SearchQueryPerformance" s WHERE s.marketplace = ${market} AND s."reportPeriod" = 'WEEK' AND s."startDate" = ${day(week)})
      GROUP BY 1`),
    placesByWord(market), prisma.keywordWatchlistTerm.findMany({ where: { watchlist: { marketplace: market } }, select: { term: true } }),
  ])
  const words = new Set(found.map((r) => termKey(r.term))), onList = new Set(lists.map((l) => termKey(l.term))), best = new Map<string, string>()
  for (const s of seen) if (!best.has(termKey(s.searchQuery))) best.set(termKey(s.searchQuery), s.asin!)
  const mine = targets.map((t) => ({ ...t, word: termKey(t.expressionValue) })).filter((t) => words.has(t.word)), runs = (t: (typeof mine)[number]) => t.status === 'ENABLED' && t.adGroup.status === 'ENABLED' && t.adGroup.campaign.status === 'ENABLED'
  const bids = bidSums(mine.filter(runs).map((t) => ({ term: t.word, campaignId: t.adGroup.campaignId, bidCents: t.bidCents, suppressedFromBidCents: t.suppressedFromBidCents, baseBidFromCents: t.baseBidFromCents })))
  const goals = await goalsOf(market, [...new Map(mine.filter(runs).map((t) => [t.adGroup.campaignId, { id: t.adGroup.campaignId, dynamicBidding: t.adGroup.campaign.dynamicBidding }])).values()])
  const goalOf = new Map<string, number>(), off = new Map<string, number>(), blocked = new Map<string, Set<string>>()
  for (const t of mine) {
    if (!runs(t)) { off.set(t.word, (off.get(t.word) ?? 0) + 1); continue }
    const goal = goals.get(t.adGroup.campaignId)
    // Two campaigns with two goals: the stricter one, so that nobody is told to pay more over it.
    if (goal !== undefined) goalOf.set(t.word, Math.min(goal, goalOf.get(t.word) ?? goal))
  }
  for (const b of blocks) { const w = termKey(b.expressionValue); if (words.has(w)) (blocked.get(w) ?? blocked.set(w, new Set()).get(w)!).add(b.adGroup.campaignId) }
  const cost = new Map(spent.map((s) => [termKey(s.term), s])), placed = new Map(places.map((p) => [termKey(p.term), p]))
  return found.map((r): AdsSearchRow => {
    const word = termKey(r.term), id = searchIdOf(market, word), steps = stepsOf(r, broken), parts = steps.map(partOf), bid = bids.get(word), c = cost.get(word), p = placed.get(word), keywords = bid?.keywords ?? 0
    const spendCents = microsToCents(c?.micros ?? 0n), salesCents = Number(c?.sales ?? 0), ads = { clicks: Number(c?.clicks ?? 0), orders: Number(c?.orders ?? 0), spendCents, salesCents, acosPct: salesCents > 0 ? (spendCents / salesCents) * 100 : null }
    const topMix = p ? topMixOf(Number(p.top_impr), Number(p.rest_impr)) : null, views = parts[0] ?? null, noPlace = views === null ? 'no_number' as const : !p ? 'no_keyword' as const : topMix === null ? 'no_views' as const : null
    const goalPct = goalOf.get(word) ?? null, state = stateOf({ steps, keywords, ads, goalPct })
    return {
      id, market, word: r.term, volume: r.volume > 0 ? r.volume : null, steps, parts, keywords, campaigns: bid?.campaigns ?? 0, off: off.get(word) ?? 0, bidCents: bid?.bidCents ?? null, blocked: blocked.get(word)?.size ?? 0,
      products: Number(r.our_asins), best: best.get(word) ?? null, top: p && Number(p.is_den) > 0 ? Number(p.is_num) / Number(p.is_den) : null, topMix, byPlace: noPlace ? null : positionWeightedScore({ share: views, topMix, restWeight: lowPlace, basis: 'measured' }), noPlace,
      ads, goalPct, state, act: actOf(state, keywords), followed: onList.has(word), away: away?.get(awayKey(id)) ?? null,
    }
  })
}

export async function readMarket(q: { markets?: readonly string[] | null; week?: string | null; now?: Date }): Promise<AdsMarketAnswer> {
  const now = q.now ?? new Date(), may = await adsReadMarkets(), markets = q.markets ? may.filter((m) => q.markets!.includes(m)) : [...may]
  const [known, away, currencies] = await Promise.all([Promise.all(markets.map((m) => weeksIn(m, now))), marksOf('away', 'search:', now), marketCurrencyRows('AMAZON')])
  const week = weekFor(known, q.week ?? null), base = { week, weeks: weeksOf(known, WEEKS_TO_CHOOSE), awayUnread: away === null }
  if (!week) return { ...base, markets: [], rows: [], products: {} }

  const keys = weeksUntil(day(week)), sums = await prisma.$queryRawUnsafe<Array<Counts & { marketplace: string; week: Date; searches: bigint }>>(`
    SELECT x.marketplace, x.week, COUNT(*) AS searches, ${COLS.flatMap((c) => [`SUM(x.${c}_market) AS ${c}_market`, `SUM(x.${c}_ours) AS ${c}_ours`]).join(', ')}
    FROM (${sqpBySearch('s."marketplace" = ANY($1::text[]) AND s."startDate" >= $2::date AND s."startDate" <= $3::date')}) x GROUP BY 1, 2`, markets, keys[0], week)
  const sumOf = new Map(sums.map((s) => [`${s.marketplace}|${weekKey(s.week)}`, s]))
  const all = await Promise.all(known.map(async (k): Promise<{ of: AdsMarketOf; rows: AdsSearchRow[] }> => {
    const stateAt = (w: string) => k.periods.find((p) => p.week === w)?.state ?? 'none', broken = stateAt(week) === 'broken'
    const weight = await measurePositionWeight(k.market), [rows, advertised] = await Promise.all([
      stateAt(week) === 'none' ? [] : wordsOf(k.market, week, broken, weight.restWeight, away, now),
      prisma.adProductAd.findMany({ where: { asin: { not: null }, status: { not: 'ARCHIVED' }, adGroup: { campaign: { marketplace: k.market, status: { not: 'ARCHIVED' } } } }, select: { asin: true }, distinct: ['asin'] }),
    ])
    const placed = rows.filter((r) => r.topMix !== null && r.steps[0]!.ours !== null), views = placed.reduce((n, r) => n + r.steps[0]!.all, 0), counted = new Set(k.products(day(week)))
    return {
      rows,
      of: {
        market: k.market, currency: currencyOf('AMAZON', k.market, currencies) ?? 'EUR', counted: counted.size, advertised: new Set([...advertised.map((a) => a.asin!), ...counted]).size,
        weeks: keys.map((w) => { const s = sumOf.get(`${k.market}|${w}`), state = stateAt(w); return { week: w, state, searches: Number(s?.searches ?? 0), steps: s ? stepsOf(s, state === 'broken') : [] } }),
        byPlace: views ? placed.reduce((n, r) => n + r.steps[0]!.ours! * positionMultiplier(r.topMix!, weight.restWeight), 0) / views : null,
        lowPlaceCounts: weight.basis === 'measured' ? weight.restWeight : null,
      },
    }
  }))
  const rows = all.flatMap((a) => a.rows).sort((a, b) => b.steps[0]!.all - a.steps[0]!.all || a.id.localeCompare(b.id)), asins = [...new Set(rows.flatMap((r) => r.best ?? []))]
  const [named, families] = await Promise.all([productsByAsin(asins), familiesOfAsins(asins)])
  return { ...base, markets: all.map((a) => a.of), rows, products: Object.fromEntries(asins.map((a) => [a, { ...named[a]!, family: families.get(a.toUpperCase()) ?? null }])) }
}
