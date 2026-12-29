import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { DELIVERY_UNDO, SHIP_UNDO, SHIP_UNDO_STOPS, type ShipUndoStopCode } from '@nexus/factory-domain/shipping/undo'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { doorStopsOf, type DoorItem, type DoorStop, type Passed } from './door'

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

/** Why a shipment stays: what the door asks about it (./door.ts, one window) or a sentence. */
export type Stopped =
  | { readonly kind: 'ask'; readonly stops: readonly DoorStop[] }
  | { readonly kind: 'said'; readonly key: string; readonly words: string | null; /** The same in both languages, where the server has it (a stop of Compliance). */ readonly own?: InBoth | undefined }
  /** Somebody said no to the yes over the credit limit: who, and why for who may read it. "Ask again" is a press of its own (./ask-again.tsx). */
  | { readonly kind: 'no'; readonly no: InBoth }
type InBoth = { readonly en: string; readonly it: string }

/** Who said no and why, when that is what a refusal says. */
export const saidNoOf = (error: unknown): InBoth | null => (isApiError(error) ? (error.issues.find((issue) => issuePath(issue) === 'credit/NO')?.words ?? null) : null)
/** A sentence the server has in both languages, in the reader's own. */
export const inOwn = (words: InBoth, locale: string): string => (locale === 'it' ? words.it : words.en)

/** Why it stays, as one sentence. */
export function stoppedWords(stopped: Stopped, t: (key: string) => string, locale: string): string {
  if (stopped.kind === 'no') return inOwn(stopped.no, locale)
  return stopped.kind === 'said' ? (stopped.own ? inOwn(stopped.own, locale) : (stopped.words ?? t(stopped.key))) : stopped.stops.map((stop) => stop.words).join(' ')
}

export function stoppedOf(error: unknown): Stopped {
  if (!isApiError(error)) return { kind: 'said', key: 'problem.lost', words: null }
  const paths = error.issues.map(issuePath)
  const stops = doorStopsOf(error)
  if (stops) return { kind: 'ask', stops }
  if (paths.some((path) => path.split(/[./]/).includes('version'))) return { kind: 'said', key: 'problem.moved', words: null }
  if (error.kind === 'forbidden') return { kind: 'said', key: 'problem.forbidden', words: null }
  const no = saidNoOf(error)
  if (no) return { kind: 'no', no }
  if (paths.includes('credit/NOBODY')) return { kind: 'said', key: 'problem.creditNobody', words: null }
  if (paths.includes('credit/ASKED')) return { kind: 'said', key: 'problem.creditAsked', words: null }
  if (paths.includes('credit')) return { kind: 'said', key: 'problem.credit', words: null }
  const stop = paths.find((path) => path.startsWith('refusal/'))?.slice('refusal/'.length) ?? ''
  if ((BACK_STOPS as readonly string[]).includes(stop)) return { kind: 'said', key: `back.stop.${stop}`, words: null }
  if (error.kind === 'conflict' || error.kind === 'invalid') return { kind: 'said', key: 'problem.said', words: error.message || null, own: error.issues.find((issue) => issue.words)?.words }
  return { kind: 'said', key: 'problem.lost', words: null }
}

/** One that waits for an answer, with what was passed for it before. */
export interface Waiting {
  readonly row: LeavingRow
  readonly stops: readonly DoorStop[]
  readonly passed: Passed
}
/** Those that wait, as the one window shows them. */
export const doorItems = (waiting: readonly Waiting[]): DoorItem[] => waiting.map(({ row, stops }) => ({ id: row.id, number: row.number, customer: row.customer, stops }))

/** Whose they are: each customer once, with their shipments. */
export function byCustomer<Row extends { readonly customer?: string | undefined }>(rows: readonly Row[]): { readonly customer: string; readonly rows: readonly Row[] }[] {
  const found = new Map<string, Row[]>()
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
