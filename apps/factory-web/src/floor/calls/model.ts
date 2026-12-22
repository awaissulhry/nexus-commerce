import { askTakesIt } from '@nexus/factory-domain/production/baskets/signals'
import type { AnswerStep } from '../basket/help/api'
import type { TickState } from '../tasks/shared/view/TaskParts'
import type { CallForMe } from './api'

/** The calls for me, without React: what a card says, its one button, the number on the tab, and which of them is new. */

/** An answer pressed here, until the office has it: the card shows it at once. */
export interface SentAnswer {
  readonly step: AnswerStep
  readonly clientEventId: string
  readonly ticks: TickState
}
export type SentAnswers = Readonly<Record<string, SentAnswer>>

export type CallButton = { readonly step: AnswerStep; readonly word: 'coming' | 'solved' | 'takeIt' | 'answered' }

/** What a card offers: "I am coming", then "Solved". A question of a basket: "I take it" and "Answered". */
export function buttonsOf(call: Pick<CallForMe, 'group' | 'mine' | 'type'>, sent?: SentAnswer): readonly CallButton[] {
  const comes = call.mine || sent?.step === 'ON_THE_WAY'
  if (call.group === 'ASK') return comes || !askTakesIt(call.type.code) ? [{ step: 'SOLVED', word: 'answered' }] : [{ step: 'ON_THE_WAY', word: 'takeIt' }, { step: 'SOLVED', word: 'answered' }]
  return [comes ? { step: 'SOLVED', word: 'solved' } : { step: 'ON_THE_WAY', word: 'coming' }]
}

/** The calls on the screen: one solved here goes at once (it comes back when the office did not take that). */
export const shownCalls = (calls: readonly CallForMe[], sent: SentAnswers): CallForMe[] => calls.filter((call) => sent[call.id]?.step !== 'SOLVED' || sent[call.id]?.ticks === 'refused')

/** The call whose notice was touched first; a person hurt still stands before every other call. */
export function firstOf(calls: readonly CallForMe[], tapped: string | null): readonly CallForMe[] {
  const one = tapped === null ? undefined : calls.find((call) => call.id === tapped)
  if (!one) return calls
  const rest = calls.filter((call) => call !== one)
  return one.hurt ? [one, ...rest] : [...rest.filter((call) => call.hurt), one, ...rest.filter((call) => !call.hurt)]
}

/** The number on the tab: the calls that wait for somebody, not those I am on the way to. */
export const waitingOf = (calls: readonly CallForMe[], sent: SentAnswers): number => shownCalls(calls, sent).filter((call) => !call.mine && sent[call.id]?.step !== 'ON_THE_WAY').length

/** A person hurt, and a call nobody came to in its minutes, are red. */
export const toneOf = (call: Pick<CallForMe, 'hurt' | 'escalated' | 'mine'>, comes = false): 'danger' | 'warning' | 'info' => (call.hurt ? 'danger' : call.mine || comes ? 'info' : call.escalated ? 'danger' : 'warning')

/** Where to go: the words' key and the name in it. */
export const placeKey = (call: Pick<CallForMe, 'place' | 'basket'>): string => `place.${call.place.told === 'TEAM' || (call.place.told === 'BASKET' && !call.basket) ? 'UNKNOWN' : call.place.told}`
export const placeName = (call: Pick<CallForMe, 'place' | 'basket'>): string => (call.place.told === 'BASKET' ? call.basket?.name : call.place.name) ?? ''

/** Whole minutes since it was pressed. */
export const minutesSince = (sentAt: string, now: number): number => Math.max(0, Math.floor((now - Date.parse(sentAt)) / 60_000))

/** How long ago in the words a person uses: minutes, from an hour on hours, from a day on days. */
export function agoOf(minutes: number): { readonly key: 'since' | 'sinceHours' | 'sinceDays'; readonly count: number } {
  if (minutes < 60) return { key: 'since', count: minutes }
  return minutes < 24 * 60 ? { key: 'sinceHours', count: Math.floor(minutes / 60) } : { key: 'sinceDays', count: Math.floor(minutes / (24 * 60)) }
}

/** The sound for what came since the last read: a person hurt sounds as an alarm. Null: nothing new, or the first read. */
export function soundFor(before: readonly CallForMe[] | null, after: readonly CallForMe[]): 'error' | 'warning' | null {
  if (before === null) return after.some((call) => call.hurt && !call.mine) ? 'error' : null
  const known = new Set(before.map((call) => call.id))
  const fresh = after.filter((call) => !known.has(call.id) && !call.mine)
  return fresh.some((call) => call.hurt) ? 'error' : fresh.length > 0 ? 'warning' : null
}
