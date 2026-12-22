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

/** What a button of a card says. */
export type CardWord = 'coming' | 'here' | 'solved' | 'helped' | 'notYet' | 'takeIt' | 'answered'
export interface CallButton {
  readonly word: CardWord
}

/** How far a person is with a call on this phone: on the place, or asked if the person who is hurt is helped. */
export type CardStage = 'here' | 'asking'
export interface CardState {
  readonly stage: CardStage | null
  /** An answer of this card is being kept on the phone. */
  readonly saving: boolean
  /** When its buttons were drawn, or pressed, last. */
  readonly at: number
}
export type Cards = Readonly<Record<string, CardState>>

/** Buttons that were drawn (or pressed) less than this ago take no press: the second tap of a finger was meant for what stood there before. */
export const PRESS_PAUSE_MS = 1_000

/**
 * What a card offers. "I am coming", then "Solved"; a question of a basket: "I take it" and "Answered". For a person hurt "I am here" stands
 * between them, and "Solved" asks once if the person is helped: the call of a hurt person is never closed by the next tap in the same
 * place ("No, not yet" stands there).
 */
export function buttonsOf(call: Pick<CallForMe, 'group' | 'hurt' | 'mine' | 'type'>, sent: SentAnswer | undefined, stage: CardStage | null): readonly CallButton[] {
  const comes = call.mine || (sent?.step === 'ON_THE_WAY' && sent.ticks !== 'refused')
  if (call.group === 'ASK') return comes || !askTakesIt(call.type.code) ? [{ word: 'answered' }] : [{ word: 'takeIt' }, { word: 'answered' }]
  if (!comes) return [{ word: 'coming' }]
  if (!call.hurt || stage === 'here') return [{ word: 'solved' }]
  return stage === 'asking' ? [{ word: 'notYet' }, { word: 'helped' }] : [{ word: 'here' }]
}

/**
 * One press on a card: how the card stands after it, and what goes to the office (null: nothing). Null: no press. One answer of a call at a
 * time; none on buttons that were drawn this moment; and none on a button that stands there no more (the screen draws a little later).
 */
export function pressCard(cards: Cards, call: Pick<CallForMe, 'id' | 'group' | 'hurt' | 'mine' | 'type'>, sent: SentAnswer | undefined, word: CardWord, now: number): { readonly cards: Cards; readonly send: AnswerStep | null } | null {
  const card = cards[call.id]
  if (card && (card.saving || now - card.at < PRESS_PAUSE_MS)) return null
  if (!buttonsOf(call, sent, card?.stage ?? null).some((button) => button.word === word)) return null
  const next = (stage: CardStage | null, send: AnswerStep | null) => ({ cards: { ...cards, [call.id]: { stage, saving: send !== null, at: now } }, send })
  switch (word) {
    case 'coming':
    case 'takeIt':
      return next(null, 'ON_THE_WAY')
    case 'here':
    case 'notYet':
      return next('here', null)
    case 'solved':
      return call.hurt ? next('asking', null) : next(null, 'SOLVED')
    case 'helped':
    case 'answered':
      return next(card?.stage ?? null, 'SOLVED')
  }
}

/** The card's buttons stand on the screen since now: the pause counts from here, however late the answer came. */
export const drawnCard = (cards: Cards, callId: string, now: number): Cards => ({ ...cards, [callId]: { stage: cards[callId]?.stage ?? null, saving: cards[callId]?.saving ?? false, at: now } })

/**
 * The same for the call whose notice was touched, while nothing of it was pressed yet: its person came for this very button, so their first
 * press counts at once, however often the page is drawn. A press that is thrown away there would send them running while everybody else is
 * still being called.
 */
export const openedCard = (cards: Cards, callId: string, now: number): Cards => drawnCard(cards, callId, cards[callId]?.saving ? now : now - PRESS_PAUSE_MS)

/** The answer of this card is kept on the phone, or could not be: the card takes a press again. */
export const savedCard = (cards: Cards, callId: string): Cards => (cards[callId] ? { ...cards, [callId]: { ...cards[callId], saving: false } } : cards)

/** Where a sent answer stands. "Somebody is on the way already" is no refusal when that somebody is this person: their first tap got there. */
export function ticksOf(view: { readonly ticks: TickState; readonly refusal: { readonly code: string } | null } | null, step: AnswerStep, mine: boolean): TickState {
  if (!view) return 'saved'
  return view.ticks === 'refused' && step === 'ON_THE_WAY' && mine && view.refusal?.code === 'ALREADY_ON_THE_WAY' ? 'recorded' : view.ticks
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
