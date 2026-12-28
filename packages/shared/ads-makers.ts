/**
 * ads-makers.ts — what the makers of campaigns keep and what they started, for the server and the page alike
 * (routes/advertising-makers.routes.ts).
 *
 *   draft   a maker's form that is not finished, of one person in one business. Nothing of it is at a shop.
 *   start   one press of "Build": which campaigns it asked for, what arrived, and how the campaigns are now.
 *
 * A money key with `?` is not there for a person who may not see it (ads-manager.ts).
 */
export const ADS_MAKERS = [
  'simple', 'super-wizard', 'quick', 'guided', 'single', 'replicate', 'sponsored-brands', 'sponsored-display', 'ai-goal',
  'ebay-general', 'ebay-priority', 'ebay-smart',
] as const
export type AdsMaker = (typeof ADS_MAKERS)[number]
export const isAdsMaker = (v: unknown): v is AdsMaker => typeof v === 'string' && (ADS_MAKERS as readonly string[]).includes(v)
export const isEbayMaker = (m: AdsMaker): boolean => m.startsWith('ebay-')

/** How a new Amazon campaign starts: every bid at the lowest one with the planned bids kept, at the planned bids, or paused. */
export const ADS_START_AT = ['low', 'full', 'paused'] as const
export type AdsStartAt = (typeof ADS_START_AT)[number]
export const isAdsStartAt = (v: unknown): v is AdsStartAt => typeof v === 'string' && (ADS_START_AT as readonly string[]).includes(v)

export interface AdsMakerDraft {
  id: string
  maker: AdsMaker
  /** What the person calls it: the name of the campaign or of the group. */
  title: string
  market: string | null
  /** Where they stopped, in words ("Budget, step 3 of 5"). */
  step: string
  savedAt: string
  /** The start it belongs to: a campaign that is made piece by piece stopped half way, and this form can finish it. */
  startId?: string
  /** The form, as its maker wrote it. The list leaves it out; one draft has it. */
  body?: unknown
}

/** One part of a start that is made piece by piece (Sponsored Brands and Display). */
export interface AdsStartPart { part: string; state: 'made' | 'refused' | 'waiting'; why: string | null }

export interface AdsStart {
  id: string
  /** `playbook` and `claude`: not made on a page; shown, and changed only where it was made. */
  maker: AdsMaker | 'playbook' | 'claude'
  channel: 'amazon' | 'ebay'
  name: string
  market: string
  at: string
  by: { name: string | null; you: boolean }
  /** building: it runs now · stopped: it runs no more and never said how it ended · back: archived by one press. */
  state: 'building' | 'stopped' | 'arrived' | 'part' | 'none' | 'back'
  asked: number
  arrived: number
  /** How many of them are not archived now. */
  live: number
  /** The bids as they are now, over the campaigns that still live. */
  bids: 'low' | 'full' | 'paused' | 'mixed' | 'gone'
  startAt: AdsStartAt | null
  dailyBudgetCents?: number | null
  currency: string
  campaignIds: string[]
  /** Its copy came from this saved set. */
  setId: string | null
  /** Its steps are written down: a press goes on where it stopped, and makes no second campaign. */
  finish: boolean
  /** Whether this page may raise its bids and take it back. */
  mine: boolean
}

export interface AdsStartProgress { done: number; total: number; campaign: string | null; startId: string }

/** Why a campaign of eBay has no id of the shop while eBay is in test mode: it was made, and nobody has to repair it. */
export const EBAY_TEST_ONLY = 'Test mode: it is only in Nexus, nothing went to eBay'
export interface AdsStartCampaign {
  id: string
  name: string
  /** Its id at the shop; null when the shop never took it. */
  shopId: string | null
  status: string
  low: boolean
  /** The bids that wait behind the low ones, lowest and highest, of its ad groups. */
  plannedBidCents?: { from: number; to: number } | null
  bidNowCents?: number | null
  dailyBudgetCents?: number | null
  why: string | null
}
export interface AdsStartDetail extends AdsStart {
  campaigns: AdsStartCampaign[]
  parts: AdsStartPart[]
  problems: string[]
}
