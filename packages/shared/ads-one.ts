/**
 * ads-one.ts — the page of ONE campaign, ONE ad group and ONE portfolio: what stands above their lists, their blocked words,
 * what works on them and what was changed. The lists on these pages are the ones of the Ad Manager (ads-manager.ts), asked
 * with `campaign`, `group` or `portfolio`. The API answers with these types (GET /api/advertising/one/…).
 *
 * The same rules as in ads-places.ts: a number nobody read is null, money of two currencies is never added, percent is in
 * points, money is in the smallest unit of its currency. A money key with `?` is not there for who may not see it (ads-manager.ts).
 */
import type { AdsPlacesSummary, AdsTaxPair } from './ads-places.js'
import type { AdsManagerCampaignLine, AdsManagerGroupLine, AdsManagerPortfolioLine, AdsManagerRef, AdsManagerSetter } from './ads-manager.js'

/** How many of each stand in it, archived ones not counted; null: this kind has no such thing. */
export interface AdsOneCounts { keywords: number | null; searches: number | null; blocked: number | null; products: number | null; groups: number | null }

/** What the products say of it: read after the page stands (GET …/about). */
export interface AdsOneAbout {
  /** The product most of its ads are for; null when Nexus knows none. */
  product: AdsManagerRef | null
  /** The campaigns of that product on this channel, the largest ads cost first: for the arrows in the head. */
  campaigns: AdsManagerRef[]
  /** The ads cost of this one out of all of them, percent points; null when nothing was spent. */
  sharePct?: number | null
  /** The ACoS over which its products lose money: the lowest and the highest of them; null when no product cost is known. */
  losesOver?: { min: number; max: number } | null
  /** Beside `losesOver.min`, the product that loses first. */
  losesOverTax?: AdsTaxPair
}

/** Only on eBay. */
export interface AdsOneEbay {
  /** eBay allows 15 changes of a budget on one day. */
  budgetChangesToday: number
  /** General with eBay's own rate: it never goes over this. */
  rateCapPct?: number | null
  /** General with a rate of each listing: the lowest and the highest one. */
  rates?: { min: number; max: number } | null
  /** The highest price of a click a campaign got when it was made (eBay picks the searches). */
  maxClickCents?: number | null
  madeInNexus: boolean
  /** The rule that picks its listings; null: they are picked by hand. */
  picksBy: AdsOneListingRule[] | null
  /** New listings that fit come in by themselves. */
  picksNew: boolean
}
export interface AdsOneListingRule { brands: string[]; categories: string[]; conditions: string[]; minPrice: number | null; maxPrice: number | null }

export interface AdsOneCampaign {
  of: 'campaign'
  line: AdsManagerCampaignLine
  /** The days, and the days before: the tiles and the graph. */
  summary: AdsPlacesSummary
  counts: AdsOneCounts
  /** When Nexus last read the campaign's settings from the shop. */
  readAt: string | null
  ebay: AdsOneEbay | null
}
export interface AdsOneGroup {
  of: 'group'
  line: AdsManagerGroupLine
  campaign: AdsManagerCampaignLine
  summary: AdsPlacesSummary
  counts: AdsOneCounts
  readAt: string | null
  /** Keywords that have the ad group's own start bid. */
  onStartBid: number | null
}
export interface AdsOnePortfolio {
  of: 'portfolio'
  line: AdsManagerPortfolioLine
  summary: AdsPlacesSummary
  readAt: string | null
  /** Spent since the cap began (the 1st of the month, or its first day). */
  spentOfCap: { spendCents?: number; day: number; of: number } | null
  /** Variations with an ad in it. */
  products: number
  /** What the guard of page one may do now: off · observe (it only looks) · auto. */
  guard: 'off' | 'observe' | 'auto'
}
/** One advertised variation (Amazon) in a portfolio, over all its campaigns. */
export interface AdsOneProduct {
  id: string
  name: string
  sku: string | null
  shopItem: string | null
  imageUrl: string | null
  campaigns: number
  spendCents?: number | null
  salesCents?: number | null
  acos?: number | null
  orders: number | null
  stock: number | null
  losesOverPct?: number | null
  losesOverTax?: AdsTaxPair
}
export interface AdsOneProducts { products: AdsOneProduct[]; campaigns: number; currency: string | null }

/** A word or a product for which the ads do not show. */
export interface AdsOneBlocked {
  id: string
  channel: string
  word: string
  /** exact · phrase · product */
  match: string
  /** Where it holds: the whole campaign, or one ad group. */
  where: { kind: 'campaign' | 'group'; id: string; name: string }
  status: 'on' | 'paused' | 'archived'
  /** Who blocked it; null: Nexus does not know (it came from the shop). */
  by: AdsManagerSetter | 'claude' | null
  since: string | null
  /** arrived · refused (it never got to the shop: it blocks nothing) */
  shop: 'arrived' | 'refused'
  why: string | null
  /** What buyers who typed it did in this place in the 90 days before it was blocked; null when the shop gives no such number. */
  before: { clicks: number; spendCents?: number } | null
}
export interface AdsOneBlockedAnswer { lines: AdsOneBlocked[]; total: number; currency: string | null }

/** One thing that is set up to change the campaigns. */
export interface AdsOneWorker {
  id: string
  name: string
  kind: 'plan' | 'rule' | 'nexus' | 'brain'
  /** How it runs: a rule that asks by its own switch is on PROPOSE, also when Auto or Watch is stored. */
  level: 'OFF' | 'OBSERVE' | 'PROPOSE' | 'AUTO'
  /** Its own switch says "ask": Auto and Watch cannot be picked here, only in the rule. */
  asks?: true
  /** bids · budget · places · words · blocked · other */
  changes: 'bids' | 'budget' | 'places' | 'words' | 'blocked' | 'other'
  /** Where it works. `campaigns`: on how many of the asked ones. */
  place: { kind: 'account' | 'market' | 'portfolio' | 'campaign' | 'product' | 'picked'; id: string | null; name: string | null }
  campaigns: number
  /** On how many campaigns it works in all; null: not counted. */
  all: number | null
  lastAt: string | null
  /** Changes it made here in 7 days; null: not counted for this kind. */
  changes7d: number | null
  /** plan_wins: the hourly plan sets the bids, so it waits · off: tied here, but switched off · not_here: Nexus may not write here · locked: a person locked it */
  note: 'plan_wins' | 'first' | 'off' | 'not_here' | 'locked' | null
}
export interface AdsOneAutomation { workers: AdsOneWorker[] }

export type AdsOneBackState =
  /** It can be taken back until `until`. */
  | { can: 'back'; id: string; until: string | null }
  /** eBay: a change of a rule, taken back by its own id. */
  | { can: 'rule'; id: string }
  /** It cannot, and why. */
  | { can: 'no'; why: string }
/** Every kind of change the history can say. The API names nothing else (`history-kinds.vitest.test.ts`), the web has words for each. */
export const ADS_ONE_KINDS = [
  'budget', 'bid', 'start_bid', 'status', 'name', 'portfolio', 'place_top', 'place_rest', 'place_page', 'places', 'bidding_type', 'first_day', 'last_day', 'target_acos', 'locks', 'limits_bid', 'limits_budget', 'limit_own', 'cap', 'currency', 'found',
  'campaign_new', 'group_new', 'keyword_new', 'product_new', 'ad_new', 'portfolio_new', 'block', 'block_gone', 'kept_off', 'kept_off_over', 'kept_off_no', 'page_one_saw', 'checked', 'harvest_place', 'picture', 'note',
  'rate', 'rate_cap', 'keywords', 'listings_in', 'listings_out', 'copied', 'accepted', 'matched', 'rule_switch', 'cost',
  // These stand on no campaign: a switch, a stop, a rule, a schedule, a limit, a protected word.
  'may', 'stop_start', 'rule_level', 'helper', 'rule', 'schedule', 'limit', 'protected', 'other',
] as const
export type AdsOneKind = (typeof ADS_ONE_KINDS)[number]

export interface AdsOneChange {
  id: string
  at: string
  who: { kind: AdsManagerSetter | 'claude'; name: string | null }
  what: AdsOneKind
  /** The keyword, listing or ad group, when it is not the campaign itself. */
  about: string | null
  campaign: AdsManagerRef | null
  /** Money in the smallest unit with `money`, two of them with `range` ("12|190", an open end is empty), percent in points with `percent`, else a word. `locks`: what is locked, "bids,places,budget". */
  unit: 'money' | 'range' | 'percent' | 'word'
  before: string | null
  after: string | null
  currency: string | null
  /** Of a limit of a market, which stands on no campaign. */
  market?: string
  why: string | null
  /** arrived · on_its_way · refused · nexus (it ends in Nexus) · not_by_us · test */
  /** `stopped`: a person (or Nexus) stopped it before it was sent. The shop never heard of it, so nobody refused it. */
  shop: 'arrived' | 'on_its_way' | 'refused' | 'stopped' | 'nexus' | 'not_by_us' | 'test'
  error: string | null
  back: AdsOneBackState
  /** The same number once more: `again` after a refusal, `old` to set the old one again where no way back is kept. */
  resend?: { way: 'again' | 'old'; id: string; value: string }
  /** Many of the same kind by the same one at the same minute stand in one line. */
  count: number
}
export interface AdsOneHistory { changes: AdsOneChange[]; from: string; to: string; /** Older ones: ask with `before` = this. */ older: string | null }
