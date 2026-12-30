/** The history of a campaign, ad group or portfolio in plain words. Pure (`one.vitest.test.ts`). */
import type { AdsOneChange, AdsOneKind } from '@nexus/shared/ads-one'
import { money, percent } from '../_manager/format'
import { SETTER_WORDS } from '../_manager/levels'
import { valueWords } from '../_manager/why'

const n = (c: AdsOneChange, one: string, many: string) => (c.count > 1 ? `${c.count} ${many}` : one)
const of = (c: AdsOneChange, word: string) => (c.about ? `${word} of “${c.about}”` : word)
/** "bids,places" → "the bids and the places". */
const LOCK: Record<string, string> = { bids: 'the bids', places: 'the places', budget: 'the budget' }
const locked = (v: string | null) => (v ? v.split(',') : [])
const both = (list: string[]) => list.map((x) => LOCK[x] ?? x).join(' and ')
function lockWords(c: AdsOneChange): string {
  const [was, is] = [locked(c.before), locked(c.after)], shut = is.filter((x) => !was.includes(x)), open = was.filter((x) => !is.includes(x))
  return [shut.length && `Locked ${both(shut)}`, open.length && `${shut.length ? 'unlocked' : 'Unlocked'} ${both(open)}`].filter(Boolean).join(', ') || 'Your locks'
}
const WHAT: Record<AdsOneKind, (c: AdsOneChange) => string> = {
  budget: () => 'Budget a day', bid: (c) => (c.count > 1 ? `${c.count} bids` : of(c, 'Bid')), start_bid: (c) => of(c, 'Start bid'), status: (c) => (c.count > 1 ? `On or off, ${c.count} lines` : c.about ? `“${c.about}”, on or off` : 'On or off'), name: () => 'Name', portfolio: () => 'Portfolio',
  place_top: () => 'Place: top of search', place_rest: () => 'Place: rest of search', place_page: () => 'Place: product pages', places: () => 'Places', bidding_type: () => 'Bidding type', first_day: () => 'First day', last_day: () => 'Last day', target_acos: () => 'Target ACoS',
  locks: lockWords, limits_bid: () => 'Your lowest and highest bid', limits_budget: () => 'Your lowest and highest budget', limit_own: () => 'Limit for your own bids', cap: () => 'Cap of the portfolio', currency: () => 'Money of the budget', found: (c) => (c.about ? `“${c.about}” was found at the shop` : 'Found at the shop'),
  campaign_new: () => 'The campaign was made', group_new: (c) => `New ad group${c.about ? ` “${c.about}”` : ''}`, keyword_new: (c) => (c.about ? `New keyword “${c.about}”` : n(c, 'A new keyword', 'new keywords')), product_new: (c) => `New product to aim at${c.about ? `, ${c.about}` : ''}`, ad_new: (c) => `New ad${c.about ? `, ${c.about}` : ''}`, portfolio_new: () => 'The portfolio was made',
  block: (c) => (c.about ? `Blocked “${c.about}”` : n(c, 'A blocked word', 'blocked words')), block_gone: (c) => (c.about ? `“${c.about}” may show again` : 'A block was taken away'),
  kept_off: (c) => `${c.about ? `“${c.about}”` : 'It'} is kept off by you`, kept_off_over: (c) => `${c.about ? `“${c.about}”` : 'It'} is not kept off any more`, kept_off_no: (c) => `${c.about ? `“${c.about}”` : 'It'} stays off: you keep it off`,
  page_one_saw: () => 'The guard of page one looked', checked: () => 'Nexus checked it at the shop', harvest_place: () => 'Where new keywords go', picture: () => 'Picture of the ad', note: () => 'A note',
  rate: (c) => (c.count > 1 ? `Rate of ${c.count} listings` : of(c, 'Rate')), rate_cap: () => 'How the rate is set', keywords: (c) => n(c, 'A keyword', 'keywords'), listings_in: (c) => (c.about ? `“${c.about}” added` : `${n(c, 'A listing', 'listings')} added`), listings_out: (c) => (c.about ? `“${c.about}” taken out` : `${n(c, 'A listing', 'listings')} taken out`),
  may: () => 'May Nexus change it', stop_start: (c) => (c.about?.startsWith('eBay ') ? c.about : 'Stop and start'), rule_level: () => 'What the rule may do', helper: () => 'Setting of a helper', rule: () => 'Rule', schedule: () => 'Schedule', limit: () => 'Limit', protected: () => 'Protected word',
  copied: () => 'Copy of a campaign', accepted: () => 'Taken over from eBay', matched: () => 'Listing matched to a product', rule_switch: () => 'What Nexus may do', cost: () => 'Cost of the product', other: () => 'Another setting',
}
export const whatWords = (c: AdsOneChange): string => (WHAT[c.what] ?? WHAT.other)(c)

const ends = (c: AdsOneChange, v: string): string => {
  const [low, high] = v.split('|').map((x) => (x ? money(Number(x), c.currency) : null))
  return low && high ? (low === high ? low : `${low} to ${high}`) : high ? `up to ${high}` : low ? `from ${low}` : 'None'
}
const value = (c: AdsOneChange, v: string | null): string => (v == null || v === '' ? 'None' : c.what === 'limit_own' ? `${v} times the usual click` : c.unit === 'range' ? ends(c, v) : c.unit === 'money' && !Number.isNaN(Number(v)) ? money(Number(v), c.currency) : c.unit === 'percent' && !Number.isNaN(Number(v)) ? percent(Number(v), Number.isInteger(Number(v)) ? 0 : 1) : valueWords(v))
/** "€6.00 → €7.00"; "–" when the change has no two values. */
export function fromTo(c: AdsOneChange): string {
  if ((c.before == null && c.after == null) || c.what === 'locks') return '–'
  return c.before == null ? `→ ${value(c, c.after)}` : `${value(c, c.before)} → ${value(c, c.after)}`
}
export const whoWords = (c: AdsOneChange): string => (c.who.kind === 'claude' ? 'Claude' : c.who.kind === 'shop' ? 'At the shop' : SETTER_WORDS[c.who.kind])
export const SHOP_SAYS: Record<AdsOneChange['shop'], { word: string; tone: 'positive' | 'neutral' | 'info' | 'danger' }> = {
  arrived: { word: 'Arrived', tone: 'positive' }, on_its_way: { word: 'On its way', tone: 'info' }, refused: { word: 'Refused', tone: 'danger' }, stopped: { word: 'Stopped', tone: 'neutral' }, nexus: { word: 'In Nexus', tone: 'neutral' }, not_by_us: { word: 'Not by us', tone: 'neutral' }, test: { word: 'Test mode', tone: 'neutral' },
}
export type HistoryKind = 'all' | 'no_small' | 'refused' | 'past'
/** `past`: sent past a limit of the person; the reason of the change says so. */
export const fits = (c: AdsOneChange, who: string, kind: HistoryKind): boolean =>
  (who === 'all' || c.who.kind === who || (who === 'rule' && c.who.kind === 'engine')) && (kind === 'all' || (kind === 'no_small' ? c.what !== 'bid' : kind === 'refused' ? c.shop === 'refused' : /past (your|the|my) (own )?(limit|highest|lowest)|own limit|confirmed/i.test(c.why ?? '')))
export const backFor = (c: AdsOneChange, now = Date.now()): 'back' | 'late' | 'rule' | 'no' => (c.back.can === 'rule' ? 'rule' : c.back.can === 'no' ? 'no' : c.back.until && Date.parse(c.back.until) < now ? 'late' : 'back')
