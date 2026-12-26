import { describe, expect, it } from 'vitest'
import { ADS_GOAL_PART } from './ads-goal-part.js'

describe('the goals', () => {
  const all = Object.entries(ADS_GOAL_PART)
  it('each page takes the numbers it had', () => expect(all.map(([page, p]) => [page, p.earn, p.balance, p.grow])).toEqual([['product', 0.5, 0.7, 1], ['aiGoal', 0.65, 0.8, 0.95], ['simple', 0.65, 0.8, 0.95], ['simpleEbay', 0.4, 0.7, 0.9], ['overview', 0.7, 0.85, 1]]))
  it('Earn takes less than Balance, Balance less than Grow, and none more than a sale leaves', () => { for (const [page, p] of all) expect([page, 0 < p.earn, p.earn < p.balance, p.balance < p.grow, p.grow <= 1]).toEqual([page, true, true, true, true]) })
})
