/** Made-up answers for the tests of this folder. */
import type { BidChange, RankLine, SearchRow, ShareAnswer, WeekRow, WeeksAnswer } from './rankTypes'

export const WEEKS = ['2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06']
export const search = (query: string, o: Partial<SearchRow> = {}): SearchRow => ({
  query, marketVolume: 1200, marketImpressions: 20_000, ourImpressions: 800, marketClicks: 400, ourClicks: 20, share: 0.04, clickShare: 0.05, priorShare: 0.03, deltaPt: 1, lowConfidence: false, lowConfidenceClicks: false, asinsCompeting: 2, bestSearchQueryScore: 3, state: 'measured', lastSeen: null, branded: false,
  ad: { impressions: 900, clicks: 40, spendCents: 1500, cpcCents: 38, spendShare: 0.12, campaigns: 1 }, signals: [], unbid: false, ...o,
})
export const week = (o: Partial<WeekRow> = {}): WeekRow => ({ searches: [900, null, 1000, 1200], views: [18_000, null, 20_000, 20_000], shares: [0.02, null, 0.03, 0.04], cartShare: 0.06, orderShare: 0.1, products: 2, best: { asin: 'B0A', share: 0.03, score: 3 }, ...o })
export const share = (rows: SearchRow[], o: Partial<ShareAnswer['period']> = {}): ShareAnswer => ({
  scope: { market: 'IT', resolved: { campaigns: 9, campaignsInMarket: 12, campaignsWithoutPortfolio: 4, asins: 40, asinsWithSqpRows: 6 } },
  period: { asOf: '2026-12-06', rows: 168, threshold: 84, truncated: false, reason: 'complete', rejection: null, override: { active: null, refused: null, gateAsOf: '2026-12-06', belowBar: false, pctOfBar: null }, available: WEEKS.map((asOf) => ({ asOf, rows: 168, asins: 6 })).reverse(), prior: { asOf: '2026-11-29', gapDays: 7 }, ...o },
  freshness: { sqp: { latest: '2026-12-06' }, ads: { latest: '2026-12-22', ageDays: 2 } }, adWindowDays: 30, rows, total: rows.length,
})
export const weeks = (rows: Record<string, WeekRow>, o: Partial<WeeksAnswer> = {}): WeeksAnswer => ({
  market: 'IT', weeks: WEEKS.map((w, i) => ({ week: w, state: i === 1 ? 'none' : 'full', searches: 40, products: 6 })), rows, products: { B0A: { id: 'p1', sku: 'JACKET-1', name: 'Race jacket', image: null } }, bids: { 'race jacket': { keywords: 3, campaigns: 2, bidCents: 45 } }, spent: { 'race jacket': { spendCents: 700, clicks: 12, orders: 1 } },
  other: [], older: {}, lists: [{ id: 'l1', name: 'Main words', isDefault: true, source: 'manual', words: ['race jacket', 'heated vest'] }], waiting: [], top: null, ...o,
})
export const line = (id: string, o: Partial<RankLine> = {}): RankLine => ({ id, campaignId: `c-${id}`, campaign: `Campaign ${id}`, adGroupId: `g-${id}`, adGroup: 'Group 1', match: 'EXACT', bidCents: 40, normalCents: 40, maxCents: 100, minCents: null, open: true, state: 'runs', spendCents: 3000, clicks: 80, orders: 2, ...o })
export const changed = (id: string, o: Partial<BidChange> = {}): BidChange => ({ id, at: '2026-12-20T09:20:10.000Z', actor: 'user:u1', source: 'operator', origin: { kind: 'manual', name: '' }, entity: { id: `t-${id}`, name: 'race jacket' }, campaign: { id: `c-${id}`, name: `Campaign ${id}` }, field: 'bid', oldValue: '40', newValue: '44', reason: null, delivery: { state: 'APPLIED', lastError: null }, undoActionLogId: `log-${id}`, undo: { eligible: true, reason: null, groupedWith: 2, changeSetId: 'set-1' }, ...o })
