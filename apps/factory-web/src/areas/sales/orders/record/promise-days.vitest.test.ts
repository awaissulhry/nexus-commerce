import { describe, expect, it } from 'vitest'
import { isWholeOrder, ownDayOf, promiseDaysOf, sameDayFor, tickedAtFirst } from './promise-days'

const line = (id: string, quantity: number, promiseDate: string | null = null, more: { kind?: string; takenOut?: boolean } = {}) => ({ id, kind: 'STANDARD', quantity, promiseDate, ...more }) as never
const order = (promiseDate: string | null, ...lines: never[]) => ({ promiseDate, lines })
const FIRST = '2027-01-30'
const LAST = '2027-02-15'

describe('the days an order is promised for', () => {
  it('one day is one delivery; a line with its own day is another, the first one first; a fee and a line taken out bring nothing', () => {
    expect(promiseDaysOf(order(LAST, line('a', 10), line('b', 5)))).toEqual([{ day: LAST, pieces: 15 }])
    const two = order(LAST, line('a', 10), line('b', 5, FIRST), line('fee', 1, null, { kind: 'FEE' }), line('out', 3, FIRST, { takenOut: true }))
    expect(promiseDaysOf(two)).toEqual([{ day: FIRST, pieces: 5 }, { day: LAST, pieces: 10 }])
    expect(ownDayOf(two, line('b', 5, FIRST))).toBe(FIRST)
    expect(ownDayOf(two, line('b', 5, LAST))).toBeNull()
    // No day for the rest yet: said last.
    expect(promiseDaysOf(order(null, line('a', 10), line('b', 5, FIRST)))).toEqual([{ day: FIRST, pieces: 5 }, { day: null, pieces: 10 }])
  })

  it('opened from the order all its lines are ticked, but for one that has its own day; opened from a line, that line alone', () => {
    const two = order(LAST, line('a', 10), line('b', 5, FIRST))
    expect(tickedAtFirst(two, null)).toEqual(['a'])
    expect(tickedAtFirst(two, ['b'])).toEqual(['b'])
    expect(tickedAtFirst(order(LAST, line('a', 10), line('b', 5)), null)).toEqual(['a', 'b'])
  })

  it('all that come with the order are the order; fewer, or one with its own day among them, are chosen lines', () => {
    const two = order(LAST, line('a', 10), line('b', 5))
    expect(isWholeOrder(two, ['b', 'a'])).toBe(true)
    expect(isWholeOrder(two, ['a'])).toBe(false)
    const mixed = order(LAST, line('a', 10), line('b', 5, FIRST))
    expect(isWholeOrder(mixed, ['a'])).toBe(true)
    expect(isWholeOrder(mixed, ['a', 'b'])).toBe(false)
    expect(isWholeOrder(order(LAST, line('a', 10, FIRST)), ['a'])).toBe(false)
  })

  it('nothing changes only when every ticked line has that day already', () => {
    const mixed = order(LAST, line('a', 10), line('b', 5, FIRST))
    expect(sameDayFor(mixed, ['b'], FIRST)).toBe(true)
    expect(sameDayFor(mixed, ['a', 'b'], LAST)).toBe(false)
    expect(sameDayFor(mixed, [], LAST)).toBe(false)
  })
})
