import { hurtReportDueAt, laterBells } from './hurt-calls'

/**
 * A report of an accident, a near miss or a hazard that was refused on its way from the floor (apps/factory-api modules/safety/incidents/
 * refused-reports.ts). It is no incident yet, and nobody of the floor can repair it: it waits for the safety people until it becomes a report, or
 * until they say why it does not.
 */
export const REFUSED_AWAY_REASONS = ['HERE_ALREADY', 'MISTAKE'] as const
export type RefusedAwayReason = (typeof REFUSED_AWAY_REASONS)[number]

/** What was said about one, the newest last (audit rows). `cancelled`: the report made of it was taken back as a mistake. */
export type RefusedMark = { readonly act: 'REPORT'; readonly cancelled: boolean } | { readonly act: 'AWAY' } | { readonly act: 'BACK' }

/** It waits until something was said that still holds. */
export function refusedReportWaits(marks: readonly RefusedMark[]): boolean {
  const last = marks.at(-1)
  return last === undefined || last.act === 'BACK' || (last.act === 'REPORT' && last.cancelled)
}

export const REFUSED_TIMER_KIND = 'REFUSED_REPORT'
/** It is read within a day of the moment it could be read first, as the report of a call for a hurt person: a person may be hurt. */
export const refusedReadBy = hurtReportDueAt
/** Its bells after the first one, which rings when it comes. */
export const refusedTimerPlan = (dueAt: Date, now: Date) => laterBells(REFUSED_TIMER_KIND, dueAt, now)
export const isRefusedTimer = (timerKey: string): boolean => timerKey === REFUSED_TIMER_KIND || timerKey.startsWith(`${REFUSED_TIMER_KIND}:-`)
