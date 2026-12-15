import { describe, expect, it } from 'vitest'
import {
  easterSunday, isItalianWorkingDay, italianHolidayOn, italianHolidays, nextWorkingDayStart, romeInstant, romeWords, workingDayInVoidWindow,
} from './fba-working-day.js'

const at = (iso: string) => new Date(iso)
const H = 3_600_000

describe('Italian holidays', () => {
  it('Easter Sunday by the Gregorian rule, Easter Monday a holiday', () => {
    expect(easterSunday(2025)).toBe('2025-04-20')
    expect(easterSunday(2026)).toBe('2026-04-05')
    expect(easterSunday(2027)).toBe('2027-03-28')
    expect(italianHolidayOn('2026-04-06')).toContain('Easter Monday')
    expect(isItalianWorkingDay('2026-04-06')).toBe(false)
    expect(isItalianWorkingDay('2026-04-07')).toBe(true)
  })

  it('the fixed holidays, 4 October from 2026, weekends', () => {
    const days = italianHolidays(2026).map((h) => h.day)
    for (const d of ['2026-01-01', '2026-01-06', '2026-04-25', '2026-05-01', '2026-06-02', '2026-08-15', '2026-10-04', '2026-11-01', '2026-12-08', '2026-12-25', '2026-12-26']) {
      expect(days).toContain(d)
    }
    expect(italianHolidays(2025).map((h) => h.day)).not.toContain('2025-10-04')
    expect(isItalianWorkingDay('2026-12-08')).toBe(false) // Tuesday, Immacolata
    expect(isItalianWorkingDay('2026-12-12')).toBe(false) // Saturday
    expect(isItalianWorkingDay('2026-12-13')).toBe(false) // Sunday
    expect(isItalianWorkingDay('2026-12-14')).toBe(true)
  })
})

describe('the working-day start (08:00 Rome)', () => {
  it('in winter (CET) and summer (CEST)', () => {
    expect(romeInstant('2026-12-14', '08:00').toISOString()).toBe('2026-12-14T07:00:00.000Z')
    expect(romeInstant('2026-07-14', '08:00').toISOString()).toBe('2026-07-14T06:00:00.000Z')
    // Saturday 02:00 Rome → Monday 08:00.
    expect(nextWorkingDayStart(at('2026-12-12T01:00:00.000Z')).toISOString()).toBe('2026-12-14T07:00:00.000Z')
    // Monday 02:00 → the same Monday 08:00; Monday 09:00 → Tuesday 08:00.
    expect(nextWorkingDayStart(at('2026-12-14T01:00:00.000Z')).toISOString()).toBe('2026-12-14T07:00:00.000Z')
    expect(nextWorkingDayStart(at('2026-12-14T08:00:00.000Z')).toISOString()).toBe('2026-12-15T07:00:00.000Z')
    expect(romeWords(at('2026-12-14T07:00:00.000Z'))).toBe('Mon 14 Dec 08:00')
  })

  it('Christmas: 24 Dec 02:00 books (08:00 inside), 25 and 26 wait for Mon 28 Dec', () => {
    expect(nextWorkingDayStart(at('2026-12-25T01:00:00.000Z')).toISOString()).toBe('2026-12-28T07:00:00.000Z')
  })
})

describe('the rule: a working day starts inside [now, voidableUntil)', () => {
  const night = (iso: string) => {
    const now = at(iso)
    return workingDayInVoidWindow(now, new Date(now.getTime() + 24 * H))
  }
  it('weekdays at 02:00 book; Saturday and Sunday nights wait; Friday night books (Fri 08:00 inside)', () => {
    expect(night('2026-12-14T01:00:00.000Z').ok).toBe(true) // Mon
    expect(night('2026-12-11T01:00:00.000Z').ok).toBe(true) // Fri
    const sat = night('2026-12-12T01:00:00.000Z')
    expect(sat).toMatchObject({ ok: false, startsAt: '2026-12-14T07:00:00.000Z', startsWords: 'Mon 14 Dec 08:00' })
    expect(sat.words).toContain('waits for Mon 14 Dec 08:00')
    expect(night('2026-12-13T01:00:00.000Z').ok).toBe(false) // Sun: Mon 08:00 is after Mon 02:00
  })

  it('holidays: 8 Dec 02:00 waits, 7 Dec 02:00 books; Easter Monday night waits', () => {
    expect(night('2026-12-08T01:00:00.000Z').ok).toBe(false)
    expect(night('2026-12-07T01:00:00.000Z').ok).toBe(true)
    expect(night('2026-04-06T00:00:00.000Z').ok).toBe(false)
  })

  it('no void deadline is never assumed', () => {
    expect(workingDayInVoidWindow(at('2026-12-14T01:00:00.000Z'), null)).toMatchObject({ ok: false })
  })

  it('a 1 h pallet window at 02:00 never holds a working-day start', () => {
    const now = at('2026-12-14T01:00:00.000Z')
    expect(workingDayInVoidWindow(now, new Date(now.getTime() + H)).ok).toBe(false)
  })
})
