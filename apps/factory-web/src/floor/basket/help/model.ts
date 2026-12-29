import type { HeardWords } from '../../calls/heard'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { TickState } from '../../tasks/shared/view/TaskParts'
import type { AnswerStep, CallFlag, CallTypeRow, DepartmentPicked, Raised } from './api'

/**
 * owb-fl8 — the rules of a basket's problems and asks on a phone, without React or the network, so the tests hold them
 * (design § 4.4, § 5zf B–D; P/core.js PROBLEMS, ASKS_F, ASK_TO; P/fplus.js probCard, fCallCards; P/reprint.js; settles 1–5).
 *
 *   tiles        the site's ACTIVE types of the settle-5 codes, in the design's order; a code the site lacks is not shown; none at
 *                all → a sentence, never an empty box
 *   asks         who answers is fixed by the code (askTo), no pick: one tap fewer; the tile shows the "to" chip
 *   department   never asked before a call: it goes out at once and the basket says where it is. Only a call the site could hang on no
 *                station at all did not go; then the window offers the pick (a department with a station of its own may take it)
 *   one tap      online: the office answers at once; a second worker's tap of the same type at the same station answers "Already
 *                told for B-0431: the team leader comes." (today's one open call per station and type); offline: saved here
 *   the card     Told → The team leader comes → Solved, with the minutes; no answer in its time → "It is at the office now";
 *                "Page lost or damaged" says the same (owb-fl-lm6: "Told", as the prototype); the office's print solves it
 *   media        a photo, a voice note and the place need the network ("Needs the network")
 */

export const PROBLEM_CODES = ['MATERIAL', 'DAMAGED', 'UNCLEAR', 'MACHINE', 'PAPER'] as const
export type ProblemCode = (typeof PROBLEM_CODES)[number]

/** The Ask window's five needs, in the design's order (P/core.js ASKS_F without the hidden one): the window's tiles. */
export const WINDOW_ASK_CODES = ['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'] as const

/**
 * owr-s5-15 (P/core.js:388 ASKS_F `access`, hide:true; P/floor.js:53): the locked basket's ONE-TAP ask "Let me work on this basket"
 * (factory-domain signals ACCESS_ASK_CODE). An ask the team leader answers (its card and For you name it), never a tile of the Ask
 * window (WINDOW_ASK_CODES); Answered only, no "I take it" (askTakesIt): the answer gives the basket to the one who asked.
 */
export const ACCESS_ASK = 'ASK_ACCESS' as const

/** Every ask a basket's card or For you names: the window's five and the locked basket's one-tap ask. */
export const ASK_CODES = [...WINDOW_ASK_CODES, ACCESS_ASK] as const
export type AskCode = (typeof ASK_CODES)[number]

/** "Something else (voice)": the ask that records a voice note before it goes. */
export const VOICE_ASK: AskCode = 'ASK_OTHER'

export const isProblemCode = (code: string): code is ProblemCode => (PROBLEM_CODES as readonly string[]).includes(code)
export const isAskCode = (code: string): code is AskCode => (ASK_CODES as readonly string[]).includes(code)
/** owr-s5-15: the locked basket's one-tap ask. */
export const isAccessAsk = (code: string): boolean => code === ACCESS_ASK
/** owr-s5-15 (P/fsteps.js:138 fAskCards: `a.kind !== 'access'`): "I take it" stands on every ask that waits but the locked basket's. */
export const askTakesIt = (code: string): boolean => !isAccessAsk(code)

export type AskTo = 'DESIGNER' | 'TEAM_LEADER'

/** owb-fl-lm12 G1 (P/core.js `ASK_TO` tones): the colour of whom an ask goes to — the designer violet (the prototype's indigo is not in
 *  the DS set), the team leader purple; the Ask window's whom tiles carry it as their tone class (its solid step: lib/dept-solid). */
export const ASK_TO_TONE: Readonly<Record<AskTo, 'violet' | 'purple'>> = { DESIGNER: 'violet', TEAM_LEADER: 'purple' }

/**
 * Who answers an ask. owr-s5-15 (lead 14's yes, W-19 (2); P help window: the five needs under BOTH Designer and Team leader): the person
 * the worker PICKED (`chosen`, the call's `to` / the window's whom) wins; none → by its code (settle 5): logo, patch and an unclear
 * design → the designer; the rest → the team leader. The locked basket's one-tap ask: always the team leader (factory-domain signals
 * askTo says the same).
 */
export function askTo(code: AskCode, chosen?: AskTo | null): AskTo {
  if (code === ACCESS_ASK) return 'TEAM_LEADER'
  if (chosen) return chosen
  switch (code) {
    case 'ASK_LOGO':
    case 'ASK_PATCH':
    case 'ASK_UNCLEAR':
      return 'DESIGNER'
    case 'ASK_TO_PATCH':
    case 'ASK_OTHER':
      return 'TEAM_LEADER'
  }
}

export interface HelpTile<C extends string> {
  readonly code: C
  readonly typeId: string
}

/**
 * owr-s5-15 (lead 14's yes, W-19 (2); P help window): the Ask window's tiles under the person picked — ALL its needs (never only the
 * ones that person answers by the code), each going to that person (the send names them: HelpWindow.tsx raisePayload).
 */
export function askTilesFor<C extends string>(tiles: readonly HelpTile<C>[], whom: AskTo): (HelpTile<C> & { readonly to: AskTo })[] {
  return tiles.filter((tile) => isAskCode(tile.code)).map((tile) => ({ ...tile, to: whom }))
}

/** The tiles of one group: the site's active types of these codes, in the codes' order (never a code the site lacks). */
export function tilesOf<C extends string>(types: readonly CallTypeRow[], codes: readonly C[]): HelpTile<C>[] {
  return codes.flatMap((code) => {
    const type = types.find((row) => row.code === code && row.active !== false)
    return type ? [{ code, typeId: type.id }] : []
  })
}

// ---- the department pick (settle 2-3) ---------------------------------------------------------------------------------------

export type PickOutcome = { readonly kind: 'taken' } | { readonly kind: 'choose'; readonly stations: readonly { readonly id: string; readonly name: string }[] } | { readonly kind: 'none' }

/** What the pick answered: one station → taken; several → the phone lists their names once; none → words. */
export function pickOutcome(answer: DepartmentPicked): PickOutcome {
  if (answer.station) return { kind: 'taken' }
  if (answer.choose.length > 0) return { kind: 'choose', stations: answer.choose }
  return { kind: 'none' }
}

// ---- one tap tells it --------------------------------------------------------------------------------------------------------

export type RaiseOutcome =
  /** Told: the office has it. */
  | { readonly kind: 'told'; readonly callId: string; /** Who has it on a screen now; none: not known. */ readonly heard?: HeardWords | null }
  /**
   * The basket's call of the type is open already: "Already told for {code}". owr-s5-2 step 5a (D5; BASE owr-b-8): one open call per
   * station + type + BASKET, so another basket's problem is its own call (two red cards, P/fplus.js) and this answer names the basket.
   */
  | { readonly kind: 'already'; readonly callId: string; readonly basketCode: string }
  /** The site has no station the call can hang on: it did not go; a department with one of its own may take it. */
  | { readonly kind: 'department' }
  /** Saved on this phone; it goes when the network is back. */
  | { readonly kind: 'saved'; readonly clientEventId: string }
  /** A refusal or a failure, in the screen's words. */
  | { readonly kind: 'problem'; readonly problem: TaskProblem }

/** The online answer, or the item kept on the phone, as the window says it. */
export function raiseOutcome(result: { readonly kept: { readonly clientEventId: string } | null; readonly answer: { readonly ok: true; readonly value: Raised } | { readonly ok: false; readonly problem: TaskProblem } | null }): RaiseOutcome {
  if (result.kept) return { kind: 'saved', clientEventId: result.kept.clientEventId }
  const answer = result.answer
  if (!answer) return { kind: 'problem', problem: { kind: 'unavailable' } }
  if (!answer.ok) return answer.problem.kind === 'refused' && answer.problem.code === 'NO_STATION' ? { kind: 'department' } : { kind: 'problem', problem: answer.problem }
  const { call, existing } = answer.value
  // owr-s5-2 step 5a: an open call answered (a second tap) is per basket now — the same basket's ("Already told for B-…"); an older
  // server's per-station answer may still name another basket: its code then.
  return existing && call.bundle ? { kind: 'already', callId: call.id, basketCode: call.bundle.code } : { kind: 'told', callId: call.id, ...(call.heard ? { heard: call.heard } : {}) }
}

// ---- the red card (problem) and the ask card ------------------------------------------------------------------------------------

export type CardState = 'TOLD' | 'SEEN' | 'COMES' | 'OFFICE' | 'SOLVED'

/**
 * Told → Seen → The team leader comes → Solved (seen is not yet coming: On my way still stands); a told call past its type's minutes (the server's `escalated`) is "at the office now".
 * Someone on the way wins over the office (the design's probState). A cancelled call shows no card.
 */
export function cardStateOf(flag: Pick<CallFlag, 'state' | 'escalated'> | null | undefined): CardState | null {
  if (!flag) return null
  switch (flag.state) {
    case 'SENT':
      return flag.escalated ? 'OFFICE' : 'TOLD'
    case 'SEEN':
      return flag.escalated ? 'OFFICE' : 'SEEN'
    case 'ON_THE_WAY':
      return 'COMES'
    case 'SOLVED':
      return 'SOLVED'
    default:
      return null
  }
}

/** The card's words for its state (`floor-help2` keys). owb-fl-lm6 row 32 (P/fplus.js probState): the same words for every kind — a
 *  lost or damaged page says "Told" too. */
export const cardWordsKey = (state: CardState): string => `card.state.${state}`

/** The card's tone: told amber, coming blue, at the office red, solved green (never colour alone: an icon and words with it). */
export const CARD_TONE: Readonly<Record<CardState, 'warning' | 'info' | 'danger' | 'success'>> = { TOLD: 'warning', SEEN: 'info', COMES: 'info', OFFICE: 'danger', SOLVED: 'success' }

/** The ask card's words: asked → works on it → (owr-s5-f2, P fplus.js:50) with the customer → answered. */
export function askStateKey(flag: Pick<CallFlag, 'state' | 'withCustomer'>): 'ask.state.asked' | 'ask.state.taken' | 'ask.state.customer' | 'ask.state.answered' | null {
  // owr-s5-f2 (FLOOR finish audit row 3): an OPEN ask the office passed to the customer reads "With the customer" (violet, send icon).
  if (flag.withCustomer === true && (flag.state === 'SENT' || flag.state === 'SEEN' || flag.state === 'ON_THE_WAY')) return 'ask.state.customer'
  switch (flag.state) {
    case 'SENT':
    case 'SEEN':
      return 'ask.state.asked'
    case 'ON_THE_WAY':
      return 'ask.state.taken'
    case 'SOLVED':
      return 'ask.state.answered'
    default:
      return null
  }
}

// ---- the answer saved on this phone (fix round 21 Dec, FR-5: R3 #3 FLR-04 and F3) ------------------------------------------------

/**
 * An answer to a call (On my way, Solved, I take it, Answered) as its card holds it from the tap on: saved on this phone, sent, recorded
 * by the office. `recordedOn`: the read on screen when the office recorded it (null: not recorded yet) — `{ read }`, so a null read is
 * held too. `R` is whatever the card's list was read as (the basket read, the team read): a NEW read is a new value.
 */
export interface PendingAnswer<R> {
  readonly step: AnswerStep
  readonly callId: string
  readonly clientEventId: string
  readonly ticks: TickState
  readonly recordedOn: { readonly read: R } | null
}

/**
 * Where the answer saved on this phone stands, after the queue's word for it (`ticks`) and the read on screen (`read`). Pure.
 *   not recorded yet   kept; its ticks follow the queue (the card's buttons stay held)
 *   refused            kept with the refusal's ticks (the card says it)
 *   recorded           kept while the read on screen is the one held when the office recorded it — that read was taken BEFORE the answer
 *                      and still draws the old card ("Told", On my way and Solved live, no ticks: FLR-04's flicker, ~0.4 s); gone once a
 *                      NEWER read has arrived (it draws the answer: "Solved")
 * `reRead`: true once when the answer is refused, and once when it is recorded (a refusal that passed later too): the list is read again.
 * The same `pending` comes back when nothing changed (a React state may keep it).
 */
export function pendingAfter<R>(pending: PendingAnswer<R>, ticks: TickState, read: R): { readonly pending: PendingAnswer<R> | null; readonly reRead: boolean } {
  if (ticks !== 'recorded') {
    const reRead = ticks === 'refused' && pending.ticks !== 'refused' && pending.ticks !== 'recorded'
    return { pending: pending.ticks === ticks && pending.recordedOn === null ? pending : { ...pending, ticks, recordedOn: null }, reRead }
  }
  if (!pending.recordedOn) return { pending: { ...pending, ticks, recordedOn: { read } }, reRead: true }
  return { pending: Object.is(pending.recordedOn.read, read) ? pending : null, reRead: false }
}

/** The leader's buttons on a call that waits for them: On my way while nobody comes, Solved while it is open. */
export function leaderButtons(flag: Pick<CallFlag, 'state' | 'escalated'>): readonly ('ON_THE_WAY' | 'SOLVED')[] {
  const state = cardStateOf(flag)
  if (state === 'TOLD' || state === 'SEEN' || state === 'OFFICE') return ['ON_THE_WAY', 'SOLVED']
  if (state === 'COMES') return ['SOLVED']
  return []
}

/** The worker's own Solved stands on an open call (the design's card), never on a solved one. */
export const workerCanSolve = (flag: Pick<CallFlag, 'state' | 'escalated'>): boolean => {
  const state = cardStateOf(flag)
  return state !== null && state !== 'SOLVED'
}

/** "By mistake" in one press: only the device that sent it, and only while nobody has seen it (later the page Help asks first). */
export const canTakeBack = (flag: Pick<CallFlag, 'state' | 'mine'>): boolean => flag.mine === true && flag.state === 'SENT'

/** Who answers calls on the floor: the team leader (and a technician or inspector at their site), by today's right. */
export const ANSWER_RIGHT = 'production.calls.answer'
export const answersCalls = (permissions: readonly string[]): boolean => permissions.includes(ANSWER_RIGHT)

/** The place on the picture is offered only where the read carries it (fl0 kept HelpCall.spot). */
export const spotShown = (flag: CallFlag | null | undefined): boolean => Boolean(flag) && Object.prototype.hasOwnProperty.call(flag, 'spot') && flag!.spot !== undefined

export const SPOTS = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const

/** A spot's place on the picture, in percent of its width and height (three by three, the middle of each cell). */
export function spotPlace(spot: number): { readonly left: number; readonly top: number } {
  const column = spot % 3
  const row = Math.floor(spot / 3)
  return { left: column * 33.33 + 16.67, top: row * 33.33 + 16.67 }
}

// ---- the network ------------------------------------------------------------------------------------------------------------

/** A photo, a voice note or the place goes up only online; the words are "Needs the network". */
export const mediaHeld = (online: boolean): 'offline' | null => (online ? null : 'offline')

/** A voice note's length in whole seconds for the server (at least 1, at most 120: server B's limit). */
export const voiceSeconds = (seconds: number | null | undefined, fallback: number): number => {
  const value = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : fallback
  return Math.min(120, Math.max(1, Math.round(value)))
}

/** The file's name as the office sees it: the basket, what it is, the time it was taken (never a person). */
export function mediaName(basketCode: string, kind: 'photo' | 'voice', at: Date, type: string): string {
  const stamp = at.toISOString().slice(0, 19).replace(/[-:T]/g, '')
  const ext = kind === 'photo' ? (type.includes('png') ? 'png' : 'jpg') : type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
  return `${basketCode}-${kind}-${stamp}.${ext}`
}
