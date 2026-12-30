import { describe, expect, it } from 'vitest'
import { besideWords, goalLine, leavesWords, limitsFrom, limitsOf, losesWords, lossSaid, mayLose, secondWords } from './leaves'

const off = { withTax: 52.3, withoutTax: 41.8, held: 'off' as const }, on = { ...off, held: null }, waits = { ...off, held: 'not_proven' as const }
describe('two numbers with their names: the one in force first, the other one beside it', () => {
  it('the switch is off: the number with the tax first', () => {
    const l = limitsFrom(52.3, off)!
    expect([leavesWords(l), losesWords(l), secondWords(l), besideWords(l)]).toEqual(['A sale leaves 52% for ads. Without the tax: 42%.', 'Loses money over 52%. Without the tax: 42%.', 'without the tax 42%', 'without tax 42%'])
  })
  it('it is on: the number without the tax first', () => {
    const l = limitsFrom(41.8, on)!
    expect([leavesWords(l), losesWords(l), secondWords(l), besideWords(l)]).toEqual(['A sale leaves 42% for ads, without the tax. With the tax: 52%.', 'Loses money over 42%, without the tax. With the tax: 52%.', 'with the tax 52%', 'with tax 52%'])
  })
  it('it is on, and the market is not proven: the number of today first, and why', () => {
    expect(leavesWords(limitsFrom(52.3, waits)!)).toBe('A sale leaves 52% for ads. Without the tax: 42%. The lower one does not count yet: it is not proven that Amazon counts ad sales here without the tax.')
    expect(losesWords(limitsFrom(52.3, { ...off, held: 'waits' })!)).toBe('Loses money over 52%. Without the tax: 42%. The lower one does not count yet: this market waits for a yes in Ads settings.')
  })
  it('🔴 one of several products loses money: one line says why the two numbers are so far apart', () => {
    const l = (held: 'off' | null, loses: number, of?: 'market') => limitsFrom(held ? 20 : 0, { withTax: 20, withoutTax: 0, held, loses }, of)!
    expect(leavesWords(l('off', 1))).toBe('A sale leaves 20% for ads. Without the tax: 0%. One product here loses money; today Nexus does not count that loss.')
    expect(leavesWords(l(null, 1))).toBe('A sale leaves 0% for ads, without the tax. With the tax: 20%. One product here loses money; the number with the tax does not count that loss.')
    expect(lossSaid(l('off', 3, 'market'))).toBe('3 markets here lose money; today Nexus does not count those losses.'); expect(lossSaid(limitsFrom(52.3, off))).toBeNull(); expect(lossSaid(null)).toBeNull()
  })
  it('nobody knows the tax: one number, it says so, and no goal is counted from it', () => {
    const l = limitsFrom(52.3, undefined)!
    expect(l).toMatchObject({ second: null, safe: null, held: 'no_rate' }); expect(leavesWords(l)).toBe('A sale leaves 52% for ads. The tax in the price is not taken off: Nexus does not know it.'); expect(besideWords(l)).toBe('tax not known')
  })
  it('prices without a tax: both are the same, so there is one, and a goal can be counted', () => { const l = limitsFrom(40, { withTax: 40, withoutTax: 40, held: 'off' })!; expect(l).toEqual({ first: 40, second: null, firstIs: 'without_tax', safe: 40, held: null }); expect(besideWords(l)).toBeNull() })
  it('🔴 nothing is left with the tax and without it: one number, and no word about the tax, whether the switch is on or off', () => {
    for (const held of ['off', null] as const) { const l = limitsFrom(0, { withTax: 0, withoutTax: 0, held })!; expect([leavesWords(l), losesWords(l, 'This product loses over'), besideWords(l)]).toEqual(['A sale leaves 0% for ads.', 'This product loses over 0%.', null]) }
  })
  it('not known, or not for this person: nothing', () => { expect(limitsFrom(null, off)).toBeNull(); expect(limitsFrom(undefined, undefined)).toBeNull() })
  it('one piece says the same as an answer', () => {
    expect(limitsOf({ todayPct: 52.3, withoutTaxPct: 41.8, held: 'off' })).toEqual(limitsFrom(52.3, off)); expect(limitsOf({ todayPct: 52.3, withoutTaxPct: 41.8, held: null })).toEqual(limitsFrom(41.8, on)); expect(limitsOf({ todayPct: 52.3, withoutTaxPct: 41.8, held: 'not_proven' })).toEqual(limitsFrom(52.3, waits))
    expect(limitsOf({ todayPct: 52.3, withoutTaxPct: null, held: 'no_rate' })).toEqual(limitsFrom(52.3, undefined)); expect(limitsOf({ todayPct: null, withoutTaxPct: null, held: 'no_rate' })).toBeNull()
  })
})
describe('a goal', () => {
  it('what it means is said on the lower number, with its name', () => {
    const two = limitsFrom(52.3, off)!, one = limitsFrom(40, undefined)!
    expect([goalLine(29, two), goalLine(42, two), goalLine(50, two), goalLine(60, two), goalLine(30, one), goalLine(60, one), goalLine(29, null)]).toEqual(['Without the tax, at least 13% of each sale stays with you.', 'Without the tax, an ad sale earns nothing, it only brings buyers.', 'Without the tax, an ad sale may lose up to 8%.', 'So an ad sale may lose 8% of its price or more.', 'As long as the tax is not known, nobody can say what stays with you.', 'So an ad sale may lose 20% of its price or more.', 'The ads may cost 29% of their sales.'])
  })
  it('it is counted from the lower number, whichever is in force', () => { expect(limitsFrom(52.3, off)!.safe).toBe(41.8); expect(limitsFrom(41.8, on)!.safe).toBe(41.8); expect(mayLose(45, limitsFrom(52.3, off))).toBe(true); expect(mayLose(41, limitsFrom(52.3, off))).toBe(false); expect(mayLose(45, null)).toBe(false) })
})
