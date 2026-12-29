/**
 * A calendar day and the design system's date pickers: they hold a day as a moment on the reader's own clock. There and back on that one
 * clock is always the same day, so this is the one file that may ask it; everything else keeps the day as it is written (`2026-12-23`).
 */
export const dateOfDay = (day: string): Date => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12)

export const dayOfDate = (date: Date): string => `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** A day some days later (or earlier, below zero); no clock in it. */
export const dayPlus = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

interface Span {
  readonly start: Date
  readonly end: Date
}
/** `months` and `days` from the day of `now`. A month without such a day ends earlier: three months before 31 May is 28 February. */
const from = (now: Date, months: number, days = 0): Date => {
  const last = new Date(now.getFullYear(), now.getMonth() + months + 1, 0).getDate()
  return new Date(now.getFullYear(), now.getMonth() + months, Math.min(now.getDate(), last) + days)
}

/** The week of now (it ends today), or the whole week `back` weeks earlier: from Monday to Sunday. */
export function weekFromMonday(back: number, now: Date = new Date()): Span {
  const monday = -((now.getDay() + 6) % 7) - 7 * back
  return { start: from(now, 0, monday), end: from(now, 0, back === 0 ? 0 : monday + 6) }
}

/**
 * The quick choices of a span of days: the design system's own eight, by the names its words know them by, with our week. Its weeks begin on
 * Sunday, our calendar on Monday (ds-labels.ts, fromMonday).
 */
export const QUICK_CHOICES: ReadonlyArray<{ readonly label: string; readonly of: (now: Date) => Span }> = [
  { label: 'Today', of: (now) => ({ start: from(now, 0), end: from(now, 0) }) },
  { label: 'Yesterday', of: (now) => ({ start: from(now, 0, -1), end: from(now, 0, -1) }) },
  { label: 'This Week', of: (now) => weekFromMonday(0, now) },
  { label: 'Last Week', of: (now) => weekFromMonday(1, now) },
  { label: 'This Month', of: (now) => ({ start: new Date(now.getFullYear(), now.getMonth(), 1), end: from(now, 0) }) },
  { label: 'Last Month', of: (now) => ({ start: new Date(now.getFullYear(), now.getMonth() - 1, 1), end: new Date(now.getFullYear(), now.getMonth(), 0) }) },
  { label: 'Last 3 Months', of: (now) => ({ start: from(now, -3), end: from(now, 0) }) },
  { label: 'Last 12 Months', of: (now) => ({ start: from(now, -12), end: from(now, 0) }) },
]
