import { describe, expect, it } from 'vitest'
import { amountTyped } from './amountTyped'

const box = { min: 2, mayBeEmpty: false, came: 1250, say: (c: number) => `€${(c / 100).toFixed(2)}` }
describe('an amount that a person types', () => {
  it('is taken as cents, with a point or a comma', () => {
    expect([amountTyped('0,45', box), amountTyped('0.45', box), amountTyped('12.5', box)]).toEqual([{ cents: 45, why: null }, { cents: 45, why: null }, { cents: 1250, why: null }])
  })
  it('taken away letter by letter, the page holds the amount of before, not the last digit that was left', () => {
    expect(amountTyped('1', box)).toEqual({ cents: 100, why: null })
    expect(amountTyped('', box)).toEqual({ cents: 1250, why: 'Type an amount' })
  })
  it('a word or less than the least is not taken, and says why', () => {
    expect([amountTyped('abc', box), amountTyped('0.01', box)]).toEqual([{ cents: 1250, why: 'Only an amount' }, { cents: 1250, why: 'At least €0.02' }])
  })
  it('a box that may be empty says "none"', () => { expect(amountTyped(' ', { ...box, mayBeEmpty: true })).toEqual({ cents: null, why: null }) })
})
