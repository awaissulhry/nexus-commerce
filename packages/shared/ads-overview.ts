/**
 * ads-overview.ts — what the Overview of the advertising reads beside the numbers of ads-places.ts: today by the hour, what went
 * up and down, the profit of each day, what is not set up yet, and the money of one product.
 *
 * The same rules: a number nobody read is null, money of two currencies is never added, the sales of two channels are never one
 * number, percent is in points, money is in the smallest unit of its currency. A money key with `?` is not there for a person who
 * may not see it (ads-manager.ts).
 */

/** Amazon tells its ads by the hour, about an hour late. The other channels tell a day later, and are not in it. */
import type { AdsTaxPair } from './ads-places.js'

export interface AdsOverviewToday {
  /** The day in the clock of the shop markets (Rome). */
  day: string
  /** The end of the last hour that was told; null: nothing yet. */
  until: string | null
  /** One amount per currency, the largest first. */
  money: Array<{
    currency: string
    spendCents?: number
    salesCents?: number
    /** The ads cost of the same weekday a week ago: until the same hour, and the whole day. */
    usualCents?: number
    usualDayCents?: number
    /** 24 hours. `spendCents` null: not told yet. */
    hours: Array<{ h: number; spendCents?: number | null; usualCents?: number }>
  }>
  orders: number
  clicks: number
  views: number
  /** The share of the views, the largest first. */
  markets: Array<{ market: string; pct: number }>
}

export const ADS_OVERVIEW_MOVERS = ['products', 'campaigns', 'keywords'] as const
export type AdsOverviewBy = (typeof ADS_OVERVIEW_MOVERS)[number]
/** One thing whose sales from ads moved. Each stands for one channel: two channels do not count a sale in the same way. */
export interface AdsOverviewMover {
  key: string
  id: string
  name: string
  channel: string
  market: string | null
  currency: string | null
  /** The campaign of a keyword; the campaign itself. */
  campaign: { id: string; name: string } | null
  salesCents?: number
  /** An average day of the 14 days before, of those that were read. */
  usualCents?: number
  spendCents?: number
  orders: number
  acos?: number | null
}
export interface AdsOverviewMovers {
  by: AdsOverviewBy
  /** The day that is compared: the newest one that was read, by channel. */
  days: Array<{ channel: string; day: string; before: number }>
  up: AdsOverviewMover[]
  down: AdsOverviewMover[]
}

/** The profit after ads of each day, for the places whose costs and fees are known. */
export interface AdsOverviewProfit {
  /** The places in it. Empty: no chosen place says its profit. */
  places: string[]
  /** The share of the sales with a known product cost, 0 to 100; under 80 no profit is said. */
  knownPct: number | null
  days: Array<{ date: string; sums: Array<{ currency: string; profitCents?: number | null; spendCents?: number }> }>
}

export const ADS_OVERVIEW_COST = ['all', 'known', 'missing'] as const
export type AdsOverviewCost = (typeof ADS_OVERVIEW_COST)[number]
export const ADS_OVERVIEW_DAY_SORTS = ['date', 'units', 'sales', 'product', 'fees', 'ads', 'profit', 'margin'] as const
export type AdsOverviewDaySort = (typeof ADS_OVERVIEW_DAY_SORTS)[number]
export interface AdsOverviewDaySums {
  units: number
  grossRevenueCents?: number
  productCostCents?: number
  /** Referral, shipping, storage, returns and other fees. */
  feesCents?: number
  spendCents?: number
  /** null: the product cost is not known. */
  profitAfterAdsCents?: number | null
  marginPct?: number | null
}
/** One product (one size and colour) on one day in one market: all its orders, with and without ads. */
export interface AdsOverviewDay extends AdsOverviewDaySums {
  key: string
  date: string
  product: { id: string; name: string; sku: string; familyId: string; imageUrl: string | null }
  market: string
  currency: string
  /** What is not known of this line. Empty: all of it is. `estimated`: the product cost is only an estimate. */
  missing: Array<'product_cost' | 'fee' | 'shipping'>
  estimated: boolean
}
export interface AdsOverviewDays {
  /** The newest day whose ads were read: the lines after it have no ads cost yet, so their profit is before ads. */
  adsThrough: string | null
  items: AdsOverviewDay[]
  page: { number: number; size: number; pages: number; lines: number }
  /** Over ALL lines of the question, not of this page: one per currency. The profit is of the lines with a known cost. */
  sums: Array<AdsOverviewDaySums & { currency: string; lines: number; unknown: number }>
}

/**
 * no_ad   listings of eBay for sale that no General campaign shows     cost   things with ads whose product cost nobody entered
 * match   listings of eBay with ads that belong to no product          rules  campaigns that are on, and no rule, plan or helper sets their bids
 */
export const ADS_OVERVIEW_GAPS = ['no_ad', 'cost', 'match', 'rules'] as const
export type AdsOverviewGapId = (typeof ADS_OVERVIEW_GAPS)[number]
export interface AdsOverviewGapLine {
  /** `ebay|IT|<item>` · `amazon|<product>` · `ebay|<campaign>` */
  key: string
  channel: 'AMAZON' | 'EBAY'
  market: string | null
  id: string
  name: string
  sku: string | null
  imageUrl: string | null
  currency: string | null
  priceCents: number | null
  /** The part of a sale an ad may cost before the sale loses money. */
  earnsPct?: number | null
  earnsTax?: AdsTaxPair
  /** Pieces sold in 30 days (eBay listings), or the ads cost of 30 days (products, campaigns). */
  sold: number | null
  spendCents?: number | null
  acos?: number | null
  /** cost: what the other sizes of the same product cost. */
  nearCents?: number | null
  /** cost, eBay: how many live items sell this product. They share its cost. */
  listings?: number
}
export interface AdsOverviewGap {
  id: AdsOverviewGapId
  amazon: number
  ebay: number
  /** At most 3 names. */
  names: string[]
}
export interface AdsOverviewGaps {
  gaps: AdsOverviewGap[]
  /** The campaigns of the chosen places that are on, and those that are paused, by channel. Ended and archived ones are not counted. */
  campaigns: Array<{ channel: string; on: number; paused: number }>
  /** Listings of eBay with an ad, of those for sale; null: no eBay here. */
  covered: { withAd: number; live: number } | null
  /** Ads of eBay whose rate is higher than what the sale earns, and the highest rate that still earns. */
  rates: { over: number; worst: { name: string; ratePct?: number; earnsPct?: number; earnsTax?: AdsTaxPair } | null; highest: { name: string; ratePct?: number; earnsPct?: number | null; earnsTax?: AdsTaxPair } | null } | null
}
export interface AdsOverviewGapLines { id: AdsOverviewGapId; lines: AdsOverviewGapLine[]; total: number }

/** Where the ads of Amazon stood. `page`: on the page of a product. One line for each place and currency. */
export interface AdsOverviewStand { place: 'top' | 'rest' | 'page'; currency: string; spendCents?: number; salesCents?: number; orders: number; clicks: number; views: number; acos?: number | null }
export interface AdsOverviewStands { places: AdsOverviewStand[]; /** Clicks at a place that Nexus does not know by its name. */ unknown: number }

/**
 * A day on which somebody changed something: a budget, on or off, a rate, a new campaign. What moves many times a day (bids, places,
 * the plans by the hour) makes no flag: a flag on every day would say nothing. `n`: how many; `first`: the last few of them.
 */
export interface AdsOverviewFlag { date: string; n: number; byPerson: number; first: Array<{ channel: string; field: string; before: string | null; after: string | null; name: string | null; /** Of a budget. */ currency: string | null }> }
export interface AdsOverviewFlags { days: AdsOverviewFlag[] }

/** The money of one product over all chosen places. */
export interface AdsOverviewProduct {
  id: string
  name: string
  sku: string
  imageUrl: string | null
  priceCents: number | null
  priceCurrency: string | null
  window: { from: string; to: string; days: number }
  sums: Array<{
    currency: string
    /** All sales in the shops of these places. */
    grossRevenueCents?: number
    /** Of the sales with a known cost: what the product cost, and the fees. null: too little is known. */
    productCostCents?: number | null
    feesCents?: number | null
    /** The ads, by channel. */
    ads: Array<{ channel: string; spendCents?: number; salesCents?: number; acos?: number | null }>
    profitAfterAdsCents?: number | null
    profitAfterAdsTax?: AdsTaxPair
    knownPct: number
    losesOverPct: number | null
    losesOverTax?: AdsTaxPair
    tacos?: number | null
  }>
  days: Array<AdsOverviewDaySums & { date: string; currency: string }>
  /** The newest day whose ads were read: later days have only their sales yet. */
  adsThrough: string | null
  stock: { units: number; days: number | null } | null
}
