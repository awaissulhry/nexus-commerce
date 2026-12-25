/** Ads settings › Limits in words: a line and its numbers, what a limit stopped, how much of a month is over. Pure (`limitWords.vitest.test.ts`). */
import type { AdsLimitRow, AdsLimitsAnswer, AdsLimitValue, AdsRaiseLimit } from '@nexus/shared/ads-settings'
import { adsMarketName } from '@nexus/shared/ads-places'
import { money, percent } from '../campaigns/_manager/format'

export type Kind = 'target' | 'lo' | 'hi' | 'step'
/** The highest bid that holds: of two limits the lower one, of two lowest bids the higher one. `old`: the older limit is the one that holds. */
export function bidOf(r: AdsLimitRow, k: 'lo' | 'hi'): { value: number; from: string | null; old: boolean } | null | undefined {
  const own = k === 'hi' ? r.maxBidCents : r.minBidCents, older = k === 'hi' ? r.older?.maxBidCents : r.older?.minBidCents
  if (own === undefined) return undefined
  if (older != null && (!own || (k === 'hi' ? older < own.value : older > own.value))) return { value: older, from: null, old: true }
  return own ? { ...own, old: false } : null
}
export interface Shown { words: string; /** "from Italy"; null: its own. */ under: string | null; own: boolean }
const from = (v: AdsLimitValue) => (v.from === null ? null : `from ${/^[A-Z]{2}$/.test(v.from) ? adsMarketName(v.from) : v.from}`)
export function shownOf(r: AdsLimitRow, k: Kind): Shown {
  if (k === 'lo' || k === 'hi') {
    const b = bidOf(r, k)
    return b === undefined ? { words: 'Hidden', under: null, own: false } : !b ? { words: 'Not set', under: null, own: false } : { words: money(b.value, r.currency), under: b.old ? 'from the old limits' : from(b), own: !b.old && b.from === null }
  }
  const v = k === 'target' ? r.targetAcosPct : r.maxChangePct
  return v === undefined ? { words: 'Hidden', under: null, own: false } : !v ? { words: 'Not set', under: null, own: false } : { words: percent(v.value, 0), under: from(v), own: v.from === null }
}
export const lineName = (r: Pick<AdsLimitRow, 'level' | 'name'>): string => (r.level === 'MARKET' ? adsMarketName(r.name) : r.name)
export const lineSays = (r: Pick<AdsLimitRow, 'level' | 'market' | 'gone'>): string => (r.gone ? 'It is gone: these numbers hold nothing' : r.level === 'MARKET' ? 'Whole market' : `${r.level === 'CATEGORY' ? 'Category' : 'Product'}, only in ${adsMarketName(r.market)}`)
/** Every market, then what has own numbers in it. */
export const inOrder = (a: Pick<AdsLimitsAnswer, 'markets' | 'rows'>): AdsLimitRow[] => a.markets.flatMap((m) => { const own = a.rows.filter((r) => r.market === m.code); return [...own.filter((r) => r.level === 'MARKET'), ...own.filter((r) => r.level === 'CATEGORY'), ...own.filter((r) => r.level === 'PRODUCT')] })
/** Money goes faster than the days: more than 5 points ahead. */
export const tooFast = (spent: number, cap: number, day: number, days: number): boolean => cap > 0 && days > 0 && spent / cap > day / days + 0.05

export const STAGE: Readonly<Record<string, string>> = { LAUNCH: 'Launch', GROW: 'Grow', PROFIT: 'Earn', CLEAR_STOCK: 'Sell out', DEFEND: 'Defend' }
export const stageWord = (s: string | null): string => (s ? STAGE[s] ?? s : 'Not set')

const GATE: Readonly<Record<string, string>> = {
  value_cap: 'Biggest single change', portfolio_cap_limit: 'Limit of a portfolio', daily_cap: 'Most changes in a day', entity_bounds: 'Lowest or highest bid, or budget', keyword_protected: 'Protected word', product_protected: 'Protected product', spend_ceiling: 'Budgets up in a day', budget_day_move: 'A budget in one day, −30% to +50%', needs_confirmation: 'Your own limit, by your own hand',
}
export const gateWord = (by: string): string => GATE[by] ?? 'A limit'
export const GRAIN: Readonly<Record<AdsRaiseLimit['grain'], string>> = { MARKET: 'Market', PORTFOLIO: 'Portfolio', LINE: 'Product, all sizes', CAMPAIGN: 'Campaign' }
/** "the IT market" was written for a sentence of the server; here a name stands. */
export const raiseName = (c: Pick<AdsRaiseLimit, 'grain' | 'label' | 'scopeId'>): string => (c.grain === 'MARKET' ? adsMarketName(c.scopeId) : c.label.replace(/^the (.*) (portfolio|line|market)$/, '$1'))
