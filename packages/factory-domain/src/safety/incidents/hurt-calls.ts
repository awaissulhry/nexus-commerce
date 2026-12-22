import { FATAL_LAW, INAIL_RULE, INAIL_REMINDER_HOURS } from './rules'

/**
 * A call for a person who is hurt, after it is closed. Nothing else would start the accident's report: so the call waits on the safety
 * people's list until somebody makes the report, says which report it is, or says why there is none. Pure: the API and the web read it.
 *
 * The time: the shortest the law knows runs from the accident itself (a death: 24 hours, by any means). Nobody can say from a call how bad
 * it was, so every call has that time. The law named is Italy's; elsewhere it is the factory's own rule.
 */

/** Why no report is made of a call: a choice, never free words (they would say somebody's health in a list many people read). */
export const NO_REPORT_REASONS = ['NOBODY_HURT', 'BY_MISTAKE', 'NOT_FROM_WORK', 'REPORTED_ELSEWHERE'] as const
export type NoReportReason = (typeof NO_REPORT_REASONS)[number]

export const HURT_REPORT_HOURS = INAIL_RULE.hoursAfterFatalAccident
/** When the report of a call is due: counted from the moment somebody called. */
export const hurtReportDueAt = (calledAt: Date): Date => new Date(calledAt.getTime() + HURT_REPORT_HOURS * 3_600_000)

/** The law behind that time where the company stands in Italy, else null: the factory's own rule. */
export const hurtReportLaw = (country: string | null | undefined): string | null => (country?.trim().toUpperCase() === 'IT' ? FATAL_LAW : null)

export const HURT_TIMER_KIND = 'HURT_CALL_REPORT'

/** The bells of a closed call: one now, one four hours before its time, one at its time. A bell whose hour has passed is folded into the first. */
export function hurtTimerPlan(dueAt: Date, now: Date): { readonly timerKey: string; readonly fireAt: Date }[] {
  const later = INAIL_REMINDER_HOURS.filter((hours) => hours < HURT_REPORT_HOURS && dueAt.getTime() - hours * 3_600_000 > now.getTime())
  return [
    { timerKey: `${HURT_TIMER_KIND}:-${HURT_REPORT_HOURS}h`, fireAt: now },
    ...later.map((hours) => ({ timerKey: hours === 0 ? HURT_TIMER_KIND : `${HURT_TIMER_KIND}:-${hours}h`, fireAt: new Date(dueAt.getTime() - hours * 3_600_000) })),
  ]
}

export const isHurtTimer = (timerKey: string): boolean => timerKey === HURT_TIMER_KIND || timerKey.startsWith(`${HURT_TIMER_KIND}:-`)

/** What a closed call still asks: no report names it (one taken back as a mistake lets its call go) and nobody said why not. */
export type HurtCallState = 'WAITS' | 'REPORTED' | 'NO_REPORT'
export const hurtCallState = (facts: { readonly hasReport: boolean; readonly noReport: NoReportReason | null }): HurtCallState =>
  facts.hasReport ? 'REPORTED' : facts.noReport ? 'NO_REPORT' : 'WAITS'

/**
 * Who reads the health in a call for a hurt person: its free words, its photos and voice notes, and the name of who called (GDPR art. 9).
 * While it is open everybody who hears it does: they must find the person and know what to bring. Once it is closed only the safety people
 * (the right to the protected people of an incident) and the one who called, about their own call. Any other kind of call: as before.
 */
export function readsCallHealth(facts: { readonly hurt: boolean; readonly open: boolean; readonly protectedRight: boolean; readonly own: boolean }): boolean {
  return !facts.hurt || facts.open || facts.protectedRight || facts.own
}
