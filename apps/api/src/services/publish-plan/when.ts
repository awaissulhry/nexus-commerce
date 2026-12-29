/**
 * Publish on a day — the hour. PURE. A person chooses a day and an hour on the clock of the business ("2 January, 08:00"), never
 * an instant and never the clock of their computer. This file makes the instant of it, and says no where the clock leaves a
 * doubt: an hour that does not exist (the night in spring), an hour that comes twice (the night in autumn), an hour that is over.
 */
import { PlannedPublishError } from './types.js'

export const MIN_AHEAD_MS = 5 * 60_000
export const MAX_AHEAD_DAYS = 180
/** A plan goes at its hour or up to two hours after it. Later: a person is asked. */
export const MAX_LATE_MS = 2 * 60 * 60_000

const DAY = 86_400_000
const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`)) && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day
const clocks = new Map<string, Intl.DateTimeFormat>()
/** What the clock of a zone shows at an instant, as if it were UTC (whole minutes). */
function wallAt(at: number, timeZone: string): number {
  let clock = clocks.get(timeZone)
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    clocks.set(timeZone, clock)
  }
  const part: Record<string, number> = {}
  for (const p of clock.formatToParts(new Date(at))) if (p.type !== 'literal') part[p.type] = Number(p.value)
  return Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute)
}

/** The day and the hour that the clock of a zone shows at an instant. */
export function clockAt(at: Date, timeZone: string): { day: string; time: string } { const words = new Date(wallAt(at.getTime(), timeZone)).toISOString(); return { day: words.slice(0, 10), time: words.slice(11, 16) } }

/** Every instant at which the clock of a zone shows this day and hour: none (the clock jumps over it), one, or two (it comes twice). */
export function instantsOf(day: string, time: string, timeZone: string): Date[] {
  const wall = Date.parse(`${day}T${time}:00Z`)
  // The offsets of the day before and after hold every offset that can count around this hour.
  const offsets = new Set([wall - DAY, wall, wall + DAY].map(at => wallAt(at, timeZone) - at))
  return [...new Set([...offsets].map(offset => wall - offset))].filter(at => wallAt(at, timeZone) === wall).sort((a, b) => a - b).map(at => new Date(at))
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
/** "Sat 2 Jan, 08:00"; the year only when it is not this one. */
export function whenWords(day: string, time: string, now = new Date()): string {
  const words = dayFormat.format(new Date(`${day}T00:00:00Z`)).replace(',', '').replace('Sept', 'Sep')
  return `${words}${day.slice(0, 4) === String(now.getUTCFullYear()) ? '' : ` ${day.slice(0, 4)}`}, ${time}`
}

export interface When { goesAt: Date; day: string; time: string; timeZone: string }

/** The hour a person chose, checked. `zone` is the time zone their window showed: it must still be the one of the business. */
export function readWhen(input: { day?: unknown; time?: unknown; zone?: unknown }, timeZone: string, now: Date): When {
  const { day, time, zone } = input
  if (typeof day !== 'string' || !isDay(day) || typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new PlannedPublishError('Choose a day and an hour.', 400, 'when')
  if (typeof zone !== 'string' || zone !== timeZone)
    throw new PlannedPublishError(`The time zone of this business is ${timeZone} now. Look at the day and the hour again.`, 409, 'zone')
  const words = whenWords(day, time, now)
  const at = instantsOf(day, time, timeZone)
  if (!at.length) throw new PlannedPublishError(`${words} does not exist: the clock goes one hour forward that night. Choose another hour.`, 422, 'when')
  if (at.length > 1) throw new PlannedPublishError(`${words} comes twice: the clock goes one hour back that night. Choose another hour.`, 422, 'when')
  const goesAt = at[0]
  if (goesAt.getTime() <= now.getTime()) throw new PlannedPublishError(`${words} is over. Choose a later hour, or publish now.`, 422, 'when')
  if (goesAt.getTime() < now.getTime() + MIN_AHEAD_MS) throw new PlannedPublishError(`${words} is less than 5 minutes away. Choose a later hour, or publish now.`, 422, 'when')
  if (goesAt.getTime() > now.getTime() + MAX_AHEAD_DAYS * DAY) throw new PlannedPublishError(`Choose a day in the next ${MAX_AHEAD_DAYS} days.`, 422, 'when')
  return { goesAt, day, time, timeZone }
}

/** Planned publishing is on unless a person switched it off on this server. */
export const plannedPublishOn = (env: NodeJS.ProcessEnv = process.env) => env.NEXUS_ENABLE_PLANNED_PUBLISH !== '0'
export const tooLate = (goesAt: Date, now: Date) => now.getTime() > goesAt.getTime() + MAX_LATE_MS

/** What a batch that a plan made carries in its header (`changes.planned`). */
export interface PlannedMark { until: string }
/**
 * Why a batch made by a plan must stop now, or null. The sender asks before each listing: the switch and the two hours count until
 * the last listing is out, not only when the batch was made. Any other batch: always null.
 */
export function plannedHold(headerChanges: unknown, now: Date, on = plannedPublishOn()): string | null {
  const mark = (headerChanges as { planned?: Partial<PlannedMark> } | null)?.planned
  if (!mark) return null
  if (!on) return 'Planned publishing was switched off on this server.'
  const until = Date.parse(String(mark.until))
  return Number.isFinite(until) && now.getTime() <= until ? null : 'Its hour was more than two hours over.'
}
