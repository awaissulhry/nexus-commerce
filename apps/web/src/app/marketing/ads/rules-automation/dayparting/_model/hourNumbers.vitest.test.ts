import { describe, expect, it } from 'vitest'
import { addUp, bestHour, bestHours, bestOf, HOUR_NUMBERS, hourCell, hourGrid, missedHours, needsMoney, quietHours, shareIn, type HourCellWire } from './hourNumbers'

const cell = (dow: number, hour: number, more: Partial<HourCellWire>): HourCellWire => ({ dow, hour, costCents: 0, salesCents: 0, orders: 0, clicks: 0, impressions: 0, ...more })
// Sunday 21:00 sells best; Monday 13:00 is cheapest; Tuesday 03:00 spent and sold nothing.
const GRID = hourGrid([
  cell(0, 21, { costCents: 2000, salesCents: 10000, orders: 5, clicks: 40, impressions: 8000 }), cell(1, 13, { costCents: 500, salesCents: 5000, orders: 2, clicks: 20, impressions: 1000 }),
  cell(2, 3, { costCents: 90, clicks: 2, impressions: 300 }), cell(3, 18, { costCents: 300, salesCents: 6000, orders: 1, clicks: 9, impressions: 900 }),
])

describe('the numbers of each hour', () => {
  it('Sunday is the last day of the page', () => {
    expect(GRID[6]![21]!.orders).toBe(5)
    expect(GRID[0]![13]!.orders).toBe(2)
    expect(hourGrid(null)).toHaveLength(7)
  })
  it('eleven numbers, each from sums', () => {
    const all = addUp(GRID.flat())
    expect(HOUR_NUMBERS.map((m) => hourCell(m, all).words)).toEqual(['€29', '€210', '8', '14%', '71', '10k', '0.41', '11.3', '0.70', '7.3', '€4'])
    expect(hourCell('Sales', { ...all, sales: 1_234_500 }, '£').words).toBe('£12k')
  })
  it('spent and nothing sold is not the same as nothing spent, and neither is 0', () => {
    expect(hourCell('ACoS', GRID[1]![3]!)).toEqual({ v: 0, words: 'no sale', thin: 'nosale' })
    expect(hourCell('ACoS', GRID[1]![4]!)).toEqual({ v: 0, words: '–', thin: 'none' })
    expect(hourCell('Orders', GRID[1]![4]!)).toEqual({ v: 0, words: '0' })
    expect(hourCell('Price of a click', GRID[1]![4]!).thin).toBe('none')
  })
  it('the best hour: most orders, but the lowest ACoS; one lucky order is not enough', () => {
    expect(bestHour('Orders', GRID)?.words).toBe('Sunday 21:00')
    expect(bestHour('ACoS', GRID)?.words).toBe('Monday 13:00') // Wednesday 18:00 has 5%, from one order
    expect(bestOf('Orders', GRID.map(addUp))).toBe(6)
    expect(bestHour('Orders', hourGrid([]))).toBeNull()
  })
  it('quiet hours, also over midnight', () => {
    const busy = hourGrid(Array.from({ length: 24 }, (_, h) => cell(1, h, { clicks: h >= 5 && h < 23 ? 50 : 1 })))
    expect(quietHours(busy)).toMatchObject({ from: 23, to: 5, words: '23:00 to 05:00' })
    expect(quietHours(hourGrid([]))).toBeNull()
  })
  it('does the plan fit the hours that sell', () => {
    const evening = (_d: number, h: number) => h >= 18
    expect(shareIn(GRID, evening)).toEqual({ hours: 42, orders: 75, spend: 80, sales: 76 })
    expect(missedHours(GRID, evening)).toEqual([{ day: 0, hour: 13, orders: 2 }])
    expect(shareIn(hourGrid([]), evening)).toEqual({ hours: 42, orders: null, spend: null, sales: null })
  })
  it('the hours to push: stretches, never one block over a dead night', () => {
    const at = (f: (d: number, h: number) => number) => Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => f(d, h)))
    expect(bestHours(at((_d, h) => (h === 0 || (h >= 20 && h !== 21) ? 5 : h === 21 ? 2 : 1)))).toEqual({ hours: [0, 20, 21, 22, 23], days: [0, 1, 2, 3, 4, 5, 6] })
    expect(bestHours(at((d, h) => (d > 4 ? 3 : 1) * (h > 11 ? 2 : 1)))?.days).toEqual([5, 6])
    expect(bestHours(at((d, h) => (d === 0 && h > 10 ? 1 : 0)))).toBeNull() // 13 orders
    expect(bestHours(at(() => 4))).toBeNull() // every hour is the same
  })
  it('knows which numbers are money', () => {
    expect(HOUR_NUMBERS.filter((m) => !needsMoney(m))).toEqual(['Orders', 'Clicks', 'Views', 'Orders per 100 clicks', 'Clicks per 100 views'])
  })
})
