import { askTakesIt } from '@nexus/factory-domain/production/baskets/signals'
import type { Translate } from '../../lib/i18n/messages'
import type { HurtStep } from '../basket/help/api'
import type { TickState } from '../tasks/shared/view/TaskParts'
import type { CallForMe } from './api'

/** The calls for me, without React: what a card says, its one button, the number on the tab, and which of them is new. */

/** An answer pressed here, until the office has it: the card shows it at once. */
export interface SentAnswer {
  readonly step: HurtStep
  readonly clientEventId: string
  readonly ticks: TickState
  /** Refused because they called again since: the card says to look first. */
  readonly calledAgain?: boolean
}
export type SentAnswers = Readonly<Record<string, SentAnswer>>

/** What a button of a card says. */
export type CardWord = 'coming' | 'here' | 'withThem' | 'cannot' | 'solved' | 'helped' | 'notYet' | 'takeIt' | 'answered' | 'ok'
export interface CallButton {
  readonly word: CardWord
}

/** What a card asks on this phone before it goes on: am I with the person (ARRIVING), is the person helped (ASKING)? GONE: a closed call the person has read. */
export type CardStage = 'arriving' | 'asking' | 'gone'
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
 * between them. Each of the two asks once, because after it the call is quiet, or closed: am I with the person, is the person helped? The next
 * tap in the same place, or a phone in a pocket, never says either ("No, not yet" stands there). Whoever said that they come may take it back at any time: "I cannot come".
 */
export function buttonsOf(call: Pick<CallForMe, 'group' | 'hurt' | 'mine' | 'here' | 'closed' | 'type'>, sent: SentAnswer | undefined, stage: CardStage | null): readonly CallButton[] {
  if (call.closed) return [{ word: 'ok' }]
  const { comes, here } = mineOf(call, sent)
  if (call.group === 'ASK') return comes || !askTakesIt(call.type.code) ? [{ word: 'answered' }] : [{ word: 'takeIt' }, { word: 'answered' }]
  if (!comes) return [{ word: 'coming' }]
  if (!call.hurt) return [{ word: 'solved' }]
  if (stage === 'asking') return [{ word: 'notYet' }, { word: 'helped' }]
  if (stage === 'arriving' && !here) return [{ word: 'notYet' }, { word: 'withThem' }]
  return [{ word: here ? 'solved' : 'here' }, { word: 'cannot' }]
}

/** Do I come, am I there: as the office has it, and as I pressed it here since. */
export function mineOf(call: Pick<CallForMe, 'mine' | 'here'>, sent: SentAnswer | undefined): { readonly comes: boolean; readonly here: boolean } {
  const step = sent && sent.ticks !== 'refused' ? sent.step : null
  if (step === 'NOT_COMING') return { comes: false, here: false }
  const here = call.here || step === 'HERE'
  return { comes: call.mine || here || step === 'ON_THE_WAY', here }
}

/**
 * One press on a card: how the card stands after it, and what goes to the office (null: nothing). Null: no press. One answer of a call at a
 * time; none on buttons that were drawn this moment; and none on a button that stands there no more (the screen draws a little later).
 */
export function pressCard(cards: Cards, call: Pick<CallForMe, 'id' | 'group' | 'hurt' | 'mine' | 'here' | 'closed' | 'type'>, sent: SentAnswer | undefined, word: CardWord, now: number): { readonly cards: Cards; readonly send: HurtStep | null } | null {
  const card = cards[call.id]
  if (card && (card.saving || now - card.at < PRESS_PAUSE_MS)) return null
  if (!buttonsOf(call, sent, card?.stage ?? null).some((button) => button.word === word)) return null
  const next = (stage: CardStage | null, send: HurtStep | null) => ({ cards: { ...cards, [call.id]: { stage, saving: send !== null, at: now } }, send })
  switch (word) {
    case 'coming':
    case 'takeIt':
      return next(null, 'ON_THE_WAY')
    case 'here':
      return next('arriving', null)
    case 'withThem':
      return next(null, 'HERE')
    case 'cannot':
      return next(null, 'NOT_COMING')
    case 'notYet':
      return next(null, null)
    case 'ok':
      return next('gone', null)
    case 'solved':
      return call.hurt ? next('asking', null) : next(null, 'SOLVED')
    case 'helped':
    case 'answered':
      return next(card?.stage ?? null, 'SOLVED')
  }
}

/**
 * Did a press do nothing only because the buttons stand there since this very moment? Then the card says "Press once more" in the same place:
 * a press is never thrown away in silence, or somebody runs while everybody else is still being called.
 */
export const pressedTooSoon = (cards: Cards, callId: string, now: number): boolean => {
  const card = cards[callId]
  return card !== undefined && !card.saving && now - card.at < PRESS_PAUSE_MS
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
export function ticksOf(view: { readonly ticks: TickState; readonly refusal: { readonly code: string } | null } | null, step: HurtStep, mine: boolean): TickState {
  if (!view) return 'saved'
  return view.ticks === 'refused' && step === 'ON_THE_WAY' && mine && view.refusal?.code === 'ALREADY_ON_THE_WAY' ? 'recorded' : view.ticks
}

/** The calls on the screen: one solved here goes at once (it comes back when the office did not take that). */
export const shownCalls = (calls: readonly CallForMe[], sent: SentAnswers, cards: Cards = {}): CallForMe[] =>
  calls.filter((call) => (call.closed ? cards[call.id]?.stage !== 'gone' : sent[call.id]?.step !== 'SOLVED' || sent[call.id]?.ticks === 'refused'))

/**
 * Which card has to come into sight now, by its place in the list; null: none. A person hurt whose card was not there at the last draw, whatever is open;
 * else, when "1 more call" was pressed just now, the first card that was behind it.
 */
export function cardToShow(before: { readonly all: boolean; readonly ids: readonly string[] }, shown: readonly Pick<CallForMe, 'id' | 'hurt' | 'closed'>[], all: boolean, first: number): number | null {
  const hurt = shown.findIndex((call) => call.hurt && !call.closed && !before.ids.includes(call.id))
  return hurt >= 0 ? hurt : all && !before.all ? first : null
}

/** The call whose notice was touched first; a person hurt still stands before every other call. */
export function firstOf(calls: readonly CallForMe[], tapped: string | null): readonly CallForMe[] {
  const one = tapped === null ? undefined : calls.find((call) => call.id === tapped)
  if (!one) return calls
  const rest = calls.filter((call) => call !== one)
  return one.hurt ? [one, ...rest] : [...rest.filter((call) => call.hurt), one, ...rest.filter((call) => !call.hurt)]
}

/** The number on the tab: the calls that wait for somebody, not those I am on the way to. */
export const waitingOf = (calls: readonly CallForMe[], sent: SentAnswers): number => shownCalls(calls, sent).filter((call) => !call.closed && !mineOf(call, sent[call.id]).comes).length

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

/** "Tilde is there." or "Tilde is coming, since 5 min / 2 hours / 1 day", the time in the same words everywhere. */
export function comerSaid(t: Translate, name: string, comer: { readonly here: unknown; readonly minutes: number }): string {
  if (comer.here) return t('comer.here', { name })
  const { key, count } = agoOf(comer.minutes)
  return t(key === 'since' ? 'comer.coming' : key === 'sinceHours' ? 'comer.comingHours' : 'comer.comingDays', { name, count })
}

/** The sound for what came since the last read, or was rung again: a person hurt sounds as an alarm, unless I am there. Null: nothing new. */
export function soundFor(before: readonly CallForMe[] | null, after: readonly CallForMe[]): 'error' | 'warning' | null {
  const open = after.filter((call) => !call.closed)
  if (before === null) return open.some((call) => call.hurt && !call.mine) ? 'error' : null
  const known = new Map(before.map((call) => [call.id, call]))
  if (open.some((call) => call.hurt && !call.here && (known.has(call.id) ? call.rung > known.get(call.id)!.rung : !call.mine))) return 'error'
  return open.some((call) => !known.has(call.id) && !call.mine) ? 'warning' : null
}
