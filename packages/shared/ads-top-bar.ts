/**
 * What the bar on top of every advertising page says, in one read: GET /api/advertising/top-bar (ads.view, no-store).
 *
 * A part that could not be read is null and stands in `unread`: it is never told as good news. There is no money in it; the
 * words of a stop can name an amount, so they come only to who may see the ad spend (`why.words` is null for the others).
 */

export type AdsTopBarChannelId = 'amazon' | 'ebay'

/**
 * Does Nexus change the ads there by itself now?
 *   auto     yes, inside the limits
 *   asks     it asks a person first
 *   off      nobody turned it on: nothing changes by itself
 *   stopped  it was on, and something or somebody stopped it: `why`
 */
export type AdsNexusState = 'auto' | 'asks' | 'off' | 'stopped'

/**
 * Who stopped it.
 *   person       somebody pressed Stop
 *   month_limit  the money of the month is used up (eBay)
 *   safety       Nexus stopped itself: too many changes, or too much spend, in an hour
 *   server       the switch of the server
 */
export type AdsStopCause = 'person' | 'month_limit' | 'safety' | 'server'

export interface AdsTopBarChannel {
  channel: AdsTopBarChannelId
  nexus: AdsNexusState
  /** Only with `stopped`. `since`: an ISO time, or null when it is not known. */
  why: { cause: AdsStopCause; since: string | null; words: string | null } | null
  /** eBay: the markets (IT, DE) that their own month limit holds, while the others go on. Not there: none. */
  marketsStopped?: string[]
  /** Nothing reaches the shop: every change stays in Nexus. */
  testMode: boolean
  /** Changes of today that the shop has, or that are on their way to it. */
  changesToday: number
  /** Changes on their way: they wait, or are being sent. */
  onTheirWay: number
  /** Changes the shop never got, that somebody has to look at. */
  notArrived: number
}

export interface AdsTopBar {
  /** When it was read, and since when "today" counts (midnight in Rome). ISO times. */
  at: string
  today: string
  /** Null: could not be read. */
  channels: { amazon: AdsTopBarChannel | null; ebay: AdsTopBarChannel | null }
  /** The alerts of the Alerts page now. At most two minutes old. */
  alertsOpen: number | null
  /** The questions that wait for a yes, all and by kind (bids, budget, placement, new-keywords, negatives, …). */
  questions: { pending: number; kinds: Record<string, number>; /** The ideas in `pending`; null: Nexus still counts them, so `pending` is without them. */ ideas: number | null } | null
  /** The parts that could not be read. */
  unread: Array<'amazon' | 'ebay' | 'alerts' | 'questions'>
}
