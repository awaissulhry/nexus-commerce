/** Dates and times on the Hourly bids pages, in the plan's own clock. Pure. */
const at = (iso: string | Date) => (iso instanceof Date ? iso : new Date(iso))
const dayKey = (d: Date, tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

/** "Today 09:12", "Yesterday 17:40", "11 Dec 08:05", with the year when it is another one. */
export function whenSaid(iso: string | Date, tz = 'Europe/Rome', now: Date = new Date()): string {
  const d = at(iso), time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(d)
  if (dayKey(d, tz) === dayKey(now, tz)) return `Today ${time}`
  if (dayKey(d, tz) === dayKey(new Date(now.getTime() - 86_400_000), tz)) return `Yesterday ${time}`
  const sameYear = dayKey(d, tz).slice(0, 4) === dayKey(now, tz).slice(0, 4)
  return `${new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).format(d)} ${time}`
}
/** A field of a day can be empty: then there is no day to say. */
export const isDay = (iso: string | null | undefined): iso is string => !!iso && !Number.isNaN(Date.parse(iso))
/** "Mon 4 Jan 00:00"; an end at midnight is said as the day it closes: "Sun 10 Jan 24:00". */
export function daySaid(iso: string | Date, tz = 'Europe/Rome', end = false): string {
  const d = at(iso)
  if (Number.isNaN(d.getTime())) return 'no day'
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' })
  const midnight = end && clock.format(d) === '00:00'
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(midnight ? new Date(d.getTime() - 60_000) : d).replace(',', '')
  return `${day} ${midnight ? '24:00' : clock.format(d)}`
}
export const dateSaid = (iso: string | Date, tz = 'Europe/Rome') => new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(at(iso))
export function relativeWords(iso: string, now: number = Date.now()): string {
  const m = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000))
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}
/** The clocks a plan can have. Rome, Berlin, Paris and Madrid show the same time all year; a stored one of the four stays as it is. */
export const CLOCKS = [
  { value: 'Europe/Rome', label: 'Rome, Berlin, Paris, Madrid', short: 'Rome', same: ['Europe/Rome', 'Europe/Berlin', 'Europe/Paris', 'Europe/Madrid'] },
  { value: 'Europe/London', label: 'London', short: 'London', same: ['Europe/London'] },
  { value: 'America/New_York', label: 'New York', short: 'New York', same: ['America/New_York'] },
  { value: 'America/Los_Angeles', label: 'Los Angeles', short: 'Los Angeles', same: ['America/Los_Angeles'] },
  { value: 'UTC', label: 'UTC', short: 'UTC', same: ['UTC'] },
] as const
export const clockOf = (tz: string) => CLOCKS.find((c) => (c.same as readonly string[]).includes(tz)) ?? { value: tz, label: tz, short: tz, same: [tz] }
