import { describe, expect, it } from 'vitest'
import { asksMoreThan, salesOrderFacts, watchedBy, type OrderShape } from '../orders-depth/rules'
import { heldForSecond, PAPER_AFTER_YES_WORDS, SECOND_FIRST_WORDS, secondFirstOf } from './second-first'

const list = (unitPrice: string) => [{ kind: 'LIST', unitPrice }]
const shape = (netAmount: number, lines: OrderShape['lines']): ReturnType<typeof salesOrderFacts> => salesOrderFacts({ currency: 'EUR', netAmount, customerCode: 'SEED-P1', priorityLevel: 'NORMAL', fromQuote: false, lines })
const goods = (quantity: number, unitPrice: string, priceSteps: unknown = null) => ({ kind: 'SIZE_GRID', quantity, unitPrice, priceSteps })

describe('what a second person said yes to, against the order of today', () => {
  const before = shape(90_000, [goods(10, '90', list('100'))])

  it('a higher sum, a bigger discount or more pieces is more; less of it is not', () => {
    const more = shape(500_000, [goods(56, '90', list('100'))])
    expect([asksMoreThan(['orderValue'], before, more), asksMoreThan(['pieces'], before, more), asksMoreThan(['orderValue', 'pieces'], more, before)]).toEqual([true, true, false])
    const half = shape(45_000, [goods(10, '45', list('100'))])
    // The sum went down and the discount up: only a rule that asks about the discount cares.
    expect([asksMoreThan(['orderValue'], before, half), asksMoreThan(['discountPct'], before, half)]).toEqual([false, true])
  })

  it('a rule that names no number looks at the sum: every order, one customer, urgent; a rule on a discount looks at the discount alone', () => {
    const dearer = shape(900_000, [goods(100, '90', list('100'))])
    for (const named of [[], ['customerCode'], ['priorityLevel', 'fromQuote']]) expect(asksMoreThan(watchedBy(named), before, dearer), named.join()).toBe(true)
    expect([watchedBy(['discountPct', 'customerCode']), asksMoreThan(watchedBy(['discountPct', 'customerCode']), before, dearer)]).toEqual([['discountPct', 'customerCode'], false])
  })

  it('a line without a list price has no discount', () => {
    expect(asksMoreThan(['discountPct'], before, shape(90_000, [goods(10, '90')]))).toBe(false)
  })
})

it('an ask that waits for the second person is told from every other refusal', () => {
  expect([secondFirstOf(SECOND_FIRST_WORDS.WAITS.en), secondFirstOf(SECOND_FIRST_WORDS.NO.en), secondFirstOf('Somebody else changed it.')]).toEqual(['WAITS', 'NO', null])
  expect([heldForSecond(PAPER_AFTER_YES_WORDS.NO.en), heldForSecond(SECOND_FIRST_WORDS.WAITS.en), heldForSecond('')]).toEqual([{ what: 'PAPER', open: 'NO' }, { what: 'ASK', open: 'WAITS' }, null])
})
