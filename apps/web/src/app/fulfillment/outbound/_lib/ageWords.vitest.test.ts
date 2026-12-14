import { describe, expect, it } from 'vitest'
import { DUE_BAR_WORDS, durationWords, hoursBetween, hoursSince, lateWords, leftWords, waitWords } from './ageWords'

describe('ageWords (R-V2)', () => {
  it('hours under 48 h, whole days from 48 h, a space before the unit', () => {
    expect(durationWords(0.75)).toBe('45 min')
    expect(durationWords(1)).toBe('1 h')
    expect(durationWords(20.9)).toBe('20 h')
    expect(durationWords(47.99)).toBe('47 h')
    expect(durationWords(48)).toBe('2 d')
    expect(durationWords(71)).toBe('2 d')
    expect(durationWords(72)).toBe('3 d')
    expect(durationWords(191)).toBe('7 d')
  })

  it('late, waiting and left', () => {
    expect(lateWords(20)).toBe('Late 20 h')
    expect(lateWords(80)).toBe('Late 3 d')
    expect(waitWords(3)).toBe('3 h')
    expect(waitWords(50)).toBe('2 d')
    expect(leftWords(3)).toBe('3 h left')
  })

  it('an unreadable number is "—"', () => {
    expect(durationWords(null)).toBe('—')
    expect(lateWords(Number.NaN)).toBe('—')
    expect(hoursBetween('nope', 0)).toBeNull()
  })

  it('hours between instants', () => {
    expect(hoursBetween('2026-12-14T00:00:00Z', '2026-12-14T03:00:00Z')).toBe(3)
    expect(hoursSince('2026-12-14T00:00:00Z', Date.parse('2026-12-16T00:00:00Z'))).toBe(48)
  })

  it('DueCell bar words switch to days at 48 h (with lateInHours), not at 24 h', () => {
    expect(DUE_BAR_WORDS.lateHours(0)).toBe('Late < 1 h')
    expect(DUE_BAR_WORDS.lateHours(20)).toBe('Late 20 h')
    expect(DUE_BAR_WORDS.lateHours(30)).toBe('Late 30 h')
    expect(DUE_BAR_WORDS.lateHours(191)).toBe('Late 7 d')
    expect(DUE_BAR_WORDS.lateDays(3)).toBe('Late 3 d')
    expect(DUE_BAR_WORDS.todayLeft(3)).toBe('Today, 3 h left')
    expect(DUE_BAR_WORDS.tomorrowIn(21)).toBe('Tomorrow, 21 h')
  })
})
