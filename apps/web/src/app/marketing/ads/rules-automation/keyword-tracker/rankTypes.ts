/** What the server answers for the page Rank & share (GET /advertising/share-of-voice-page and /advertising/rank-share/…). */

export type Signal = 'outbid' | 'weak-relevance' | 'cannibalized'
/** Why a share is there or not: a number · Amazon counts none of our products there · none this week · never. */
export type ShareState = 'measured' | 'not-covered' | 'no-row-this-period' | 'never-measured'
export interface SearchRow {
  query: string
  marketVolume: number | null; marketImpressions: number | null; ourImpressions: number | null; marketClicks: number | null; ourClicks: number | null
  /** 0 to 1; null is no number, never 0. */
  share: number | null; clickShare: number | null; priorShare: number | null
  /** In points: from 4% to 5% is 1. */
  deltaPt: number | null
  /** So few views (or clicks) in the whole market that the share jumps: each share has its own mark. */
  lowConfidence: boolean; lowConfidenceClicks: boolean
  asinsCompeting: number
  bestSearchQueryScore: number | null
  state: ShareState
  lastSeen: string | null
  branded: boolean
  ad: { impressions: number; clicks: number; spendCents?: number; cpcCents?: number | null; /** Of the money of all our ads in these days, 0 to 1. */ spendShare?: number | null; campaigns: number } | null
  signals: Signal[]
  /** Buyers see us there, no ad of ours shows, and no keyword of ours has this text. */
  unbid: boolean
}
export interface ShareAnswer {
  scope: { market: string; resolved: { campaigns: number; campaignsInMarket: number; campaignsWithoutPortfolio: number; asins: number; asinsWithSqpRows: number } }
  period: {
    asOf: string | null; rows: number; threshold: number; truncated: boolean; reason: string
    rejection: { asOf: string; rows: number; threshold: number; count: number } | null
    override: { active: string | null; refused: string | null; gateAsOf: string | null; belowBar: boolean; pctOfBar: number | null }
    available: Array<{ asOf: string; rows: number; asins: number }>
    prior: { asOf: string | null; gapDays: number | null }
  }
  freshness: { sqp: { latest: string | null }; ads: { latest: string | null; ageDays: number | null } }
  adWindowDays: number
  rows: SearchRow[]
  total: number
}

export type WeekState = 'full' | 'thin' | 'broken' | 'none'
export interface WeekFact { week: string; state: WeekState; searches: number; products: number }
export interface RankProduct { id: string | null; sku: string | null; name: string | null; image: string | null }
export interface WeekRow {
  searches: Array<number | null>; views: Array<number | null>; shares: Array<number | null>
  cartShare: number | null; orderShare: number | null; products: number
  best: { asin: string; share: number | null; score: number | null } | null
}
export interface Ask { id: string; term: string; askCents?: number; bids: number; campaigns: number; at: string; ageDays: number | null }
export interface WordList { id: string; name: string; isDefault: boolean; source: string; words: string[] }
export interface BidSum { keywords: number; campaigns: number; bidCents?: number | null }
export interface WeeksAnswer {
  market: string; weeks: WeekFact[]; rows: Record<string, WeekRow>; products: Record<string, RankProduct>
  bids: Record<string, BidSum>; spent: Record<string, { spendCents?: number; clicks: number; orders: number }>
  other: string[]; older: Record<string, { week: string; share: number }>
  lists: WordList[]; waiting: Ask[]
  top: { avgShare: number; campaignsWithReading: number; campaignsInScope: number; newest: string; basis: string } | null
}

export type LineState = 'runs' | 'heldLow' | 'sleeps' | 'paused' | 'archived'
export interface RankLine {
  id: string; campaignId: string; campaign: string; adGroupId: string; adGroup: string; match: string
  bidCents?: number; normalCents?: number; maxCents?: number | null; minCents?: number | null
  open: boolean; state: LineState; spendCents?: number; clicks: number; orders: number
}
export interface TermWeek extends WeekFact { volume: number | null; views: number | null; ourViews: number | null; share: number | null; clickShare: number | null; spendCents?: number }
export interface TermAnswer {
  term: string; market: string; week: string | null
  products: Array<RankProduct & { asin: string; share: number | null; clickShare: number | null; views: number; score: number | null; bidOn: boolean }>
  lines: RankLine[]; weeks: TermWeek[]; first: string | null; last: { week: string; share: number } | null
}

export type MarketState = 'good' | 'older' | 'thin' | 'old' | 'none'
export interface RankMarket {
  market: string; week: string | null; ageDays: number | null; newest: string | null; state: MarketState
  searches: number; normal: number; newestSearches: number; products: number; advertised: number; onSale: number
}
export interface MarketsAnswer { markets: RankMarket[]; mostDays: number; report: { lastLineAt: string | null; lastAskedAt: string | null; silentNights: number; fallsOut: string | null; places: { count: number; newest: string | null } } }
export interface WordsAnswer { exact: string[]; harvested: string[]; sets: Array<{ id: string; name: string; words: number }> }

export interface ShareCounts { enabledKeywords: number; measured: number; medianPct: number | null; underOnePct: number }
export interface RulesNumbers {
  strip: ShareCounts & { byMarket: Record<string, ShareCounts>; periods: Array<{ marketplace: string; week: string | null; weekEndAgeDays: number | null; maxAgeDays: number; refused: boolean; reason: string }> }
  effects: Record<string, { from: number; to: number; searches: number; week: string }>
  bids30: number
}

/** Why a line is left out of "Set all bids", in the words of the server. */
export type LeftOut = 'not_write_enabled' | 'suppressed_flag' | 'suppressed_by_bid' | 'over_campaign_ceiling' | 'below_floor' | 'no_change'
export interface BidLook {
  requestedBidCents: number; floorCents: number; canPropose: boolean
  ceiling: { verdict: string; message: string; capCents: number | null; remainingCents: number | null }
  committed: { pendingCount: number; pendingCents: number }
  highestUniformAllowedCents: number | null
  lines: Array<{ id: string; why: LeftOut | null }>
}
export interface Applied {
  ok?: boolean; proposalId: string; changeSetId: string | null; applied: number; refused: number; skipped: number; undoHandleActionLogId: string | null
  rows: Array<{ adTargetId: string; campaignName: string; fromCents: number | null; toCents: number; outcome: 'APPLIED' | 'REFUSED' | 'SKIPPED'; code?: string; reason?: string; outboundQueueId?: string; stopUntil?: string | null; /** An hour had this number in force already: nothing was sent, it is the normal bid now. */ becameNormal?: true }>
}
export interface BidChange {
  id: string; at: string; actor: string | null; source: string; origin: { kind?: string; name?: string | null } | null
  entity: { id: string; name: string | null }; campaign: { id: string; name: string | null } | null
  field: string; oldValue: string | null; newValue: string | null; reason: string | null
  delivery: { state: string; lastError: string | null } | null; stopped?: unknown
  undoActionLogId: string | null
  undo: { eligible: boolean; reason: string | null; groupedWith: number; changeSetId: string | null }
}
export interface ChangesAnswer { items: BidChange[]; targetsInScope: number; emptyReason: string | null }
