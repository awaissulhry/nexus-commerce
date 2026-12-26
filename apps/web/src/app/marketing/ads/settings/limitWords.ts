/** Ads settings › Limits in words: a line and its numbers, what a limit stopped, how much of a month is over. Pure (`limitWords.vitest.test.ts`). */
import type { AdsBidSide, AdsLimitRow, AdsLimitsAnswer, AdsLimitValue, AdsOlderLook, AdsOlderMove, AdsRaiseLimit } from '@nexus/shared/ads-settings'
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

const GATE: Readonly<Record<string, string>> = {
  value_cap: 'Biggest single change', portfolio_cap_limit: 'Limit of a portfolio', daily_cap: 'Most changes in a day', entity_bounds: 'Lowest or highest bid, or budget', keyword_protected: 'Protected word', product_protected: 'Protected product', spend_ceiling: 'Budgets up in a day', budget_day_move: 'A budget in one day, −30% to +50%', needs_confirmation: 'Your own limit, by your own hand',
}
export const gateWord = (by: string): string => GATE[by] ?? 'A limit'
export const GRAIN: Readonly<Record<AdsRaiseLimit['grain'], string>> = { MARKET: 'Market', PORTFOLIO: 'Portfolio', LINE: 'Product, all sizes', CAMPAIGN: 'Campaign' }
/** "the IT market" was written for a sentence of the server; here a name stands. */
export const raiseName = (c: Pick<AdsRaiseLimit, 'grain' | 'label' | 'scopeId'>): string => (c.grain === 'MARKET' ? adsMarketName(c.scopeId) : c.label.replace(/^the (.*) (portfolio|line|market)$/, '$1'))

// ── a number that is not right ──
/** The part of the window where a field stands, and its name there. */
const AT: Readonly<Record<string, readonly [tab: string, part: string, name: string]>> = {
  goal: ['money', 'Money and bids', 'Stage'], goalNote: ['money', 'Money and bids', 'Why'], target: ['money', 'Money and bids', 'Target'], monthlySpendCapCents: ['money', 'Money and bids', 'Money a month'], minBidCents: ['money', 'Money and bids', 'Lowest bid'], maxBidCents: ['money', 'Money and bids', 'Highest bid'],
  maxChangePct: ['money', 'Money and bids', 'Biggest step of a bid'], maxActionsPerRun: ['money', 'Money and bids', 'Most changes in one check'], harvest: ['words', 'Harvest and block', 'Make a search a keyword'], negate: ['words', 'Harvest and block', 'Block a search'],
  stop: ['stop', 'Stops', 'Bid while stopped'], protect: ['stop', 'Stops', 'Protected'], reviewEveryDays: ['stop', 'Stops', 'Look at these numbers again'], claudeAutonomy: ['claude', 'Claude', 'What Claude may do'],
}
export const tabOf = (field: string): string => AT[field]?.[0] ?? 'money'
/** "“Highest bid” in Money and bids is not right": which one, and where it stands. */
export const whereWrong = (field: string): string => { const at = AT[field]; return at ? `“${at[2]}” in ${at[1]} is not right` : 'One number is not right' }

// ── the older limit of a market, taken over ──
/** A lowest and a highest bid in cents; null: none. */
export type BidLimits = Record<AdsBidSide, number | null>
export const olderOf = (r: Pick<AdsLimitRow, 'older'>): BidLimits | null => (r.older && (r.older.minBidCents != null || r.older.maxBidCents != null) ? { min: r.older.minBidCents ?? null, max: r.older.maxBidCents ?? null } : null)
/** What "Take it over" writes: on each side the stricter of the two, which is the one that holds. */
export const takenOver = (own: BidLimits, older: BidLimits): BidLimits => ({ min: own.min === null ? older.min : older.min === null ? own.min : Math.max(own.min, older.min), max: own.max === null ? older.max : older.max === null ? own.max : Math.min(own.max, older.max) })
/** Can a bid go higher when the older limit goes? */
export const lifts = (l: AdsOlderLook): boolean => l.up > 0 || l.plain.some((p) => p.up)
const SIDE: Readonly<Record<AdsBidSide, string>> = { min: 'Lowest bid', max: 'Highest bid' }, bidWords = (v: number | null | undefined, cur: string, none: string) => (v === undefined ? '–' : v === null ? none : money(v, cur))
export interface LimitLine { id: string; what: string; now: string; next: string; more: boolean | null }
/** The two sides for an ad without a limit of its own: from the limit that holds now, whichever of the two places it stands in. */
export const plainLines = (l: AdsOlderLook, cur: string): LimitLine[] => l.plain.map((p) => ({ id: `old:${p.side}`, what: SIDE[p.side], now: bidWords(p.fromCents, cur, 'Not set'), next: bidWords(p.toCents, cur, 'No limit is left'), more: p.fromCents === p.toCents ? null : p.up }))
const OWNER: Readonly<Record<AdsOlderMove['by'], string>> = { market: 'The market', campaign: 'Its own limit', portfolio: 'Portfolio', line: 'Product, all sizes', category: 'Category', product: 'Product' }
export const moveLine = (m: AdsOlderMove, cur: string) => ({ id: `${m.campaignId}:${m.side}`, campaign: m.campaign, own: m.name ? `${OWNER[m.by]} “${m.name}”` : OWNER[m.by], what: SIDE[m.side], now: bidWords(m.fromCents, cur, 'Not set'), next: bidWords(m.toCents, cur, 'No limit'), more: m.up })
const camps = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'campaign' : 'campaigns'}`
/** What the button does, before it is pressed. "Nothing changes" stands here only when it is true. */
export function takeOverSays(l: AdsOlderLook): string {
  const does = '“Take it over” writes it here and takes the old one away with the same save'
  if (!l.total && !l.plain.some((p) => p.fromCents !== p.toCents)) return `${does}: nothing changes for your ads, and there is one place afterwards.`
  return `${does}. That changes something for ${camps(l.total)} with a limit of ${l.total === 1 ? 'its' : 'their'} own${l.up ? `: in ${l.up === l.total ? (l.total === 1 ? 'it' : 'all of them') : `${l.up} of them`} bids can go higher` : ''}. The old limit gives way to such a limit, the new one does not. You see each one before you save. Or leave it: then all stays as it is.`
}
/** The older limit goes on holding beside the new number: what it still stops. Null: the new number is the stricter one, or there is no older one. */
export function stillHolds(older: BidLimits | null, next: BidLimits, cur: string): string | null {
  const held = older ? [older.max !== null && (next.max === null || older.max < next.max) && `highest bid ${money(older.max, cur)}`, older.min !== null && (next.min === null || older.min > next.min) && `lowest bid ${money(older.min, cur)}`].filter(Boolean) : []
  return held.length ? `The older limit of this market goes on holding: ${held.join(', ')}. The stricter of the two counts. To end that, press “Take it over” first.` : null
}
