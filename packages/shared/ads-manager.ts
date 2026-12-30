/**
 * ads-manager.ts — the lists of the Ad Manager: products, portfolios, campaigns, ad groups, keywords, searches and ads of
 * any choice of places (ads-places.ts), in one shape. The API answers with these types (GET /api/advertising/manager/…)
 * and the web reads them.
 *
 * THE RULES (the same as ads-places.ts)
 *   · Ads cost, clicks, views and orders may be added over all places. Sales and ACoS stand per channel.
 *   · One total per channel and currency. Money of two currencies is never added and never converted.
 *   · A number nobody read is null and has a reason (`notRead`). Zero is a number that was read.
 *   · Every total counts ALL lines that fit the filters, not only the lines of the page.
 *   · Percent is in points (38.02 = 38.02 %). Money is in the smallest unit of the line's currency.
 *   · A money key with `?` is not there for a person who may not see that money: the server takes it out. A page says so (a
 *     dash, which permission is missing), never "0", "none" or "no sale".
 */
import type { AdsChannelCard, AdsRead, AdsTaxPair } from './ads-places.js'

export const ADS_MANAGER_LEVELS = ['products', 'portfolios', 'campaigns', 'groups', 'keywords', 'searches', 'ads'] as const
export type AdsManagerLevel = (typeof ADS_MANAGER_LEVELS)[number]

/** What a person asks beside the numbers. `settings`, `delivery`, `orders` and `new` cost a read of their own. */
export const ADS_MANAGER_SETS = ['settings', 'delivery', 'auto', 'orders', 'new'] as const
export type AdsManagerSet = (typeof ADS_MANAGER_SETS)[number]

export const ADS_MANAGER_PAGE_SIZES = [25, 50, 100, 200] as const

/** What a line can be sorted by. `name` counts up, every number counts down at first. */
export const ADS_MANAGER_SORTS = [
  'name', 'spend', 'sales', 'acos', 'roas', 'orders', 'clicks', 'views', 'cpc', 'ctr', 'cvr', 'cpa', 'aov', 'budget', 'bid', 'status', 'market',
  // Only products.
  'tacos', 'profit', 'stock',
] as const
export type AdsManagerSort = (typeof ADS_MANAGER_SORTS)[number]

/** The numbers that can have a from and a to. */
export const ADS_MANAGER_RANGES = ['budget', 'bid', 'spend', 'sales', 'acos', 'roas', 'orders', 'clicks', 'cpc', 'ctr', 'cvr', 'views', 'target'] as const
export type AdsManagerRange = (typeof ADS_MANAGER_RANGES)[number]

/**
 * on         it runs
 * sleeping   it is on, and somebody holds its bids very low instead of pausing it
 * paused · archived
 * ended      the last day is over, or the shop ended it for ever
 * draft      it was never started
 */
export const ADS_MANAGER_STATUSES = ['on', 'sleeping', 'paused', 'archived', 'ended', 'draft'] as const
export type AdsManagerStatus = (typeof ADS_MANAGER_STATUSES)[number]

export const ADS_MANAGER_KINDS = [
  'sp_manual', 'sp_auto', 'sb', 'sd', 'tv', 'ebay_general', 'ebay_priority', 'ebay_smart', 'ebay_offsite', 'google', 'meta', 'other',
] as const
export type AdsManagerKind = (typeof ADS_MANAGER_KINDS)[number]

/** What a buyer meets at the shop. `unknown`: the shop did not say. It never means "off". */
export const ADS_MANAGER_SHOP_STATES = [
  'shows', 'budget_used_up', 'portfolio_cap', 'no_stock', 'paused', 'not_complete', 'payment', 'ended', 'not_started', 'draft', 'paused_by_shop', 'stopped_by_shop', 'unknown',
] as const
export type AdsManagerShopState = (typeof ADS_MANAGER_SHOP_STATES)[number]

/** Who sets the bids now. SHOP: the channel moves them itself. */
export const ADS_MANAGER_SETTERS = ['person', 'rule', 'plan', 'brain', 'engine', 'shop', 'nobody'] as const
export type AdsManagerSetter = (typeof ADS_MANAGER_SETTERS)[number]

export interface AdsManagerRef { id: string; name: string }

/** yes: Nexus may change it by itself · only_you: a person may, Nexus alone may not · read: nothing can be changed from Nexus. */
export interface AdsManagerAccess {
  mayWrite: 'yes' | 'only_you' | 'read'
  /** Why it is not "yes"; null when it is. */
  why: string | null
}

export interface AdsManagerSetBy {
  kind: AdsManagerSetter
  /** The name of the rule, plan or engine; null for a person, nobody and the shop. */
  name: string | null
  id: string | null
  /** Others that are set up to write it too. */
  also: Array<{ kind: AdsManagerSetter; name: string | null; id: string | null }>
}

/**
 * The bids are held very low now, instead of a pause; or (`goingBack`) that is over and they are not all back yet. The status
 * word says which: `sleeping` for a stop in force and for a keyword whose own bid is held low now, else the line's own word.
 * There is a `low` on exactly the lines that the filter low=yes finds.
 */
export interface AdsManagerLow {
  /** Since when they are held low; with `goingBack`: since when the stop is over. */
  since: string
  /** Who made the stop; with `goingBack`: who ended it. */
  by: { kind: AdsManagerSetter; name: string | null }
  /** What a held bid is now; null when the line has none of its own that is low. */
  floorCents?: number | null
  /** The stop is over, the old bids are on their way back. */
  goingBack?: true
  /** A keyword or target that no stop holds any more: Amazon refused the old bid twice in the last day, for this reason. A person sets another one. */
  refused?: string
}

/**
 * A bid as a person means it: `bidCents` is the NORMAL bid. `lowNowCents` is there only while the bid is held low: "low now,
 * normal €0.35" (`lowNowCents: 2, bidCents: 35`). `waits`: a stop is on, and the bid is not held low (it is the person's own, as
 * low as the stop's): a higher one set now waits for the end of the stop all the same.
 */
export interface AdsManagerBid { bidCents?: number; lowNowCents?: number; waits?: true }
/** The lowest and the highest bid a person set for the campaign: a bid by hand that goes past them is asked first. */
export interface AdsManagerBidLimits { minBidCents?: number | null; maxBidCents?: number | null }

/**
 * not_in_window     no day of the window was read for this place
 * no_report         the channel gives no such number at this level (Sponsored Brands: only per campaign)
 * two_currencies    its rows name two currencies, so its money cannot be added
 */
export type AdsManagerNotRead = 'not_in_window' | 'no_report' | 'two_currencies'

/**
 * How the number of a line under a campaign (ad group, ad, product) was made.
 *   read         the shop's own number of this line
 *   by_report    the campaign's number, shared out by the parts the shop's product report gives
 *   equal_parts  the campaign's number in equal parts over its products: the shop does not say more
 *   mixed        more than one of them
 */
export type AdsManagerMade = 'read' | 'by_report' | 'equal_parts' | 'mixed'

export interface AdsManagerNumbers {
  spendCents?: number | null
  salesCents?: number | null
  /** Ads cost out of the sales of the ads, in percent points; null without sales. */
  acos?: number | null
  roas?: number | null
  orders: number | null
  clicks: number | null
  views: number | null
  cpcCents?: number | null
  /** Clicks of 100 views · orders of 100 clicks. */
  ctr: number | null
  cvr: number | null
  /** Ads cost of an order · worth of an order. */
  cpaCents?: number | null
  aovCents?: number | null
}

export interface AdsManagerSettings {
  /** A day. null: the channel has no budget here (eBay General, a budget on the ad sets). */
  budgetCents?: number | null
  /** eBay General: percent of a sale. `rateBy`: who sets the rate of each listing. */
  ratePct?: number | null
  rateBy: 'fixed' | 'by_rule' | 'shop' | null
  /** Your own limits; null = no limit. */
  minBidCents?: number | null
  maxBidCents?: number | null
  minBudgetCents?: number | null
  maxBudgetCents?: number | null
  targetAcosPct?: number | null
  /** Percent on top of the bid: top of search, rest of search, product pages. null: the channel has no places. */
  places: { top: number; rest: number; page: number } | null
  /** down_only · up_and_down · fixed · rule_based · rate · click */
  biddingType: string | null
  /** The bid goal a person picked. Only written down: no engine reads it. */
  bidGoal: string | null
  /** The switch "bids by itself". Only written down: no engine reads it. */
  bidsByItself: boolean | null
  starts: string | null
  ends: string | null
  /** Ads (listings) in it that are not archived. */
  products: number
}

export interface AdsManagerDelivery {
  shop: AdsManagerShopState
  /** The shop's own codes, as it sent them. */
  reasons: string[]
  /**
   * arrived · on_its_way · refused (`why`) · nothing_sent (Nexus may not write there, or never did) · test_mode
   */
  lastChange: { state: 'arrived' | 'on_its_way' | 'refused' | 'nothing_sent' | 'test_mode'; at: string | null; why: string | null }
  /** Percent of the day's budget. `day`: eBay gives no number of today, so it is yesterday's. null: nobody measured it. */
  budgetUsed: { pct: number; day: 'today' | 'yesterday'; at: string | null } | null
  /** Why `budgetUsed` is null: only_products (Amazon gives it only for Sponsored Products) · not_reported · no_budget. */
  budgetUsedNotRead: 'only_products' | 'not_reported' | 'no_budget' | null
  /** The mean of the days with a report: each day's cost out of that day's budget. */
  budgetUsedOnAverage: { pct: number; days: number } | null
  /** Hours of today that were watched, and how they went. */
  hoursToday: { watched: number; on: number; withoutMoney: number } | null
  /** How often it was at the top of search, weighted by views, over the days Amazon reported. */
  topShare: { pct: number; days: number } | null
}

export interface AdsManagerAuto {
  rules: AdsManagerRef[]
  /** What nobody but a person changes here. */
  locks: Array<'places' | 'bids' | 'budget'>
  budgetSetBy: AdsManagerSetBy
  /** eBay: the campaign's own word (INHERIT, OFF, SUGGEST, AUTO) and if it is kept out of all automation. */
  ebay: { posture: string; protected: boolean } | null
}

export interface AdsManagerOrders {
  units: number | null
  aspCents?: number | null
  sameProductSalesCents?: number | null
  sameProductUnits: number | null
  sameProductOrders: number | null
  otherSalesCents?: number | null
  otherSalesPct: number | null
  bookPages: number | null
  bookMoneyCents?: number | null
}

/** Buyers who did not buy from the brand in the last 12 months. Only Sponsored Brands and Display: null for all others. */
export interface AdsManagerNew {
  orders: number | null
  ordersPct: number | null
  per100Clicks: number | null
  salesCents?: number | null
  salesPct: number | null
  units: number | null
  unitsPct: number | null
}

interface LineBase {
  /** Unique over all channels of one answer: the key of a row. */
  key: string
  /** Nexus' own id, for links and changes. */
  id: string
  channel: string
  market: string | null
  /** The id of its place (`amazon-IT`). */
  place: string
  currency: string | null
  name: string
  numbers: AdsManagerNumbers
  /** null: the numbers were read. */
  notRead: AdsManagerNotRead | null
}

interface LineInCampaign extends LineBase {
  status: AdsManagerStatus
  access: AdsManagerAccess
  setBy: AdsManagerSetBy | null
  low: AdsManagerLow | null
}

/** `status` is the line's own; a line that is on in a paused campaign shows nothing. */
interface LineBelowCampaign extends LineInCampaign { kind: AdsManagerKind; campaignStatus: AdsManagerStatus }

/** `backOn`: `2027-01-01`, the day it comes back by itself. `coming`: that has begun, and the shop does not have it on yet. */
/** `asks`: nobody knows who switched it off, so it stays off until a person chooses. */
export interface AdsManagerLimitPause { since: string; backOn: string; coming?: true; asks?: true }
export interface AdsManagerCampaignLine extends LineInCampaign {
  level: 'campaigns'
  kind: AdsManagerKind
  /** The id of the campaign at the shop. */
  shopId: string | null
  portfolio: AdsManagerRef | null
  /** Nexus paused it at the month limit of its market, because very low bids do not stop it. Only there while Nexus holds it off. */
  limitPause?: AdsManagerLimitPause
  /** The products it advertises; at most three are named. */
  products: { count: number; first: AdsManagerRef[] }
  settings?: AdsManagerSettings
  delivery?: AdsManagerDelivery
  auto?: AdsManagerAuto
  orders?: AdsManagerOrders
  new?: AdsManagerNew
}

/**
 * "Nobody sets the bids": a campaign that is on, and no hourly plan, goal, rule or person sets its bids. A rule for all campaigns that sets
 * bids by itself counts; one that only watches, or asks first, does not. Only kinds whose bid or rate can be set from here: Smart and
 * Offsite are set by eBay. One meaning for the number and for the list: ALONE asks the lines of the Ad Manager, isAlone looks at one.
 */
export const ALONE = { status: ['on'], who: ['nobody'], kind: ['sp_manual', 'sp_auto', 'ebay_general', 'ebay_priority'] } as const satisfies { status: readonly AdsManagerStatus[]; who: readonly AdsManagerSetter[]; kind: readonly AdsManagerKind[] }
export const isAlone = (l: Pick<AdsManagerCampaignLine, 'status' | 'setBy' | 'kind'>): boolean => {
  const { status, who, kind }: { status: readonly string[]; who: readonly string[]; kind: readonly string[] } = ALONE
  return status.includes(l.status) && kind.includes(l.kind) && who.includes(l.setBy?.kind ?? '')
}

export interface AdsManagerGroupLine extends LineBelowCampaign {
  level: 'groups'
  campaign: AdsManagerRef
  /** The id of the ad group at Amazon; null when Amazon has not taken it (or on eBay). */
  shopId?: string | null
  /** The bid a new keyword starts with. */
  startBid: AdsManagerBid | null
  /** Amazon only; absent when the campaign has none. */
  bidLimits?: AdsManagerBidLimits
  /** Positive keywords and targets · ads, without the archived ones. */
  keywords: number
  products: number
  made: AdsManagerMade | null
}

export interface AdsManagerKeywordLine extends LineBelowCampaign {
  level: 'keywords'
  campaign: AdsManagerRef
  group: AdsManagerRef
  /** exact · phrase · broad · product · auto · audience · other */
  match: string
  bid: AdsManagerBid | null
  /** Amazon only; absent when the campaign has none. */
  bidLimits?: AdsManagerBidLimits
  /** A person keeps it off: nobody else may switch it on. */
  keptOff: { since: string; until: string | null; why: string | null } | null
  targetAcosPct?: number | null
  /** Only when `sets` asks for `orders`. */
  orders?: AdsManagerOrders
}

export interface AdsManagerSearchLine extends LineBase {
  level: 'searches'
  campaign: AdsManagerRef | null
  group: AdsManagerRef | null
  access: AdsManagerAccess
  /** How the search came in: exact · phrase · broad · product · auto · other */
  via: string
  /** keyword: these exact words are a keyword of the account in this market · blocked: they are blocked in this campaign · new */
  state: 'new' | 'keyword' | 'blocked'
}

export interface AdsManagerAdLine extends LineBelowCampaign {
  level: 'ads'
  campaign: AdsManagerRef
  group: AdsManagerRef | null
  /** The variation that is advertised; null when Nexus does not know the product. */
  product: { id: string; name: string; sku: string; familyId: string; familyName: string; imageUrl?: string | null } | null
  sku: string | null
  /** The ASIN, or eBay's item number. */
  shopItem: string | null
  /** eBay: which listing of the product it is. */
  listing: { label: string; aliasId: string | null; linked: boolean; ratePct?: number | null; hidden: string | null; gone: boolean } | null
  /** Pieces to sell now; null when Nexus does not know the product. */
  stock: number | null
  priceCents: number | null
  /** The ads may cost this part of a sale before the sale loses money; null when the product cost is not known. */
  losesOverPct?: number | null
  losesOverTax?: AdsTaxPair
  /** eBay: the product has its cost, but Nexus has no exchange rate for the money of this listing. To add a cost would not help. */
  noRate?: true
  made: AdsManagerMade | null
}

export interface AdsManagerPortfolioLine extends LineBase {
  level: 'portfolios'
  /** null on the line "No portfolio". */
  portfolio: { state: 'on' | 'paused' | 'archived' | 'unknown'; atShop: boolean; readAt: string | null } | null
  cap: { amountCents?: number; currency: string; policy: 'month' | 'dates' | 'other'; from: string | null; to: string | null; usedPct?: number | null; reached: boolean } | null
  campaigns: { all: number; on: number; archived: number; mayWrite: number }
  /** The daily budgets of its campaigns that are on. */
  budgetsCents?: number
  rules: AdsManagerRef[]
  access: AdsManagerAccess
}

export interface AdsManagerProductLine {
  level: 'products'
  key: string
  /** The family (the parent product). */
  id: string
  name: string
  sku: string
  imageUrl: string | null
  variations: number
  /** Campaigns with an ad of it, by channel. */
  campaigns: Record<string, number>
  /** Ads cost over all channels, one amount per currency; empty when nothing was read. */
  cost?: Array<{ currency: string; spendCents?: number }>
  /** How `cost` was made: the part the shops' product reports give, and the part that is shared out in equal parts. */
  made: { how: AdsManagerMade | null; sharedPct: number }
  orders: number | null
  clicks: number | null
  views: number | null
  /** Never one sum over two channels. */
  sales: Array<{ channel: string; currency: string; salesCents?: number; spendCents?: number; acos?: number | null }>
  /** All sales of the product in the shops of the chosen places, with and without ads. */
  shop: Array<{ currency: string; grossRevenueCents?: number; tacos?: number | null }>
  profit?: Array<{
    currency: string
    /** null: too few of its sales have a known cost (ADS_PROFIT_MIN_KNOWN_PCT), so it would be wrong. */
    profitAfterAdsCents?: number | null
    profitAfterAdsTax?: AdsTaxPair
    /** The share of its sales the profit is known for, 0 to 100. */
    knownPct: number
    /** The ads may cost this part of a sale before it loses money. */
    losesOverPct?: number | null
    losesOverTax?: AdsTaxPair
  }>
  /** `days` null: nobody knows how fast it sells. */
  stock: { units: number; days: number | null } | null
  /** The goal a person set for this product in the ads strategy, by market. */
  goals: Array<{ market: string; goal: string | null; targetAcosPct?: number | null }>
}

export type AdsManagerLine =
  | AdsManagerProductLine | AdsManagerPortfolioLine | AdsManagerCampaignLine | AdsManagerGroupLine
  | AdsManagerKeywordLine | AdsManagerSearchLine | AdsManagerAdLine

/** One total: the lines of one channel in one currency that fit the filters. */
export interface AdsManagerTotal {
  channel: string
  currency: string | null
  lines: number
  numbers: AdsManagerNumbers
  /** The daily budgets of the campaigns that are on (campaigns, portfolios). */
  budgetsCents?: number
  orders?: AdsManagerOrders
  new?: AdsManagerNew
}

export interface AdsManagerPlace {
  id: string
  name: string
  channel: string
  market: string | null
  currency: string | null
  access: 'write' | 'read'
  whyReadOnly: string | null
  /** How many days of the window were read for this level. */
  read: AdsRead
}

/** no_such_level: the channel has no such thing · own_page: Nexus reads it, and shows it on the channel's own page. */
export type AdsManagerGap = 'no_such_level' | 'own_page' | 'no_ads'

export interface AdsManagerAnswer<L extends AdsManagerLine = AdsManagerLine> {
  level: AdsManagerLevel
  window: { from: string; to: string; days: number }
  choice: { places: string[]; unknown: string[]; noMarket: string[] }
  page: { number: number; size: number; pages: number; lines: number }
  /** `sorted.instead`: what was asked, when this person may not sort by it. */
  sorted: { by: AdsManagerSort; dir: 'asc' | 'desc'; instead?: string }
  lines: L[]
  /** Largest ads cost first. */
  totals: AdsManagerTotal[]
  /**
   * Archived and ended lines, and lines in an archived or ended campaign, that fit all other filters. They show and count
   * only when `status` asks for them. `cost` is what they cost in the window: why the totals can be less than the tiles.
   */
  hidden: { lines: number; cost?: Array<{ currency: string; spendCents?: number }> }
  places: AdsManagerPlace[]
  channels: AdsChannelCard[]
  /** Chosen places that have no line on this level, and why. */
  leftOut: Array<{ place: string; why: AdsManagerGap }>
  /** eBay gives searches only as a sum of 30 days: the days these lines cover when they are not the window. */
  otherWindows: Array<{ channel: string; from: string; to: string }>
  /** products only: ads cost of campaigns whose product Nexus does not know. It is in no line. */
  withoutProduct?: Array<{ channel: string; currency: string; spendCents?: number; campaigns: number }>
}

/** The numbers on the tabs, for the chosen places and every line that is not archived. null: the level is not there. */
export interface AdsManagerTabs {
  choice: AdsManagerAnswer['choice']
  window: AdsManagerAnswer['window']
  tabs: Record<AdsManagerLevel, number | null>
  byChannel: Record<string, Partial<Record<AdsManagerLevel, number>>>
}

export interface AdsManagerChange { now: number; before: number; pct: number | null }
/** The days both sides were read; `spendCents` and `salesCents` are in the currency of the line. */
export interface AdsManagerLineCompare {
  read: AdsRead
  spendCents?: AdsManagerChange
  /** null on products: sales of two channels are not one number. */
  salesCents?: AdsManagerChange | null
  orders: AdsManagerChange
  clicks: AdsManagerChange
  views: AdsManagerChange
  /** In points, now and before; null when a side has no sales. */
  acos?: { now: number | null; before: number | null }
}

/** The change against the days before, for the lines of one page and for all lines that fit. */
export interface AdsManagerCompareAnswer {
  level: AdsManagerLevel
  /** null: the window has no finished day. */
  comparison: { from: string; to: string; previousFrom: string; previousTo: string; days: number; todayLeftOut: boolean } | null
  /** By `key`. A line without a day read on both sides is not in it. */
  lines: Record<string, AdsManagerLineCompare>
  totals: Array<AdsManagerLineCompare & { channel: string; currency: string | null }>
}

/** What the filters can offer, from Nexus' own copy: no shop is asked. */
export interface AdsManagerChoices {
  portfolios: Array<AdsManagerRef & { market: string | null; state: string; campaigns: number; readAt: string | null }>
  /** When the portfolios were last read from Amazon. */
  portfoliosReadAt: string | null
  products: Array<AdsManagerRef & { sku: string; campaigns: number }>
  campaigns: Array<AdsManagerRef & { channel: string; market: string | null }>
}

/** What an automatic campaign aims at comes under a code instead of a word: here in the words of a person, for the pages and for the logs. Its four aims, under the codes of Amazon's older and of its newer lists. */
const AUTO_WORDS: Record<string, string> = {
  QUERY_HIGH_REL_MATCHES: 'Close match', QUERY_BROAD_REL_MATCHES: 'Loose match', ASIN_SUBSTITUTE_RELATED: 'Similar products', ASIN_ACCESSORY_RELATED: 'Products bought with it',
  SEARCH_CLOSE_MATCH: 'Close match', SEARCH_LOOSE_MATCH: 'Loose match', PRODUCT_SUBSTITUTES: 'Similar products', PRODUCT_COMPLEMENTS: 'Products bought with it',
  CLOSE_MATCH: 'Close match', LOOSE_MATCH: 'Loose match', SUBSTITUTES: 'Similar products', COMPLEMENTS: 'Products bought with it', // as the makers of campaigns write them
}
export const keywordWords = (name: string): string => AUTO_WORDS[name] ?? name
