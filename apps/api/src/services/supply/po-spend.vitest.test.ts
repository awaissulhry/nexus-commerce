import { describe, expect, it } from 'vitest'
import { poSpend, type SpendOrder } from './po-spend.js'

const now = new Date('2027-01-20T10:00:00Z')
const order = (over: Partial<SpendOrder>): SpendOrder => ({
  status: 'SUBMITTED', totalCents: 100_00, currencyCode: 'EUR', createdAt: new Date('2026-12-01T10:00:00Z'),
  expectedDeliveryDate: null, supplier: { id: 's1', name: 'Factory one' }, ...over,
})

describe('the money of the open purchase orders', () => {
  it('turns every currency into euro before it adds', () => {
    const answer = poSpend([order({}), order({ currencyCode: 'USD', totalCents: 220_00, supplier: { id: 's2', name: 'Factory two' } })], new Map([['EUR', 1], ['USD', 1.1]]), now, 'Europe/Rome')
    expect(answer).toMatchObject({ openCount: 2, openValueCents: 300_00, inTransitValueCents: 300_00, currencyCode: 'EUR', converted: true, notConverted: [] })
    expect(answer.topSuppliers.map(s => [s.name, s.openValueCents])).toEqual([['Factory two', 200_00], ['Factory one', 100_00]])
  })

  it('leaves an order without a stored rate out of the sums, and names it', () => {
    const answer = poSpend([order({}), order({ currencyCode: 'CNY', totalCents: 900_00 }), order({ currencyCode: 'CNY', totalCents: 100_00 })], new Map([['CNY', null]]), now, 'Europe/Rome')
    expect(answer).toMatchObject({ openCount: 3, openValueCents: 100_00, converted: false, notConverted: [{ currencyCode: 'CNY', count: 2, valueCents: 1000_00 }] })
  })

  it('puts a late order in the right group, and a draft is not on the way', () => {
    const late = (days: number) => new Date(now.getTime() - days * 86_400_000)
    const answer = poSpend([order({ expectedDeliveryDate: late(3) }), order({ expectedDeliveryDate: late(10) }), order({ expectedDeliveryDate: late(20) }),
      order({ expectedDeliveryDate: late(45) }), order({ status: 'DRAFT', createdAt: new Date('2027-01-10T10:00:00Z'), expectedDeliveryDate: late(-5) })], new Map(), now, 'Europe/Rome')
    expect([answer.aging.upTo7.count, answer.aging.upTo14.count, answer.aging.upTo30.count, answer.aging.over30.count]).toEqual([1, 1, 1, 1])
    expect(answer).toMatchObject({ late: { count: 4, valueCents: 400_00 }, inTransitValueCents: 400_00, thisMonthCommitCents: 100_00 })
  })
  it('the month begins at midnight in Italy, one hour before the server', () => {
    const at = (moment: string) => order({ createdAt: new Date(moment) })
    const answer = (now: string) => poSpend([at('2026-12-31T22:59:59Z'), at('2026-12-31T23:30:00Z')], new Map(), new Date(now), 'Europe/Rome').thisMonthCommitCents
    expect([answer('2026-12-31T22:59:59Z'), answer('2026-12-31T23:40:00Z'), answer('2027-01-20T10:00:00Z')]).toEqual([200_00, 100_00, 100_00])
  })
})
