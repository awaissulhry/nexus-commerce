import { describe, expect, it } from 'vitest'
import { lateOf, mostFloorDays, promisedDayOf, type LateFacts } from './late'

const TODAY = '2026-12-22'
const facts = (over: Partial<LateFacts> = {}): LateFacts => ({ finished: false, promised: '2026-12-24', today: TODAY, floorDays: null, ...over })

describe('late: one rule for every page', () => {
  it('the promised day is over: how many days; the day itself is not late yet', () => {
    expect(lateOf(facts({ promised: '2026-12-18' }))).toEqual({ why: 'DAY_OVER', days: 4 })
    expect(lateOf(facts({ promised: TODAY }))).toBeNull()
    expect(lateOf(facts())).toBeNull()
    expect(lateOf(facts({ promised: null }))).toBeNull()
    // Over the end of a year.
    expect(lateOf(facts({ promised: '2026-12-30', today: '2027-01-02' }))).toEqual({ why: 'DAY_OVER', days: 3 })
  })

  it('the floor says it will be late: its own word and its days, also for work without a promised day', () => {
    expect(lateOf(facts({ floorDays: 2 }))).toEqual({ why: 'FLOOR_SAYS', days: 2 })
    expect(lateOf(facts({ promised: null, floorDays: 5 }))).toEqual({ why: 'FLOOR_SAYS', days: 5 })
  })

  it('a day that is over goes before what the floor says', () => {
    expect(lateOf(facts({ promised: '2026-12-21', floorDays: 5 }))).toEqual({ why: 'DAY_OVER', days: 1 })
  })

  it('finished goods are never late', () => {
    expect(lateOf(facts({ finished: true, promised: '2026-12-01', floorDays: 3 }))).toBeNull()
  })

  it('the promise of the order goes before the day the work order carries; the earliest of several orders counts', () => {
    expect(promisedDayOf(['2027-01-10'], '2026-12-18')).toBe('2027-01-10')
    expect(promisedDayOf(['2027-01-10', null, '2026-12-20'], '2026-12-31')).toBe('2026-12-20')
    expect(promisedDayOf([null, undefined], '2026-12-18')).toBe('2026-12-18')
    expect(promisedDayOf([], null)).toBeNull()
  })

  it('several warnings: the most days', () => {
    expect(mostFloorDays([1, 3, 2])).toBe(3)
    expect(mostFloorDays([])).toBeNull()
  })
})
