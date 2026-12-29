import { describe, expect, it } from 'vitest'
import { adsMonthCalendar, adsMonthCap, adsMonthDays, adsMonthDone, adsMonthEndAt, adsMonthFirstWeekday, adsMonthFits, adsMonthKind, adsMonthOf, adsMonthOutlook, adsMonthParts, adsMonthPlus, adsMonthStops, isAdsMonth, sumByCurrency, type AdsMonthPlan } from './ads-month.js'

const plan = (x: Partial<AdsMonthPlan> = {}): AdsMonthPlan => ({ id: 'p', budgetCents: 100_000, pace: false, stop: false, calendar: [], ...x })
const daily = (n: number, cents: number | null) => Array<number | null>(n).fill(cents)

describe('months and days', () => {
  it('a month is a month of UTC days, also at midnight in Rome', () => {
    expect(adsMonthOf(new Date('2026-12-31T23:30:00Z'))).toBe('2026-12')
    expect(adsMonthOf(new Date('2027-01-01T00:00:00Z'))).toBe('2027-01')
    expect([adsMonthPlus('2026-12', 1), adsMonthPlus('2027-01', -1), adsMonthPlus('2026-12', 14)]).toEqual(['2027-01', '2026-12', '2028-02'])
    expect([adsMonthDays('2027-02'), adsMonthDays('2028-02'), adsMonthDays('2026-12')]).toEqual([28, 29, 31])
    expect([adsMonthFirstWeekday('2026-12'), adsMonthFirstWeekday('2027-02')]).toEqual([1, 0])
    expect([isAdsMonth('2026-13'), isAdsMonth('2026-12')]).toEqual([false, true])
  })
  it('counts the finished days only: none on the 1st, all of a month that is over', () => {
    const first = new Date('2027-01-01T08:00:00Z')
    expect([adsMonthDone('2027-01', first), adsMonthDone('2026-12', first), adsMonthDone('2027-02', first)]).toEqual([0, 31, 0])
    expect(['2026-12', '2027-01', '2027-02'].map((m) => adsMonthKind(m, first))).toEqual(['past', 'now', 'next'])
    expect(adsMonthDone('2026-12', new Date('2026-12-24T23:59:00Z'))).toBe(23)
  })
})

describe('where the month ends', () => {
  it('goes over: the day the money is gone, and the end with a stop is the limit', () => {
    const x = { days: 31, done: 20, dailySpendCents: daily(20, 5_000), capCents: 125_000 }
    // Brands and Display go on after it: 1,000 a day from the 26th to the 31st, and never past the line itself.
    expect(adsMonthOutlook({ ...x, stops: true, goesOnDayCents: 1_000 }).endsCents).toBe(125_000 + 6_000); expect(adsMonthOutlook({ ...x, stops: true, goesOnDayCents: 90_000 }).endsCents).toBe(155_000)
    expect(adsMonthOutlook({ ...x, stops: false })).toEqual({ readDays: 20, perDayCents: 5_000, lineCents: 155_000, endsCents: 155_000, overCents: 30_000, emptyDay: 25, leftPerDayCents: 2_273 })
    expect(adsMonthOutlook({ ...x, stops: true })).toMatchObject({ lineCents: 155_000, endsCents: 125_000 })
  })
  it('past the limit already: a stop does not make the spent money less', () => {
    expect(adsMonthOutlook({ days: 30, done: 10, dailySpendCents: daily(10, 2_000), capCents: 15_000, stops: true })).toMatchObject({ endsCents: 20_000, emptyDay: 8, leftPerDayCents: 0 })
  })
  it('a day nobody read is not a free day: the others say what it cost', () => {
    const o = adsMonthOutlook({ days: 30, done: 4, dailySpendCents: [1_000, null, 1_000, null], capCents: null, stops: false })
    expect(o).toMatchObject({ readDays: 2, perDayCents: 1_000, lineCents: 30_000, overCents: null, emptyDay: null, leftPerDayCents: null })
  })
  it('on the 1st, and when nothing was read, nothing is said about the end', () => {
    for (const x of [{ done: 0, dailySpendCents: [] }, { done: 3, dailySpendCents: daily(3, null) }])
      expect(adsMonthOutlook({ days: 31, capCents: 31_000, stops: true, ...x })).toMatchObject({ lineCents: null, endsCents: null, overCents: null, emptyDay: null })
    expect(adsMonthOutlook({ days: 31, done: 0, dailySpendCents: [], capCents: 31_000, stops: true }).leftPerDayCents).toBe(1_000)
    expect(adsMonthEndAt({ days: 31, done: 0, dailySpendCents: [] }, 7)).toBeNull()
  })
  it('the speed of the last days', () => {
    const dailySpendCents = [...daily(7, 1_000), ...daily(3, 3_000)]
    expect([adsMonthEndAt({ days: 20, done: 10, dailySpendCents }, 3), adsMonthEndAt({ days: 20, done: 10, dailySpendCents }, 10)]).toEqual([46_000, 32_000])
  })
  it('a few cents over is no warning', () => {
    expect([adsMonthFits({ overCents: 900 }, 100_000), adsMonthFits({ overCents: 1_100 }, 100_000), adsMonthFits({ overCents: null }, null)]).toEqual([true, false, true])
  })
})

describe('the limit that counts', () => {
  it('is the lower one, and 0 is none', () => {
    expect(adsMonthCap({ plan: plan(), settingsLimitCents: 80_000 })).toBe(80_000)
    expect(adsMonthCap({ plan: plan({ budgetCents: 0 }), settingsLimitCents: null })).toBeNull()
  })
  it('stops the ads by the switch or by the settings, and never where Nexus may not write or on a standing limit', () => {
    const row = { plan: plan(), settingsLimitCents: null, standing: false, noWrite: null, tag: null }
    expect([adsMonthStops(row), adsMonthStops({ ...row, plan: plan({ stop: true }) }), adsMonthStops({ ...row, settingsLimitCents: 5 })]).toEqual([false, true, true])
    expect([adsMonthStops({ ...row, plan: plan({ stop: true }), noWrite: 'only read' }), adsMonthStops({ ...row, plan: plan({ stop: true }), standing: true }), adsMonthStops({ ...row, plan: plan({ stop: true }), tag: 'gifts' })]).toEqual([false, false, false])
  })
})

describe('the money of each day', () => {
  it('no calendar is the same every day; a calendar is read as parts of 100', () => {
    expect(adsMonthParts([], 4)).toEqual([25, 25, 25, 25])
    expect(adsMonthParts([{ day: 1, pct: 30 }, { day: 2, pct: 10 }], 3)).toEqual([75, 25, 0])
  })
  it('what is saved adds up to exactly 100', () => {
    for (const w of [Array(31).fill(1), Array.from({ length: 31 }, (_, i) => 1 + (i % 7 > 4 ? 0.5 : 0)), [0, 3, 0, 1]]) {
      const c = adsMonthCalendar(w)
      expect(Math.round(c.reduce((a, d) => a + d.pct, 0) * 100)).toBe(10_000); expect(c.every((d) => d.pct >= 0)).toBe(true); expect(c).toHaveLength(w.length)
    }
    expect(adsMonthCalendar([0, 0])).toEqual([])
  })
})

it('never adds two currencies', () => {
  const rows = [{ currency: 'EUR', v: 100 }, { currency: 'GBP', v: 900 }, { currency: 'EUR', v: 50 }, { currency: null, v: 7 }, { currency: 'SEK', v: null }]
  expect(sumByCurrency(rows, (r) => r.v)).toEqual([{ currency: 'GBP', cents: 900 }, { currency: 'EUR', cents: 150 }])
})
