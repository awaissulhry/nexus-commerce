import { describe, expect, it } from 'vitest'
import { amountTyped } from './amountTyped'

const box = { min: 2, mayBeEmpty: false, came: 1250 }
describe('an amount that a person types', () => {
  it('is taken as cents, with a point or a comma', () => {
    expect([amountTyped('0,45', box), amountTyped('12.5', box)]).toEqual([{ cents: 45, wrong: false }, { cents: 1250, wrong: false }])
  })
  it('taken away letter by letter, the page holds the amount of before, not the last digit that was left', () => {
    expect(amountTyped('1', box)).toEqual({ cents: 100, wrong: false })
    expect(amountTyped('', box)).toEqual({ cents: 1250, wrong: true })
  })
  it('a word or less than the least is marked and not taken', () => {
    expect([amountTyped('abc', box), amountTyped('0.01', box)]).toEqual([{ cents: 1250, wrong: true }, { cents: 1250, wrong: true }])
  })
  it('a box that may be empty says "none"', () => { expect(amountTyped(' ', { ...box, mayBeEmpty: true })).toEqual({ cents: null, wrong: false }) })
})
