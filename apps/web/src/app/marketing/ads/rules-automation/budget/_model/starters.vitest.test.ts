/** The ready weeks follow the hours of the picked campaigns: move their spend, and the week moves. A week their numbers do not support is held, with the reason. */
import { describe, expect, it } from 'vitest'
import type { HourGrid } from '../../dayparting/_model/hourNumbers'
import { startersOf, type StarterInput } from './starters'

const money = (c: number) => `€${Math.round(c / 100)}`
/** 7 equal days: €10 and a sale in the busy hours, €3 and no sale in the dead ones, else €1 and a sale. */
const grid = (busy: number[], dead: number[] = []): HourGrid => Array.from({ length: 7 }, () => Array.from({ length: 24 }, (_, h) => ({ cost: busy.includes(h) ? 1000 : dead.includes(h) ? 300 : 100, sales: dead.includes(h) ? 0 : 4000, orders: 1, clicks: 1, views: 1 })))
const of = (g: HourGrid | null, o: Partial<StarterInput> = {}) => Object.fromEntries(startersOf({ campaigns: 7, grid: g, atLowest: 0, money, ...o }).map((s) => [s.key, s]))
const hoursOf = (week: string[][] | null, day = 0) => week?.[day]!.flatMap((k, h) => (k ? [h] : []))

describe('money for the hours that sell', () => {
  it('follows the spend, on every day', () => {
    expect(hoursOf(of(grid([19, 20, 21])).peak!.week)).toEqual([19, 20, 21])
    expect(hoursOf(of(grid([6, 7, 8])).peak!.week)).toEqual([6, 7, 8])
    expect(of(grid([20])).peak!.week!.every((r) => r[20] === 'incPct:50')).toBe(true)
  })
  it('says their own money, and an end at midnight as 24:00', () => {
    expect(of(grid([20])).peak!.why).toBe('20:00 to 21:00 took €70 of the €231 they spent in 60 days')
    expect(of(grid([22, 23])).peak!.why).toMatch(/^22:00 to 24:00 /)
  })
  it('is held when half the day is busy: that is a bigger budget, not a schedule', () => {
    const s = of(grid([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22])).peak!
    expect([s.week, s.why]).toEqual([null, 'Their spend is even over the day: 13 of 24 hours are close to the busiest one. More money in 13 hours is a bigger month budget, not a schedule'])
  })
})
describe('less in the dead hours', () => {
  it('takes the longest run that cost money and sold nothing', () => {
    expect(hoursOf(of(grid([20], [2, 3, 9, 10, 11])).dead!.week)).toEqual([9, 10, 11])
    expect(of(grid([20], [2, 3, 4])).dead!.why).toBe('02:00 to 05:00 cost €63 and sold nothing')
  })
  it('one hour is no run, and an hour without spend is not dead', () => {
    expect(of(grid([20], [3])).dead!.week).toBeNull()
    expect(of(grid([20]).map((r) => r.map((c, h) => (h > 1 && h < 7 ? { ...c, cost: 0, sales: 0 } : c)))).dead!.week).toBeNull()
  })
  it('says which campaigns cannot go lower', () => expect(of(grid([20], [2, 3]), { atLowest: 2 }).dead!.why).toMatch(/2 of the 7 are at €1 already: this cannot move them$/))
})
it('the weekend: both days whole, with the share they took', () => {
  const s = of(grid([20])).weekend!
  expect([s.why, hoursOf(s.week, 5)!.length, hoursOf(s.week, 4)!.length, s.week![6]![0]]).toEqual(['Saturday and Sunday took 29% of the money', 24, 0, 'mult:1.5:day'])
})
it('all three always stand there, and say what is missing', () => {
  const all = (o: Partial<StarterInput>, g: HourGrid | null = null) => { const l = startersOf({ campaigns: 4, grid: g, atLowest: 0, money, ...o }); expect(l.map((s) => s.week)).toEqual([null, null, null]); return l[0]!.why }
  expect(all({ campaigns: 0 })).toMatch(/^Add campaigns first/)
  expect(all({})).toMatch(/^Reading/)
  expect(all({}, grid([]).map((r) => r.map((c) => ({ ...c, cost: 0 }))))).toMatch(/no numbers by hour in 60 days/)
  expect(all({ noMoney: true }, grid([20]))).toMatch(/may not see money/)
})
