import { describe, expect, it } from 'vitest'
import { valueWords, whyWords } from './why'

const eur = { currency: 'EUR' }
describe('why a change was made', () => {
  it('by hand and taken back', () => {
    for (const r of ['rollback: Undo: operator undo from the change log', 'rollback: Undo: taken back in the Ad Manager', 'Undo: update_placement_bidding — operator undo from the change log', 'rolled back']) expect(whyWords(r)).toBe('Taken back by hand')
    expect([whyWords('stopped before it was sent'), whyWords('not sent: Nexus was restarted while you sent it')]).toEqual(['Stopped before it was sent', 'Nexus was restarted while you sent it: nothing went'])
    expect([whyWords('Ad Manager'), whyWords('Page of the campaign'), whyWords('sent past your bid or budget limit by user:cmabcdefghij0123456789xyz: bid 935¢ exceeds the 190¢ ceiling (Campaign.maxBidCents on x)')]).toEqual(['By hand, in the Ad Manager', 'By hand, on the page of the campaign', 'By hand, past your own limit'])
  })
  it('the engines', () => {
    expect(whyWords('stop over spend: IT product cap reached (Parent (IT), v2) → ad group Test mixed to 6¢')).toBe('The money limit is reached: bids very low')
    // The words of an address of the API: only the new value, which stands beside it.
    expect(['control plane: target bid → €0.61', 'control plane: ad-group bid → €0.46', 'control plane: restore prior bids', 'control plane: stop over spend (bid floor, no pause)'].map((r) => whyWords(r))).toEqual(['By hand', 'By hand', 'The old bids were given back by hand', 'By hand: bids very low, to stop the spend'])
    expect(whyWords('stop over spend: DE has no monthly cap in force any more')).toBe('The money limit is over: the old bid is back')
    expect(whyWords('budget pacing: IT 2026-12 → €14.20/day')).toBe('Spread over the month: €14.20 a day')
    expect(whyWords('Retail-readiness guard: products unsellable → bids floored at 9¢ (no-pause)')).toBe('The product cannot be sold now: bids very low')
    expect(whyWords('exp.ACOS 88% at 45¢ > target 30% — lower toward 31¢ (acos)')).toBe('ACoS will be 88%, you want 30%')
    expect(whyWords('goal: target 30 % × 1.10; 45¢ → 52¢')).toBe('Brain: closer to your goal')
  })
  it('what a page, a file and a budget schedule write down', () => {
    expect(['set on the page Budgets', 'Bid page: change bid', 'bulksheet import cmabcdefghij0123456789xyz', "a person's own number in the yes to rule cmabcdefghij0123456789xyz"].map((x) => whyWords(x))).toEqual(['By hand, on the page Budgets', 'By hand, on the page Bids', 'By hand, with an Excel file', 'Your yes, with a number of your own'])
    expect(['schedule window: +50%', 'schedule window: +-10%', 'restore to baseline €9.60 (was €10.80)', 'budget_apply via rule cmabcdefghij0123456789xyz', 'rule placement_apply: 25% → 37%'].map((x) => whyWords(x))).toEqual(['Budget schedule: 50% more in these hours', 'Budget schedule: 10% less in these hours', 'Budget schedule: the hours are over, the old budget is back', 'A rule set another budget', 'A rule set another % for this place'])
  })
  it('a note nobody knows: money and days of a person, no code', () => {
    expect(whyWords('Sale week until 2027-01-15, at most 45¢ (entityId=cmabcdefghij0123456789xyz)', eur)).toBe('Sale week until 15 Jan 2027, at most €0.45')
    expect([whyWords(null), whyWords('')]).toEqual(['', ''])
  })
  it('a value of the log', () => { expect(['ENABLED', 'LEGACY_FOR_SALES', '2027-01-15T00:00:00.000Z', 'Boots | IT'].map(valueWords)).toEqual(['On', 'Down only', '15 Jan 2027', 'Boots | IT']) })
})
