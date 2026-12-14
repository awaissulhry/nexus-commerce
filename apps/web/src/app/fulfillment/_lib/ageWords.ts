/**
 * Outbound v2 — THE age and late words of every Outbound page (lead ruling R-V2, fix batch V, 2026-12-14). Pure: Node
 * tests import it. One unit rule everywhere: the DueCell bar, the shipment stage line, the Exceptions Problem cell, the
 * Pack AgeBar, tracking tries.
 *
 *   durationWords(h)    a span of time: under 1 h "45 min", under 48 h "20 h", from 48 h "3 d" (whole days, rounded down)
 *   lateWords(h)        past a due time: "Late 20 h" / "Late 3 d"
 *   waitWords(h)        how long something has waited: "3 h" / "2 d" (= durationWords)
 *   leftWords(h)        before a due time: "3 h left" / "2 d left"
 *   DUE_BAR_WORDS       the DueCell bar labels in these words; pass with `lateInHours` so the 48 h switch is ours:
 *                         <DueCell variant="bar" lateInHours labels={DUE_BAR_WORDS} … />
 *
 * Always a space before the unit; never "20h", never "191 h" (that is "7 d"). A number that cannot be read is "—".
 */

export const NO_AGE = '—'

/** Hours at which the words switch from hours to days. */
export const DAYS_FROM_HOURS = 48

function hoursOk(hours: number | null | undefined): hours is number {
  return typeof hours === 'number' && Number.isFinite(hours)
}

/** "45 min" · "20 h" · "3 d" (a negative span reads as its size). */
export function durationWords(hours: number | null | undefined): string {
  if (!hoursOk(hours)) return NO_AGE
  const h = Math.abs(hours)
  if (h < 1) return `${Math.max(0, Math.floor(h * 60))} min`
  if (h < DAYS_FROM_HOURS) return `${Math.floor(h)} h`
  return `${Math.floor(h / 24)} d`
}

/** "Late 20 h" · "Late 3 d". */
export function lateWords(hours: number | null | undefined): string {
  return hoursOk(hours) ? `Late ${durationWords(hours)}` : NO_AGE
}

/** "3 h" · "2 d": how long it has waited. */
export function waitWords(hours: number | null | undefined): string {
  return durationWords(hours)
}

/** "3 h left" · "2 d left". */
export function leftWords(hours: number | null | undefined): string {
  return hoursOk(hours) ? `${durationWords(hours)} left` : NO_AGE
}

/** Hours between two instants (`to` later → positive); null when either cannot be read. */
export function hoursBetween(from: string | number | Date | null | undefined, to: string | number | Date | null | undefined): number | null {
  const ms = (v: typeof from) => (v == null || v === '' ? NaN : v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v))
  const a = ms(from)
  const b = ms(to)
  return Number.isFinite(a) && Number.isFinite(b) ? (b - a) / 3_600_000 : null
}

/** Hours since an instant ("waiting since"), measured from `now` (default the clock). */
export function hoursSince(at: string | number | Date | null | undefined, now: number | Date = Date.now()): number | null {
  return hoursBetween(at, now)
}

/**
 * The DueCell bar's words in R-V2's units. DueCell hands `lateHours` the whole hours late; with `lateInHours` it always
 * does, so the switch to days at 48 h is made here and not at DueCell's 24 h.
 */
export const DUE_BAR_WORDS = {
  lateHours: (hours: number) => `Late ${wholeHours(hours)}`,
  lateDays: (days: number) => lateWords(days * 24),
  todayLeft: (hours: number) => `Today, ${wholeHours(hours)} left`,
  tomorrowIn: (hours: number) => `Tomorrow, ${wholeHours(hours)}`,
} as const

/** DueCell counts whole hours (rounded down): 0 means "under an hour", not "0 min". */
function wholeHours(hours: number): string {
  return hours < 1 ? '< 1 h' : durationWords(hours)
}
