import type { Translate } from '../../lib/i18n/messages'
import { heardLineOf, phonesLineOf, type HeardCallLine } from './heard'

/**
 * What whoever waits beside a person hurt must do now, in one red sentence that stands above everything else about the call; null: nothing but wait.
 *
 *   nobodyCame   somebody said "I am coming", and two minutes later nobody is there: "is coming" is no comfort any more (./use-unanswered.ts)
 *   unanswered   nobody said "I am coming" for half a minute, also when somebody marked the call seen
 *   nobodyHere   nobody at work has it, and only phones of people whose shift is over rang
 *   shout        no phone of the floor was reached (a computer of the office may stand in an empty room): nobody waits half a minute to be told
 */
export type WhatNow = 'nobodyCame' | 'unanswered' | 'nobodyHere' | 'shout'

export function whatNowOf(call: HeardCallLine, unanswered: boolean, nobodyCame = false): WhatNow | null {
  if (nobodyCame) return 'nobodyCame'
  if (unanswered) return 'unanswered'
  const phones = phonesLineOf(call)
  if (phones === null) return null
  if (phones.home > 0 && heardLineOf({ ...call, hurt: true })?.key === 'heard.nobody') return 'nobodyHere'
  return phones.key === 'heard.noPhone' || phones.key === 'heard.noFloorPhone' ? 'shout' : null
}

/** `number`: of the site; null: none is known, so the ambulance is called, never a guess. */
export const whatNowWords = (t: Translate, what: WhatNow, number: string | null): string => (number === null ? t(`heard.${what}Ambulance`) : t(`heard.${what}`, { number }))
