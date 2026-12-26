/** What an eBay rule says and hides for a person who may not see money. Pure; every name is made up. */
import { describe, expect, it } from 'vitest'
import { actionSentence, ruleHides } from './rules'

describe('an eBay rule without the step of its bid', () => {
  const down = { type: 'bid_down_keyword' as const, bidDeltaPct: -17 }, blind = { type: 'bid_down_keyword' as const }
  it('is held for who may not see money, also when an amount was taken out of its name', () => {
    expect(ruleHides({ name: 'Test bids', action: blind }, false)).toBe(true); expect(ruleHides({ name: 'Bids over … down', action: { type: 'alert' } }, false)).toBe(true)
    expect(ruleHides({ name: 'Test bids', action: { type: 'alert' } }, false)).toBe(false); expect(ruleHides({ name: 'Test bids', action: blind }, true)).toBe(false)
  })
  it('never names a step that was not read', () => {
    expect(actionSentence(down)).toContain('-17%'); expect(actionSentence(blind)).toBe('lower the keyword bid by its own step, or 20% when it has none (floor €0.02 / campaign floor)')
  })
})
