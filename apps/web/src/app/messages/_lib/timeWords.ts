/**
 * Messages — times in words. The business's own clock (Italy), like every fulfillment clock; the buyer's clock is asked for
 * by its zone ("09:12 in Italy"). Pure.
 */
import { durationWords } from '@nexus/shared/message-clock'

export const SHOP_ZONE = 'Europe/Rome'
type When = string | Date
const at = (when: When): Date => (when instanceof Date ? when : new Date(when))
const formats = new Map<string, Intl.DateTimeFormat>()
function write(when: When, zone: string, options: Intl.DateTimeFormatOptions): string {
  const key = `${zone}|${JSON.stringify(options)}`
  let format = formats.get(key)
  if (!format) { format = new Intl.DateTimeFormat('en-GB', { timeZone: zone, ...options }); formats.set(key, format) }
  return format.format(at(when)).replace(/,/g, '')
}
/** "2026-12-24": the day in the zone, to compare days. */
const dayKey = (when: When, zone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at(when))
  return parts
}
const daysAgo = (when: When, now: Date, zone: string) => Math.round((Date.parse(dayKey(now, zone)) - Date.parse(dayKey(when, zone))) / 86_400_000)

/** "09:05" */
export const clockAt = (when: When, zone: string = SHOP_ZONE): string => write(when, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** The line between two days of a chat: "Today", "Yesterday", "Tuesday 5 January", with the year when it is another one. */
export function dayLine(when: When, now: Date, zone: string = SHOP_ZONE): string {
  const ago = daysAgo(when, now, zone)
  if (ago === 0) return 'Today'
  if (ago === 1) return 'Yesterday'
  const year = dayKey(when, zone).slice(0, 4) === dayKey(now, zone).slice(0, 4) ? {} : { year: 'numeric' as const }
  return write(when, zone, { weekday: 'long', day: 'numeric', month: 'long', ...year })
}
export const sameDay = (a: When, b: When, zone: string = SHOP_ZONE): boolean => dayKey(a, zone) === dayKey(b, zone)

/** In the list: "08:40" today, "Yesterday", "Tue" in this week, then "3 Nov", "3 Nov 2025". */
export function rowTime(when: When, now: Date, zone: string = SHOP_ZONE): string {
  const ago = daysAgo(when, now, zone)
  if (ago === 0) return clockAt(when, zone)
  if (ago === 1) return 'Yesterday'
  if (ago > 1 && ago < 7) return write(when, zone, { weekday: 'short' })
  const year = dayKey(when, zone).slice(0, 4) === dayKey(now, zone).slice(0, 4) ? {} : { year: 'numeric' as const }
  return write(when, zone, { day: 'numeric', month: 'short', ...year })
}

/** A moment to come or gone, in a sentence: "today 17:00", "tomorrow 10:00", "Fri 26 Dec 09:00". */
export function momentWords(when: When, now: Date, zone: string = SHOP_ZONE): string {
  const ago = daysAgo(when, now, zone)
  const time = clockAt(when, zone)
  if (ago === 0) return `today ${time}`
  if (ago === -1) return `tomorrow ${time}`
  if (ago === 1) return `yesterday ${time}`
  return `${write(when, zone, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`
}
/** "12 Oct 2026" */
export const dateWords = (when: When, zone: string = SHOP_ZONE): string => write(when, zone, { day: 'numeric', month: 'short', year: 'numeric' })

/** "Asked 11 h ago" */
export const agoWords = (when: When, now: Date): string => `${durationWords(now.getTime() - at(when).getTime())} ago`

/** "2 h 10 min", "50 min", "3 days": the middle time to an answer. */
export function minutesWords(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`
  if (minutes >= 48 * 60) return `${Math.round(minutes / 1440)} days`
  const rest = Math.round(minutes % 60)
  return rest ? `${Math.floor(minutes / 60)} h ${rest} min` : `${Math.floor(minutes / 60)} h`
}

/** A wall-clock hour in the shop's zone on a day from now, as an instant. */
export function shopMoment(now: Date, daysAhead: number, hour: number, zone: string = SHOP_ZONE): Date {
  const [y, m, d] = dayKey(now, zone).split('-').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d + daysAhead, hour))
  // The zone's offset at that moment: what the wall clock says there against what we asked for.
  const seen = Number(write(guess, zone, { hour: '2-digit', hourCycle: 'h23' }))
  const shift = ((seen - hour + 36) % 24) - 12
  return new Date(guess.getTime() - shift * 3_600_000)
}

export interface SnoozeChoice { id: string; label: string; until: Date }
/** "In 3 hours · This evening 18:00 · Tomorrow 09:00 · Monday 09:00": only what still lies ahead. */
export function snoozeChoices(now: Date, zone: string = SHOP_ZONE): SnoozeChoice[] {
  const inThree = new Date(Math.ceil((now.getTime() + 3 * 3_600_000) / 300_000) * 300_000)
  const evening = shopMoment(now, 0, 18, zone)
  const weekday = new Date(`${dayKey(now, zone)}T00:00:00Z`).getUTCDay()
  const toMonday = ((8 - weekday) % 7) || 7
  return [
    { id: 'three', label: `In 3 hours (${clockAt(inThree, zone)})`, until: inThree },
    ...(evening.getTime() - now.getTime() > 30 * 60_000 ? [{ id: 'evening', label: 'This evening 18:00', until: evening }] : []),
    { id: 'tomorrow', label: 'Tomorrow 09:00', until: shopMoment(now, 1, 9, zone) },
    ...(toMonday > 1 ? [{ id: 'monday', label: 'Monday 09:00', until: shopMoment(now, toMonday, 9, zone) }] : []),
  ]
}
