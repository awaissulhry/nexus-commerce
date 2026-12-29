/** What an eBay rule says and hides for a person who may not see money. Pure; every name is made up. */
import { describe, expect, it } from 'vitest'
import { actionSentence, conditionSentence, ruleCurrency, ruleHides, scopeLabel } from './rules'

describe('an eBay rule without the step of its bid', () => {
  const down = { type: 'bid_down_keyword' as const, bidDeltaPct: -17 }, blind = { type: 'bid_down_keyword' as const }
  it('is held for who may not see money, also when an amount was taken out of its name', () => {
    expect(ruleHides({ name: 'Test bids', action: blind }, false)).toBe(true); expect(ruleHides({ name: 'Bids over … down', action: { type: 'alert' } }, false)).toBe(true)
    expect(ruleHides({ name: 'Test bids', action: { type: 'alert' } }, false)).toBe(false); expect(ruleHides({ name: 'Test bids', action: blind }, true)).toBe(false)
  })
  it('never names a step that was not read', () => {
    expect(actionSentence(down)).toBe('lower the keyword bid by 17% (never under 0.02, or the lowest bid of the campaign)'); expect(actionSentence(blind)).toBe('lower the keyword bid by its own step, or 20% when it has none (never under 0.02, or the lowest bid of the campaign)')
  })
})
describe('an eBay rule in plain words', () => {
  it('its amounts are in the money of its market: pounds in the United Kingdom', () => {
    const c = { metric: 'ad_fees_cents' as const, windowDays: 14, op: 'gte' as const, threshold: 1250, excludeRecentDays: 3 }
    expect(conditionSentence(c, ruleCurrency('EBAY_GB'))).toBe('Ad fees in 14 days (without the last 3 days): at least £12.50'); expect(conditionSentence(c, ruleCurrency(null))).toContain('€12.50')
  })
  it('where it works: a market by its name, never its code', () => {
    const trigger = { scope: 'CPS_AD' as const, all: [] }
    expect([scopeLabel({ marketplace: 'EBAY_GB', scope: null, trigger }), scopeLabel({ marketplace: null, scope: null, trigger }), scopeLabel({ marketplace: 'EBAY_IT', scope: { campaignIds: ['a'] }, trigger })]).toEqual(['All campaigns, United Kingdom', 'All campaigns, all eBay markets', '1 campaign'])
  })
  it('what it does to a rate', () => { expect(actionSentence({ type: 'adjust_ad_rate', deltaPct: -10 })).toBe('lower the rate by 10% of it (never under 2%, never over what a sale earns)'); expect(actionSentence({ type: 'adjust_ad_rate', deltaPct: 5 })).toContain('raise the rate by 5%') })
})
