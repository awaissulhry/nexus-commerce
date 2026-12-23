import type { BusinessDate } from '../core/time'

/**
 * The periods of the accounting exports and the period locks (B-W2a-39; design finance.accounting "1 · Period", "5 ·
 * Export and lock"): whole months of Europe/Rome days, written `YYYY-MM`. The database holds the same rule (the
 * …_money_w2a_guards' factory_money_whole_months): a period runs from the first day of a month to the last day of a
 * month. The API exports and locks one month at a time.
 *
 * The year end: the last day of the month before the company's fiscal year starts (Company.fiscalYearStartMonth, 1 by
 * default: 31 December, the day the year-end physical inventory is dated, c.c. art. 2217). The year-end stock pack goes
 * with the export of the month that ends on that day.
 *
 * The typed phrase of the final close (Owner answer P1: a typed phrase only for the monthly run and the final month
 * close): `close October 2026` in English or `chiudi ottobre 2026` in Italian, case and spaces as typed.
 */

export type Month = string
export const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/

export interface Period {
  readonly month: Month
  /** The first day. */
  readonly start: BusinessDate
  /** The last day. */
  readonly end: BusinessDate
}

export const isMonth = (value: unknown): value is Month => typeof value === 'string' && MONTH.test(value) && Number(value.slice(0, 4)) >= 2000 && Number(value.slice(0, 4)) <= 2999

const pad = (value: number, size = 2): string => String(value).padStart(size, '0')

/** The number of days of a month of a year (Gregorian). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The period of a month: its first and last day. */
export function periodOfMonth(month: Month): Period {
  if (!isMonth(month)) throw new Error(`periodOfMonth(): ${JSON.stringify(month)} is not a month written YYYY-MM.`)
  const year = Number(month.slice(0, 4))
  const number = Number(month.slice(5, 7))
  return { month, start: `${month}-01`, end: `${month}-${pad(daysInMonth(year, number))}` }
}

/** The month of a day (`2026-10-28` → `2026-10`). */
export const monthOfDay = (day: BusinessDate): Month => day.slice(0, 7)

/** The period whose first and last day these are, or null when they are not one whole month. */
export function periodOfDays(start: BusinessDate, end: BusinessDate): Period | null {
  const month = monthOfDay(start)
  if (!isMonth(month)) return null
  const period = periodOfMonth(month)
  return period.start === start && period.end === end ? period : null
}

/** The twelve months of a year. */
export const monthsOfYear = (year: number): Month[] => Array.from({ length: 12 }, (_, index) => `${year}-${pad(index + 1)}`)

/** A period is over once its last day is behind today (Europe/Rome). */
export const periodEnded = (period: Pick<Period, 'end'>, today: BusinessDate): boolean => today > period.end

/** The month of the year end: the month before the fiscal year starts (1 → 12, December). */
export function yearEndMonthNumber(fiscalYearStartMonth = 1): number {
  const start = Number.isInteger(fiscalYearStartMonth) && fiscalYearStartMonth >= 1 && fiscalYearStartMonth <= 12 ? fiscalYearStartMonth : 1
  return start === 1 ? 12 : start - 1
}

/** The period ends on the company's year end (31 December by default). */
export const isYearEndPeriod = (period: Period, fiscalYearStartMonth = 1): boolean => Number(period.month.slice(5, 7)) === yearEndMonthNumber(fiscalYearStartMonth)

const MONTH_NAMES = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  it: ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'],
} as const

export type PeriodLanguage = keyof typeof MONTH_NAMES

/** `October 2026` / `ottobre 2026`. */
export function monthLabel(month: Month, language: PeriodLanguage = 'en'): string {
  return `${MONTH_NAMES[language][Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
}

/** The phrase that closes a month for good (a HARD lock), in each language. */
export function lockPhrases(month: Month): { readonly en: string; readonly it: string } {
  return { en: `close ${monthLabel(month, 'en')}`, it: `chiudi ${monthLabel(month, 'it')}` }
}

const folded = (text: string): string => text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/** The typed phrase closes this month (either language; case and spaces as typed). */
export function phraseMatches(month: Month, typed: string | null | undefined): boolean {
  if (typeof typed !== 'string') return false
  const phrases = lockPhrases(month)
  return folded(typed) === folded(phrases.en) || folded(typed) === folded(phrases.it)
}

// ---- a write dated inside a hard lock (B-W2a-F1) ---------------------------------------------------------------------

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const

/** A day as the refusals say it: `15 Sep 2026`. */
export function dayWords(day: BusinessDate): string {
  return `${Number(day.slice(8, 10))} ${SHORT_MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`
}

/** A lock's months: `September 2026`, or `September 2026 to November 2026` for a lock of several. */
export function periodWords(period: Pick<Period, 'start' | 'end'>): string {
  const first = monthOfDay(period.start)
  const last = monthOfDay(period.end)
  return first === last ? monthLabel(first) : `${monthLabel(first)} to ${monthLabel(last)}`
}

/** A LOCKED HARD period lock as the refusal names it. */
export interface HardLockFacts {
  readonly start: BusinessDate
  readonly end: BusinessDate
  /** The company's legal name. */
  readonly company: string
  /** The day it was locked (Europe/Rome). */
  readonly lockedOn: BusinessDate
  /** Who locked it (an office user's name), when known. */
  readonly lockedBy: string | null
}

/**
 * The words of a write refused by a HARD period lock (FIN-046), said by the write's command BEFORE the …_money_w2a_guards'
 * factory_period_refuse_locked refuses it with a check_violation: which month, which lock, who can lift it. `refused`
 * says what is not done ("the payment received on 15 Sep 2026 is not recorded").
 */
export function hardLockedWords(lock: HardLockFacts, refused: string): string {
  const by = lock.lockedBy ? `, by ${lock.lockedBy}` : ''
  return `${periodWords(lock)} is closed for good for ${lock.company} (a hard lock since ${dayWords(lock.lockedOn)}${by}): ${refused}. ${HARD_LOCK_WAY_OUT}`
}

const HARD_LOCK_WAY_OUT = 'Only someone who may lift a hard lock (the owner, by default) reopens the month, with a reason, in Finance › Accounting; agree it with the accountant first.'

// ---- a write dated inside a soft lock (B-W2a-F8) ----------------------------------------------------------------------

/** The override reason of a write into a SOFT-locked month: 3 to 500 characters (the body's `periodLockOverride.reason`). */
export const PERIOD_LOCK_OVERRIDE_REASON = { min: 3, max: 500 } as const

/**
 * The issue paths of a refusal by a month lock, which the screens say in their own words: `period/SOFT_LOCKED` (sent
 * without an override reason: ask for one) and `period/HARD_LOCKED` (the database's own refusal, mapped by the API's
 * error mapper). The API's own HARD check answers at the write's path ("Dated inside a month closed for good.").
 */
export const PERIOD_LOCK_ISSUES = { soft: 'period/SOFT_LOCKED', hard: 'period/HARD_LOCKED' } as const

/**
 * The words of a write refused by a SOFT period lock (FIN-046; design finance.accounting "soft (finance may override with
 * a reason)"): the month, the lock, how to go on. `refused` says what is not done, as for a hard lock. The write goes in
 * when it is sent again with an override reason (audited `accounting.softLockOverride`).
 */
export function softLockedWords(lock: HardLockFacts, refused: string): string {
  const by = lock.lockedBy ? `, by ${lock.lockedBy}` : ''
  return (
    `${periodWords(lock)} is soft-locked for ${lock.company} (since ${dayWords(lock.lockedOn)}${by}): ${refused} without a reason. ` +
    `Say why it goes into that month (${PERIOD_LOCK_OVERRIDE_REASON.min} to ${PERIOD_LOCK_OVERRIDE_REASON.max} characters, kept in the audit trail) and send it again, or ask finance to lift the soft lock in Finance › Accounting.`
  )
}

// ---- the database's own refusal (the error mapper's last line of defence, B-W2a-F8) -----------------------------------

/** …_money_w2a_guards factory_period_refuse_locked: `period lock: <what> is dated <day>, inside the closed period <start> to <end> …`. */
const DATABASE_REFUSAL = /period lock: (.+?) is dated (\d{4}-\d{2}-\d{2}), inside the closed period (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})/
const UUID_WORD = / ?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi

/**
 * The words of a write the database refused for a HARD lock (check_violation 'period lock: …') because it reached the
 * database without its command's check: the same frame as `hardLockedWords`, from what the message holds (no company,
 * no person; the record ids left out). Null for any other message.
 */
export function databaseHardLockWords(message: string): string | null {
  const found = DATABASE_REFUSAL.exec(message)
  if (!found) return null
  const what = found[1]!.replace(UUID_WORD, '').replace(/\s+/g, ' ').trim()
  const thing = what.startsWith('the ') ? what : `the ${what}`
  return `${periodWords({ start: found[3]!, end: found[4]! })} is closed for good (a hard lock): ${thing} dated ${dayWords(found[2]!)} is not written. ${HARD_LOCK_WAY_OUT}`
}

/**
 * The months before this one that stand open although a month before them was locked or handed to the accountant already: the ones jumped
 * over, the oldest first. A factory that never closed a month has none: nothing was jumped over yet. At most the 24 months before it.
 */
export function openMonthsBefore(month: Month, locks: readonly { readonly start: BusinessDate; readonly end: BusinessDate; readonly locked: boolean }[], handedOver: readonly BusinessDate[]): Month[] {
  const begun = [...locks.filter((lock) => lock.locked).map((lock) => lock.start), ...handedOver].map(monthOfDay).sort()[0]
  if (begun === undefined) return []
  const index = (value: Month): number => Number(value.slice(0, 4)) * 12 + Number(value.slice(5, 7)) - 1
  const monthAt = (value: number): Month => `${Math.floor(value / 12)}-${String((value % 12) + 1).padStart(2, '0')}`
  const last = index(month)
  const from = Math.max(index(begun), last - 24)
  return Array.from({ length: Math.max(0, last - from) }, (_, offset) => monthAt(from + offset)).filter((entry) => {
    const period = periodOfMonth(entry)
    return !locks.some((lock) => lock.locked && lock.start <= period.start && lock.end >= period.end)
  })
}
