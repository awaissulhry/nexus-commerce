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

/** The bells before a time and at it: four hours before, and then. One whose hour has passed is left out. */
export const laterBells = (kind: string, dueAt: Date, now: Date): { readonly timerKey: string; readonly fireAt: Date }[] =>
  INAIL_REMINDER_HOURS.filter((hours) => hours < HURT_REPORT_HOURS && dueAt.getTime() - hours * 3_600_000 > now.getTime()).map((hours) => ({ timerKey: hours === 0 ? kind : `${kind}:-${hours}h`, fireAt: new Date(dueAt.getTime() - hours * 3_600_000) }))

/** The bells of a closed call: one now, one four hours before its time, one at its time. A bell whose hour has passed is folded into the first. */
export const hurtTimerPlan = (dueAt: Date, now: Date): { readonly timerKey: string; readonly fireAt: Date }[] => [{ timerKey: `${HURT_TIMER_KIND}:-${HURT_REPORT_HOURS}h`, fireAt: now }, ...laterBells(HURT_TIMER_KIND, dueAt, now)]

export const isHurtTimer = (timerKey: string): boolean => timerKey === HURT_TIMER_KIND || timerKey.startsWith(`${HURT_TIMER_KIND}:-`)

/**
 * How a call for a hurt person ended. `helped`: somebody came and stood there (of any call of the same accident). `calledTwice`: the person had
 * called before in the same accident, from another place, and no report names that call.
 */
export interface ClosedCall {
  readonly status: string
  readonly lapsed: boolean
  readonly callerId: string | null
  readonly closedById: string | null
  readonly helped: boolean
  readonly calledTwice: boolean
}

/**
 * A closed call asks for a report: it was solved, the system closed it because nobody did, somebody else than the caller said that it was a
 * mistake, or the caller took it back when somebody stood there already: the help came, so something happened. So does the last of two calls of one
 * accident: the first asks nothing itself, and calling twice is no slip of the finger. Only one call the caller took back before anybody was
 * there asks nothing. Where nobody is named (a tablet nobody is signed in on) it asks: one press says that it was a mistake.
 */
export function asksForReport(call: ClosedCall): boolean {
  return call.status === 'SOLVED' || call.lapsed || calledOffByAnother(call) || takenBackWithHelp(call) || (call.status === 'CANCELLED' && call.calledTwice)
}
/** The one who called took it back, and somebody stood there already. */
export function takenBackWithHelp(call: ClosedCall): boolean {
  return call.status === 'CANCELLED' && !call.lapsed && call.helped && !calledOffByAnother(call)
}
/** Somebody else than the caller closed it as a mistake: the safety people ask before they believe it. */
export function calledOffByAnother(call: Omit<ClosedCall, 'helped' | 'calledTwice'>): boolean {
  return call.status === 'CANCELLED' && !call.lapsed && (call.callerId === null || call.closedById !== call.callerId)
}

/**
 * It was said to be a mistake by who called, as far as anybody can tell: the call and its end name nobody (a tablet nobody is signed in on took
 * it back), or they took it back themself when help stood there. Safety then asks whether it was one, before it asks for a report. Where somebody
 * who has a name and is not the caller said it (a team leader, the office), or the person had called twice, the report is asked for as after every other call.
 */
export function saidMistake(call: ClosedCall): boolean {
  return !call.calledTwice && ((call.callerId === null && call.closedById === null && calledOffByAnother(call)) || takenBackWithHelp(call))
}

/** What a closed call still asks: no report names it (one taken back as a mistake lets its call go) and nobody said why not. */
export type HurtCallState = 'WAITS' | 'REPORTED' | 'NO_REPORT'
export const hurtCallState = (facts: { readonly hasReport: boolean; readonly noReport: NoReportReason | null }): HurtCallState =>
  facts.hasReport ? 'REPORTED' : facts.noReport ? 'NO_REPORT' : 'WAITS'

/**
 * Who reads the health in a call for a hurt person: its free words, its photos and voice notes, and the name of who called (GDPR art. 9).
 * While it is open everybody who hears it does: they must find the person and know what to bring. Once it is closed only the one who called,
 * about their own call, and the system. The safety people open it through their one door, which writes down who looked (the API's
 * safety/incidents openCall): no page and no file route shows it to them beside that. Any other kind of call: as before.
 */
export function readsCallHealth(facts: { readonly hurt: boolean; readonly open: boolean; readonly system: boolean; readonly own: boolean }): boolean {
  return !facts.hurt || facts.open || facts.system || facts.own
}

/**
 * What the history gets of the words of such a call: that there are some, never the words. The history is never erased, the words are
 * (their term), and many people read it who do not read somebody's health.
 */
export const WORDS_WRITTEN = '(words were written)'
export const historyWords = (hurt: boolean, words: string | null | undefined): string | null => (!words ? null : hurt ? WORDS_WRITTEN : words)
