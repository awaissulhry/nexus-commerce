import { OWN_UNDO_MINUTES } from '@nexus/factory-domain/inventory/stock-now/acts'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { TaskProblem } from '../../tasks/shared/task-api'
import type { DoneEntry } from '../undo/store'
import { readUsed, sayUsed, unsayUsed, type UsedGone, type UsedLeft, type UsedMaterial, type UsedNumber } from './api'

/**
 * "All used?" at the foot of the floor, after a basket was cut. It never stands in the way: the basket went on before it is asked, a new
 * scan goes on beside it, and a question nobody answers is gone with the next one. It lives in this tab, for this person.
 *
 *   ask       the server says what this basket used by the plan (nothing: no question)
 *   numbers   "Other…": the pad, one number for each material
 *   said      what left the stock, with its one way back; taken back, the question comes again, for a yes to the wrong hide
 *   before    somebody answered for this basket already, on another tablet or with an answer that was lost here: that one stands
 */

/** How long what was said can be taken back here: the server's own minutes, less the way there. */
export const SAID_MS = OWN_UNDO_MINUTES * 60_000 - 5_000
/** The cutting department keeps its number for ever. */
const CUTTING = 2

export interface UsedState {
  readonly bundleId: string
  readonly code: string
  readonly personId: string
  readonly step: 'ask' | 'numbers' | 'said' | 'before'
  readonly materials: readonly UsedMaterial[]
  /** After the answer: what left the stock, and what of the question did not. */
  readonly gone: readonly UsedGone[]
  readonly left: readonly UsedLeft[]
  readonly actId: string | null
  readonly busy: boolean
  /** The answer did not reach the office, or it could not be taken back: the same press again. `changed`: the stock moved, look again. */
  readonly failed: 'say' | 'back' | 'changed' | null
}

/** Only a Done of the cutting step that the office wrote asks (kept on the phone, or a repair: nothing to ask yet). */
export const asksUsed = (entry: DoneEntry): boolean => entry.from?.no === CUTTING && entry.scanId !== null && Boolean(entry.bundleId) && !entry.repair

/** The office answered, and it is no: the same press again would say the same. Everything else may be a lost answer. */
const SAID_NO: ReadonlySet<TaskProblem['kind']> = new Set(['refused', 'conflict', 'invalid', 'notFound'])

/** The hides the question named, for a plain yes; null: nothing of it is kept hide by hide. */
const namedOf = (materials: readonly UsedMaterial[]): readonly UsedNumber[] | null => {
  const named = materials.flatMap((row) => (row.byHide && row.hideIds.length > 0 ? [{ itemId: row.itemId, itemColourId: row.itemColourId, hideIds: row.hideIds }] : []))
  return named.length > 0 ? named : null
}

const isOver = (state: UsedState): boolean => (state.step === 'said' || state.step === 'before') && !state.busy

export class UsedStore {
  private state: UsedState | null = null
  private turn = 0
  private key: string | null = null
  private goes: ReturnType<typeof setTimeout> | undefined
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  readonly getSnapshot = (): UsedState | null => this.state

  private set(state: UsedState | null): void {
    this.state = state
    for (const listener of this.listeners) listener()
  }

  /** After a Done: the question of this basket, in the place of the one before. */
  readonly ask = async (api: ApiClient, personId: string, entry: DoneEntry): Promise<void> => {
    if (!asksUsed(entry)) {
      // Another Done: what was answered before it has been read. A question that is still open stays.
      if (this.state && isOver(this.state)) this.close()
      return
    }
    const turn = ++this.turn
    this.key = null
    this.set(null)
    const answer = await readUsed(api, entry.bundleId!)
    // No network, no right, nothing to ask: no word about it, the work in the office still says what is open.
    if (turn !== this.turn || !answer.ok || answer.value.asks.length === 0) return
    this.set({ bundleId: answer.value.bundleId, code: answer.value.code, personId, step: 'ask', materials: answer.value.asks, gone: [], left: [], actId: null, busy: false, failed: null })
  }

  readonly open = (): void => (this.state ? this.set({ ...this.state, step: 'numbers', failed: null }) : undefined)
  readonly back = (): void => (this.state ? this.set({ ...this.state, step: 'ask' }) : undefined)
  readonly close = (): void => {
    this.turn += 1
    this.set(null)
  }
  /** The Done was taken back: the basket is not cut, so nothing is asked of it (what was answered stands, with its own way back). */
  readonly unasked = (): void => (this.state && this.state.step !== 'said' && !this.state.busy ? this.close() : undefined)
  /** Said, and read: it goes with the next Done, or when its way back is over. */
  private readonly leaves = (turn: number): void => {
    // The minutes of an answer that was put back are over with it.
    clearTimeout(this.goes)
    this.goes = setTimeout(() => (turn === this.turn && this.state && isOver(this.state) ? this.close() : undefined), SAID_MS)
  }
  /** Another person on the device, or nobody. */
  readonly forget = (personId: string | null): void => (this.state && this.state.personId !== personId ? this.close() : undefined)

  /**
   * Yes (`numbers` null: as it stands here), or the numbers. A yes names the hides that stood in the question: when one of them is gone the
   * office says so, and never writes another one as cut. The same key goes again after an answer that was lost.
   */
  readonly say = async (api: ApiClient, numbers: readonly UsedNumber[] | null, sure = false): Promise<void> => {
    const now = this.state
    if (!now || now.busy || now.step === 'said' || now.step === 'before') return
    const { turn } = this
    this.set({ ...now, busy: true, failed: null })
    const answer = await sayUsed(api, now.bundleId, numbers ?? namedOf(now.materials), sure, (this.key ??= newIdempotencyKey()))
    if (turn !== this.turn) return
    if (!answer.ok) {
      if (!SAID_NO.has(answer.problem.kind)) return this.set({ ...now, busy: false, failed: 'say' })
      // The office said no: what stands here is old. The question is read again.
      this.key = null
      const fresh = await readUsed(api, now.bundleId)
      if (turn !== this.turn) return
      if (fresh.ok && fresh.value.asks.length === 0) return fresh.value.answered ? this.answered(now, turn) : this.close()
      return this.set({ ...now, step: 'ask', materials: fresh.ok ? fresh.value.asks : now.materials, busy: false, failed: 'changed' })
    }
    this.key = null
    const { actId, given } = answer.value
    const asked = (row: UsedLeft) => now.materials.some((one) => one.itemId === row.itemId && one.itemColourId === row.itemColourId)
    const left = answer.value.leftOut.filter(asked)
    if (answer.value.before) return this.answered(now, turn)
    // Nothing of it was used: nothing to say, nothing to take back.
    if (actId === null && left.length === 0) return this.close()
    this.set({ ...now, step: 'said', gone: given, left, actId, busy: false, failed: null })
    // Its way back lasts some minutes: then the card goes, and never offers what the server would refuse.
    this.leaves(turn)
  }

  /** The answer that came first stands. Who meant another hide hears it, for nobody else would. */
  private readonly answered = (now: UsedState, turn: number): void => {
    this.set({ ...now, step: 'before', gone: [], left: [], actId: null, busy: false, failed: null })
    this.leaves(turn)
  }

  readonly undo = async (api: ApiClient): Promise<void> => {
    const now = this.state
    if (!now || now.busy || !now.actId) return
    const { turn } = this
    this.set({ ...now, busy: true, failed: null })
    const answer = await unsayUsed(api, now.actId, (this.key ??= newIdempotencyKey()))
    if (turn !== this.turn) return
    // A lost answer: the same press again is the same act. Only a no of the office is one.
    if (!answer.ok && !SAID_NO.has(answer.problem.kind)) return this.set({ ...now, busy: false, failed: 'say' })
    this.key = null
    if (!answer.ok) return this.set({ ...now, busy: false, failed: 'back' })
    // It is back. Who took back a yes to the wrong hide says the right one now.
    const again = await readUsed(api, now.bundleId)
    if (turn !== this.turn) return
    this.set(again.ok && again.value.asks.length > 0 ? { ...now, step: 'ask', materials: again.value.asks, gone: [], left: [], actId: null, busy: false, failed: null } : null)
  }
}

export const usedStore = new UsedStore()
