import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import type { OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
import { DELIVERY_UNDO, SHIP_UNDO, SHIP_UNDO_STOPS, type ShipUndoStopCode } from '@nexus/factory-domain/shipping/undo'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { overrideWarningsOf, type OverrideWarning } from '../../../lib/window-shell/override'

/** "It left" and its way back, the rules: what stops it, what is asked, and what is said. Pure. */

export const LEAVING_NS = 'leaving'

/** A packed shipment that leaves, or one that left. */
export interface LeavingRow {
  readonly id: string
  readonly number: string
  readonly version: number
  /** Its invoice travels with it and stands: once it left it is not taken back, and that is said before the press. */
  readonly noWayBack?: boolean
  /** The day its delivery note says, when that is not today: a new one is offered before it leaves. */
  readonly noteDay?: string | null
  /** It is marked as arrived; `fetched`: the customer fetched it, so it left and arrived with one press. */
  readonly arrived?: boolean
  readonly fetched?: boolean
}

/** Those whose note says another day: asked once, for all of the press. */
export const oldNotes = (rows: readonly LeavingRow[]): LeavingRow[] => rows.filter((row) => typeof row.noteDay === 'string')

/** Why a shipment stays: warnings the person may pass (each with its own yes) or a sentence. */
export type Stopped =
  | { readonly kind: 'ask'; readonly warnings: readonly OverrideWarning[]; readonly unpaid: boolean }
  | { readonly kind: 'papers'; readonly words: string }
  | { readonly kind: 'said'; readonly key: string; readonly words: string | null }

const WARNING = 'warning/'
/** The code the window "Do it anyway…" uses for a payment that is due (it goes back to the server as an `overrides` entry). */
export const UNPAID = 'PAYMENT_DUE_AT_SHIP' satisfies OrderWarningKind

export function stoppedOf(error: unknown): Stopped {
  if (!isApiError(error)) return { kind: 'said', key: 'problem.lost', words: null }
  const paths = error.issues.map(issuePath)
  if (paths.length > 0 && paths.every((path) => path.startsWith(WARNING))) return { kind: 'ask', unpaid: true, warnings: error.issues.map((issue) => ({ code: issuePath(issue).slice(WARNING.length), words: issue.message ?? '' })) }
  const warnings = overrideWarningsOf(error)
  if (warnings) return { kind: 'ask', unpaid: false, warnings }
  if (paths.some((path) => path.startsWith('check/PPE_PAPERS'))) return { kind: 'papers', words: error.message }
  if (paths.some((path) => path.split(/[./]/).includes('version'))) return { kind: 'said', key: 'problem.moved', words: null }
  if (error.kind === 'forbidden') return { kind: 'said', key: 'problem.forbidden', words: null }
  const stop = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? ''
  if ((BACK_STOPS as readonly string[]).includes(stop)) return { kind: 'said', key: `back.stop.${stop}`, words: null }
  if (error.kind === 'conflict' || error.kind === 'invalid') return { kind: 'said', key: 'problem.said', words: error.message || null }
  return { kind: 'said', key: 'problem.lost', words: null }
}

/** What goes with the press the second time: the payment is passed by its own list, every other stop by the override kit. */
export const passedWith = (stopped: Extract<Stopped, { kind: 'ask' }>, override: OverrideInput, before: Passed = {}): Passed => (stopped.unpaid ? { ...before, overrides: [UNPAID] } : { ...before, override })
export interface Passed {
  readonly overrides?: readonly OrderWarningKind[]
  readonly override?: OverrideInput
}

/** What stops the way back, said in the person's language; a stop the page has no words for: the server's. */
export const BACK_STOPS: readonly ShipUndoStopCode[] = SHIP_UNDO_STOPS

/** An Undo right after the press, and a take-back with the person's own words. */
export const undoWith = (reason: string): OverrideInput => ({ reason: reason.trim(), codes: [SHIP_UNDO] })
/** Goods the customer fetched left and arrived with one press: both come back with one command. */
export const undoFetchedWith = (reason: string): OverrideInput => ({ reason: reason.trim(), codes: [DELIVERY_UNDO, SHIP_UNDO] })
export const undoArrivalWith = (reason: string): OverrideInput => ({ reason: reason.trim(), codes: [DELIVERY_UNDO] })
export const WHY = Object.freeze({ min: 3, max: 300 })
export const whyHeld = (why: string): boolean => why.trim().length < WHY.min

/** What the window says before the press: on which day it left (another one than today), and what the customer hears. */
export function backLines(read: { readonly leftOn?: string | null; readonly told?: boolean }): readonly { readonly key: string; readonly day: string | null }[] {
  return [
    { key: read.leftOn ? 'back.whatLater' : 'back.what', day: read.leftOn ?? null },
    { key: read.told ? 'back.told' : 'back.notTold', day: null },
  ]
}

export const numbers = (rows: readonly Pick<LeavingRow, 'number'>[]): string => rows.map((row) => row.number).join(', ')
