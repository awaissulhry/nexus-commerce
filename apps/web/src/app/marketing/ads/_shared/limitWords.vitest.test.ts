import { describe, expect, it } from 'vitest'
import { limitWords } from './limitWords'

describe('a limit of your own, in words', () => {
  it('names the bid, the limit and where it is set; never a field or an id', () => {
    expect(limitWords('bid 6000¢ exceeds the 180¢ ceiling (Campaign.maxBidCents on c1)')).toBe('A bid of 60.00 is over the highest bid you set for its campaign, 1.80')
    expect(limitWords('bid 4¢ is below the 10¢ floor (AdBidPolicy IT)')).toBe('A bid of 0.04 is under the lowest bid you set, 0.10')
  })
  it('leaves every other sentence as the server says it', () => {
    expect(limitWords('daily budget is over the limit')).toBe('daily budget is over the limit')
  })
})
