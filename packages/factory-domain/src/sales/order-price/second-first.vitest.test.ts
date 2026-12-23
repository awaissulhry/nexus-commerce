import { describe, expect, it } from 'vitest'
import { asksMoreThan, salesOrderFacts, watchedBy, type OrderShape } from '../orders-depth/rules'
import { pricesMoved, type SnapshotLine } from '../amendments/amendments'
import { knownPriceOf } from './rules'
import { SECOND_FIRST_WORDS, secondFirstOf } from './second-first'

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

describe('did a price move', () => {
  const line = (over: Partial<SnapshotLine>): SnapshotLine => ({ id: 'l1', seq: 10, kind: 'SIZE_GRID', styleId: 's', colourwayId: 'c', description: null, note: null, quantity: 2, unitPrice: '100', netAmount: 20_000, vatRatePct: null, vatAmount: 0, closedShortQuantity: null, sizes: [{ size: '50', quantity: 2, unitPrice: null }], ...over }) as SnapshotLine
  const moved = (was: Partial<SnapshotLine>, is: Partial<SnapshotLine>) => pricesMoved({ lines: [line(was)] }, { lines: [line(is)] })

  it('of the line or of one size; never by pieces, by the same price written longer, or by a first price', () => {
    expect([moved({}, { unitPrice: '130' }), moved({}, { sizes: [{ size: '50', quantity: 2, unitPrice: '120' }] })]).toEqual([true, true])
    expect([moved({}, { quantity: 5, sizes: [{ size: '50', quantity: 5, unitPrice: null }] }), moved({}, { unitPrice: '100.000000' }), moved({}, { sizes: [{ size: '50', quantity: 2, unitPrice: '100' }] }), moved({ unitPrice: '0', priceToFollow: true }, { unitPrice: '130' })]).toEqual([false, false, false, false])
    expect(pricesMoved({ lines: [line({})] }, { lines: [line({}), line({ id: 'l2' })] })).toBe(false)
  })
})

it('an ask that waits for the second person is told from every other refusal', () => {
  expect([secondFirstOf(SECOND_FIRST_WORDS.WAITS.en), secondFirstOf(SECOND_FIRST_WORDS.NO.en), secondFirstOf('Somebody else changed it.')]).toEqual(['WAITS', 'NO', null])
})

describe('the price of a line the customer knows', () => {
  const now = { lineId: 'l1', price: '130', agreed: false, bySize: null } as Parameters<typeof knownPriceOf>[0]
  const row = (before: string | null, price: string, said: 'NOT_ASKED' | 'NO_ANSWER' | 'YES' | 'NO') => ({ before, price, said })

  it('its last yes, else the one before the first change; a first price is none they know; nothing said of it: the price it has', () => {
    expect(knownPriceOf(now, [], null)).toBe('130')
    expect(knownPriceOf(now, [row('100', '130', 'NOT_ASKED')], null)).toBe('100')
    expect(knownPriceOf(now, [row('120', '130', 'NO'), row('100', '120', 'YES'), row('90', '100', 'NOT_ASKED')], null)).toBe('120')
    expect(knownPriceOf(now, [row(null, '130', 'NO_ANSWER')], null)).toBeNull()
    expect(knownPriceOf({ ...now, agreed: true }, [row('100', '130', 'NOT_ASKED')], null)).toBe('130')
    expect(knownPriceOf({ ...now, price: null }, [], null)).toBeNull()
  })
})
