/**
 * PES.7 — wire types for the Analytics · Ads tab.
 *
 * Transcribed from the LIVE responses (`GET /products/:id/analytics`, `…/analytics/trend`,
 * `GET /advertising/product-ads`), not from the old tab's local interfaces. Every optional and
 * every `null` below was observed on the wire, and the nullable ones carry meaning that a default
 * would erase — see `readAnalytics.ts`.
 */

/** One amount in one currency. `null` = the market of the sale is not known and the channel sells in more than one. */
export interface CurrencyAmount { currency: string | null; amount: number }

export interface ChannelSales {
  channel: string
  marketplace: string | null
  units: number
  revenue: number
  currency: string | null
  orders: number
}

/** One listing's price. `price`…`priceTo` is the range over a family's variants; `null` = no price is set. */
export interface ListingPrice {
  channel: string
  marketplace: string | null
  /** The listing's own name; `null` = the main listing. */
  listing: string | null
  /** The account, when the channel has more than one. */
  account: string | null
  currency: string | null
  price: number | null
  priceTo: number | null
}

export interface VariantFigures {
  id: string
  sku: string
  units: number
  revenue: CurrencyAmount[]
  /** `undefined` on a channel (stock is not per channel); `null` = Nexus holds no stock row for it. */
  available?: number | null
}

export interface AnalyticsPayload {
  productId: string
  sku: string
  days: number
  /** How many variants the figures cover; 0 = this product alone. */
  variantCount: number
  sales: {
    totalUnits: number
    /** One amount per currency: two currencies are never one number. */
    revenue: CurrencyAmount[]
    totalOrders: number
    avgDailyUnits: number
    stockoutDays: number
    /** 🔴 Empty means NO ROWS, not "zero sales" — the totals are a sum over this list. */
    byChannel: ChannelSales[]
  }
  inventory: {
    /** `null` = no stock row: not known, which is not 0. */
    totalAvailable: number | null
    ownAvailable: number | null
    amazonAvailable: number | null
    /** `null` when it cannot be calculated (no run-rate). Not the same as 0 days of cover. */
    daysOfInventory: number | null
    /** Observed: `'UNKNOWN'` as well as HIGH/MEDIUM/LOW. */
    stockoutRisk: string
  }
  pricing: {
    currentPrices: ListingPrice[]
    latestBuyBoxPrices: Array<{ channel: string; marketplace: string | null; buyBoxPrice: number | null; buyBoxPriceTo?: number | null }>
    latestRepricingDecision: unknown | null
  }
  quality: {
    latestScore: number | null
    latestScoreAt: string | null
    byChannel: Array<{ channel: string; marketplace?: string | null; score: number | null }>
  }
  reviews: {
    /** Average stars of the product's reviews (Amazon only from imported reviews; never eBay seller feedback). */
    avgRating: number | null
    reviewCount: number
    recentSpikeCount: number
    /** Per channel: stars, or eBay's % positive. Absent from an older server. */
    byChannel?: Array<{ channel: string; kind: 'stars' | 'positive'; rating: number | null; count: number }>
  }
  variants: VariantFigures[]
}

/** Every day of the window: a day without a sale is there with 0. */
export interface TrendPoint {
  day: string
  units: number
}

/* ── ads ───────────────────────────────────────────────────────────────────────────────────── */

export interface AdCampaign {
  id: string
  externalCampaignId: string | null
  name: string
  adProduct: string | null
  marketplace: string | null
  status: string | null
  impressions: number
  clicks: number
  orders: number
  spendCents: number
  adSalesCents: number
  currencyCode: string | null
  /** 🔴 `null` when ad sales are zero — division by zero, NOT an ACOS of 0%. */
  acos: number | null
  hasV1Data?: boolean
}

export interface AdSearchTerm {
  query: string
  matchType: string | null
  adProduct: string | null
  marketplace: string | null
  impressions: number
  clicks: number
  orders: number
  spendCents: number
  adSalesCents: number
  acos: number | null
}

export interface AdsSummary {
  campaignCount: number
  productAdCount: number
  totalSpendCents: number
  totalAdSalesCents: number
  acos: number | null
  sbCreatives: number
  multiProductCreatives: number
  windowDays: number
}

export interface ProductAdsPayload {
  windowDays: number
  productAds: number
  campaigns: AdCampaign[]
  searchTerms: AdSearchTerm[]
  /** `null` when the product has no ad rows at all. */
  summary: AdsSummary | null
}
