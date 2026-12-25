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
    expect(whyWords('stop over spend: DE has no monthly cap in force any more')).toBe('The money limit is over: the old bid is back')
    expect(whyWords('budget pacing: IT 2026-12 → €14.20/day')).toBe('Spread over the month: €14.20 a day')
    expect(whyWords('Retail-readiness guard: products unsellable → bids floored at 9¢ (no-pause)')).toBe('The product cannot be sold now: bids very low')
    expect(whyWords('exp.ACOS 88% at 45¢ > target 30% — lower toward 31¢ (acos)')).toBe('ACoS will be 88%, you want 30%')
    expect(whyWords('goal: target 30 % × 1.10; 45¢ → 52¢')).toBe('Brain: closer to your goal')
  })
  it('a note nobody knows: money and days of a person, no code', () => {
    expect(whyWords('Sale week until 2027-01-15, at most 45¢ (entityId=cmabcdefghij0123456789xyz)', eur)).toBe('Sale week until 15 Jan 2027, at most €0.45')
    expect([whyWords(null), whyWords('')]).toEqual(['', ''])
  })
  it('a value of the log', () => { expect(['ENABLED', 'LEGACY_FOR_SALES', '2027-01-15T00:00:00.000Z', 'Boots | IT'].map(valueWords)).toEqual(['On', 'Down only', '15 Jan 2027', 'Boots | IT']) })
})
