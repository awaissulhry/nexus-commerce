import { describe, expect, it } from 'vitest'
import { NO_TIME, dayWords, whenInSentence, whenWords } from './whenWords'

// Thu 10 Dec 2026, 15:18 in Rome (14:18 UTC).
const NOW = Date.parse('2026-12-10T14:18:00Z')
const ROME = { now: NOW, timeZone: 'Europe/Rome' }

describe('whenWords (R5: the one date and time helper)', () => {
  it('today, yesterday, another day with the weekday and no comma', () => {
    expect(whenWords('2026-12-10T08:20:00Z', ROME)).toBe('Today 09:20')
    expect(whenWords('2026-12-09T08:20:00Z', ROME)).toBe('Yesterday 09:20')
    expect(whenWords('2026-12-08T14:18:00Z', ROME)).toBe('Tue 8 Dec 15:18')
    expect(whenWords('2026-12-12T09:00:00Z', ROME)).toBe('Sat 12 Dec 10:00')
  })

  it('midnight: the day is the operator’s, not UTC’s', () => {
    // 23:30 UTC on the 9th is 00:30 on the 10th in Rome: Today.
    expect(whenWords('2026-12-09T23:30:00Z', ROME)).toBe('Today 00:30')
    // 22:59 UTC on the 9th is 23:59 on the 9th in Rome: Yesterday.
    expect(whenWords('2026-12-09T22:59:00Z', ROME)).toBe('Yesterday 23:59')
    // The same instant read in UTC is still the 9th: Yesterday 23:30.
    expect(whenWords('2026-12-09T23:30:00Z', { now: NOW, timeZone: 'UTC' })).toBe('Yesterday 23:30')
    expect(whenWords('2026-12-10T00:00:00Z', { now: NOW, timeZone: 'UTC' })).toBe('Today 00:00')
  })

  it('yesterday across a month and a year', () => {
    expect(whenWords('2026-11-30T10:00:00Z', { now: Date.parse('2026-12-01T10:00:00Z'), timeZone: 'UTC' })).toBe('Yesterday 10:00')
    expect(whenWords('2025-12-31T10:00:00Z', { now: Date.parse('2026-01-01T10:00:00Z'), timeZone: 'UTC' })).toBe('Yesterday 10:00')
  })

  it('another year carries the year', () => {
    expect(whenWords('2025-12-07T08:12:00Z', ROME)).toBe('Sun 7 Dec 2025 09:12')
    expect(whenWords('2027-01-04T08:00:00Z', ROME)).toBe('Mon 4 Jan 2027 09:00')
  })

  it('no time or an unreadable one is "—"; a Date or ms works too', () => {
    expect(NO_TIME).toBe('—')
    expect(whenWords(null, ROME)).toBe('—')
    expect(whenWords(undefined, ROME)).toBe('—')
    expect(whenWords('', ROME)).toBe('—')
    expect(whenWords('not a date', ROME)).toBe('—')
    expect(whenWords(new Date('2026-12-10T08:20:00Z'), ROME)).toBe('Today 09:20')
    expect(whenWords(Date.parse('2026-12-10T08:20:00Z'), ROME)).toBe('Today 09:20')
    expect(whenWords('2026-12-10T08:20:00Z', { now: new Date(NOW), timeZone: 'Europe/Rome' })).toBe('Today 09:20')
  })

  it('never a bare time', () => {
    for (const iso of ['2026-12-10T05:13:00Z', '2026-12-09T05:13:00Z', '2026-11-01T05:13:00Z']) {
      expect(whenWords(iso, ROME)).not.toMatch(/^\d\d:\d\d$/)
    }
  })

  it('the browser’s zone when none is given', () => {
    const at = new Date(NOW - 3_600_000)
    const hh = String(at.getHours()).padStart(2, '0')
    const mm = String(at.getMinutes()).padStart(2, '0')
    expect(whenWords(at, { now: NOW })).toMatch(new RegExp(`(Today|Yesterday) ${hh}:${mm}$`))
  })
})

describe('whenInSentence', () => {
  it('lower-cases Today and Yesterday, keeps a weekday', () => {
    expect(whenInSentence('2026-12-10T08:20:00Z', ROME)).toBe('today 09:20')
    expect(whenInSentence('2026-12-09T08:20:00Z', ROME)).toBe('yesterday 09:20')
    expect(whenInSentence('2026-12-08T14:18:00Z', ROME)).toBe('Tue 8 Dec 15:18')
    expect(whenInSentence(null, ROME)).toBe('—')
  })
})

describe('dayWords', () => {
  it('a day with the weekday; the year only when it is another; none "—"', () => {
    expect(dayWords('2026-12-10T08:20:00Z', ROME)).toBe('Thu 10 Dec')
    expect(dayWords('2025-12-10T08:20:00Z', ROME)).toBe('Wed 10 Dec 2025')
    expect(dayWords('2026-12-10T12:00:00Z', { now: NOW, timeZone: 'UTC' })).toBe('Thu 10 Dec')
    expect(dayWords(null, ROME)).toBe('—')
    expect(dayWords('nope', ROME)).toBe('—')
  })
})
