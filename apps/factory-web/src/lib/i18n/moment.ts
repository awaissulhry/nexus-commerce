import { localInstant } from '@nexus/factory-domain/calendars/dates'
import { isBusinessDate } from '@nexus/factory-domain/core/time'
import { pageTimeZone } from './clock'

/**
 * A moment typed by a person: a day and a time of day on the page's clock (lib/i18n/clock), never the reader's own. What is typed
 * reads back the same, on every computer: 17:00 typed for Lahore is 17:00 in Lahore, also when somebody in Naples types it.
 */

export interface Wall {
  /** `2026-12-23` */
  readonly day: string
  /** `17:00` */
  readonly time: string
}

/** What the clock says at a moment; null for no moment. */
export function wallAt(at: Date | string | number | null | undefined, timeZone: string = pageTimeZone()): Wall | null {
  if (at === null || at === undefined || at === '') return null
  const moment = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(moment.getTime())) return null
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(moment).map((part) => [part.type, part.value]),
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** The moment a day and a time of day mean on the clock; null when one of them is not there. */
export function momentAt(day: string, time: string, timeZone: string = pageTimeZone()): Date | null {
  const clock = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time)
  if (!isBusinessDate(day) || !clock) return null
  return localInstant(day, Number(clock[1]) * 60 + Number(clock[2]), timeZone)
}

/** A moment as the value of a `datetime-local` input (`2026-12-23T17:00`); '' for none. */
export function inputOf(at: string | null | undefined, timeZone: string = pageTimeZone()): string {
  const wall = wallAt(at, timeZone)
  return wall ? `${wall.day}T${wall.time}` : ''
}

/** The value of a `datetime-local` input as an ISO instant; null for an empty or unreadable one. */
export function instantOfInput(value: string, timeZone: string = pageTimeZone()): string | null {
  const [day = '', time = ''] = value.trim().split('T')
  return momentAt(day, time.slice(0, 5), timeZone)?.toISOString() ?? null
}

/** The clock's name beside a time that is typed: "Asia/Karachi (GMT+5)". */
export function zoneWords(at: Date, intl: string, timeZone: string = pageTimeZone()): string {
  const short = new Intl.DateTimeFormat(intl, { timeZone, timeZoneName: 'short' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value
  return short && short !== timeZone ? `${timeZone} (${short})` : timeZone
}

/** How far a clock is from Greenwich, the same words everywhere: "GMT+5". */
export const gmtOf = (at: Date, timeZone: string = pageTimeZone()): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(at).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT'
