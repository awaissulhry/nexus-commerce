/**
 * ACR.2.3 — the contest board's flags, as pure functions.
 *
 * Each of these decides something an operator acts on, and each has a tempting wrong version
 * that looks right on a screenshot:
 *
 *   · `bothTop` — a top-of-search bias on a campaign that took no impressions is an INTENT, not
 *     a collision. Counting configuration would flag most of the board.
 *   · `hasEvidence` — whether the champion was chosen on performance or fell through to a bid
 *     tie-break. **Derived from the contenders, never from `championReason`'s wording.** The
 *     first version of the UI string-matched `startsWith('highest bid')`; that couples a safety
 *     warning to human-readable prose, so rewording `pickChampion`'s reason would silently stop
 *     tagging the 144 contests an operator must NOT act on.
 *   · `portfolios` — counts REAL portfolios. Folding the no-portfolio bucket in as one makes
 *     "6 portfolios" mean five plus a hole.
 */

/** Sentinel for "campaign is in no portfolio" — a NUL cannot collide with a real portfolio id. */
export const NO_PORTFOLIO = '\u001fnone'

export interface FlagInput {
  portfolioId: string | null
  impressions: number
  spendCents: number
  salesCents: number
  tosBias: number
}

export interface ContestFlags {
  /** Contenders sitting in two or more distinct portfolios (the no-portfolio bucket counts as one). */
  crossPortfolio: boolean
  portfolios: number
  unportfolioed: boolean
  /** Two or more contenders that BOTH serve and carry a top-of-search bias. */
  bothTop: boolean
  /** Contenders that actually took impressions. The rest are dormant claims on the term. */
  activeContenders: number
  /**
   * Whether ANY contender has performance to rank on. False means the engine's
   * `[acos, −spend]` ordering ties across the board and the champion is a bid tie-break —
   * retiring a loser there is a coin toss.
   */
  hasEvidence: boolean
}

/** What a contest needs before a page may say "the second one only costs". */
export const CLEAR = {
  /** The one that stays sold at least once, on this many clicks. */
  stayClicks: 5,
  /** Another one that sold nothing had at least this many clicks. */
  goClicks: 5,
  /** Another one that sold costs at least this many times as much for its sales. */
  acosTimes: 1.2,
} as const
export interface ClearInput { clicks: number; orders: number; spendCents: number; acos: number | null; /** How many other products its ad group shows. */ alsoSells: number }
export type ContestClear = 'clear' | 'look' | 'unknown'
/**
 * How clear it is which one stays. `unknown`: nobody was seen, so nobody knows. `clear`: the product is known, the one that stays sells,
 * each other one that cost money sold nothing or costs clearly more, and none of them shows another product, which a stop there would
 * hide too. All the rest is for a person to look at. Pure.
 */
export function clearOf(c: { productKnown: boolean; hasEvidence: boolean; stay: ClearInput; others: readonly ClearInput[] }): ContestClear {
  if (!c.hasEvidence) return 'unknown'
  const { stay } = c, spent = c.others.filter((o) => o.spendCents > 0)
  const worse = (o: ClearInput) => (o.orders === 0 ? o.clicks >= CLEAR.goClicks : o.acos != null && stay.acos != null && o.acos >= stay.acos * CLEAR.acosTimes)
  return c.productKnown && stay.orders > 0 && stay.clicks >= CLEAR.stayClicks && spent.length > 0 && spent.every(worse) && c.others.every((o) => o.alsoSells === 0) ? 'clear' : 'look'
}

export function contestFlags(contenders: FlagInput[]): ContestFlags {
  const keys = new Set(contenders.map((c) => c.portfolioId ?? NO_PORTFOLIO))
  const real = [...keys].filter((k) => k !== NO_PORTFOLIO).length
  return {
    crossPortfolio: keys.size > 1,
    portfolios: real,
    unportfolioed: keys.has(NO_PORTFOLIO),
    bothTop: contenders.filter((c) => c.tosBias > 0 && c.impressions > 0).length >= 2,
    activeContenders: contenders.filter((c) => c.impressions > 0).length,
    // Spend OR sales OR impressions: any one of them gives the engine's ladder something to
    // separate on. Impressions alone still only reach pickChampion's tie-breaks, but they mean
    // the contest is real rather than two dormant claims.
    hasEvidence: contenders.some((c) => c.spendCents > 0 || c.salesCents > 0 || c.impressions > 0),
  }
}
