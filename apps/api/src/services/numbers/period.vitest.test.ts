/** The days of a period: whole days of the business, the last day in, the clock changes, and a fair other side. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
const { addMonths, dayAndHour, daysOf, periodOf, placeOf } = await import('./period.js')
const { zonedMidnight } = await import('../dashboard/zoned-time.js')

const ROME = 'Europe/Rome'
const now = new Date('2026-12-24T08:12:00Z')
const days = (p: { firstDay: string; lastDay: string }) => [p.firstDay, p.lastDay]
const period = (key: string, more: Record<string, unknown> = {}) => periodOf({ key, ...more } as never, ROME, now)

describe('the days of a period', () => {
  it('own dates hold their last day', () => {
    const may = period('custom', { first: '2026-05-01', last: '2026-05-31' })
    expect([may.from.toISOString(), may.to.toISOString()]).toEqual(['2026-04-30T22:00:00.000Z', '2026-05-31T22:00:00.000Z'])
    expect(() => period('custom', { first: '2026-05-31', last: '2026-05-01' })).toThrow('The first day must not be after the last day.')
    expect(() => period('custom', { first: '2026-02-30', last: '2026-03-01' })).toThrow('Give the first and the last day')
  })
  it('names the usual periods', () => {
    expect(days(period('month'))).toEqual(['2026-12-01', '2026-12-24'])
    expect(days(period('last_month'))).toEqual(['2026-11-01', '2026-11-30'])
    expect(days(period('last_quarter'))).toEqual(['2026-07-01', '2026-09-30'])
    expect(days(period('7d'))).toEqual(['2026-12-18', '2026-12-24'])
    expect(days(period('last_year'))).toEqual(['2025-01-01', '2025-12-31'])
  })
  it('🔴 the days when the clock changes start at midnight', () => {
    expect(zonedMidnight(2026, 9, 25, ROME).toISOString()).toBe('2026-10-24T22:00:00.000Z')
    expect(zonedMidnight(2026, 9, 26, ROME).toISOString()).toBe('2026-10-25T23:00:00.000Z')
    expect(zonedMidnight(2026, 2, 29, ROME).toISOString()).toBe('2026-03-28T23:00:00.000Z')
    expect(zonedMidnight(2026, 2, 30, ROME).toISOString()).toBe('2026-03-29T22:00:00.000Z')
    expect(zonedMidnight(2026, 10, 1, 'America/New_York').toISOString()).toBe('2026-11-01T04:00:00.000Z')
    expect(dayAndHour(new Date('2026-10-24T22:30:00Z'), ROME)).toEqual({ day: '2026-10-25', hour: 0 })
    expect(daysOf('2026-10-24', '2026-10-27')).toHaveLength(4)
  })
})

describe('the other side', () => {
  it('🔴 ends at the same time of the day when today is not over', () => {
    const p = period('month', { compare: 'month' })
    expect(days(p.compare!)).toEqual(['2026-11-01', '2026-11-24'])
    expect(p.compare!.to.toISOString()).toBe('2026-11-24T08:12:00.000Z')
    expect(p.until).toEqual(now)
  })
  it('is a whole month for a whole month', () => {
    const p = period('custom', { first: '2026-04-01', last: '2026-04-30', compare: 'month' })
    expect(days(p.compare!)).toEqual(['2026-03-01', '2026-03-31'])
    expect(days(period('last_month', { compare: 'before' }).compare!)).toEqual(['2026-10-02', '2026-10-31'])
    expect(days(period('last_month', { compare: 'year' }).compare!)).toEqual(['2025-11-01', '2025-11-30'])
    expect(period('last_month', { compare: 'none' }).compare).toBeNull()
  })
  it('stays inside a short month', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28')
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15')
  })
})

describe('the place of the business', () => {
  it('a settings row nobody filled in says nothing', () => {
    expect(placeOf({ timezone: 'America/New_York', country: 'US' })).toEqual({ timeZone: ROME, country: 'IT' })
    expect(placeOf(null)).toEqual({ timeZone: ROME, country: 'IT' })
    expect(placeOf({ timezone: 'Europe/London', country: 'GB' })).toEqual({ timeZone: 'Europe/London', country: 'UK' })
    expect(placeOf({ timezone: 'nonsense', country: 'IT' }).timeZone).toBe(ROME)
  })
  // 13-2 — every row was born with New York, and until the new version no page used it. So it is nobody's choice.
  it.each([
    // country, stored zone, chosen in the new version → the clock and the home country
    ['', 'America/New_York', false, ROME, 'IT'], ['US', 'America/New_York', false, ROME, 'IT'], ['IT', 'America/New_York', false, ROME, 'IT'], ['DE', 'America/New_York', false, 'Europe/Berlin', 'DE'],
    ['IT', 'Europe/London', false, ROME, 'IT'], ['IT', 'UTC', false, ROME, 'IT'], ['US', 'America/Chicago', false, 'America/Chicago', 'US'], ['ES', 'Atlantic/Canary', false, 'Atlantic/Canary', 'ES'],
    ['US', 'America/New_York', true, 'America/New_York', 'US'], ['IT', 'America/New_York', true, 'America/New_York', 'IT'], ['DE', ROME, true, ROME, 'DE'], ['', 'Europe/Berlin', true, 'Europe/Berlin', 'IT'], ['IT', 'nonsense', true, ROME, 'IT'],
  ])('country "%s", stored %s, chosen %s: the days go by %s', (country, timezone, chosen, timeZone, home) => {
    expect(placeOf({ timezone, country, timezoneSince: chosen ? new Date() : null })).toEqual({ timeZone, country: home })
  })
})
