/**
 * Analytics, "We against ourselves" (GET /api/advertising/insight/clashes): the searches where two running campaigns of ours show the
 * same product, who stays and what the others cost. The rule who stays is the one of the engine (keyword-conflicts.service.ts).
 */
import type { AdsClash, AdsClashesAnswer } from '@nexus/shared/ads-insight'
import prisma from '../../../db.js'
import { marketCurrencyRows } from '../../pim/market-currency.js'
import { getAccountKeywordContests, type KeywordContest } from '../ads-keyword-contests.service.js'
import { adsReadMarkets } from '../ads-markets.service.js'
import { picturesOf } from '../harvest/numbers.js'
import { currencyOf } from '../places/amazon.js'
import { marksOf } from './market.js'

export const CLASH_DAYS = 30
const ALL = 5_000
export const clashIdOf = (market: string, c: Pick<KeywordContest, 'matchType' | 'productId' | 'term'>): string => `${market}|${c.matchType}|${c.productId ?? '-'}|${c.term}`
/** The market of such an id; null when it is none. */
export const marketOfClash = (id: string): string | null => /^([A-Z]{2,20})\|[A-Z]+\|[^|]+\|./.exec(id)?.[1] ?? null
/** The key of the mark "Leave it so". */
export const leftKey = (id: string): string => `clash:${id}`
const pct = (v: number | null) => (v === null ? null : v * 100)

export async function readClashes(q: { markets?: readonly string[] | null; now?: Date }): Promise<AdsClashesAnswer> {
  const now = q.now ?? new Date(), may = await adsReadMarkets(), markets = q.markets ? may.filter((m) => q.markets!.includes(m)) : [...may]
  const [boards, left, currencies] = await Promise.all([Promise.all(markets.map((m) => getAccountKeywordContests({ marketplace: m, windowDays: CLASH_DAYS, limit: ALL }))), marksOf('left', 'clash:', now), marketCurrencyRows('AMAZON')])
  const ids = [...new Set(boards.flatMap((b) => b.contests.flatMap((c) => c.productId ?? [])))]
  const [products, pictures] = await Promise.all([prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, sku: true } }), picturesOf(ids)]), named = new Map(products.map((p) => [p.id, p]))
  const clashes = boards.flatMap((b) => b.contests.map((c): AdsClash => {
    const id = clashIdOf(b.marketplace, c), p = c.productId ? named.get(c.productId) : null, stay = c.contenders.find((x) => x.campaignId === c.championId)!, mark = left?.get(leftKey(id)) ?? null
    return {
      id, market: b.marketplace, currency: currencyOf('AMAZON', b.marketplace, currencies) ?? 'EUR', word: c.term, match: c.matchType, product: p ? { id: p.id, name: p.name, sku: p.sku, image: pictures[p.id] ?? null } : null,
      stay: c.championId, why: { by: stay.acos !== null && stay.orders > 0 ? 'acos' : c.championHasEvidence ? 'spent' : 'bid', clicks: stay.clicks },
      sides: c.contenders.map((x) => ({
        campaign: { id: x.campaignId, name: x.campaignName }, portfolio: x.portfolioId ? x.portfolioName : null, groups: x.adGroupIds, targets: x.targetIds, bidCents: x.bidCents, top: x.tosBias, views: x.impressions, clicks: x.clicks, orders: x.orders,
        spendCents: x.spendCents, salesCents: x.salesCents, acosPct: pct(x.acos), alsoSells: x.alsoSells, runs: x.runs,
      })),
      secondCents: c.contenders.filter((x) => x.runs && x.campaignId !== c.championId).reduce((n, x) => n + x.spendCents, 0),
      // Without a known product nobody can say that they are rivals at all.
      clear: c.clear, portfolios: c.portfolios + Number(c.unportfolioed), bothTop: c.bothTop, left: mark && { at: mark.at, by: mark.by },
    }
  })).sort((a, b) => b.secondCents! - a.secondCents! || a.id.localeCompare(b.id))
  return {
    days: CLASH_DAYS, read: Math.max(0, ...boards.map((b) => b.daysWithData)), clashes, leftUnread: left === null,
    totals: boards.map((b) => {
      const mine = clashes.filter((c) => c.market === b.marketplace && !c.left)
      return { market: b.marketplace, currency: currencyOf('AMAZON', b.marketplace, currencies) ?? 'EUR', clashes: mine.length, clear: mine.filter((c) => c.clear === 'clear').length, campaigns: new Set(mine.flatMap((c) => c.sides.filter((s) => s.runs).map((s) => s.campaign.id))).size, twoPortfolios: mine.filter((c) => c.portfolios > 1).length, spentCents: b.totals.spend30dCents, secondCents: b.totals.challengerSpend30dCents }
    }),
  }
}
