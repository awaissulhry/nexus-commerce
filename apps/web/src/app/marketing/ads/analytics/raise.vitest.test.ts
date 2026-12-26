import { describe, expect, it } from 'vitest'
import { firstBid, outOf, typedBid } from './raise'

describe('raise the bid', () => {
  it('the first number is 15% more, and never over the limit of the campaign', () => {
    expect([firstBid({ bidCents: 60, maxCents: null }), firstBid({ bidCents: 60, maxCents: 64 }), firstBid({ bidCents: 2, maxCents: null }), firstBid({})]).toEqual([69, 64, 3, null])
  })
  it('a keyword that is low on purpose, off, or closed for Nexus stays out, with the reason', () => {
    const line = { state: 'runs' as const, open: true, bidCents: 50 }
    expect(outOf(line)).toBeNull()
    expect([outOf({ ...line, open: false }), outOf({ ...line, state: 'heldLow' }), outOf({ ...line, state: 'sleeps' }), outOf({ ...line, state: 'paused' }), outOf({ ...line, bidCents: undefined })].every(Boolean)).toBe(true)
  })
  it('what is typed: a comma is fine, a lower bid is no raise, over the own limit is asked', () => {
    const l = { bidCents: 50, maxCents: 70 }
    expect(typedBid('0,62', l, 'EUR')).toEqual({ cents: 62, bad: null, past: false })
    expect(typedBid('0.80', l, 'EUR')).toEqual({ cents: 80, bad: null, past: true })
    expect([typedBid('0.50', l, 'EUR').cents, typedBid('abc', l, 'EUR').cents, typedBid('500', l, 'EUR').cents]).toEqual([null, null, null])
  })
})
