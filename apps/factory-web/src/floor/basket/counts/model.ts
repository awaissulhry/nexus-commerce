import type { CorrectionReason, CorrectionTarget, Counts } from '../../tasks/scans/model'
import { askPayload } from '../../tasks/scans/model'

/**
 * A basket's counts on the phone, without React: "Not all good" (one report of the basket with its bad and its repair garments, each with
 * its reason) and "Correct the count" (an own report of today, asked of the team leader). The rules stay the tablet's (tasks/scans/model.ts);
 * the phone asks one reason for the bad ones and one for the repairs. Pure.
 */

export interface CountDraft {
  readonly good: number
  readonly bad: number
  readonly repair: number
  readonly badReason: string | null
  readonly repairReason: string | null
}
export type CountRow = 'good' | 'bad' | 'repair'

/** Every garment is good until someone says otherwise. */
export const allGood = (garments: number): CountDraft => ({ good: garments, bad: 0, repair: 0, badReason: null, repairReason: null })

/** The basket holds another number now: what somebody counted as bad or to repair stays, with why, and the good ones follow. Only when it no longer fits it starts anew. */
export function nowHolds(draft: CountDraft, garments: number): CountDraft {
  return draft.bad + draft.repair > garments ? allGood(garments) : { ...draft, good: garments - draft.bad - draft.repair }
}

/** One more or one less bad (or repair) of a basket whose number is known: the good ones follow, so the sum is always the basket's. */
export function balanced(draft: CountDraft, row: 'bad' | 'repair', by: 1 | -1, garments: number): CountDraft {
  const other = row === 'bad' ? draft.repair : draft.bad
  const value = Math.min(garments - other, Math.max(0, draft[row] + by))
  const next = { ...draft, [row]: value }
  return { ...next, good: garments - next.bad - next.repair, badReason: next.bad === 0 ? null : next.badReason, repairReason: next.repair === 0 ? null : next.repairReason }
}

/** One more or one less of a report that may be wrong in every number: each row on its own, never more than the garments it was about. */
export function counted(draft: CountDraft, row: CountRow, by: 1 | -1, most: number): CountDraft {
  const others = draft.good + draft.bad + draft.repair - draft[row]
  const next = { ...draft, [row]: Math.min(most - others, Math.max(0, draft[row] + by)) }
  return { ...next, badReason: next.bad === 0 ? null : next.badReason, repairReason: next.repair === 0 ? null : next.repairReason }
}

export type CountHeld = 'nothing' | 'whyBad' | 'whyRepair' | 'same' | 'why'

const reasonHeld = (draft: CountDraft): 'whyBad' | 'whyRepair' | null => (draft.bad > 0 && draft.badReason === null ? 'whyBad' : draft.repair > 0 && draft.repairReason === null ? 'whyRepair' : null)

/** Why "Send" waits, or null. */
export const notAllGoodHeld = (draft: CountDraft): CountHeld | null => (draft.bad + draft.repair === 0 ? 'nothing' : reasonHeld(draft))

const lines = (quantity: number, reason: string | null) => (quantity > 0 && reason ? [{ reason, quantity }] : [])

/** What the report carries beside the basket and its step (POST /production/scans). */
export function countsOf(draft: CountDraft): { readonly good: number; readonly scrap?: readonly { reason: string; quantity: number }[]; readonly rework?: readonly { reason: string; quantity: number }[] } {
  const scrap = lines(draft.bad, draft.badReason)
  const rework = lines(draft.repair, draft.repairReason)
  return { good: draft.good, ...(scrap.length > 0 ? { scrap } : {}), ...(rework.length > 0 ? { rework } : {}) }
}

// ---- a report of today, corrected ----------------------------------------------------------------------------------------------

const sum = (record: Readonly<Record<string, number>>) => Object.values(record).reduce((total, value) => total + value, 0)
/** The one reason of a kind; several: null (whoever changes the number says which one it is). */
const only = (record: Readonly<Record<string, number>>): string | null => {
  const codes = Object.keys(record).filter((code) => record[code]! > 0)
  return codes.length === 1 ? codes[0]! : null
}

export const draftOf = (target: Pick<CorrectionTarget, 'good' | 'scrap' | 'rework'>): CountDraft => ({ good: target.good, bad: sum(target.scrap), repair: sum(target.rework), badReason: only(target.scrap), repairReason: only(target.rework) })

/** A kind whose number nobody touched keeps the lines it had; a changed one is of the reason said here. */
function linesOf(before: Readonly<Record<string, number>>, quantity: number, reason: string | null): Readonly<Record<string, number>> {
  if (quantity === sum(before) && (reason === null || reason === only(before))) return before
  return quantity > 0 && reason ? { [reason]: quantity } : {}
}
const toCounts = (target: CorrectionTarget, draft: CountDraft): Counts => ({ scrap: linesOf(target.scrap, draft.bad, draft.badReason), rework: linesOf(target.rework, draft.repair, draft.repairReason), typedGood: draft.good })

const sameLines = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => (a[key] ?? 0) === (b[key] ?? 0))

export function correctHeld(target: CorrectionTarget, draft: CountDraft, why: CorrectionReason | null): CountHeld | null {
  if (draft.good + draft.bad + draft.repair < 1) return 'nothing'
  const counts = toCounts(target, draft)
  if (draft.good === target.good && sameLines(counts.scrap, target.scrap) && sameLines(counts.rework, target.rework)) return 'same'
  if (sum(counts.scrap) !== draft.bad) return 'whyBad'
  if (sum(counts.rework) !== draft.repair) return 'whyRepair'
  return why === null ? 'why' : null
}

/** The ask as the queue sends it (`production.scan.ask`); `words`: why, in the person's own language. */
export const correctPayload = (target: CorrectionTarget, draft: CountDraft, words: string): Record<string, unknown> => askPayload(target, toCounts(target, draft), words)

/** The parts of a line, each read in its own direction: on an Urdu floor a department's English name never tears a number from its word. */
export const partsOf = (parts: readonly (string | null)[]): string => parts.flatMap((part) => (part ? [`\u2068${part}\u2069`] : [])).join(' · ')
