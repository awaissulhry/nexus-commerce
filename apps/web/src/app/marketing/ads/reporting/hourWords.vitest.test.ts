/** By hour: what came, what did not, and today against the same weekday. Every number is made up. */
import { describe, expect, it } from 'vitest'
import type { AdsHoursAnswer } from '@nexus/shared/ads-insight'
import { bestAndWorst, daysMap, hourRows, lastWeekday, mapOf, todayOf } from './hourWords'

const cell = (weekday: number, hour: number, days: number, orders = 0, clicks = 10) => ({ weekday, hour, days, orders, clicks, views: 100, spendCents: 200, salesCents: 0 })
const heat = [cell(5, 20, 2, 6), cell(5, 21, 2, 4), cell(0, 3, 0), cell(0, 4, 1, 0, 2), ...Array.from({ length: 17 }, (_, i) => cell(2, i + 7, 2, 1))]
const sums = (spendCents: number, salesCents: number, orders: number) => ({ spendCents, salesCents, orders, clicks: 1, views: 1 })
const a = { today: '2026-12-25', throughHour: 13, now: [{ hour: 13, ...sums(500, 0, 0) }], soFar: sums(3000, 10_000, 4), before: [{ day: '2026-12-18', hours: [{ hour: 13, ...sums(400, 0, 0) }], soFar: sums(2000, 10_000, 3), whole: sums(5000, 20_000, 8) }], heat } as unknown as AdsHoursAnswer

describe('the week', () => {
  it('an hour that Amazon did not send is no zero; a day in a cell is a mean', () => {
    const m = mapOf(heat, 'orders')
    expect([m[5]![20], m[0]![3], m[0]![4], daysMap(heat)[5]![20]]).toEqual([3, null, 0, 2])
  })
  it('clicks that buy need some clicks', () => { const m = mapOf(heat, 'sold'); expect([m[5]![20], m[0]![4]]).toEqual([60, null]) })
  it('the best two hours, and the six that sell the least', () => {
    const x = bestAndWorst(heat)!
    expect([x.best, x.weak.from < 7]).toEqual([{ day: 5, from: 20, to: 22 }, true])
    expect(bestAndWorst([cell(1, 1, 1)])).toBeNull()
  })
})
describe('today', () => {
  it('stands beside the same weekday until the same hour; the pace is how that day went on', () => {
    expect(todayOf(a)).toMatchObject({ until: '14:00', spend: 3000, spendBy: 50, salesBy: 0, acosBy: 10, pace: 7500, wholeBefore: 5000, ordersBefore: 3 })
    expect(lastWeekday(a)).toBe('last Friday')
    expect(todayOf({ ...a, throughHour: null })).toBeNull()
  })
  it('an hour that is not over has no bar', () => { const r = hourRows(a); expect([r[13], r[14]!.now]).toEqual([{ hour: '13', now: 5, last: 4 }, null]) })
})
