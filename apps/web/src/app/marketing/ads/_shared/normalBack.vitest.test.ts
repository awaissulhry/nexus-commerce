import { describe, expect, it } from 'vitest'
import { normalBackWords } from './normalBack'

const body = (n: object, reversed = 1) => ({ ok: true, reversed, normalBack: { plan: 0, schedule: 0, stop: 0, normalBidCents: null, currency: null, ...n } })
describe('what "Taken back" says when only the normal bid went back', () => {
  it('one bid: the number, and who does the rest', () => {
    expect(normalBackWords(body({ plan: 1, normalBidCents: 35, currency: 'EUR' }))).toBe('Your normal bid is €0.35 again. This hour’s own bid stays until the plan looks again, at most 15 minutes')
    expect(normalBackWords(body({ stop: 1, normalBidCents: 1200, currency: 'SEK' }))).toMatch(/^Your normal bid is SEK\s12\.00 again\. A stop holds it low now: it comes back when the stop ends$/)
    expect(normalBackWords(body({ schedule: 1, normalBidCents: 35, currency: 'EUR' }))).toMatch(/until the window ends$/)
  })
  it('without the right to see money, the same without the number', () => { for (const n of [{ normalBidCents: null, currency: 'EUR' }, { currency: 'EUR' }]) expect(normalBackWords(body({ plan: 1, ...n }))).toBe('Your normal bid is the old one again. This hour’s own bid stays until the plan looks again, at most 15 minutes') })
  it('many: how many of them, when it is not all', () => {
    expect(normalBackWords(body({ plan: 2 }, 2))).toBe('Your normal bids are the old ones again. The own bids of this hour stay until the plan looks again, at most 15 minutes')
    expect(normalBackWords(body({ plan: 2, stop: 1 }, 9))).toBe('For 3 bids the normal bid is the old one again. The own bids of this hour stay until the plan looks again, at most 15 minutes. A stop holds them low now: they come back when the stop ends')
  })
  it('the old value itself is on its way: nothing', () => { for (const b of [null, undefined, {}, { ok: true, reversed: 1 }, body({})]) expect(normalBackWords(b)).toBeNull() })
})
