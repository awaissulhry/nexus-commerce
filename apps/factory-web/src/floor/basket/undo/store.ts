import type { Department } from '../../../lib/department/model'
import type { QueueItem } from '../../queue/model'
import { UNDO_WINDOW_MS } from '../../tasks/scans/model'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { BasketPicture } from '../api'

/**
 * owb-fl6 (design § 5zg "3. Undo — ONE bar at the foot of every floor page"; P/fsteps.js fundoBar, undoLast) — the last change THIS
 * person made, kept on the device for the bar: a move (one basket or many: their groups) or a give. The floor app reads it into every
 * frame and runs the Undo; the server keeps the rule (the own move while nobody moved it since). A screen that shows baskets reads
 * again when `changes` moves (an Undo went through). Nothing here is sent or stored: it lives in this tab, for this person.
 * owr-s5-2 step 2 (design § 5zg: the bar always has Undo; P/fsteps.js undoLast `l.give`): a give nobody held before is taken back by
 * this phone (the server's take-back) inside the Undo time; when that time is over the bar keeps what was done, with no Undo
 * (`expired`, a few seconds before the server's own end, so the button never stands where the server would say "too late").
 * owr-s5-10 step 2 (design core.js:575 done() → remember(b); fsteps.js:113 fundoBar; walk 14 "press Undo: it is back"): a worker's
 * Done too — the basket from its step to the next, taken back by the server's own undo of a report, inside the same Undo time.
 */

/**
 * owr-s5-2: how long a give nobody held keeps its Undo on the bar: the floor's one Undo time (the floor's copy of the server's
 * UNDO_WINDOW_MS, factory-domain production/scans/rules), less 5 s for the way there. owr-s5-10: a Done's Undo too (the server
 * takes a report back only inside that same time).
 */
export const GIVE_UNDO_MS = UNDO_WINDOW_MS - 5_000

/** owb-fl-lm6 row 24 (P/fsteps.js fundoBar `basketPic(b, 40)`): ONE basket's picture at the start of the bar; `at`: when its read came. */
export interface UndoPicture {
  readonly id: string
  readonly label: string | null
  readonly picture: BasketPicture | null
  readonly at: number
}

export type UndoEntry =
  | {
      readonly kind: 'move'
      readonly groupIds: readonly string[]
      /**
       * owb-fl-f1c: the moves kept on the phone (no network; their client ids). A kept move has no group until the sync records it:
       * the Undo reads its group from the queue then (`QueueItem.result.id`).
       */
      readonly kept?: readonly string[]
      /** One basket: its code; many: null (the bar says how many). */
      readonly code: string | null
      readonly count: number
      readonly from: Department | null
      /** Where it went; null with `toReady`: Ready to ship. */
      readonly to: Department | null
      readonly toReady: boolean
      /** One basket's picture (many: none). */
      readonly pic?: UndoPicture | null
    }
  | {
      readonly kind: 'give'
      readonly code: string
      readonly from: string | null
      readonly to: string
      readonly assignment: { readonly id: string; readonly version: number }
      /** Who held it before (the give goes back to them); null: nobody — owr-s5-2: this phone takes its give back (take-back). */
      readonly backTo: string | null
      readonly pic?: UndoPicture | null
      /** owr-s5-2: a give nobody held, whose Undo time is over (the bar says what was done, without Undo). */
      readonly expired?: boolean
    }
  | {
      /** owr-s5-10 step 2: a Done (Passed, Packed) of this person: the basket from the step it was at to the next one. */
      readonly kind: 'done'
      /** The report the office wrote (online); null: the Done waits on the phone (`kept`), or wrote a move (`groupId`). */
      readonly scanId: string | null
      /** The Done kept on the phone (no network): its client id; the sync's answer names its report (or a second Done's move). */
      readonly kept?: string
      /** owr-s5-11: a second Done answered online: the group of the forward move it wrote (no report); taken back as that move. */
      readonly groupId?: string
      readonly code: string
      readonly from: Department | null
      /** Where it went; null with `toReady`: Ready to ship. */
      readonly to: Department | null
      readonly toReady: boolean
      readonly pic?: UndoPicture | null
      /** Its Undo time is over (the bar says what was done, without Undo). */
      readonly expired?: boolean
    }

/** owr-s5-10: the Done entry. */
export type DoneEntry = Extract<UndoEntry, { readonly kind: 'done' }>

export interface UndoState {
  /** owr-s5-17: `at` — when it was put (ms): the bar's short floating line stands a moment after it (frame/view/FloatLine). */
  readonly entry: (UndoEntry & { readonly id: number; readonly personId: string; readonly at?: number }) | null
  readonly busy: boolean
  /**
   * What the last Undo said: somebody moved it after you, or it failed; owb-fl-f1c: `kept` the Undo is saved on this phone (it goes
   * when the network is back); `waiting` the move itself still waits on this phone (Undo works once it has gone). owr-s5-2: `late`
   * the Undo time of a give is over; `notYours` only the phone that gave it takes it back. owr-s5-10: `doneLate` the Undo time of a
   * Done is over. null: nothing to say.
   */
  readonly said: UndoSaid | null
  /** Moves each time an Undo went through (screens read again). */
  readonly changes: number
}

export type UndoSaid = 'moved' | 'failed' | 'kept' | 'waiting' | 'late' | 'notYours' | 'doneLate'
export type UndoResult = 'undone' | UndoSaid

const EMPTY: UndoState = Object.freeze({ entry: null, busy: false, said: null, changes: 0 })

/** What leaves nothing to undo: the bar goes and says it (owr-s5-2: a give too late, or not this phone's; owr-s5-10: a Done too late). */
const GONE: readonly UndoResult[] = ['moved', 'kept', 'late', 'notYours', 'doneLate']

export class UndoStore {
  private state: UndoState = EMPTY
  private next = 1
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getSnapshot = (): UndoState => this.state

  private set(state: UndoState): void {
    this.state = state
    for (const listener of this.listeners) listener()
  }

  /**
   * A new change of this person: the bar shows it (the one before is gone). owr-s5-2: a give nobody held keeps its Undo for
   * GIVE_UNDO_MS, then the bar keeps it without Undo (only while it is still the one shown). owr-s5-10: a Done the same.
   */
  readonly put = (personId: string, entry: UndoEntry): void => {
    const id = this.next++
    this.set({ ...this.state, entry: { ...entry, id, personId, at: Date.now() }, busy: false, said: null })
    if ((entry.kind === 'give' && entry.backTo === null) || entry.kind === 'done') setTimeout(() => this.expire(id), GIVE_UNDO_MS)
  }

  /** owr-s5-2: the Undo time of the give (owr-s5-10: or the Done) shown is over (another entry since: nothing). */
  private readonly expire = (id: number): void => {
    const shown = this.state.entry
    if (shown && shown.id === id && (shown.kind === 'give' || shown.kind === 'done')) this.set({ ...this.state, entry: { ...shown, expired: true } })
  }

  /** The cross: the bar goes; the change stays. */
  readonly close = (): void => this.set({ ...this.state, entry: null, said: null, busy: false })

  readonly start = (): void => this.set({ ...this.state, busy: true, said: null })

  /**
   * The Undo's answer: went through (the bar goes, screens read again), somebody moved it after you, it failed; owb-fl-f1c: kept on the
   * phone (the bar goes: nothing changed yet to read again), or the move still waits on the phone (the bar stays for a later Undo).
   */
  readonly finish = (result: UndoResult): void =>
    this.set(result === 'undone' ? { entry: null, busy: false, said: null, changes: this.state.changes + 1 } : { ...this.state, entry: GONE.includes(result) ? null : this.state.entry, busy: false, said: result })

  /** Another person on the device: nothing of the one before. */
  readonly forget = (personId: string | null): void => {
    if (this.state.entry && this.state.entry.personId !== personId) this.set({ ...this.state, entry: null, said: null, busy: false })
  }
}

export const undoStore = new UndoStore()

/**
 * owb-fl-f1c — the groups an Undo of a move takes back: the ones the office named at once, and the kept moves the sync has recorded
 * since (the queue keeps the office's answer, `result.id` = the group, two days). `waiting`: kept moves not sent yet (no group to
 * name: Undo works once they have gone). A kept move the office refused moved nothing: there is nothing to take back.
 */
export function undoGroupsOf(entry: Extract<UndoEntry, { readonly kind: 'move' }>, items: readonly Pick<QueueItem, 'clientEventId' | 'state' | 'result'>[]): { readonly groupIds: readonly string[]; readonly waiting: number } {
  const groupIds = [...entry.groupIds]
  let waiting = 0
  for (const id of entry.kept ?? []) {
    const item = items.find((one) => one.clientEventId === id)
    if (item?.state === 'waiting') waiting++
    else if (item?.state === 'recorded' && item.result) groupIds.push(item.result.id)
  }
  return { groupIds, waiting }
}

/**
 * owr-s5-2 step 2 — what the bar says when this phone's take-back of a give did not go (the server's refusals, ./take-back.ts):
 * the Undo time is over (`late`), the give is another phone's (`notYours`), somebody changed it after you (`moved`: the design's own
 * sentence for a give, P/fsteps.js undoLast), anything else `failed`.
 */
export function takeBackSaid(problem: TaskProblem): UndoSaid {
  if (problem.kind === 'refused') return problem.code === 'TOO_LATE' ? 'late' : problem.code === 'NOT_YOURS' ? 'notYours' : problem.code === 'CHANGED' ? 'moved' : 'failed'
  return problem.kind === 'conflict' || problem.kind === 'notFound' ? 'moved' : 'failed'
}

/** owr-s5-10: what an Undo of a Done takes back — its report, a second Done's move (a kept Done the sync recorded), or nothing yet. */
export type DoneTarget = { readonly kind: 'scan'; readonly scanId: string } | { readonly kind: 'move'; readonly groupId: string } | { readonly kind: 'waiting' } | { readonly kind: 'none' }

/**
 * owr-s5-10 step 2 (as undoGroupsOf for a move) — the report the office wrote at once; a Done kept on the phone: the sync's answer
 * (`QueueItem.result`: the report, or a second Done's forward move). `waiting`: not sent yet (Undo works once it has gone); a kept
 * Done the office refused wrote nothing: there is nothing to take back (`none`). owr-s5-11: a second Done answered online: the move
 * group the office named at once.
 */
export function doneTargetOf(entry: Pick<DoneEntry, 'scanId' | 'kept' | 'groupId'>, items: readonly Pick<QueueItem, 'clientEventId' | 'state' | 'result'>[]): DoneTarget {
  if (entry.scanId) return { kind: 'scan', scanId: entry.scanId }
  if (entry.groupId) return { kind: 'move', groupId: entry.groupId }
  const item = entry.kept ? items.find((one) => one.clientEventId === entry.kept) : undefined
  if (item?.state === 'waiting') return { kind: 'waiting' }
  if (item?.state === 'recorded' && item.result?.type === 'OperationScan') return { kind: 'scan', scanId: item.result.id }
  if (item?.state === 'recorded' && item.result?.type === 'BasketMove') return { kind: 'move', groupId: item.result.id }
  return { kind: 'none' }
}

/**
 * owr-s5-10 step 2 — what the bar says when the server did not take the Done back (the scans' undo refusals, factory-domain
 * production/scans/rules undoRefusal): its Undo time is over (`doneLate`); the next step took the basket already, or it was taken back
 * or corrected meanwhile, or a later report on this phone came after it (`moved`: the design's own sentence, P/app.js undoLast);
 * anything else `failed`.
 */
const DONE_MOVED: readonly string[] = ['NEXT_REPORTED', 'VOIDED_ALREADY', 'NOT_LAST']
export function doneUndoSaid(problem: TaskProblem): UndoSaid {
  if (problem.kind === 'refused') return problem.code === 'UNDO_TOO_LATE' ? 'doneLate' : DONE_MOVED.includes(problem.code) ? 'moved' : 'failed'
  return problem.kind === 'conflict' || problem.kind === 'notFound' ? 'moved' : 'failed'
}
