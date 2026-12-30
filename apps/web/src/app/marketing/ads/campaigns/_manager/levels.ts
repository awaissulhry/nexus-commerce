/**
 * What the Ad Manager can show: the seven levels, their words, their filters and what a line of each can be sorted by.
 * Pure (`manager.vitest.test.ts`). The words of a person stand here once; the keys are the ones of the API
 * (`@nexus/shared/ads-manager`), so an address, a saved view and a question to the API all say the same.
 */
import { keywordWords } from '@nexus/shared/ads-manager'
import { dayWords } from './format'
import type { AdsManagerKind, AdsManagerLevel, AdsManagerRange, AdsManagerSetter, AdsManagerShopState, AdsManagerSort, AdsManagerStatus } from '@nexus/shared/ads-manager'

export const LEVELS: readonly AdsManagerLevel[] = ['products', 'portfolios', 'campaigns', 'groups', 'keywords', 'searches', 'ads']
export const LEVEL_WORDS: Record<AdsManagerLevel, { tab: string; many: string; one: string; search: string }> = {
  products: { tab: 'Products', many: 'products', one: 'product', search: 'Search a product' },
  portfolios: { tab: 'Portfolios', many: 'portfolios', one: 'portfolio', search: 'Search a portfolio' },
  campaigns: { tab: 'Campaigns', many: 'campaigns', one: 'campaign', search: 'Search a campaign' },
  groups: { tab: 'Ad groups', many: 'ad groups', one: 'ad group', search: 'Search an ad group' },
  keywords: { tab: 'Keywords', many: 'keywords', one: 'keyword', search: 'Search a keyword' },
  searches: { tab: 'Searches', many: 'searches', one: 'search', search: 'Search what buyers typed' },
  ads: { tab: 'Ads', many: 'ads', one: 'ad', search: 'Search a product or SKU' },
}
/** "Listings" when only eBay is looked at: there an ad is a listing. */
export const levelWords = (level: AdsManagerLevel, onlyEbay: boolean) =>
  level === 'ads' && onlyEbay ? { tab: 'Listings', many: 'listings', one: 'listing', search: 'Search a title or an eBay number' } : LEVEL_WORDS[level]

export const KIND_WORDS: Record<AdsManagerKind, string> = {
  sp_manual: 'Products · Manual', sp_auto: 'Products · Automatic', sb: 'Brands', sd: 'Display', tv: 'TV', ebay_general: 'General', ebay_priority: 'Priority',
  ebay_smart: 'Smart', ebay_offsite: 'Offsite', google: 'Google', meta: 'Meta', other: 'Other',
}
export const SHOP_WORDS: Record<AdsManagerShopState, string> = {
  shows: 'Shows', budget_used_up: 'Budget used up', portfolio_cap: 'Portfolio cap reached', no_stock: 'No stock', paused: 'Paused', not_complete: 'Not complete', payment: 'Payment failed',
  ended: 'Ended', not_started: 'Not started yet', draft: 'Draft', paused_by_shop: 'Paused by the shop', stopped_by_shop: 'Stopped by the shop', unknown: 'Not known',
}
/** What each word means, and what helps. `only`: a word one shop uses. */
export const SHOP_SAYS: Record<AdsManagerShopState, { says: string; only?: 'AMAZON' | 'EBAY' }> = {
  shows: { says: 'Buyers can see the ads.' },
  budget_used_up: { says: 'The budget of today is gone. The ads come back at midnight, or when you raise the budget.', only: 'AMAZON' },
  portfolio_cap: { says: 'The portfolio used all its money. Raise its cap, or wait for the next month.', only: 'AMAZON' },
  no_stock: { says: 'Nothing in stock. Nexus sees this in your own stock.' },
  paused: { says: 'Somebody paused it.' },
  not_complete: { says: 'Something is missing: a product, or a word. Open the campaign and add it.', only: 'AMAZON' },
  payment: { says: 'Amazon could not take the money. Repair the payment at Amazon: it stops all campaigns.', only: 'AMAZON' },
  ended: { says: 'The last day is over. Give it a new last day, or copy it.' },
  not_started: { says: 'The first day is still to come.', only: 'AMAZON' },
  draft: { says: 'It is built but was never started.', only: 'EBAY' },
  paused_by_shop: { says: 'eBay paused it, not you. Look in Seller Hub, Performance.', only: 'EBAY' },
  stopped_by_shop: { says: 'eBay stopped this campaign. Ask eBay why.', only: 'EBAY' },
  unknown: { says: 'The shop did not say yet. This does not mean that it is off.' },
}
export const shopTone = (s: AdsManagerShopState): 'positive' | 'neutral' | 'danger' | 'warning' =>
  s === 'shows' ? 'positive' : s === 'payment' || s === 'paused_by_shop' || s === 'stopped_by_shop' ? 'danger' : s === 'paused' || s === 'unknown' || s === 'draft' || s === 'not_started' || s === 'ended' ? 'neutral' : 'warning'
export const STATUS_WORDS: Record<AdsManagerStatus, string> = { on: 'On', sleeping: 'Sleeping', paused: 'Paused', archived: 'Archived', ended: 'Ended', draft: 'Draft' }
export const SETTER_WORDS: Record<AdsManagerSetter, string> = { person: 'You', rule: 'Rule', plan: 'Hourly plan', brain: 'Brain', engine: 'Nexus', shop: 'The shop', nobody: 'Nobody' }
export const MATCH_WORDS: Record<string, string> = { exact: 'Exact', phrase: 'Phrase', broad: 'Broad', product: 'Product', auto: 'Automatic', audience: 'Audience', other: 'Other' }

// ── filters ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface PickFilter { key: string; label: string; kind: 'pick'; one?: true; options: ReadonlyArray<readonly [string, string]> | 'products' | 'portfolios' | 'campaigns' | 'groups' }
export interface RangeFilter { key: AdsManagerRange; label: string; kind: 'range'; unit: '€' | '%' | '' }
export type ManagerFilter = PickFilter | RangeFilter

const pick = (key: string, label: string, options: PickFilter['options'], one?: true): PickFilter => ({ key, label, kind: 'pick', options, ...(one ? { one } : {}) })
const range = (key: AdsManagerRange, label: string, unit: RangeFilter['unit'] = ''): RangeFilter => ({ key, label, kind: 'range', unit })
const entries = <K extends string>(words: Record<K, string>, keys: readonly K[] = Object.keys(words) as K[]) => keys.map((k) => [k, words[k]] as const)

const PRODUCT = pick('product', 'Product', 'products'), PORTFOLIO = pick('portfolio', 'Portfolio', 'portfolios'), CAMPAIGN = pick('campaign', 'Campaign', 'campaigns')
/** Offered on the page of one campaign: its ad groups. */
export const GROUP = pick('group', 'Ad group', 'groups')
/** These name what a page about one campaign or portfolio is about already. */
export const NAMES_ITSELF: Record<'campaign' | 'group' | 'portfolio', readonly string[]> = { campaign: ['campaign', 'product', 'portfolio', 'kind', 'may'], group: ['campaign', 'product', 'portfolio', 'kind', 'may', 'group'], portfolio: ['portfolio'] }
const STATUS = pick('status', 'Status', [...entries(STATUS_WORDS), ['budget_used_up', 'Budget used up']])
const KIND = pick('kind', 'Type', [
  ['sp_manual', 'Products, manual'], ['sp_auto', 'Products, automatic'], ['sb', 'Brands'], ['sd', 'Display'], ['tv', 'TV'], ['ebay_general', 'eBay General'], ['ebay_priority', 'eBay Priority'], ['ebay_smart', 'eBay Smart'], ['ebay_offsite', 'eBay Offsite'],
])
const MAY = pick('may', 'Nexus may write', [['yes', 'Yes'], ['only_you', 'No, only you'], ['read', 'No, only read']])
const WHO = pick('who', 'Who sets it', entries(SETTER_WORDS))
const LOW = pick('low', 'Bids', [['yes', 'Very low now'], ['no', 'As usual']], true)
const NUMBERS: RangeFilter[] = [
  range('spend', 'Spend', '€'), range('sales', 'Sales', '€'), range('acos', 'ACoS', '%'), range('roas', 'ROAS'), range('orders', 'Orders'), range('clicks', 'Clicks'), range('cpc', 'Price of a click', '€'),
  range('ctr', 'Clicks of 100 views', '%'), range('cvr', 'Orders of 100 clicks', '%'), range('views', 'Views'),
]

/** The chips in the bar, and what is behind "More filters". */
export const FILTERS: Record<AdsManagerLevel, { chips: ManagerFilter[]; more: ManagerFilter[] }> = {
  products: {
    chips: [pick('show', 'Show', [['loses_money', 'Loses money'], ['low_stock', 'Stock under 14 days'], ['no_ads', 'No ads yet']])],
    more: NUMBERS.filter((r) => ['spend', 'orders', 'clicks', 'views'].includes(r.key)),
  },
  portfolios: {
    chips: [pick('cap', 'Cap', [['has', 'Has a cap'], ['none', 'No cap'], ['over_90', 'Over 90% used']]), pick('show', 'Show', [['only_in_nexus', 'Only in Nexus']])],
    more: [range('budget', 'Budgets a day', '€'), ...NUMBERS],
  },
  campaigns: {
    chips: [PRODUCT, PORTFOLIO, STATUS],
    more: [
      KIND, CAMPAIGN, pick('shop', 'At the shop', entries(SHOP_WORDS)), LOW, pick('lock', 'Locked parts', [['places', 'Places'], ['bids', 'Bids'], ['budget', 'Budget'], ['none', 'Nothing']]),
      pick('hide', 'eBay listings', [['gone', 'Gone from eBay'], ['no_stock', 'Hidden, no stock'], ['budget_yesterday', 'Budget nearly used up yesterday']]), MAY,
      pick('self', 'Bids by itself', [['on', 'On'], ['off', 'Off']], true), pick('rule', 'Rules', [['yes', 'Has a rule'], ['no', 'Has no rule']], true), WHO,
      range('budget', 'Budget a day', '€'), range('target', 'Target ACoS', '%'), ...NUMBERS,
    ],
  },
  groups: { chips: [PRODUCT, PORTFOLIO, STATUS], more: [KIND, CAMPAIGN, MAY, range('bid', 'Start bid', '€'), ...NUMBERS] },
  keywords: { chips: [PRODUCT, PORTFOLIO, pick('match', 'Match', entries(MATCH_WORDS)), WHO], more: [STATUS, KIND, CAMPAIGN, LOW, MAY, range('bid', 'Bid', '€'), range('target', 'Target ACoS', '%'), ...NUMBERS] },
  searches: {
    chips: [pick('state', 'State', [['new', 'New'], ['keyword', 'Is a keyword'], ['blocked', 'Blocked']]), pick('job', 'Show', [['sold_no_keyword', 'Sold, no keyword yet'], ['clicks_no_sale', 'Clicks, no sale']], true), PRODUCT, PORTFOLIO],
    more: [CAMPAIGN, pick('match', 'Came in by', entries(MATCH_WORDS)), ...NUMBERS],
  },
  ads: { chips: [PRODUCT, PORTFOLIO, STATUS], more: [KIND, CAMPAIGN, pick('hide', 'eBay listings', [['gone', 'Gone from eBay'], ['no_stock', 'Hidden, no stock']]), MAY, ...NUMBERS] },
}
const BELOW: ReadonlySet<AdsManagerLevel> = new Set(['keywords', 'searches', 'ads'])
export const filtersOf = (level: AdsManagerLevel): ManagerFilter[] => [...FILTERS[level].chips, ...FILTERS[level].more, ...(BELOW.has(level) ? [GROUP] : [])]

/** The order a level starts with: the most ads cost first. */
export const START_SORT: { sort: AdsManagerSort; dir: 'asc' | 'desc' } = { sort: 'spend', dir: 'desc' }

export { keywordWords } from '@nexus/shared/ads-manager'
/** Amazon's four automatic aims come as products; for a person they are automatic. */
export const matchOf = (l: { name: string; match: string }): string => (keywordWords(l.name) !== l.name ? 'Automatic' : MATCH_WORDS[l.match] ?? l.match)

/** A stop is over, and the old bids are still on their way to the shop. (`goingBack` comes from the server when it knows it.) */
export const isGoingBack = (low: object | null | undefined): boolean => !!low && (low as { goingBack?: boolean }).goingBack === true
/** "Paused by Nexus until 1 January": the month limit holds it off. */
export const limitPauseWords = (p: { backOn: string; coming?: true; asks?: true }): string => (p.asks ? 'Off, waits for your choice' : p.coming ? 'Nexus brings it back' : `Paused by Nexus until ${dayWords(p.backOn)}`)
export const limitPauseWhy = (p: { asks?: true }): string => p.asks ? 'Amazon gave no answer when Nexus switched it at the month limit, so nobody knows if Nexus or a person switched it off. Turn it on here, or press “Leave it off” in the Budget Manager'
  : 'Its market is at its month limit, and very low bids do not stop it. It comes back by itself. Turn it on, and it stays on for the rest of the month'
/** No stop holds it, and Amazon does not take the old bid: its reason. A person sets another one; of Display only at Amazon. */
export const refusedLow = (low: object | null | undefined): string | null => (low as { refused?: string } | null | undefined)?.refused ?? null
export const refusedSays = (why: string, kind: AdsManagerKind): string => `The stop is over, but Amazon refuses the old bid: “${why.replace(/\.$/, '')}”. It stays low until you set ${kind === 'sd' ? 'another bid at Amazon' : 'a bid that Amazon takes'}`
export const lowShort = (low: object): string => (isGoingBack(low) ? 'Old bids are coming back' : 'Bids very low')
