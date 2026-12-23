import { isOldCall, type Comer, type HurtCall } from './ring'
import { CALL_LIMITS } from './rules'

/**
 * Which open calls for a person hurt does a new press answer (they ring again), and when is it a call of its own? Pure (apps/factory-api
 * production/calls/station applies it to who is signed in; a device alone asks the same of its calls).
 *
 * The button says "a person is hurt": who presses is often not who is hurt. So a press is taken for one of before only where nothing says that it
 * is another one, and it never closes a call:
 *
 *   the second tap        within ten seconds: the call that is there, whatever it says
 *   "another person"      a call of its own, always
 *   the same place, or    the calls of it ring again, all of them: nobody knows which person it is about
 *   no place is known
 *   another place         a call of its own; the ones before stay as they are
 *   kept with no network  (it comes later than a minute) only a call of the very same station answers it: who pressed saw no card that asks them, so
 *                         a department, or no place, may be about anybody (apps/factory-api production/calls/station tells SAME or OTHER). A SOLVED
 *                         call never answers it: it rings nobody any more
 *   an old call           (half an hour without a sign of life) answers nothing, also not at its own place
 */

/** Where the press is, seen from the place of a call: the same one, surely another one, or nobody can tell. */
export type PressPlace = 'SAME' | 'OTHER' | 'UNKNOWN'

export interface OpenHurtCall extends HurtCall {
  readonly comers: readonly Comer[]
}

export interface HurtPress {
  readonly at: Date
  /** The press says that it is for another person than the calls that are open. */
  readonly another: boolean
}

/** The second tap of one press. */
export const isSecondTap = (call: Pick<HurtCall, 'sentAt'>, at: Date): boolean => Math.abs(at.getTime() - call.sentAt.getTime()) <= CALL_LIMITS.anotherPressMs

/** The open calls of the same person that this press answers, the newest last; none: it is a call of its own. */
export function answeredBy<Call extends OpenHurtCall>(open: readonly Call[], press: HurtPress, placeOf: (call: Call) => PressPlace): Call[] {
  const second = open.filter((call) => isSecondTap(call, press.at))
  if (second.length > 0) return second.slice(-1)
  return press.another ? [] : open.filter((call) => !isOldCall(call, call.comers, press.at) && placeOf(call) !== 'OTHER')
}
