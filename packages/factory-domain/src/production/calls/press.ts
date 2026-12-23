import { isOldCall, type Comer, type HurtCall } from './ring'
import { CALL_LIMITS } from './rules'

/**
 * Which open calls for a person hurt does a new press answer (they ring again), and when is it a call of its own? Pure (apps/factory-api
 * production/calls/station applies it to who is signed in; a device alone asks the same of its calls).
 *
 * The button says "a person is hurt": who presses is often not who is hurt. So a press is taken for one of before only where it is surely at the same
 * place, or where the person says so; else it goes out as a call of its own at once, and only then its card asks "Is it the same person?" (one call too
 * many costs a question, one too few a life). No press closes a call:
 *
 *   the second tap        within ten seconds: the call that is there, whatever it says
 *   "another person"      a call of its own, always
 *   "call again"          said on the card of the open calls: all of them ring again, wherever the person is now
 *   the same place        (`samePlace`) the calls of it ring again, all of them: nobody knows which person it is about
 *   any other press       a call of its own: another place, only the department of the station, or a place that nobody knows; the ones before stay
 *   kept with no network  (it comes later than a minute) only a call of the very same station answers it, whatever it says
 *                         (apps/factory-api production/calls/station). A SOLVED call never answers it: it rings nobody any more
 *   an old call           (half an hour without a sign of life) answers nothing, also not at its own place
 */

/** Where a press is made, or where a call says that it is. */
export interface PressPlace {
  /** The station, the department or the place in words; null: nobody knows. */
  readonly place: string | null
  readonly deviceId: string | null
}

/** Surely the same place: both say the same. Where nobody knows the place of either: the same phone, pressed again. */
export const samePlace = (press: PressPlace, call: PressPlace): boolean => press.place === call.place && (press.place !== null || press.deviceId === call.deviceId)

export interface OpenHurtCall extends HurtCall {
  readonly comers: readonly Comer[]
}

export interface HurtPress {
  readonly at: Date
  /** The press says that it is for another person than the calls that are open. */
  readonly another: boolean
  /** "Call again", on the card of the calls that are open. */
  readonly again?: boolean
}

/** The second tap of one press. */
export const isSecondTap = (call: Pick<HurtCall, 'sentAt'>, at: Date): boolean => Math.abs(at.getTime() - call.sentAt.getTime()) <= CALL_LIMITS.anotherPressMs

/** The open calls of the same person that this press answers, the newest last; none: it is a call of its own. */
export function answeredBy<Call extends OpenHurtCall>(open: readonly Call[], press: HurtPress, atPlaceOf: (call: Call) => boolean): Call[] {
  const second = open.filter((call) => isSecondTap(call, press.at))
  if (second.length > 0) return second.slice(-1)
  return press.another ? [] : open.filter((call) => !isOldCall(call, call.comers, press.at) && (press.again === true || atPlaceOf(call)))
}
