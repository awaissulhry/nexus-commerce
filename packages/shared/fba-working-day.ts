/**
 * FBA v3 FB-17 — the Italian working-day rule (boards F37 "Waits for Mon 08:00", F54 note, plan.md "Safety (binding)";
 * Owner ruling 12-14 / REVIEW-QUEUE FA 1): the 02:00 run books a partnered PARCEL only when a working day STARTS inside
 * Amazon's void window [now, voidableUntil), so a person has a working morning to void it. Saturdays, Sundays and the
 * Italian national holidays are not working days; a working day starts at 08:00 Europe/Rome.
 *
 * National holidays (Italy): 1 Jan, 6 Jan, Easter Monday, 25 Apr, 1 May, 2 Jun, 15 Aug, 1 Nov, 8 Dec, 25 Dec, 26 Dec, and
 * 4 Oct from 2026 (St Francis, a national holiday again by the 2025 law). Easter Sunday is a Sunday. Local patron days
 * are not counted (they differ per town). A day wrongly counted as a holiday only makes Auto wait for a person — never
 * the other way round.
 *
 * Pure: nothing here reads, books or sends. Days are 'YYYY-MM-DD' (Rome calendar days); instants are Dates.
 */

/** When a working day starts, Rome wall clock (F37 "Waits for Mon 08:00"). */
export const FBA_WORKDAY_START = '08:00'

const pad = (n: number) => String(n).padStart(2, '0')
const dayOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`
const DAY_MS = 86_400_000

/** Easter Sunday of a Gregorian year (the anonymous Gregorian algorithm), 'YYYY-MM-DD'. */
export function easterSunday(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return dayOf(year, month, day)
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)

/** The Italian national holidays of a year, sorted, with their names. */
export function italianHolidays(year: number): Array<{ day: string; name: string }> {
  const out = [
    { day: dayOf(year, 1, 1), name: 'Capodanno' },
    { day: dayOf(year, 1, 6), name: 'Epifania' },
    { day: addDays(easterSunday(year), 1), name: 'Lunedì dell\'Angelo (Easter Monday)' },
    { day: dayOf(year, 4, 25), name: 'Festa della Liberazione' },
    { day: dayOf(year, 5, 1), name: 'Festa del Lavoro' },
    { day: dayOf(year, 6, 2), name: 'Festa della Repubblica' },
    { day: dayOf(year, 8, 15), name: 'Ferragosto' },
    ...(year >= 2026 ? [{ day: dayOf(year, 10, 4), name: 'San Francesco' }] : []),
    { day: dayOf(year, 11, 1), name: 'Ognissanti' },
    { day: dayOf(year, 12, 8), name: 'Immacolata' },
    { day: dayOf(year, 12, 25), name: 'Natale' },
    { day: dayOf(year, 12, 26), name: 'Santo Stefano' },
  ]
  return out.sort((x, y) => x.day.localeCompare(y.day))
}

/** The holiday's name on that Rome day, or null. */
export function italianHolidayOn(day: string): string | null {
  return italianHolidays(Number(day.slice(0, 4))).find((h) => h.day === day)?.name ?? null
}

/** Monday–Friday and not a national holiday. */
export function isItalianWorkingDay(day: string): boolean {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  return weekday !== 0 && weekday !== 6 && italianHolidayOn(day) === null
}

const romeParts = (at: Date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}
/** The Rome calendar day of an instant. */
export const romeDayOf = (at: Date): string => romeParts(at).day

/** The instant a Rome wall-clock time shows on a Rome day ('HH:MM'); summer time included. */
export function romeInstant(day: string, time: string): Date {
  const [h, m] = time.split(':').map(Number)
  for (const offsetHours of [1, 2]) {
    const at = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h - offsetHours, m))
    const p = romeParts(at)
    if (p.day === day && p.time === time) return at
  }
  return new Date(`${day}T${time}:00.000Z`)
}

/** The first working-day start (08:00 Rome on a working day) at or after `from`. */
export function nextWorkingDayStart(from: Date): Date {
  let day = romeDayOf(from)
  for (let i = 0; i < 30; i++) {
    if (isItalianWorkingDay(day)) {
      const start = romeInstant(day, FBA_WORKDAY_START)
      if (start.getTime() >= from.getTime()) return start
    }
    day = addDays(day, 1)
  }
  return romeInstant(day, FBA_WORKDAY_START)
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "Mon 16 Dec 08:00" (Rome). */
export function romeWords(at: Date): string {
  const p = romeParts(at)
  const weekday = WEEKDAYS[new Date(`${p.day}T12:00:00Z`).getUTCDay()]
  return `${weekday} ${Number(p.day.slice(8, 10))} ${MONTHS[Number(p.day.slice(5, 7)) - 1]} ${p.time}`
}

export interface FbaWorkingDayVerdict {
  /** A working day starts inside [from, until). */
  ok: boolean
  /** The first working-day start at or after `from` (ISO). */
  startsAt: string
  /** "Mon 16 Dec 08:00". */
  startsWords: string
  words: string
}

/**
 * The rule: may Auto book a parcel whose void window is [from, until)? Only when a working day starts inside it.
 * `until` null (Amazon gave no void deadline) is never assumed: not ok.
 */
export function workingDayInVoidWindow(from: Date, until: Date | null): FbaWorkingDayVerdict {
  const start = nextWorkingDayStart(from)
  const startsWords = romeWords(start)
  if (!until) {
    return { ok: false, startsAt: start.toISOString(), startsWords, words: 'Amazon gave no void deadline for this quote: Auto never assumes one, a person books it.' }
  }
  const ok = start.getTime() < until.getTime()
  return {
    ok, startsAt: start.toISOString(), startsWords,
    words: ok
      ? `A working day starts ${startsWords}, inside the void window (free until ${romeWords(until)})`
      : `No working day starts before the void window ends (${romeWords(until)}), so Auto did not book: it waits for ${startsWords}.`,
  }
}
