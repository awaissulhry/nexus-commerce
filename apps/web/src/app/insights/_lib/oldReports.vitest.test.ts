/** Insights › Buyers in numbers and Forecast in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { cohortView, dayOf, filterQuery, forecastDays, goneTone, monthWords, shareStep, signalWords, wayWords } from './oldReports'

describe('what is asked', () => {
  it('sends the choice, and never "compare": no answer used it', () => {
    expect(filterQuery({ window: '30d', from: null, to: null, compare: 'prev', channels: ['AMAZON', 'EBAY'], markets: ['IT'], brands: [] })).toBe('window=30d&channels=AMAZON%2CEBAY&markets=IT')
  })
})
describe('who comes back', () => {
  const NOW = new Date('2026-12-25T00:00:00Z')
  const view = cohortView([{ cohort: '2026-10', cohortSize: 1200, cells: [{ monthOffset: 0, retainedCount: 1200, retainedPct: 1 }, { monthOffset: 1, retainedCount: 60, retainedPct: 0.05 }, { monthOffset: 2, retainedCount: 0, retainedPct: 0 }, { monthOffset: 3, retainedCount: 0, retainedPct: 0 }] }, { cohort: '2026-12', cohortSize: 9, cells: [{ monthOffset: 0, retainedCount: 9, retainedPct: 1 }] }], NOW)
  it('a month that has not come yet is empty, a month without a buyer is 0', () => {
    expect(view.data).toEqual([[100, 5, 0, null], [100, null, null, null]])
    expect([view.rows, view.columns]).toEqual([[{ month: 'Oct 2026', buyers: 1200 }, { month: 'Dec 2026', buyers: 9 }], ['Same month', '1 month later', '2', '3']])
    expect([0, 5, 9, 20, 33, 100].map(shareStep)).toEqual([0, 1, 2, 3, 4, 5])
  })
  it('nothing makes no map', () => {
    expect(cohortView([], NOW)).toEqual({ rows: [], columns: [], data: [] })
    expect(monthWords('what')).toBe('what')
  })
})
describe('the forecast', () => {
  it('each day says what is expected, and between which numbers', () => {
    expect(forecastDays([{ date: '2027-01-04', forecast: 14.4, lower80: 8, upper80: 20.2 }, { date: '2027-01-05', forecast: 1, lower80: 0, upper80: 3 }]).map((one) => one.label)).toEqual(['Mon 4 Jan: 14 pieces expected, between 8 and 20', 'Tue 5 Jan: 1 piece expected, between 0 and 3'])
    expect(dayOf('2026-12-31T23:30:00Z')).toBe('Thu 31 Dec')
  })
  it('what is gone first stands out', () => {
    expect([goneTone(null), goneTone(3), goneTone(14), goneTone(40)]).toEqual([null, 'bad', 'warn', null])
  })
  it('codes in words, an unknown one readable', () => {
    expect([signalWords('holiday'), signalWords('newThing_x'), wayWords('COLD_START'), wayWords('NEW_WAY')]).toEqual(['holidays', 'new thing x', 'New product, few sales', 'new way'])
    expect([wayWords('CROSTON'), wayWords('SBA')]).toEqual(['Sells now and then', 'Sells now and then, in uneven sizes'])
  })
})
