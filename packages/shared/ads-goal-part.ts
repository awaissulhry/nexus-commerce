/**
 * ads-goal-part.ts — "Earn", "Balance" and "Grow": which part of what a sale leaves the ads may take, 0 to 1. The one place for every
 * ads page; no page writes a number of its own (`_shared/goalPart.vitest.test.ts`).
 *
 * One name is one number on every page: Earn half of it, Balance 70%, Grow all of it. Only the rate on eBay has its own numbers, and
 * the page says so beside them.
 *
 * They fill in a NEW goal. A goal that is saved holds a number of percent, not a name, so it does not move when these change; the
 * server never reads them. The engine of the AI goals keeps "Earn" at 65% at most (autopilot/presets.ts, PROFIT): half is under it.
 */
export type AdsGoalName = 'earn' | 'balance' | 'grow'
export type AdsGoalParts = Readonly<Record<AdsGoalName, number>>

const GOAL: AdsGoalParts = { earn: 0.5, balance: 0.7, grow: 1 }

/**
 *   product     the goal of one product (Products, Money)
 *   aiGoal      the target that a new AI goal starts with
 *   simple      the Simple maker, its campaigns on Amazon
 *   simpleEbay  the Simple maker, the rate on eBay
 *   overview    "One goal for all my ads"
 */
export const ADS_GOAL_PART: Readonly<Record<'product' | 'aiGoal' | 'simple' | 'simpleEbay' | 'overview', AdsGoalParts>> = {
  product: GOAL, aiGoal: GOAL, simple: GOAL, simpleEbay: { earn: 0.4, balance: 0.7, grow: 0.9 }, overview: GOAL,
}

/** The target of a goal in whole percent, from what a sale leaves in percent: never over the part, never under 1. */
export const adsGoalPct = (leavesPct: number, part: number): number => Math.max(1, Math.floor(leavesPct * part + 1e-9))
