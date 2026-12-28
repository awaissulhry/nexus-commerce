import { describe, expect, it } from 'vitest'
import {
  at, copyDay, dayWords, emptyWeek, engineDayBegins, hiddenHours, hoursOf, levelThatRuns, lostLowHours, momentIn, next24, nextChange, paint, rowsOfWeek, weekOf, weekOfRows, weekWords, whenWords, windowsOf,
  changedHours, paintSpots, spotsFromText, spotsToText, spotWindows, spotWords, windowsToSave, type PlanWindow, type Week,
} from './week'

/** The engine's own rule (apps/api rank-controller.ts): the first row that covers the hour, no days = every day. */
const engine = (windows: PlanWindow[], dow: number, hour: number): string => {
  for (const w of windows) {
    if (!w?.targetKey) continue
    const days = w.days && w.days.length ? w.days : [0, 1, 2, 3, 4, 5, 6]
    if (days.includes(dow) && hour >= (w.startHour ?? 0) && hour < (w.endHour ?? 24)) return w.targetKey
  }
  return ''
}
const STORED: Record<string, PlanWindow[]> = {
  plain: [{ days: [1, 2, 3, 4, 5], startHour: 18, endHour: 22, targetKey: 'own' }, { days: [0, 6], startHour: 10, endHour: 14, targetKey: 'wknd' }],
  // Hours put in later stand in front of the old rows and win over them.
  'two rows on one hour': [{ days: [6], startHour: 9, endHour: 12, targetKey: 'all' }, { days: [0, 6], startHour: 8, endHour: 20, targetKey: 'defend' }],
  'no days = every day': [{ days: [], startHour: 0, endHour: 5, targetKey: 'min' }, { startHour: 22, targetKey: 'min' }],
  'days out of order, keys in another order': [{ targetKey: 'own', endHour: 24, startHour: 23, days: [3, 1] }],
  'a row that names no level': [{ days: [1], startHour: 8, endHour: 12, bidMultiplierPct: 30 }, { days: [2], startHour: 8, endHour: 12, targetKey: 'own' }],
  empty: [],
}

describe('the week of an hourly plan', () => {
  it.each(Object.entries(STORED))('%s: shows what the engine holds, and is saved back byte for byte', (_name, windows) => {
    const week = weekOf(windows)
    for (let dow = 0; dow < 7; dow++) for (let h = 0; h < 24; h++) expect(week[(dow + 6) % 7]![h]).toBe(engine(windows, dow, h))
    expect(JSON.stringify(windowsToSave(windows, week))).toBe(JSON.stringify(windows))
    // Painted there and back again: still the stored bytes.
    const there = paint(week, 'x', (d, h) => d === 0 && h === 0), back = paint(there, week[0]![0]!, (d, h) => d === 0 && h === 0)
    expect(JSON.stringify(windowsToSave(windows, back))).toBe(JSON.stringify(windows))
    // Written new, the engine reads the same week.
    const written = windowsOf(week)
    for (let dow = 0; dow < 7; dow++) for (let h = 0; h < 24; h++) expect(engine(written, dow, h)).toBe(engine(windows, dow, h))
  })

  it('a changed week: one row for each run, the same days together, no row twice, other rows kept', () => {
    const windows = STORED['a row that names no level']!
    const week = paint(weekOf(windows), 'min', (_d, h) => h < 6)
    expect(windowsToSave(windows, week)).toEqual([
      { days: [0, 1, 3, 4, 5, 6], startHour: 0, endHour: 6, targetKey: 'min' },
      { days: [2], startHour: 0, endHour: 6, targetKey: 'min' },
      { days: [2], startHour: 8, endHour: 12, targetKey: 'own' },
      { days: [1], startHour: 8, endHour: 12, bidMultiplierPct: 30 },
    ])
    expect(windowsToSave(null, emptyWeek())).toEqual([])
  })

  it('says how many hours two rows want differently', () => {
    expect(hiddenHours(STORED['two rows on one hour'])).toBe(3)
    expect(hiddenHours(STORED.plain)).toBe(0)
    expect(hiddenHours([STORED.plain![0], STORED.plain![0]])).toBe(0)
  })

  it('the list: a week there and back, and the lower of two rows wins', () => {
    const week = weekOf(STORED['two rows on one hour'])
    expect(weekOfRows(rowsOfWeek(week))).toEqual(week)
    const both = weekOfRows([{ days: [0], from: 8, to: 12, key: 'own' }, { days: [0], from: 10, to: 24, key: 'min' }, { days: [], from: 0, to: 24, key: 'all' }, { days: [1], from: 9, to: 9, key: 'all' }])
    expect([both[0]![9], both[0]![10], both[0]![23], both[1]![9]]).toEqual(['own', 'min', 'min', ''])
    expect(windowsOf(both)).toHaveLength(2)
  })

  it('in words', () => {
    let week = paint(emptyWeek(), 'min', (d, h) => h >= 1 && h < 6 && d < 5)
    week = paint(week, 'own', (d, h) => h >= 19 && h < 24 && d < 4)
    expect(weekWords(week).map((g) => `${g.days}: ${g.parts.map((p) => `${p.key} ${p.words}`).join(', ')}`)).toEqual(['Mon–Thu: min 01–06, own 19–24', 'Fri: min 01–06', 'Sat–Sun: '])
    expect(dayWords([0, 2])).toBe('Mon, Wed')
    expect(dayWords([0, 1, 2, 3, 4, 5, 6])).toBe('Every day')
    expect(hoursOf(week, 'min')).toBe(25)
  })

  it('low hours that do not work: from the third start of the engine\'s day, which begins at midnight UTC', () => {
    const low = (k: string) => k === 'min', of = (week: Week, begins = 1) => spotWords(lostLowHours(week, '', low, begins))
    let week = paint(emptyWeek(), 'min', (_d, h) => h < 6 || h === 23)
    expect(of(week)).toBe('') // 23:00 is one start, and the night after midnight goes on
    week = paint(week, 'min', (d, h) => d === 3 && ((h >= 8 && h < 10) || (h >= 15 && h < 17)))
    expect(of(week)).toBe('Thu 23:00–24:00, Fri 00:00–01:00') // at 01:00 a new day begins, and the night goes on low
    // As the engine ran it in Rome in winter (low-bid-calendar.vitest.test.ts): the night begins an hour late, too.
    const three = paint(emptyWeek(), 'min', (_d, h) => h < 7 || h === 10 || h === 14)
    expect(of(three)).toBe('Every day 00:00–01:00 and 14:00–15:00')
    expect(of(three, 2)).toBe('Every day 00:00–02:00 and 14:00–15:00')
    const runs = (d: number, h: number) => levelThatRuns(three, 'rest', lostLowHours(three, 'rest', low, 1), d, h)
    expect([runs(0, 0), runs(0, 1), runs(0, 10), runs(0, 13), runs(0, 14), runs(0, 15)]).toEqual(['rest', 'min', 'min', 'rest', 'rest', 'rest']) // Monday 00:00 goes on with Sunday 23:00
    // Two by day on Friday only: the night to Saturday is Friday's third.
    expect(of(paint(emptyWeek(), 'min', (d, h) => (d === 4 && (h === 10 || h === 14)) || (d === 5 && h < 7)))).toBe('Sat 00:00–01:00')
    expect(lostLowHours(emptyWeek('own'), 'min', low, 1).size).toBe(0)
    expect(lostLowHours(emptyWeek(), 'min', low, 1).size).toBe(0) // low all week: no start at all
    expect([engineDayBegins('Europe/Rome', new Date('2026-12-28T10:00:00Z')), engineDayBegins('Europe/Rome', new Date('2026-07-28T10:00:00Z')), engineDayBegins('America/New_York', new Date('2026-12-28T10:00:00Z')), engineDayBegins('UTC')]).toEqual([1, 2, 19, 0])
  })

  it('copies a day, and tells what comes next', () => {
    const week = copyDay(paint(emptyWeek(), 'own', (d, h) => d === 5 && h >= 20), 5, [6])
    expect(week[6]).toEqual(week[5])
    const now = { day: 5, hour: 14 }
    expect(at(week, 'rest', 5, 14)).toBe('rest')
    expect(nextChange(week, 'rest', now)).toEqual({ key: 'own', day: 5, hour: 20, inHours: 6 })
    expect(whenWords(now, nextChange(week, 'rest', now)!)).toBe('20:00')
    expect(whenWords({ day: 0, hour: 9 }, nextChange(week, 'rest', { day: 0, hour: 9 })!)).toBe('Sat 20:00')
    expect(whenWords({ day: 4, hour: 23 }, { day: 5, hour: 20, inHours: 21 })).toBe('tomorrow 20:00')
    expect(nextChange(emptyWeek(), 'rest', now)).toBeNull()
    expect(next24(week, 'rest', now).filter((x) => x.key === 'own').map((x) => x.hour)).toEqual([20, 21, 22, 23])
  })

  it('hours picked in the map travel in an address, and come back the same', () => {
    const picked = new Set(['5-15', '5-16', '5-17', '6-15', '6-16', '6-17', '0-0', '0-23'])
    expect(spotsToText(picked)).toBe('1.0-1_1.23-24_6.15-18_7.15-18')
    expect(spotsFromText(spotsToText(picked))).toEqual(picked)
    expect(spotsFromText('9.1-2_x_1.22-99')).toEqual(new Set(['0-22', '0-23']))
    expect(spotsFromText(null).size).toBe(0)
    expect(spotWords(picked)).toBe('Mon 00:00–01:00 and 23:00–24:00, Sat–Sun 15:00–18:00')
    expect(spotWindows(new Set(['6-15']), 'own')).toEqual([{ days: [0], startHour: 15, endHour: 16, targetKey: 'own' }])
    expect(changedHours(emptyWeek(), paintSpots(emptyWeek(), picked, 'own'))).toBe(8)
  })

  it('reads the clock of the plan', () => {
    const noon = new Date('2026-07-05T23:30:00Z') // a Sunday in UTC
    expect(momentIn('Europe/Rome', noon)).toEqual({ day: 0, hour: 1 })
    expect(momentIn('UTC', noon)).toEqual({ day: 6, hour: 23 })
    expect(momentIn('America/Los_Angeles', noon)).toEqual({ day: 6, hour: 16 })
  })
})
