import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { ORDER_WARNING_KINDS, type OrderWarningKind } from '@nexus/factory-domain/sales/warnings/kinds'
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
  /** Whose it is, for a question about several. */
  readonly customer?: string
}

/** Those whose note says another day: asked once, for all of the press. */
export const oldNotes = (rows: readonly LeavingRow[]): LeavingRow[] => rows.filter((row) => typeof row.noteDay === 'string')

/** Why a shipment stays: warnings the person may pass (each with its own yes) or a sentence. */
export type Stopped =
  | { readonly kind: 'ask'; readonly warnings: readonly OverrideWarning[]; /** What leaving asks (sales/warnings/kinds), passed by its own list. */ readonly open: boolean }
  | { readonly kind: 'papers'; readonly words: string }
  | { readonly kind: 'said'; readonly key: string; readonly words: string | null }

const WARNING = 'warning/'
/** The kinds one of them was asked about. */
export const kindsOf = (items: readonly Pick<Waiting, 'stopped'>[]): OrderWarningKind[] => ORDER_WARNING_KINDS.filter((kind) => items.some(({ stopped }) => stopped.open && stopped.warnings.some((warning) => warning.code === kind)))

export function stoppedOf(error: unknown): Stopped {
  if (!isApiError(error)) return { kind: 'said', key: 'problem.lost', words: null }
  const paths = error.issues.map(issuePath)
  if (paths.length > 0 && paths.every((path) => path.startsWith(WARNING))) return { kind: 'ask', open: true, warnings: error.issues.map((issue) => ({ code: issuePath(issue).slice(WARNING.length), words: issue.message ?? '' })) }
  const warnings = overrideWarningsOf(error)
  if (warnings) return { kind: 'ask', open: false, warnings }
  if (paths.some((path) => path.startsWith('check/PPE_PAPERS'))) return { kind: 'papers', words: error.message }
  if (paths.some((path) => path.split(/[./]/).includes('version'))) return { kind: 'said', key: 'problem.moved', words: null }
  if (error.kind === 'forbidden') return { kind: 'said', key: 'problem.forbidden', words: null }
  const stop = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? ''
  if ((BACK_STOPS as readonly string[]).includes(stop)) return { kind: 'said', key: `back.stop.${stop}`, words: null }
  if (error.kind === 'conflict' || error.kind === 'invalid') return { kind: 'said', key: 'problem.said', words: error.message || null }
  return { kind: 'said', key: 'problem.lost', words: null }
}

/** What goes with the press the second time: what leaving asks is passed by its own list, every other stop by the override kit. */
export const passedWith = (stopped: Extract<Stopped, { kind: 'ask' }>, override: OverrideInput, before: Passed = {}): Passed => (stopped.open ? { ...before, overrides: [...new Set([...(before.overrides ?? []), ...kindsOf([{ stopped }])])] } : { ...before, override })
export interface Passed {
  readonly overrides?: readonly OrderWarningKind[]
  readonly override?: OverrideInput
}

/** One that waits for an answer, with what was passed for it before. */
export interface Waiting {
  readonly row: LeavingRow
  readonly stopped: Extract<Stopped, { kind: 'ask' }>
  readonly passed: Passed
}
/** The stop of goods the customer fetches: who took them, with which plate, and the note they signed (apps/factory-api shipping/collection). */
export const WHO_TOOK = 'COLLECTION_INCOMPLETE'
/** OPEN: a payment, or something about the price, is still open. WHO_TOOK: the customer fetches them, and nobody wrote who took them. OTHER: each stop with its own yes. */
export type Question = 'OPEN' | 'WHO_TOOK' | 'OTHER'
const ORDER: readonly Question[] = ['OPEN', 'WHO_TOOK', 'OTHER']
const questionOf = ({ stopped }: Waiting): Question => (stopped.open ? 'OPEN' : stopped.warnings.every((warning) => warning.code === WHO_TOOK) ? 'WHO_TOOK' : 'OTHER')
/** What is asked next, once for all it is about. Null: nothing waits. */
export function nextQuestion(waiting: readonly Waiting[]): { readonly question: Question; readonly items: readonly Waiting[]; readonly later: readonly Waiting[] } | null {
  const question = ORDER.find((one) => waiting.some((item) => questionOf(item) === one))
  return question ? { question, items: waiting.filter((one) => questionOf(one) === question), later: waiting.filter((one) => questionOf(one) !== question) } : null
}
/** The warnings of one question: of several shipments each says which. */
export const warningsOf = (items: readonly Waiting[]): OverrideWarning[] => items.flatMap(({ row, stopped }) => stopped.warnings.map((warning) => (items.length > 1 ? { ...warning, words: `${row.number}: ${warning.words}` } : warning)))
/** The one answer, for one of them: only what stopped it. */
export function answerFor(item: Waiting, override: OverrideInput): Passed {
  const own = new Set(item.stopped.warnings.map((warning) => warning.code))
  const ticked = override.ticked?.filter((code) => own.has(code))
  return passedWith(item.stopped, { reason: override.reason, codes: override.codes.filter((code) => own.has(code)), ...(ticked && ticked.length > 0 ? { ticked } : {}) }, item.passed)
}
/** Whose they are: each customer once, with their shipments. */
export function byCustomer(rows: readonly LeavingRow[]): { readonly customer: string; readonly rows: readonly LeavingRow[] }[] {
  const found = new Map<string, LeavingRow[]>()
  for (const row of rows) found.set(row.customer ?? '', [...(found.get(row.customer ?? '') ?? []), row])
  return [...found].map(([customer, theirs]) => ({ customer, rows: theirs }))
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
