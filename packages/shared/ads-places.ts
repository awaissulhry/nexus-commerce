/**
 * ads-places.ts — the numbers of the advertising pages for any choice of places.
 *
 * A PLACE is one channel in one market: Amazon in Italy, eBay in Germany. Every number of the pages is made from places,
 * so a page can show any choice of them. The API answers with these types (GET /api/advertising/places and
 * /api/advertising/places/summary) and the web reads them; nothing here is a fixed list of channels or markets.
 *
 * WHAT MAY BE ADDED UP
 *   · Ads cost, clicks, views and orders: over all places.
 *   · Money of two currencies: never. There is one amount per currency, and no rate is used.
 *   · Sales and ACoS: never over two channels. Each channel counts a sale by its own rule (`AdsSalesRule`), so they stand
 *     per channel.
 *   · Ads cost out of all sales, and profit: only over the places whose own shop sales (and product cost) are known, with
 *     the ads cost of those places alone. The answer says which places these are, and why the others are not.
 *   · A day nobody read is not zero. It has no numbers (null) and adds nothing; `read` says how much was read.
 *   · A money key with `?` is not there for a person who may not see that money: the server takes it out.
 */
import { channelLabel } from './channel-label.js'

/** Together · by channel · by market. */
export type AdsPlaceSplit = 'none' | 'channel' | 'market'
export const ADS_PLACE_SPLITS: readonly AdsPlaceSplit[] = ['none', 'channel', 'market']

/** When a channel counts a sale as made by an ad. */
export type AdsSalesRule = 'amazon_7_days_after_click' | 'ebay_30_days_after_any_click' | 'google_account_rules' | 'meta_ad_set_rules'
/** What a channel's `orders` are. Google's can have decimals: it shares one order out over several clicks. */
export type AdsOrdersAre = 'orders' | 'items_sold' | 'conversions' | 'purchases'

/** What one ads channel is. A new channel brings its own card; the pages read the card, not a list. */
export interface AdsChannelCard {
  /** AMAZON, EBAY, GOOGLE, META, … */
  channel: string
  label: string
  salesRule: AdsSalesRule
  ordersAre: AdsOrdersAre
  /** The channel is a shop of its own: its sales with and without ads can be known. Google and Meta sell in your own shop. */
  hasOwnShop: boolean
}

/** One amount of money. `spendCents` and its like are in the smallest unit of the currency (EUR cents, JPY yen). */
export interface AdsCost { currency: string; spendCents?: number }

/** How much of the asked days was read, counted as days × places. */
export interface AdsRead { days: number; of: number }

/** The numbers that add up over every place. null: no day of them was read. `cost` is empty then. */
export interface AdsNumbers {
  /** One amount per currency, the largest first. */
  cost?: AdsCost[]
  clicks: number | null
  views: number | null
  orders: number | null
}

export interface AdsPlace {
  /** `amazon-IT`. A channel that does not say its market has its name alone: `google`. */
  id: string
  channel: string
  /** Two-letter market; null when the channel's numbers have no market (one account, all markets together). */
  market: string | null
  /** "Amazon Italy". */
  name: string
  /** The currency its ads are paid in; null when nothing knows, or when its accounts differ. */
  currency: string | null
  /** write: Nexus may change ads there. read: Nexus only looks. */
  access: 'write' | 'read'
  /** Why Nexus changes nothing there; null when it may. */
  whyReadOnly: string | null
  /** false: the business sells there, but has no ads there. */
  hasAds: boolean
  /** When its numbers last came in; null = never. */
  lastReadAt: string | null
  /** The newest day whose numbers are in (YYYY-MM-DD); null = none. */
  readThrough: string | null
  read: AdsRead
  /** The window's numbers of this place. */
  numbers: AdsNumbers
  /**
   * The sales its ads made, one amount per currency and by the channel's own rule: never added over two channels. Empty when
   * no day was read.
   */
  sales: Array<{ currency: string; salesCents?: number; acos?: number | null }>
}

export interface AdsPlacesAnswer {
  /** Both days belong to the window. */
  window: { from: string; to: string; days: number }
  /** Largest ads cost first; places without ads last. */
  places: AdsPlace[]
  /** The card of every channel in `places`. */
  channels: AdsChannelCard[]
}

/** now against before, in percent points; `pct` is null when it was 0 before. */
export interface AdsChange { now: number; before: number; pct: number | null }
export interface AdsMoneyChange { currency: string; spendCents?: number; previousSpendCents?: number; spendChangePct?: number | null }

/**
 * The change against the same number of days right before. Each day stands against the day that many days earlier, and only
 * pairs that were read on BOTH sides are compared, so a market that was not read before never looks like growth.
 */
export interface AdsCompare {
  /** The pairs of days that are compared, counted as days × places, out of all pairs. */
  read: AdsRead
  /** Places with no pair to compare. */
  leftOut: string[]
  cost?: AdsMoneyChange[]
  clicks: AdsChange | null
  views: AdsChange | null
  orders: AdsChange | null
}

/** The sales one channel says its ads made, in one currency. `acos` in percent points (38.02 = 38.02 %), null without sales. */
export interface AdsChannelSales {
  currency: string
  salesCents?: number
  acos?: number | null
  /** The sales before and the change, on the days read on both sides; null when there is no such day. */
  previousSalesCents?: number | null
  salesChangePct?: number | null
}

/** One part of the choice: everything, one channel, or one market. */
export interface AdsPart {
  /** '' for everything, else the channel (AMAZON) or the market (IT). A place without a market is in the part `none`. */
  key: string
  label: string
  /** The ids of its places. */
  places: string[]
  read: AdsRead
  numbers: AdsNumbers
  /** null when the window has no finished day. */
  compare: AdsCompare | null
}

export interface AdsChannelPart extends AdsPart, AdsChannelCard {
  sales: AdsChannelSales[]
}

/** One day. `parts` has the same keys as `AdsPlacesSummary.parts` (empty for split=none). */
export interface AdsPlacesDay {
  date: string
  /** How many of the places were read that day. */
  read: AdsRead
  numbers: AdsNumbers
  parts: Record<string, AdsNumbers>
  /** Per channel: the sales it says its ads made. Never one sum. */
  sales: Array<{ channel: string; currency: string; salesCents?: number; acos?: number | null }>
  /** All sales of the shops, with and without ads, of the places in `shop.places`. null = not known for that day. */
  shop: Array<{ currency: string; grossRevenueCents?: number }> | null
}

/**
 * no_own_shop           the channel sells in your own shop (Google, Meta)
 * ads_not_read          no ads numbers of this place were read in the window
 * no_sales_read         Nexus holds no shop sales of this place in the window
 * fees_not_known        the channel's fees are not in Nexus per order yet, so its profit is not known
 * cost_not_known        no product sold there has a cost
 * other_currency        its ads are paid in another currency than it sells in
 */
export type AdsShopGap = 'no_own_shop' | 'ads_not_read' | 'no_sales_read' | 'fees_not_known' | 'cost_not_known' | 'other_currency'

export interface AdsShopSum {
  currency: string
  /** All sales of these places on the counted days, with and without ads. */
  grossRevenueCents?: number
  /** Their ads cost on the same days. */
  spendCents?: number
  /** Ads cost out of all sales, in percent points; null without sales. */
  tacos?: number | null
}

/** The shop sales and the share of the ads against the days before, on the days known on both sides. */
export interface AdsShopChange {
  currency: string
  grossRevenueCents?: number
  previousGrossRevenueCents?: number
  revenueChangePct?: number | null
  tacos?: number | null
  previousTacos?: number | null
}

/**
 * A number of "what a sale leaves", with the sales tax counted in and with the tax taken out, in the unit of the field it stands
 * beside. That field holds the one in force; `held` says why it is still the one with the tax (null: the one without it is).
 * Not there at all: the tax rate of the market is not known, so there is only the number with the tax in it.
 */
export interface AdsTaxPair {
  withTax?: number
  withoutTax?: number
  held: 'off' | 'not_proven' | 'waits' | null
  /** Several products or markets together, and so many of them lose money: `withTax` does not count a loss (it stops at 0), `withoutTax` does. */
  loses?: number
}
/**
 * A market or a product that loses money before any ad, once the tax in its sales is taken out: what it sold with that tax, its costs, and
 * the tax. The amounts are not there for a person who may not see margins and the sales of the shop both.
 */
export interface AdsLosing { id: string; soldCents?: number; costsCents?: number; taxCents?: number }

/** What is left in one currency. "Known" = sales of products with a cost price. */
export interface AdsProfitSum {
  currency: string
  /** All sales of these places, with the postage a buyer paid; and the part of them with a known product cost, without postage. */
  shopSalesCents?: number
  knownSalesCents?: number
  /** What the known sales leave after product cost and fees, before ads. */
  profitBeforeAdsCents?: number
  /** The whole ads cost of these places on the same days. */
  spendCents?: number
  /** Before ads minus ads. null while too few sales have a known cost (`ADS_PROFIT_MIN_KNOWN_PCT`): it would be wrong. */
  profitAfterAdsCents?: number | null
  /** Beside `profitAfterAdsCents`. */
  profitAfterAdsTax?: AdsTaxPair
  /** What a sale leaves for ads, percent: the number in force, and both beside it. `goalTogether`: each market with its own tax. null: too few costs are known. */
  leavesPct?: number | null
  leavesTax?: AdsTaxPair
  /** The places of it that lose money before any ad, the biggest loss first. */
  losing?: AdsLosing[]
  /** The share of the sales with a known product cost, 0 to 100. */
  costKnownPct: number
  /** The share of the sales whose cost is only an estimate, 0 to 100 (part of the known ones). */
  costEstimatedPct: number
}

export interface AdsPlacesShop {
  /** The places counted here. */
  places: string[]
  leftOut: Array<{ place: string; why: AdsShopGap }>
  /** The counted days, as days × places: the shop sales are known and the ads were read. */
  read: AdsRead
  sums: AdsShopSum[]
  /** The same for each place of `places`, on its own counted days, the largest sales first. `withoutMarket` is in none of them. */
  byPlace: Array<AdsShopSum & { place: string }>
  /** null when the window has no finished day; `sums` is empty when no day is known on both sides. */
  compare: { read: AdsRead; sums: AdsShopChange[] } | null
  /**
   * Sales of a channel that fit no market (an eBay order whose listing Nexus does not know). They are part of `sums` only
   * when every place of that channel is chosen (`counted`).
   */
  withoutMarket: Array<{ channel: string; currency: string; grossRevenueCents?: number; counted: boolean }>
  profit?: {
    places: string[]
    leftOut: Array<{ place: string; why: AdsShopGap }>
    sums: AdsProfitSum[]
    /** What the profit does not take off yet. */
    notTakenOff: Array<'vat' | 'returns'>
  }
}

/** Under this share of sales with a known product cost, "profit after ads" is not said. */
export const ADS_PROFIT_MIN_KNOWN_PCT = 80

export interface AdsPlacesSummary {
  window: { from: string; to: string; days: number }
  /** What `compare` compares: the finished days of the window and as many right before. null: no finished day. */
  comparison: { from: string; to: string; previousFrom: string; previousTo: string; days: number; todayLeftOut: boolean } | null
  choice: {
    /** The places these numbers are made of. */
    places: string[]
    split: AdsPlaceSplit
    /** Places asked for by id that the business does not have (an old saved view), and channels Nexus does not know (`tiktok`). */
    unknown: string[]
    /** Places of a chosen channel that do not say their market, while markets were chosen: not in these numbers. */
    noMarket: string[]
  }
  /** Everything together. */
  total: AdsPart
  /** split=channel or market: one part each, the largest ads cost first. split=none: empty. */
  parts: AdsPart[]
  /** Always one entry per channel of the choice: its sales and ACoS stand only here. */
  channels: AdsChannelPart[]
  shop: AdsPlacesShop
  /** Every day of the window, the oldest first, also days without numbers. */
  days: AdsPlacesDay[]
}

/** Why nothing goes to a shop while its changes are switched off for the whole installation: "test mode". */
export const adsSwitchedOff = (label: string): string => `Changes to ${label} ads are switched off: they are saved in Nexus and not sent to ${label}.`
/** Test mode, and not a market Nexus may only read: a person may try every change there, it stays in Nexus. */
export const isAdsTestMode = (whyReadOnly: string | null | undefined): boolean => !!whyReadOnly && /^Changes to (.+) ads are switched off: they are saved in Nexus and not sent to \1\.$/.test(whyReadOnly)

const MARKET = /^[A-Z]{2}$/

/** `AMAZON`, `IT` → `amazon-IT`; no market → `google`. */
export function adsPlaceId(channel: string, market: string | null): string {
  const c = channel.trim().toLowerCase()
  return market ? `${c}-${market.trim().toUpperCase()}` : c
}

/** A person's own quick pick of the bar "Where": GET, POST /api/advertising/places/picks, DELETE …/picks/:id. null = all of them. */
export interface AdsPlacePick {
  id: string
  name: string
  choice: { channels: string[] | null; markets: string[] | null; places: string[] | null }
}

/** `Amazon-it` → { channel: 'AMAZON', market: 'IT' }; null when it is no place id. */
export function parseAdsPlaceId(id: string): { channel: string; market: string | null } | null {
  const match = /^([a-z][a-z0-9]*)(?:-([a-z]{2}))?$/i.exec(id.trim())
  return match ? { channel: match[1]!.toUpperCase(), market: match[2]?.toUpperCase() ?? null } : null
}

export const isAdsMarketCode = (code: string): boolean => MARKET.test(code)

/** `IT` → "Italy". Nexus says UK where the list of countries says GB. A code nobody knows stays as it is. */
export function adsMarketName(market: string): string {
  const code = market.toUpperCase()
  if (!MARKET.test(code)) return market
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code === 'UK' ? 'GB' : code) ?? code
  } catch {
    return code
  }
}

/** "Amazon Italy"; without a market the channel alone. */
export const adsPlaceName = (channel: string, market: string | null): string =>
  market ? `${channelLabel(channel)} ${adsMarketName(market)}` : channelLabel(channel)
