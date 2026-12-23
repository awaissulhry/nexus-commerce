import { momentAt, wallAt } from '../i18n/moment'

/** The rules of the time field (DateTimeField.tsx), on one clock. */

/** The times offered on a day: every step inside [min, max], and the chosen one when it lies between two steps. */
export function timesOn(day: string, stepMinutes: number, min: Date | null, max: Date | null, chosen: string, timeZone: string): string[] {
  const times: string[] = []
  for (let minute = 0; minute < 24 * 60; minute += stepMinutes) {
    const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`
    const at = momentAt(day, time, timeZone)
    if (at === null || (min && at < min) || (max && at > max)) continue
    // On the night the clocks go forward a time that does not exist is not offered: it would read back as another one.
    if (wallAt(at, timeZone)?.time !== time) continue
    times.push(time)
  }
  if (chosen && !times.includes(chosen)) times.push(chosen)
  return times.sort()
}

/** The instant of a chosen day and time, kept inside [min, max]; '' without a day. */
export function momentOf(day: string, time: string, defaultTime: string, min: Date | null, max: Date | null, timeZone: string): string {
  const at = momentAt(day, time || defaultTime, timeZone)
  if (at === null) return ''
  if (min && at < min) return min.toISOString()
  if (max && at > max) return max.toISOString()
  return at.toISOString()
}

/** A given limit or value as a date; null for none, or for one nobody can read. */
export const readMoment = (iso: string | undefined): Date | null => {
  const at = iso ? new Date(iso) : null
  return at && Number.isFinite(at.getTime()) ? at : null
}
