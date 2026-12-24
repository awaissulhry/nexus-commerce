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

/** A stop holds this bid down now: it remembers a higher one. (On its way back the bid already reads as the remembered one.) */
export function isHeldLow(b: Pick<BidWithMemory, 'bidCents' | 'suppressedFromBidCents'>): boolean {
  return b.suppressedFromBidCents != null && b.bidCents < b.suppressedFromBidCents
}

/** The columns `normalBidCents` reads, for a select. */
export const BID_MEMORY_SELECT = { suppressedFromBidCents: true, baseBidFromCents: true } as const

/** The stop's mark on a campaign (or an ad group): since when, and whether it is already being lifted. */
export interface StopMark { bidsSuppressedAt?: Date | null; bidsGiveBackAt?: Date | null }

/**
 * A stop is in force: marked, and nobody lifted it. A lifted stop keeps its mark until Amazon has taken every bid back
 * (`bidsGiveBackAt` is set meanwhile), so a caller that asks "may I stop this now?" asks this, not the mark alone.
 */
export const isStopped = (m: StopMark): boolean => m.bidsSuppressedAt != null && m.bidsGiveBackAt == null
