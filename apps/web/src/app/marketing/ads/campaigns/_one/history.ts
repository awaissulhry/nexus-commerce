/** The history of a campaign, ad group or portfolio in plain words. Pure (`one.vitest.test.ts`). */
import type { AdsOneChange } from '@nexus/shared/ads-one'
import { money, percent } from '../_manager/format'
import { SETTER_WORDS } from '../_manager/levels'

const n = (c: AdsOneChange, one: string, many: string) => (c.count > 1 ? `${c.count} ${many}` : one)
const of = (c: AdsOneChange, word: string) => (c.about ? `${word} of “${c.about}”` : word)
const WHAT: Record<string, (c: AdsOneChange) => string> = {
  budget: () => 'Budget a day', bid: (c) => (c.count > 1 ? `${c.count} bids` : of(c, 'Bid')), start_bid: (c) => of(c, 'Start bid'), status: (c) => (c.count > 1 ? `On or off, ${c.count} lines` : c.about ? `“${c.about}”, on or off` : 'On or off'), name: () => 'Name', portfolio: () => 'Portfolio',
  place_top: () => 'Place: top of search', place_rest: () => 'Place: rest of search', place_page: () => 'Place: product pages', places: () => 'Places', bidding_type: () => 'Bidding type', last_day: () => 'Last day', target_acos: () => 'Target ACoS', goal: () => 'Bid goal', limits: () => 'Your limits', locks: () => 'Your locks', may: () => 'Nexus may write', low: () => 'Bids very low',
  keyword_new: (c) => (c.about ? `New keyword “${c.about}”` : n(c, 'A new keyword', 'new keywords')), product_new: (c) => `New product to aim at${c.about ? `, ${c.about}` : ''}`, block: (c) => (c.about ? `Blocked “${c.about}”` : n(c, 'A blocked word', 'blocked words')), ad_new: (c) => `New ad${c.about ? `, ${c.about}` : ''}`, group_new: (c) => `New ad group${c.about ? ` “${c.about}”` : ''}`,
  rate: (c) => (c.count > 1 ? `Rate of ${c.count} listings` : of(c, 'Rate')), rate_way: () => 'How the rate is set', keywords: (c) => n(c, 'A keyword', 'keywords'), listings_in: (c) => `${n(c, 'A listing', 'listings')} added`, listings_out: (c) => (c.about ? `“${c.about}” taken out` : `${n(c, 'A listing', 'listings')} taken out`), accepted: () => 'Taken over from eBay', automation: () => 'What Nexus may do', campaign_new: () => 'The campaign was made',
}
/** What was changed. A kind nobody gave words yet says its own name, in words. */
export const whatWords = (c: AdsOneChange): string => WHAT[c.what]?.(c) ?? c.what.replace(/[_-]+/g, ' ').replace(/^./, (x) => x.toUpperCase())

const VALUE: Record<string, string> = {
  ENABLED: 'On', RUNNING: 'On', ACTIVE: 'On', PAUSED: 'Paused', ARCHIVED: 'Archived', ENDED: 'Ended', true: 'Yes', false: 'No', LEGACY_FOR_SALES: 'Down only', AUTO_FOR_SALES: 'Up and down', MANUAL: 'Fixed', TARGET_ACOS: 'Target ACoS', MAX_IMPRESSIONS: 'Most views', MAX_ORDERS: 'Most orders', INHERIT: 'Like all of eBay', SUGGEST: 'Ask me', AUTO: 'Auto', OFF: 'Off', FIXED: 'My own rates', DYNAMIC: 'eBay’s rate',
}
const value = (c: AdsOneChange, v: string | null): string => (v == null || v === '' ? 'None' : c.unit === 'money' && !Number.isNaN(Number(v)) ? money(Number(v), c.currency) : c.unit === 'percent' && !Number.isNaN(Number(v)) ? percent(Number(v), Number.isInteger(Number(v)) ? 0 : 1) : VALUE[v] ?? v)
/** "€6.00 → €7.00"; "–" when the change has no two values. */
export function fromTo(c: AdsOneChange): string {
  if (c.before == null && c.after == null) return '–'
  return c.before == null ? `→ ${value(c, c.after)}` : `${value(c, c.before)} → ${value(c, c.after)}`
}
export const whoWords = (c: AdsOneChange): string => (c.who.kind === 'claude' ? 'Claude' : c.who.kind === 'shop' ? 'At the shop' : SETTER_WORDS[c.who.kind])
export const SHOP_SAYS: Record<AdsOneChange['shop'], { word: string; tone: 'positive' | 'neutral' | 'info' | 'danger' }> = {
  arrived: { word: 'Arrived', tone: 'positive' }, on_its_way: { word: 'On its way', tone: 'info' }, refused: { word: 'Refused', tone: 'danger' }, nexus: { word: 'In Nexus', tone: 'neutral' }, not_by_us: { word: 'Not by us', tone: 'neutral' }, test: { word: 'Test mode', tone: 'neutral' },
}
export type HistoryKind = 'all' | 'no_small' | 'refused' | 'past'
/** `past`: sent past a limit of the person; the reason of the change says so. */
export const fits = (c: AdsOneChange, who: string, kind: HistoryKind): boolean =>
  (who === 'all' || c.who.kind === who || (who === 'rule' && c.who.kind === 'engine')) && (kind === 'all' || (kind === 'no_small' ? c.what !== 'bid' : kind === 'refused' ? c.shop === 'refused' : /past (your|the|my) (own )?(limit|highest|lowest)|own limit|confirmed/i.test(c.why ?? '')))
export const backFor = (c: AdsOneChange, now = Date.now()): 'back' | 'late' | 'rule' | 'no' => (c.back.can === 'rule' ? 'rule' : c.back.can === 'no' ? 'no' : c.back.until && Date.parse(c.back.until) < now ? 'late' : 'back')
