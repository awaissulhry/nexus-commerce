import type { ForYouItem } from './api'
import type { AnswerStep } from './help/api'
import { askStateKey, cardStateOf, isAskCode, isProblemCode, leaderButtons } from './help/model'

/**
 * owr-s5-14 — what a line of "For you" says and what the team leader may press on it, without React, so the tests hold it
 * (look/S5.md W-83, W-19, W-118, W-82; P/fplus.js fnewsList, fCallCards; P/fsteps.js fAskCards, forYou):
 *
 *   words      under the title: a problem's or an ask's reason in the page's language (floor-help2 `problem.code.*` / `ask.code.*`,
 *              from the line's call code), never the code itself; a solved problem says the basket only, as the prototype ("Your problem
 *              is solved · B-0405": P/fplus.js:243 news() has no text — the S5 lead, 2026-11-30); an answer's words as the office wrote
 *              them; a changed design's words without the note's "The design changed:" prefix
 *   the card   a problem that waits: its state (Told · The team leader comes · It is at the office now) with its minutes, and On my
 *              way (while nobody comes) · Solved; an ask that waits: Asked · Works on it, and I take it (while asked) · Answered — today's
 *              call steps (ON_THE_WAY, SOLVED) through the phone's queue, the same path as the basket's own cards
 */

/** The prefix S3's "Print again → A small change" puts on the floor note (factory-api prints/again.ts; the line's title says it). */
export const DESIGN_CHANGED_PREFIX = 'The design changed:'

/** A changed design's words without the prefix; null stays null. */
export function designWordsOf(words: string | null | undefined): string | null {
  if (words === null || words === undefined) return null
  const text = words.startsWith(DESIGN_CHANGED_PREFIX) ? words.slice(DESIGN_CHANGED_PREFIX.length) : words
  return text.trim()
}

/** A code as the server writes it (capitals, digits, "_"): never shown to a person. */
const RAW_CODE = /^[A-Z][A-Z0-9_]*$/

/** The reason code of a line: its call's, else (an older server) a SOLVED line's words when they are a known code. */
export function forYouCodeOf(item: Pick<ForYouItem, 'words' | 'call'>): string | null {
  const code = item.call?.typeCode ?? null
  if (code) return code
  return isProblemCode(item.words) || isAskCode(item.words) ? item.words : null
}

/**
 * The words under a line's title, in the page's language (`th` = floor-help2); '' when there are none. Never a code. owr-s5-40 step 2:
 * `th` may be the floor's two-line words (lib/floor-words useFloorWords) — a reason's words then come as the Urdu word above its small
 * English word; the office's words stay as written (one).
 */
export function forYouWordsOf<W = string>(item: Pick<ForYouItem, 'kind' | 'words' | 'call'>, th: (key: string) => W): W | string {
  const code = forYouCodeOf(item)
  switch (item.kind) {
    case 'SOLVED':
      // The prototype's solved line names the basket only (P/fplus.js:243: the news carries no text).
      return ''
    case 'PROBLEM':
      if (code && isProblemCode(code)) return th(`problem.code.${code}`)
      return RAW_CODE.test(item.words) ? '' : item.words
    case 'ASK':
      if (code && isAskCode(code)) return th(`ask.code.${code}`)
      return RAW_CODE.test(item.words) ? '' : item.words
    case 'CHANGED_DESIGN':
      return designWordsOf(item.words) ?? ''
    default:
      return item.words
  }
}

/** A button on a waiting line: its call step and its word (floor-help2). */
export interface ForYouAct {
  /** Who hears a call answers it; "By mistake" is only its sender's. */
  readonly step: Exclude<AnswerStep, 'CANCELLED'>
  readonly word: 'card.onMyWay' | 'card.solved' | 'ask.takeIt' | 'ask.answered'
  readonly tone: 'info' | 'success' | null
}

const ON_MY_WAY: ForYouAct = { step: 'ON_THE_WAY', word: 'card.onMyWay', tone: 'info' }
const SOLVED: ForYouAct = { step: 'SOLVED', word: 'card.solved', tone: 'success' }
const TAKE_IT: ForYouAct = { step: 'ON_THE_WAY', word: 'ask.takeIt', tone: null }
const ANSWERED: ForYouAct = { step: 'SOLVED', word: 'ask.answered', tone: 'success' }

/**
 * owr-s5-15's one-tap ask from a locked basket ("Let me work on this basket", P/core.js ASKS_F 'access'): the leader only answers it
 * (Answered gives the basket), never "I take it" (P/fsteps.js fAskCards `a.kind !== 'access'`). By its code as a string: the code is
 * owr-s5-15's, not imported here.
 */
export const ACCESS_ASK_CODE = 'ASK_ACCESS'

/**
 * The leader's buttons on a line (P/fplus.js fCallCards: On my way while not seen, Solved; P/fsteps.js fAskCards: I take it while
 * open — never on the access ask —, Answered): none on a line with no call, a news line, or a call no longer open.
 */
export function forYouActsOf(item: Pick<ForYouItem, 'kind' | 'call'>): readonly ForYouAct[] {
  const call = item.call
  if (!call) return []
  if (item.kind === 'PROBLEM') return leaderButtons(call).map((step) => (step === 'ON_THE_WAY' ? ON_MY_WAY : SOLVED))
  if (item.kind === 'ASK') {
    const state = askStateKey(call)
    if (call.typeCode === ACCESS_ASK_CODE) return state === 'ask.state.asked' || state === 'ask.state.taken' ? [ANSWERED] : []
    if (state === 'ask.state.asked') return [TAKE_IT, ANSWERED]
    if (state === 'ask.state.taken') return [ANSWERED]
  }
  return []
}

/** The state chip of a waiting line: its words (floor-help2), its tone and its mark. */
export interface ForYouChip {
  readonly key: string
  readonly tone: 'warning' | 'info' | 'danger'
  readonly mark: 'hourglass' | 'comes' | 'office' | 'play'
}

/**
 * P/fplus.js probState (Told yellow ⌛ · The team leader comes blue · It is at the office now red), P/core.js ASK_STATE (Asked yellow ⌛ ·
 * Works on it blue ▷); null on a line with no call or a call no longer open.
 */
export function forYouChipOf(item: Pick<ForYouItem, 'kind' | 'call'>): ForYouChip | null {
  const call = item.call
  if (!call) return null
  if (item.kind === 'PROBLEM') {
    const state = cardStateOf(call)
    if (state === 'TOLD') return { key: 'card.state.TOLD', tone: 'warning', mark: 'hourglass' }
    if (state === 'SEEN') return { key: 'card.state.SEEN', tone: 'info', mark: 'hourglass' }
    if (state === 'COMES') return { key: 'card.state.COMES', tone: 'info', mark: 'comes' }
    if (state === 'OFFICE') return { key: 'card.state.OFFICE', tone: 'danger', mark: 'office' }
    return null
  }
  if (item.kind === 'ASK') {
    const state = askStateKey(call)
    if (state === 'ask.state.asked') return { key: state, tone: 'warning', mark: 'hourglass' }
    if (state === 'ask.state.taken') return { key: state, tone: 'info', mark: 'play' }
  }
  return null
}

/** A waiting line is drawn as the prototype's card with its buttons (only for a person who answers calls). */
export const isCallCard = (item: Pick<ForYouItem, 'kind' | 'call'>): boolean => (item.kind === 'PROBLEM' || item.kind === 'ASK') && forYouChipOf(item) !== null

/** Who asked, by the first name only (P/fsteps.js fAskCards `name.split(' ')[0]`); null: the site names nobody. */
export const askerOf = (item: Pick<ForYouItem, 'call'>): string | null => {
  const name = item.call?.by?.trim() ?? ''
  return name === '' ? null : (name.split(/\s+/)[0] ?? null)
}
