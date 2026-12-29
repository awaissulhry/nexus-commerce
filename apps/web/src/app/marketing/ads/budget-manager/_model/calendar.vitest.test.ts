import { describe, expect, it } from 'vitest'
import { adsMonthParts } from '@nexus/shared/ads-month'
import { calendarOf, isWeekend, quietName, restParts, shapeOf, weekdayOf, weightsOf, withDay } from './calendar'

const sum = (xs: readonly number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 1000) / 1000
describe('the days of a month', () => {
  it('knows the weekday of a day: 1 December 2026 is a Tuesday', () => { expect([weekdayOf('2026-12', 1), weekdayOf('2027-02', 1), isWeekend('2026-12', 5), isWeekend('2026-12', 7)]).toEqual([1, 0, true, false]) })
  it('ready ways: weekends, Christmas, and the weekdays of last month instead of its dates', () => {
    expect(weightsOf('weekend', '2026-12', 31, null, '2026-11').slice(3, 7)).toEqual([1, 1.5, 1.5, 1]); expect(quietName('2026-12')).toBe('Less at Christmas'); expect(weightsOf('quiet', '2026-12', 31, null, '').slice(22, 27)).toEqual([1, 0.5, 0.5, 0.5, 1]); expect(quietName('2027-01')).toBe('Less at the start')
    // November 2026 begins on a Sunday, and its Sundays cost twice as much.
    const last = Array.from({ length: 30 }, (_, i) => (weekdayOf('2026-11', i + 1) === 6 ? 200 : 100)), w = weightsOf('last', '2026-12', 31, last, '2026-11')
    expect(w[5]! / w[0]!).toBeCloseTo(2); expect(weightsOf('last', '2026-12', 3, null, '2026-11')).toEqual([1, 1, 1])
  })
  it('finds the way of a stored calendar, or none', () => {
    const save = (w: number[]) => calendarOf(w, 0, [])
    expect([shapeOf([], '2026-12', 31), shapeOf(save(weightsOf('weekend', '2026-12', 31, null, '')), '2026-12', 31), shapeOf(save([5, ...Array(30).fill(1)]), '2026-12', 31)]).toEqual(['same', 'weekend', null])
  })
  it('one day by hand: the part is of what is left, the others keep their proportions, and it stays 100', () => {
    const w = withDay([1, 1, 1, 2, 1], 2, 4, 60), p = restParts(w, 2)
    expect(p.slice(0, 2)).toEqual([0, 0]); expect(p[3]).toBeCloseTo(60); expect(p[2]).toBeCloseTo(p[4]!); expect(sum(p)).toBe(100)
    expect(restParts(withDay([1, 1, 1], 0, 2, 100), 0)).toEqual([0, 100, 0]); expect(sum(restParts(withDay([0, 1, 0], 0, 2, 40), 0))).toBe(100); expect(withDay([1, 2], 1, 2, 30)).toEqual([1, 2])
  })
  it('saved for the whole month: the days that are over keep their part', () => {
    const stored = [{ day: 1, pct: 40 }, { day: 2, pct: 20 }, { day: 3, pct: 20 }, { day: 4, pct: 20 }], c = calendarOf([1, 1, 3, 1], 1, stored)
    expect(c[0]!.pct).toBe(40); expect(sum(c.map((d) => d.pct))).toBe(100); expect(adsMonthParts(c, 4)[2]).toBeCloseTo(36, 1)
  })
})
