/**
 * The days of a period, in the time zone of the business. A day is the calendar day there, never a UTC day.
 *
 * `from` is the first moment of the first day, `to` the first moment after the last day. "1 May to 31 May" holds all of
 * 31 May. Days are added on the calendar, so the two days of the year with 23 and 25 hours move nothing.
 */
import prisma from '../../db.js'
import { WorkspaceCache } from '../../lib/workspace-cache.js'
import { zonedMidnight } from '../dashboard/zoned-time.js'

export const PERIODS = ['today', 'yesterday', '7d', '30d', '90d', 'month', 'last_month', 'quarter', 'last_quarter', 'year', 'last_year', 'custom'] as const
export type PeriodKey = (typeof PERIODS)[number]
/** before = the same number of days just before; month / year = the same days one month / one year earlier. */
export const COMPARES = ['before', 'month', 'year', 'none'] as const
export type CompareKey = (typeof COMPARES)[number]

export interface Range { from: Date; to: Date; firstDay: string; lastDay: string }
export interface Period extends Range {
  key: PeriodKey
  timeZone: string
  /** Now, when the period holds today: that day is not over. */
  until: Date | null
  compare: (Range & { key: CompareKey }) | null
}

const FALLBACK_ZONE = 'Europe/Rome'

export interface BusinessPlace { timeZone: string; country: string }

const places = new WorkspaceCache<'place', { at: number; place: BusinessPlace }>(1)

/**
 * The time zone and the home country of the business. A settings row that still holds the three values it was born with
 * (US, New York, USD) was never filled in: it says nothing, and the day stays the Italian one as before.
 */
export async function businessPlace(): Promise<BusinessPlace> {
  const held = places.get('place')
  if (held && Date.now() - held.at < 60_000) return held.place
  const row = await prisma.accountSettings.findFirst({ select: { timezone: true, country: true, currency: true } })
  const place = placeOf(row)
  places.set('place', { at: Date.now(), place })
  return place
}

export function placeOf(row: { timezone: string; country: string; currency: string } | null): BusinessPlace {
  const untouched = !row || (row.timezone === 'America/New_York' && row.country === 'US' && row.currency === 'USD')
  if (untouched) return { timeZone: FALLBACK_ZONE, country: 'IT' }
  const country = row.country.trim().toUpperCase()
  return { timeZone: isZone(row.timezone) ? row.timezone : FALLBACK_ZONE, country: /^[A-Z]{2}$/.test(country) ? (country === 'GB' ? 'UK' : country) : 'IT' }
}

function isZone(zone: string): boolean {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: zone }); return !!zone } catch { return false }
}

const clocks = new Map<string, Intl.DateTimeFormat>()
/** The day (YYYY-MM-DD) and the hour (0 to 23) of a moment in a time zone. */
export function dayAndHour(at: Date, timeZone: string): { day: string; hour: number } {
  let clock = clocks.get(timeZone)
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' })
    clocks.set(timeZone, clock)
  }
  const parts: Record<string, string> = {}
  for (const p of clock.formatToParts(at)) parts[p.type] = p.value
  return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) }
}
export const dayOf = (at: Date, timeZone: string) => dayAndHour(at, timeZone).day

const DAY = 86_400_000
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`)
export const addDays = (day: string, days: number) => new Date(utc(day) + days * DAY).toISOString().slice(0, 10)
export const daysBetween = (first: string, last: string) => Math.round((utc(last) - utc(first)) / DAY)
/** Every day from the first to the last, both in. */
export const daysOf = (first: string, last: string) => Array.from({ length: Math.max(0, daysBetween(first, last) + 1) }, (_, i) => addDays(first, i))
export function startOf(day: string, timeZone: string): Date {
  const [y, m, d] = day.split('-').map(Number)
  return zonedMidnight(y, m - 1, d, timeZone)
}
/** The same day some months earlier or later; 31 March, one month back = 28 February. */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10)
}

export const isDay = (value: string | null | undefined): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value)) && new Date(utc(value)).toISOString().slice(0, 10) === value

export class PeriodError extends Error {
  readonly statusCode = 400
}

export function rangeOfDays(firstDay: string, lastDay: string, timeZone: string): Range {
  return { from: startOf(firstDay, timeZone), to: startOf(addDays(lastDay, 1), timeZone), firstDay, lastDay }
}

/** The period a page asks for. `first` and `last` are read for `custom` only; both days are in it. */
export function periodOf(input: { key: PeriodKey; first?: string | null; last?: string | null; compare?: CompareKey }, timeZone: string, now: Date = new Date()): Period {
  const today = dayOf(now, timeZone)
  const month = `${today.slice(0, 7)}-01`
  const quarter = `${today.slice(0, 4)}-${String(Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`
  const year = `${today.slice(0, 4)}-01-01`
  const [firstDay, lastDay] = ((): [string, string] => {
    switch (input.key) {
      case 'today': return [today, today]
      case 'yesterday': return [addDays(today, -1), addDays(today, -1)]
      case '7d': return [addDays(today, -6), today]
      case '30d': return [addDays(today, -29), today]
      case '90d': return [addDays(today, -89), today]
      case 'month': return [month, today]
      case 'last_month': return [addMonths(month, -1), addDays(month, -1)]
      case 'quarter': return [quarter, today]
      case 'last_quarter': return [addMonths(quarter, -3), addDays(quarter, -1)]
      case 'year': return [year, today]
      case 'last_year': return [addMonths(year, -12), addDays(year, -1)]
      case 'custom': {
        if (!isDay(input.first) || !isDay(input.last)) throw new PeriodError('Give the first and the last day, for example 2026-05-01 and 2026-05-31.')
        if (input.first > input.last) throw new PeriodError('The first day must not be after the last day.')
        if (daysBetween(input.first, input.last) > 800) throw new PeriodError('A period can hold at most 800 days.')
        return [input.first, input.last]
      }
    }
  })()
  const range = rangeOfDays(firstDay, lastDay, timeZone)
  const until = now >= range.from && now < range.to ? now : null
  return { key: input.key, timeZone, ...range, until, compare: compareOf(range, input.compare ?? 'before', timeZone, until) }
}

/**
 * The days to compare with. When the period holds today, the last day of the other side ends at the same time of the
 * day: half a day is never set against a whole one.
 */
function compareOf(range: Range, key: CompareKey, timeZone: string, until: Date | null): Period['compare'] {
  if (key === 'none') return null
  const back = (day: string) => (key === 'before' ? addDays(day, -(daysBetween(range.firstDay, range.lastDay) + 1)) : addMonths(day, key === 'month' ? -1 : -12))
  // A whole month against a whole month: 1 to 30 April against 1 to 31 March, not against 1 to 30 March.
  const wholeMonth = key !== 'before' && range.firstDay.endsWith('-01') && addDays(range.lastDay, 1).endsWith('-01') && !until
  const other = rangeOfDays(back(range.firstDay), wholeMonth ? addDays(back(addDays(range.lastDay, 1)), -1) : back(range.lastDay), timeZone)
  if (!until) return { key, ...other }
  const today = dayOf(until, timeZone)
  const sameDay = startOf(back(today), timeZone)
  return { key, ...other, to: new Date(sameDay.getTime() + (until.getTime() - startOf(today, timeZone).getTime())), lastDay: back(today) }
}
