/**
 * ads-goal-part.ts — "Earn", "Balance" and "Grow": which part of what a sale leaves the ads may take, 0 to 1. The one place for every
 * ads page; no page writes a number of its own (`_shared/goalPart.vitest.test.ts`).
 *
 * One name should be one number, and today it is not. `ADS_GOAL_PART` says which numbers each page takes, as they were before they
 * came together here: to make them one, give every page the same.
 *
 * The engine of the AI goals never lets "Earn" go over 65% (autopilot/presets.ts, PROFIT), and "Balance" and "Grow" never over all of it.
 * It keeps a lower number from here; a higher one for "Earn" it cuts back to 65%.
 */
export type AdsGoalName = 'earn' | 'balance' | 'grow'
export type AdsGoalParts = Readonly<Record<AdsGoalName, number>>

const FROM_HALF: AdsGoalParts = { earn: 0.5, balance: 0.7, grow: 1 }
const AS_THE_ENGINE: AdsGoalParts = { earn: 0.65, balance: 0.8, grow: 0.95 }

/**
 *   product     the goal of one product (Products, Money)
 *   aiGoal      the target that a new AI goal starts with
 *   simple      the Simple maker, its campaigns on Amazon
 *   simpleEbay  the Simple maker, the rate on eBay
 *   overview    "One goal for all my ads"
 */
export const ADS_GOAL_PART: Readonly<Record<'product' | 'aiGoal' | 'simple' | 'simpleEbay' | 'overview', AdsGoalParts>> = {
  product: FROM_HALF, aiGoal: AS_THE_ENGINE, simple: AS_THE_ENGINE, simpleEbay: { earn: 0.4, balance: 0.7, grow: 0.9 }, overview: { earn: 0.7, balance: 0.85, grow: 1 },
}
