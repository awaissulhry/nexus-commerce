/**
 * How long the work that waits at a department takes, from what the department really finished: the baskets that stand there against the
 * baskets it finished a day. Nobody types minutes. A department that finished few baskets says nothing: a number from three baskets is a guess.
 *
 *   the days     the last 10 days before today on which the site reported any work (a day nobody worked counts for nobody)
 *   the pace     the baskets the department finished on those days, against their number; under 10 finished baskets: unknown
 *   the answer   some hours, half a day, or whole days
 *
 * A figure of a department, never of a person. Pure.
 */

/** The working days looked back on. */
export const PACE_DAYS = 10
/** Fewer finished baskets than this say nothing. */
export const PACE_LEAST = 10
/** How far back those working days are looked for. */
export const PACE_LOOK_BACK_DAYS = 45

export const WORK_LEFT_UNITS = ['HOURS', 'HALF_DAY', 'DAYS'] as const
export type WorkLeftUnit = (typeof WORK_LEFT_UNITS)[number]

export interface WorkLeft {
  readonly unit: WorkLeftUnit
  /** Whole days, for DAYS; else 0. */
  readonly days: number
}

export interface Pace {
  readonly finished: number
  readonly days: number
}

/** The work that waits, in time; null: the department finished too little to say, or nothing waits. */
export function workLeftOf(waiting: number, pace: Pace | null | undefined): WorkLeft | null {
  if (!pace || waiting <= 0 || pace.finished < PACE_LEAST || pace.days <= 0) return null
  // waiting ÷ (finished ÷ days), compared as whole numbers.
  const work = waiting * pace.days
  if (4 * work <= pace.finished) return { unit: 'HOURS', days: 0 }
  if (4 * work < 3 * pace.finished) return { unit: 'HALF_DAY', days: 0 }
  return { unit: 'DAYS', days: Math.max(1, Math.round(work / pace.finished)) }
}

/** Finished baskets by department and day → each department's pace over the newest PACE_DAYS working days of its site. */
export function pacesOf(finished: readonly { readonly siteId: string; readonly departmentId: string; readonly day: string; readonly baskets: number }[]): Map<string, Pace> {
  const daysOf = new Map<string, string[]>()
  for (const siteId of new Set(finished.map((row) => row.siteId))) {
    daysOf.set(siteId, [...new Set(finished.filter((row) => row.siteId === siteId).map((row) => row.day))].sort().reverse().slice(0, PACE_DAYS))
  }
  const counted = finished.filter((row) => daysOf.get(row.siteId)!.includes(row.day))
  // Several sites read at once: a department's days are the longest run of days of any of its sites, so its pace is never too fast.
  const out = new Map<string, Pace>()
  for (const row of counted) {
    const seen = out.get(row.departmentId) ?? { finished: 0, days: 0 }
    out.set(row.departmentId, { finished: seen.finished + row.baskets, days: Math.max(seen.days, daysOf.get(row.siteId)!.length) })
  }
  return out
}
