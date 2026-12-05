import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * owr-b-89: what HAPPENED in the seeds' story stays as written (seedHappened / seedHappenedDay), while the seeds' future moves
 * on by whole weeks (seedAt / seedDay). Each case loads the calendar fresh: its shift is read once per module.
 */
async function calendarOn(day: string) {
  vi.resetModules()
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T10:00:00.000Z`) })
  return import('./seed-calendar')
}

afterEach(() => {
  vi.useRealTimers()
})

describe('seedHappened: a time the story says happened never lands after the day the seed runs', () => {
  it('keeps the written instant on a run three weeks after SEED_DAY, where seedAt moves the same instant into the future', async () => {
    const calendar = await calendarOn('2026-12-05')
    expect(calendar.seedShiftDays()).toBe(21)
    expect(calendar.seedHappened('2026-11-24T08:05:00.000Z').toISOString()).toBe('2026-11-24T08:05:00.000Z')
    expect(calendar.seedAt('2026-11-24T08:05:00.000Z').toISOString()).toBe('2026-12-15T08:05:00.000Z')
    expect(calendar.seedHappened('2026-11-24T08:05:00.000Z').getTime()).toBeLessThan(Date.now())
  })

  it('keeps a written calendar day (a UTC midnight, or a YYYY-MM-DD day) as written', async () => {
    const calendar = await calendarOn('2027-01-14')
    expect(calendar.seedHappened('2026-11-21T00:00:00.000Z').toISOString()).toBe('2026-11-21T00:00:00.000Z')
    expect(calendar.seedHappenedDay('2026-11-24')).toBe('2026-11-24')
    expect(calendar.seedDay('2026-11-24')).toBe('2027-01-26')
  })

  it('is the same value on every run day (an older database and a fresh seed agree)', async () => {
    const values = [] as string[]
    for (const day of ['2026-11-28', '2026-12-05', '2027-03-01']) values.push((await calendarOn(day)).seedHappened('2026-11-27T09:30:00.000Z').toISOString())
    expect(new Set(values)).toEqual(new Set(['2026-11-27T09:30:00.000Z']))
  })

  it('refuses a happened time after HAPPENED_BY, and a value that is not a time', async () => {
    const calendar = await calendarOn('2026-12-05')
    expect(calendar.HAPPENED_BY).toBe('2026-12-04')
    expect(calendar.seedHappened('2026-12-04T22:59:00.000Z').toISOString()).toBe('2026-12-04T22:59:00.000Z') // 23:59 in Rome, still 4 December
    expect(() => calendar.seedHappened('2026-12-04T23:00:00.000Z')).toThrow(/after HAPPENED_BY/) // midnight in Rome: 5 December
    expect(() => calendar.seedHappened('2026-12-05T00:00:00.000Z')).toThrow(/after HAPPENED_BY/)
    expect(() => calendar.seedHappenedDay('2026-12-05')).toThrow(/after HAPPENED_BY/)
    expect(() => calendar.seedHappened('not a time')).toThrow(RangeError)
    expect(() => calendar.seedHappenedDay('2026-11-24T08:00:00Z')).toThrow(/not a calendar day/)
  })
})
