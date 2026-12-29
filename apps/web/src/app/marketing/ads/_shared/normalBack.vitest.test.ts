import { describe, expect, it } from 'vitest'
import { normalBackOfAll, normalBackWords } from './normalBack'

const body = (n: object, reversed = 1) => ({ ok: true, reversed, normalBack: { plan: 0, schedule: 0, stop: 0, normalBidCents: null, currency: null, ...n } })
describe('what "Taken back" says when only the normal bid went back', () => {
  it('one bid: the number, and who does the rest', () => {
    expect(normalBackWords(body({ plan: 1, normalBidCents: 35, currency: 'EUR' }))).toBe('Your normal bid is €0.35 again. This hour’s own bid stays until the plan looks again, at most 15 minutes')
    expect(normalBackWords(body({ stop: 1, normalBidCents: 1200, currency: 'SEK' }))).toMatch(/^Your normal bid is SEK\s12\.00 again\. A stop holds it low now: it comes back when the stop ends$/)
    expect(normalBackWords(body({ schedule: 1, normalBidCents: 35, currency: 'EUR' }))).toMatch(/until the window ends$/)
  })
  it('an hour with a fixed bid: the next look of the plan sets the same one again, so 15 minutes would be untrue', () => {
    expect(normalBackWords(body({ fixed: 1, normalBidCents: 35, currency: 'EUR' }))).toBe('Your normal bid is €0.35 again. This hour has a fixed bid: it stays until the hour ends')
    expect(normalBackWords(body({ fixed: 2 }, 2))).toBe('Your normal bids are the old ones again. This hour has fixed bids: they stay until the hour ends')
    expect(normalBackWords(body({ plan: 1, fixed: 1 }, 2))).toBe('Your normal bids are the old ones again. 1 keeps the bid of this hour until the plan looks again, at most 15 minutes. 1 keeps the fixed bid of this hour until the hour ends')
    expect(normalBackOfAll([body({ fixed: 1 }), body({ fixed: 1 }), body({ fixed: 1 }), { ok: true, reversed: 1 }])).toBe('For 3 bids the normal bid is the old one again. This hour has fixed bids: they stay until the hour ends')
  })
  it('without the right to see money, the same without the number', () => { for (const n of [{ normalBidCents: null, currency: 'EUR' }, { currency: 'EUR' }]) expect(normalBackWords(body({ plan: 1, ...n }))).toBe('Your normal bid is the old one again. This hour’s own bid stays until the plan looks again, at most 15 minutes') })
  it('many: how many of them, when it is not all', () => {
    expect(normalBackWords(body({ plan: 2 }, 2))).toBe('Your normal bids are the old ones again. The own bids of this hour stay until the plan looks again, at most 15 minutes')
    expect(normalBackWords(body({ plan: 2, stop: 1 }, 9))).toBe('For 3 bids the normal bid is the old one again. 2 keep the bids of this hour until the plan looks again, at most 15 minutes. 1 is held low by a stop: it comes back when the stop ends')
    expect(normalBackWords(body({ plan: 1, schedule: 1, stop: 2 }, 4))).toBe('Your normal bids are the old ones again. 1 keeps the bid of this hour until the plan looks again, at most 15 minutes. 1 keeps the bid of this time window until the window ends. 2 are held low by a stop: they come back when the stop ends')
  })
  it('the answers of several undos in one sentence, for a page that shows no lines', () => {
    const one = body({ plan: 1, normalBidCents: 35, currency: 'EUR' }), stop = body({ stop: 1, normalBidCents: 40, currency: 'EUR' }), plain = { ok: true, reversed: 1 }
    expect(normalBackOfAll([one])).toBe(normalBackWords(one))
    expect(normalBackOfAll([one, one])).toBe('Your normal bids are the old ones again. The own bids of this hour stay until the plan looks again, at most 15 minutes')
    expect(normalBackOfAll([one, stop, plain])).toBe('For 2 bids the normal bid is the old one again. 1 keeps the bid of this hour until the plan looks again, at most 15 minutes. 1 is held low by a stop: it comes back when the stop ends')
    expect(normalBackOfAll([one, plain])).toBe('For 1 bid the normal bid is the old one again. This hour’s own bid stays until the plan looks again, at most 15 minutes')
    for (const none of [[], [plain, plain], [null]]) expect(normalBackOfAll(none)).toBeNull()
  })
  it('the old value itself is on its way: nothing', () => { for (const b of [null, undefined, {}, { ok: true, reversed: 1 }, body({})]) expect(normalBackWords(b)).toBeNull() })
})
