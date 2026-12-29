/**
 * The one answer to "what is the NORMAL bid of this row?" — asked by everything that reads a bid to compute from it, copy
 * it, export it or show it.
 *
 * `bidCents` is the bid in force now. While a stop holds the campaign it is the stop's bid (about 2¢), and in a ±% or a
 * fixed-bid hour it is the hour's bid; neither is what the row bids when nothing holds it. Two memories say that:
 *   baseBidFromCents        the bid before an hour's change (±%, a fixed base bid, a classic multiplier)
 *   suppressedFromBidCents  the bid before a stop (or the hour's bid, when the stop came on top of the hour)
 * So: the hour's baseline when there is one, else the bid before the stop, else the bid now. A stop's memory that is not
 * above the bid says nothing (the bid is back already, or a person chose a bid this low), so the higher of the two counts.
 *
 * Pure, no imports: the engines, the rules, the exports and the screens' readers all take it from here.
 */
export interface BidWithMemory {
  bidCents: number
  suppressedFromBidCents?: number | null
  baseBidFromCents?: number | null
}
export interface AdGroupBidWithMemory {
  defaultBidCents: number
  suppressedFromBidCents?: number | null
  baseBidFromCents?: number | null
}

export function normalBidCents(b: BidWithMemory): number {
  return b.baseBidFromCents ?? Math.max(b.bidCents, b.suppressedFromBidCents ?? 0)
}

export function normalDefaultBidCents(g: AdGroupBidWithMemory): number {
  return normalBidCents({ bidCents: g.defaultBidCents, suppressedFromBidCents: g.suppressedFromBidCents, baseBidFromCents: g.baseBidFromCents })
}

/** For a row a screen lists: its normal bid, and the bid in force when a stop holds it low ("low now, normally €0.35"). */
export function shownBid(b: BidWithMemory): { bidCents: number; lowNowCents?: number } {
  return { bidCents: normalBidCents(b), ...(isHeldLow(b) ? { lowNowCents: b.bidCents } : {}) }
}

/** `normalBidCents` of the target row aliased `alias`, for raw SQL. */
export const normalBidSql = (alias: string) =>
  `COALESCE(${alias}."baseBidFromCents", GREATEST(${alias}."bidCents", COALESCE(${alias}."suppressedFromBidCents", 0)))`

/**
 * A stop holds this bid down now: it remembers a higher one. (On its way back the bid already reads as the remembered one.)
 * Not a bid at or above the hour's baseline, when the caller read it: there the bid remembered is an hour's (+20 %) that was
 * refused, and the bid from before the hour stands.
 */
export function isHeldLow(b: Pick<BidWithMemory, 'bidCents' | 'suppressedFromBidCents' | 'baseBidFromCents'>): boolean {
  return b.suppressedFromBidCents != null && b.bidCents < b.suppressedFromBidCents && (b.baseBidFromCents == null || b.bidCents < b.baseBidFromCents)
}

/**
 * The bid after a price moved by `factor`. A price moves once: a bid a stop holds low is scaled from the bid it comes back to,
 * and in an hour with its own bids the baseline moves too, or the change was gone with the hour. A bid under 5¢ is switched off
 * by its price: it stays, or a cheaper product would switch it on at 5¢.
 */
export function bidAfterPrice(b: BidWithMemory, factor: number): { bidCents: number; remember?: { baseBidFromCents: number } } {
  const scaled = (cents: number) => (cents < 5 ? cents : Math.max(5, Math.round(cents * factor)))
  const low = isHeldLow({ bidCents: b.bidCents, suppressedFromBidCents: b.suppressedFromBidCents ?? null, baseBidFromCents: b.baseBidFromCents ?? null })
  return { bidCents: scaled(low ? normalBidCents(b) : b.bidCents), ...(b.baseBidFromCents != null ? { remember: { baseBidFromCents: scaled(b.baseBidFromCents) } } : {}) }
}

/** `isHeldLow` of the target row aliased `alias`, for raw SQL. True or false, never null. */
export const heldLowSql = (alias: string) =>
  `(${alias}."suppressedFromBidCents" IS NOT NULL AND ${alias}."bidCents" < ${alias}."suppressedFromBidCents" AND (${alias}."baseBidFromCents" IS NULL OR ${alias}."bidCents" < ${alias}."baseBidFromCents"))`

/** The columns `normalBidCents` reads, for a select. */
export const BID_MEMORY_SELECT = { suppressedFromBidCents: true, baseBidFromCents: true } as const

/** The stop's columns on a campaign (or an ad group): in force since when, or being lifted since when. */
export interface StopMark { bidsSuppressedAt?: Date | null; bidsSuppressedBy?: string | null; bidsGiveBackAt?: Date | null }

/**
 * Two questions, and no reader needs a third:
 *   is this BID held low now?   isHeldLow — its own memory says so, whatever its campaign says;
 *   is a STOP in force now?     isStopped — the mark, and only the mark.
 * Lifting a stop takes the mark away at once, so a new stop, a low hour and every rule find the campaign free. What is left
 * of it is `bidsGiveBackAt`: bids are still on their way back (isLifting). It blocks nobody; it says that somebody still has
 * to ask Amazon for those bids. A mark always wins over it: a stop set since, by any release, is in force.
 */
export const isStopped = (m: StopMark): boolean => m.bidsSuppressedAt != null
/** What the writer of a higher bid hears while a stop is on (ads-mutation.service.ts raisesInAStop), and whether that was the answer. */
export const STOP_IS_ON_WORDS = 'not sent: a stop is on, and a higher bid goes out only when it has ended'
export const isStopOn = (answer: { error?: string | null }): boolean => answer.error === STOP_IS_ON_WORDS
/** The last stop was lifted, and not every bid is back at Amazon yet (low-bid-memory.ts). */
export const isLifting = (m: StopMark): boolean => m.bidsSuppressedAt == null && m.bidsGiveBackAt != null

/** The bid that the bid brain had lowered and gives back (a queue row's `backTo`, written by bid-brain/live-writer.ts): the bid from before. Null: the row does not say. */
export const backToOf = (payload: unknown): number | null => {
  const to = (payload as { backTo?: unknown } | null | undefined)?.backTo
  return typeof to === 'number' && to > 0 ? to : null
}
/** The bid brain ends what it began: this write only gives a bid back that it had lowered itself, and to no more than the bid from before. */
export const endsBrainFloor = (payload: unknown, cents: number | null | undefined): boolean => { const to = backToOf(payload); return to != null && cents != null && cents <= to }
