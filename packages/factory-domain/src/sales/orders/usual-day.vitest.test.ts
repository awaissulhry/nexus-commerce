import { describe, expect, it } from 'vitest'
import { usualDayOf, type PromisedOrder } from './usual-day'

const order = (partyId: string, days: number): PromisedOrder => ({ partyId, orderedOn: '2026-11-02', promised: new Date(Date.UTC(2026, 10, 2 + days)).toISOString().slice(0, 10) })
const today = '2026-12-22'

describe('the usual day of a new order', () => {
  it('is the middle of what was promised on the last orders, never the average of one rush and one slow order', () => {
    expect(usualDayOf([order('a', 30), order('b', 36), order('c', 200)], { partyId: 'x', today })).toEqual({ day: '2027-01-27', days: 36, orders: 3, of: 'FACTORY' })
    expect(usualDayOf([order('a', 30), order('b', 40), order('c', 20), order('d', 50)], { partyId: 'x', today })).toMatchObject({ days: 35, orders: 4 })
  })
  it('the customer\'s own orders speak first when there are enough of them', () => {
    const rows = [order('a', 10), order('a', 12), order('a', 14), order('b', 60), order('b', 60)]
    expect(usualDayOf(rows, { partyId: 'a', today })).toMatchObject({ days: 12, orders: 3, of: 'CUSTOMER' })
    expect(usualDayOf(rows, { partyId: 'b', today })).toMatchObject({ days: 14, orders: 5, of: 'FACTORY' })
  })
  it('says nothing from too few orders, and reads no more than the last twenty', () => {
    expect(usualDayOf([order('a', 30), order('b', 36)], { partyId: 'a', today })).toBeNull()
    expect(usualDayOf([order('a', -3), order('b', 36), order('b', 36)], { partyId: 'x', today })).toBeNull()
    expect(usualDayOf([...Array.from({ length: 20 }, () => order('a', 30)), ...Array.from({ length: 30 }, () => order('a', 90))], { partyId: 'a', today })).toMatchObject({ days: 30, orders: 20 })
  })
})
