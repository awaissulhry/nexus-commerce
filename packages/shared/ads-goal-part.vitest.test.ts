import { describe, expect, it } from 'vitest'
import { ADS_GOAL_PART, adsGoalPct } from './ads-goal-part.js'

describe('the goals', () => {
  const all = Object.entries(ADS_GOAL_PART)
  it('are one number on every page; only the rate on eBay has its own', () => expect(all.map(([page, p]) => [page, p.earn, p.balance, p.grow])).toEqual([['product', 0.5, 0.7, 1], ['aiGoal', 0.5, 0.7, 1], ['simple', 0.5, 0.7, 1], ['simpleEbay', 0.4, 0.7, 0.9], ['overview', 0.5, 0.7, 1]]))
  it('a target is a whole number and never over its part, also when the number does not divide well', () => expect([adsGoalPct(41.8, 0.5), adsGoalPct(41.8, 0.7), adsGoalPct(41.8, 1), adsGoalPct(0.29 * 100, 1), adsGoalPct(0.4, 0.5)]).toEqual([20, 29, 41, 29, 1]))
  it('Earn takes less than Balance, Balance less than Grow, and none more than a sale leaves', () => { for (const [page, p] of all) expect([page, 0 < p.earn, p.earn < p.balance, p.balance < p.grow, p.grow <= 1]).toEqual([page, true, true, true, true]) })
})
