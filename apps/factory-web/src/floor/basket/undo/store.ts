import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import type { Department } from '../../../lib/department/model'
import { widerOverride } from '../../../lib/team-hand/requests'
import type { QueueItem } from '../../queue/model'
import { UNDO_WINDOW_MS } from '../../tasks/scans/model'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { BasketPicture } from '../api'
import type { UndoAsks } from './hand'

/**
 * owb-fl6 (design § 5zg "3. Undo — ONE bar at the foot of every floor page"; P/fsteps.js fundoBar, undoLast) — the last change THIS
 * person made, kept on the device for the bar: a move (one basket or many: their groups) or a give. The floor app reads it into every
 * frame and runs the Undo; the server keeps the rule (the own move while nobody moved it since). A screen that shows baskets reads
 * again when `changes` moves (an Undo went through). Nothing here is sent or stored: it lives in this tab, for this person.
 * A Done whose Undo time is over stays on the bar without Undo (`expired`, a few seconds before the server's own end, so the button
 * never stands where the server would say "too late").
 * owr-s5-10 step 2 (design core.js:575 done() → remember(b); fsteps.js:113 fundoBar; walk 14 "press Undo: it is back"): a worker's
 * Done too — the basket from its step to the next, taken back by the server's own undo of a report, inside the same Undo time.
 * S5 N25 (owner round 2026-12-17: one Undo for each hand act of the team leader): a give is taken back at any time of the day (the
 * server's take back has no two minutes any more); a whole order given is ONE entry with ONE Undo; a Done for and a Start for a person
 * have the two minutes of a scan; a take back's Undo gives the baskets back to the person (./hand.ts).
 */

/**
 * How long a scan keeps its Undo on the bar (a Done, owr-s5-10; a Done for and a Start for a person, S5 N25): the floor's one Undo time
 * (the floor's copy of the server's UNDO_WINDOW_MS, factory-domain production/scans/rules), less 5 s for the way there.
 */
export const SCAN_UNDO_MS = UNDO_WINDOW_MS - 5_000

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
      /** One basket: its code; a whole order: null (the bar says how many). */
      readonly code: string | null
      readonly from: string | null
      readonly to: string
      /** One basket given: the row that holds it now, and the basket. */
      readonly assignment?: { readonly id: string; readonly version: number }
      readonly bundleId?: string
      /** The give named the whole step, no basket: it is taken back whole. */
      readonly wholeStep?: boolean
      /** What the bar calls it when it is no basket: a work order's number, never cut down to a basket's name. */
      readonly called?: string
      /** S5 N25: a whole order given: its history group (ONE Undo takes every basket back) and how many baskets went. */
      readonly group?: { readonly id: string; readonly count: number; /** The baskets' names, for an Undo that leaves one. */ readonly names?: Readonly<Record<string, string>> }
      /** Baskets shared out to several people in one press: the bar says how many, no name. */
      readonly shared?: boolean
      /** A share-out kept on this phone (its client id): the sync names its group. `mayBeThere`: the office was asked before it was kept. */
      readonly kept?: { readonly clientEventId: string; readonly mayBeThere: boolean }
      /** Who held it before, as the give answered (it goes back to them); null: nobody — it is taken back to nobody. */
      readonly backTo: string | null
      /** The "Do it anyway" the give was passed with: its Undo touches the same basket and person. */
      readonly passed?: OverrideInput
      readonly pic?: UndoPicture | null
    }
  | {
      /** S5 N25: Take back (one basket, or all a person was given): the Undo gives them back to that person. */
      readonly kind: 'takeBack'
      readonly code: string | null
      readonly count: number
      /** Whom it was taken back from: the name shown, and the worker the give names. */
      readonly from: string
      readonly workerId: string
      /** The baskets the server says it took back; `wholeSteps`: the steps of the whole-step gives among them (given again whole). */
      readonly bundleIds: readonly string[]
      readonly wholeSteps?: readonly string[]
      /** The "Do it anyway" it was passed with (another team's basket or person): the give back asks the same. */
      readonly passed?: OverrideInput
      readonly pic?: UndoPicture | null
    }
  | {
      /** S5 N25: Start for a person — their work begun by the team leader; its own undo ends it, inside the Undo time. */
      readonly kind: 'startFor'
      /** The START the office wrote; null: it waits on this phone (`kept`: its client id). */
      readonly scanId: string | null
      readonly kept?: string
      readonly code: string
      readonly to: string
      readonly pic?: UndoPicture | null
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
      /** The basket: at the cutting step it is asked what was used (../used/store.ts). */
      readonly bundleId?: string
      readonly code: string
      readonly from: Department | null
      /** Where it went; null with `toReady`: Ready to ship. */
      readonly to: Department | null
      readonly toReady: boolean
      /** A garment that came back: its last step done, the repair is done (it goes back with its repair, not with an order). */
      readonly repair?: boolean
      /** S5 N25: done FOR this person by the team leader (their name); absent: the person's own Done. */
      readonly forPerson?: string
      readonly pic?: UndoPicture | null
      /** Its Undo time is over (the bar says what was done, without Undo). */
      readonly expired?: boolean
    }

  | {
      /** Something the team leader told: "Will be late" to the office, or the handover note to the next leader. Taken back until it is answered or read. */
      readonly kind: 'told'
      readonly what: 'late' | 'handover'
      /** The warning or the note the office wrote; null: it waits on this phone (`kept`). */
      readonly toldId: string | null
      readonly kept?: { readonly clientEventId: string; readonly mayBeThere: boolean }
      readonly code: string | null
      readonly pic?: UndoPicture | null
    }

  | {
      /** A basket this person passed and released: their quick undo, until the next step is reported (the server keeps the rule). */
      readonly kind: 'release'
      readonly releaseId: string
      readonly bundleId: string
      readonly code: string
      /** The garment label is made but did not print: the bar says so (it is printed again from the labels). */
      readonly labelProblem?: boolean
      readonly pic?: UndoPicture | null
    }

/** owr-s5-10: the Done entry. */
export type DoneEntry = Extract<UndoEntry, { readonly kind: 'done' }>
/** S5 N25: the hand acts' entries. */
export type GiveEntry = Extract<UndoEntry, { readonly kind: 'give' }>
export type TakeBackEntry = Extract<UndoEntry, { readonly kind: 'takeBack' }>
export type ToldEntry = Extract<UndoEntry, { readonly kind: 'told' }>
export type ReleaseEntry = Extract<UndoEntry, { readonly kind: 'release' }>
export type StartForEntry = Extract<UndoEntry, { readonly kind: 'startFor' }>

/** The acts a scan wrote: their Undo has an end (SCAN_UNDO_MS); the others stay until something changed them. */
const timed = (entry: UndoEntry): entry is DoneEntry | StartForEntry => entry.kind === 'done' || entry.kind === 'startFor'

export interface UndoState {
  /**
   * owr-s5-17: `at` — when it was put (ms): the bar's short floating line stands a moment after it (frame/view/FloatLine).
   * S5 N25: `actKey` — the key of its one Undo: pressed again after a lost answer, it is the same Undo (./hand.ts).
   */
  readonly entry: (UndoEntry & { readonly id: number; readonly personId: string; readonly at?: number; readonly actKey?: string }) | null
  readonly busy: boolean
  /**
   * What the last Undo said: somebody moved it after you, or it failed; owb-fl-f1c: `kept` the Undo is saved on this phone (it goes
   * when the network is back); `waiting` the move itself still waits on this phone (Undo works once it has gone). owr-s5-10: `doneLate`
   * the Undo time of a Done is over; S5 N25: `lateFor` the Undo time of a Done for or a Start for is over. null: nothing to say.
   */
  readonly said: UndoSaid | UndoPart | null
  /** Moves each time an Undo went through (screens read again). */
  readonly changes: number
  /**
   * Video build PR-12: the give back of the Undo (a take back's, a give over a give's) was held by warnings the team leader may pass: their
   * codes — the bar opens "Do it anyway" (./view/UndoBar); null: no window.
   */
  readonly asks: readonly string[] | null
}

export type UndoSaid = 'answered' | 'read' | 'stays' | 'moved' | 'failed' | 'kept' | 'waiting' | 'doneLate' | 'lateFor' | 'releaseLate'
export type UndoResult = 'undone' | UndoSaid
/** The Undo of many baskets took some of them back; the others stay (their work has begun, or somebody changed them), by name where it is known. */
export interface UndoPart {
  readonly kind: 'part'
  readonly done: number
  readonly stay: number
  readonly names: readonly string[]
}

const EMPTY: UndoState = Object.freeze({ entry: null, busy: false, said: null, changes: 0, asks: null })

/** What leaves nothing to undo: the bar goes and says it (owr-s5-10: a Done too late). */
const GONE: readonly UndoResult[] = ['answered', 'read', 'stays', 'moved', 'kept', 'doneLate', 'lateFor', 'releaseLate']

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
   * A new change of this person: the bar shows it (the one before is gone). owr-s5-10: a Done (S5 N25: a Start for) keeps its Undo for
   * SCAN_UNDO_MS, then the bar keeps it without Undo (only while it is still the one shown).
   */
  readonly put = (personId: string, entry: UndoEntry): void => {
    const id = this.next++
    this.set({ ...this.state, entry: { ...entry, id, personId, at: Date.now(), actKey: newIdempotencyKey() }, busy: false, said: null, asks: null })
    if (timed(entry)) setTimeout(() => this.expire(id), SCAN_UNDO_MS)
  }

  /** The Undo time of the Done (or the Start for) shown is over (another entry since: nothing). */
  private readonly expire = (id: number): void => {
    const shown = this.state.entry
    if (shown && shown.id === id && timed(shown)) this.set({ ...this.state, entry: { ...shown, expired: true } })
  }

  /**
   * The queue answered for an act of the leader that waited on this phone (a share-out, something told): written there (`writtenId`: the bar
   * stops saying that it waits, and its Undo is the act's own), or refused (null: nothing happened, so the bar goes; the home says why).
   */
  readonly settle = (clientEventId: string, writtenId: string | null): void => {
    const shown = this.state.entry
    if ((shown?.kind !== 'give' && shown?.kind !== 'told') || shown.kept?.clientEventId !== clientEventId || this.state.busy) return
    if (writtenId === null) return this.close()
    const { kept: _kept, ...entry } = shown
    void _kept
    if (entry.kind === 'told') return this.set({ ...this.state, entry: { ...entry, toldId: writtenId }, said: null })
    if (entry.group) this.set({ ...this.state, entry: { ...entry, group: { ...entry.group, id: writtenId } }, said: null })
  }

  /** "It still waits here, Undo works when it went": it went (queue/when-gone.ts), so the bar offers its Undo and says no more. */
  readonly went = (): void => {
    if (this.state.said === 'waiting') this.set({ ...this.state, said: null })
  }

  /** The cross: the bar goes; the change stays. */
  readonly close = (): void => this.set({ ...this.state, entry: null, said: null, busy: false, asks: null })

  readonly start = (): void => this.set({ ...this.state, busy: true, said: null })

  /**
   * The Undo's answer: went through (the bar goes, screens read again), somebody moved it after you, it failed; owb-fl-f1c: kept on the
   * phone (the bar goes: nothing changed yet to read again), or the move still waits on the phone (the bar stays for a later Undo).
   */
  readonly finish = (result: UndoResult | UndoPart): void =>
    this.set(typeof result === 'object' ? { entry: null, busy: false, said: result, changes: this.state.changes + 1, asks: null } : result === 'undone' ? { entry: null, busy: false, said: null, changes: this.state.changes + 1, asks: null } : { ...this.state, entry: GONE.includes(result) ? null : this.state.entry, busy: false, said: result, asks: null })

  /**
   * PR-12 — the Undo's give back was held by warnings: the bar asks "Do it anyway" and keeps what is left of it (a take back: the gives
   * that asked; when some went, the bar counts the rest and the screens read again).
   */
  readonly ask = (asks: UndoAsks): void => {
    const entry = this.state.entry
    if (!entry) return
    const rest = entry.kind === 'takeBack' && asks.left ? leftOf(entry, asks.left) : entry
    this.set({ ...this.state, entry: rest, busy: false, said: null, asks: [...asks.codes], changes: this.state.changes + (asks.went > 0 ? 1 : 0) })
  }

  /** PR-12 — "Do it anyway" pressed: its reason and codes go with the Undo from now on (codes grow, the reason is the last one); the floor app sends it again. */
  readonly pass = (override: OverrideInput): void => {
    const entry = this.state.entry
    if (!entry || (entry.kind !== 'give' && entry.kind !== 'takeBack')) return
    this.set({ ...this.state, entry: { ...entry, passed: widerOverride(entry.passed ?? null, override.codes, override.reason) } })
  }

  /** PR-12 — Cancel of "Do it anyway": nothing more is sent; the bar stays with its Undo (what went stays done). */
  readonly leaveAsk = (): void => {
    if (!this.state.busy) this.set({ ...this.state, asks: null })
  }

  /** Another person on the device: nothing of the one before. */
  readonly forget = (personId: string | null): void => {
    if (this.state.entry && this.state.entry.personId !== personId) this.set({ ...this.state, entry: null, said: null, busy: false, asks: null })
  }
}

export const undoStore = new UndoStore()

/** PR-12: a take back's entry with only what is left to give back; counted again when some went (a whole step counts as one). */
function leftOf<Entry extends TakeBackEntry>(entry: Entry, left: NonNullable<UndoAsks['left']>): Entry {
  const count = left.bundleIds.length + left.wholeSteps.length
  const same = count === entry.bundleIds.length + (entry.wholeSteps?.length ?? 0)
  return { ...entry, bundleIds: [...left.bundleIds], wholeSteps: [...left.wholeSteps], ...(same ? {} : { code: null, count, pic: null }) }
}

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
