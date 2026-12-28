/**
 * ads-settings.ts — the reads of the page Ads settings (GET /api/advertising/ads-settings/…): the limits of every market in one table,
 * and what is not the same in Nexus and at the shops. The API answers with these types and the web reads them.
 *
 * Money is in cents of the line's currency; a money key is absent when this person may not see it. Percent is in points.
 */

// ── limits ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type AdsLimitLevel = 'MARKET' | 'CATEGORY' | 'PRODUCT'
/** A number in force at a line: the number, and the line it comes from; `from` null: its own. */
export interface AdsLimitValue { value: number; from: string | null }
export interface AdsLimitRow {
  /** `IT`, or the id of the stored line. */
  id: string
  market: string
  currency: string
  level: AdsLimitLevel
  /** The category or the product; the market code for a market. */
  scopeId: string
  name: string
  imageUrl: string | null
  /** 0: nothing is stored for this line yet. */
  version: number
  updatedAt: string | null
  updatedBy: string | null
  /** launch, grow, … as stored in capitals; it is the stage of a product, and is changed on the page of the product. */
  stage: string | null
  /** The target, the bids and the step in force; null: nothing sets it. */
  targetAcosPct: AdsLimitValue | null
  minBidCents?: AdsLimitValue | null
  maxBidCents?: AdsLimitValue | null
  maxChangePct: AdsLimitValue | null
  /** The older limits of a market, which also hold: the lower one of two highest bids wins. */
  older: { minBidCents?: number | null; maxBidCents?: number | null } | null
  /** Its own month limit, and what its ads cost this month; null: no own limit. */
  month: { capCents?: number; spentCents?: number; reached: boolean } | null
  /** What a market cost this month, with or without a limit. */
  spentCents?: number
  /** Its category or product is gone: it holds nothing. */
  gone: string | null
}
/**
 * What moves when the older lowest and highest bid of a market goes away, with these numbers in its new place (GET …/older-limit). The older
 * one gives way to a campaign, a product line and a portfolio with a limit of its own; the new one does not. And the older one also held a
 * category or a product with a number of its own, the new one does not.
 */
export type AdsBidSide = 'min' | 'max'
export type AdsOlderBy = 'market' | 'campaign' | 'portfolio' | 'line' | 'category' | 'product'
export interface AdsOlderMove { campaignId: string; campaign: string; side: AdsBidSide; /** The limit that holds there now, and after it; null: none. */ fromCents?: number | null; toCents?: number | null; /** Bids can go higher after it. */ up: boolean; /** Whose own limit it is, and its name. */ by: AdsOlderBy; name: string | null }
export interface AdsOlderLook {
  /** For an ad without a limit of its own, each side that the older limit has. */
  plain: Array<{ side: AdsBidSide; fromCents?: number | null; toCents?: number | null; up: boolean }>
  /** The campaigns with a limit of their own where something else happens. At most 200 of `total`; first those that can go higher. */
  moves: AdsOlderMove[]
  total: number
  /** How many of them can go higher. */
  up: number
}
export interface AdsOlderAnswer { /** null: no older limit holds there. */ look: AdsOlderLook | null; /** May this person let bids go higher? */ mayRaise: boolean }

/** How much the daily budgets of a part may go UP in one day, all together. It says nothing about the budgets that run. */
export interface AdsRaiseLimit { id: string; grain: 'CAMPAIGN' | 'LINE' | 'PORTFOLIO' | 'MARKET'; scopeId: string; label: string; market: string | null; currency: string; capCents?: number | null; usedCents?: number; enabled: boolean; note: string | null }
export interface AdsStopped { id: string; at: string; /** The gate that stopped it. */ by: string; reason: string; market: string | null; campaign: { id: string; name: string } | null; entityType: string | null }
export interface AdsLimitsAnswer {
  markets: Array<{ code: string; currency: string; write: boolean }>
  rows: AdsLimitRow[]
  month: { name: string; day: number; days: number; /** The last day whose cost came in. */ through: string | null }
  raises: AdsRaiseLimit[]
  stopped: { days: number; total: number; byGate: Array<{ by: string; count: number }>; lines: AdsStopped[] }
  /** The parts that could not be read. */
  unread: string[]
}

// ── connections ──────────────────────────────────────────────────────

/** One market of a channel: what Nexus reads there and what it may change. The login of an Amazon market is in GET /api/advertising/connections. */
export interface AdsConnectionPlace {
  /** `amazon-IT`. */
  id: string
  channel: string
  market: string
  /** Nexus may change ads there; why it may not. */
  write: boolean
  why: string | null
  /** The campaigns that still exist there, and how many of them Nexus may change when the market is open. */
  campaigns: number
  letIn: number
  /** When its numbers last came in; the newest day that is in. */
  lastReadAt: string | null
  readThrough: string | null
  /** The last change that reached the shop. */
  lastChangeAt: string | null
}
export interface AdsConnectionsAnswer {
  places: AdsConnectionPlace[]
  /** The eBay shops whose login the ads use. */
  ebay: Array<{ id: string; name: string; error: string | null; readAt: string | null }>
  /** The parts that could not be read. */
  unread: string[]
}

// ── trust ─────────────────────────────────────────────────────────────

/** Why a value differs: somebody changed it at the shop, the shop did not take our change, or our change is on its way. */
export type AdsDifferWhy = 'theirs' | 'not_taken' | 'on_way'
export interface AdsDiffer {
  id: string
  kind: 'campaign' | 'group' | 'keyword' | 'ad'
  name: string
  campaign: { id: string; name: string } | null
  market: string | null
  /** state, dailyBudget, biddingStrategy, name, portfolioId, existence, … as the comparison names it. */
  field: string
  /** The two values; a budget is in the money keys. */
  nexus: string | null
  shop: string | null
  currency: string | null
  nexusCents?: number | null
  shopCents?: number | null
  why: AdsDifferWhy
  since: string
  seenAt: string
  /** It does not settle by itself. */
  needs: boolean
  /** "Take theirs" can write this value into Nexus. */
  canTake: boolean
  /** Set when it is the same again; who made it so: a person's name, or null for the next read of Nexus. */
  doneAt: string | null
  by: string | null
  /** A person took the value of the shop, and it can be put back. */
  canBack: boolean
}
export interface AdsLaunchCheck { id: string; at: string; name: string; campaigns: number; verified: number; differs: number; notTaken: number; notKnown: number; ok: boolean }
export interface AdsTrustAnswer {
  /** The comparison of all values: `old`: nothing compared for 13 hours. `running`: it reads now. */
  compared: { state: 'fresh' | 'old' | 'never'; running: boolean; /** The last one that came to its end. */ at: string | null; startedAt: string | null; failed: string | null; campaigns: number | null; values: number | null; /** Bids that differ are counted, not named. */ bids: number | null }
  now: AdsDiffer[]
  done: AdsDiffer[]
  launches: AdsLaunchCheck[]
  days: number
}
/** One answer for each line of "Take theirs" or "Take back". */
export interface AdsTakeAnswer { results: Array<{ id: string; ok: boolean; error?: string }> }
