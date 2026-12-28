/**
 * One press of the bulk bar (Set price, Follow master, Stop following master), as a person reads it afterwards: what is done, which
 * listings stay as they were and why, which of them can be tried again. "Try again" is a second job of the same press, so the
 * results are added up here and one Undo takes all of its jobs back. Pure.
 */
import { bulkUndoTargets } from '../bulk-undo'
import { jobDone, jobNotes, type BulkJob, type BulkPriceAction } from './listingsBulk'
import { plural } from './marketChips'

/** A listing that stayed as it was. */
export interface Stayed { listingId: string; /** "RV-1 on Amazon Italy"; null = only its reason is known. */ name: string | null; words: string; again: boolean; saleId: string | null }
export interface PressResult {
  action: BulkPriceAction
  payload?: { price: number }
  /** The jobs of this press, with the listings each one changed: what Undo puts back. */
  jobs: Array<{ jobId: string; changed: string[] }>
  succeeded: number
  /** Listings it changed; null when the answer does not say. */
  changed: number | null
  notes: string[]
  stayed: Stayed[]
}

const stayedOf = (job: BulkJob): Stayed[] => {
  const notes = new Set(jobNotes(job))
  return (job.errors ?? []).flatMap((e) => (typeof e.reason !== 'string' || notes.has(e.reason) ? [] : [{
    listingId: e.listingId ?? '', name: e.sku ? `${e.sku}${e.where ? ` on ${e.where}` : ''}` : null, words: e.words ?? e.reason, again: e.again === true && !!e.listingId, saleId: e.saleId ?? null,
  }]))
}

/** A finished job, added to the press it belongs to (`before`: the result that "Try again" was pressed in). */
export function pressResult(action: BulkPriceAction, jobId: string, job: BulkJob, payload?: { price: number }, before?: PressResult | null): PressResult {
  const changed = bulkUndoTargets(action, job) ?? []
  const known = Array.isArray(job.changed) ? job.changed.length : null
  return {
    action, ...(payload ? { payload } : {}),
    jobs: [...(before?.jobs ?? []), ...(changed.length ? [{ jobId, changed }] : [])],
    succeeded: (before?.succeeded ?? 0) + job.succeeded,
    changed: known === null || before?.changed === null ? null : (before?.changed ?? 0) + known,
    notes: [...(before?.notes ?? []), ...jobNotes(job)],
    stayed: [...(before?.stayed ?? []).filter((s) => !s.again), ...stayedOf(job)],
  }
}

/** What is done, in one or two sentences; what stayed stands under it, one line for each. */
export const doneWords = (r: PressResult): string => jobDone(r.action, r.changed ?? r.succeeded, r.succeeded, r.notes)
export const stayedTitle = (r: PressResult): string => {
  const n = r.stayed.length
  return r.action === 'set-price' ? `${plural(n, 'listing')} ${n === 1 ? 'keeps its price' : 'keep their price'}` : `${plural(n, 'listing')} ${n === 1 ? 'stays as it was' : 'stay as they were'}`
}
export const againIds = (r: PressResult): string[] => r.stayed.filter((s) => s.again).map((s) => s.listingId)
/** What is true after the Undo. */
export function backWords(r: PressResult): string {
  const one = r.jobs.reduce((n, j) => n + j.changed.length, 0) === 1
  return r.action === 'set-price' ? `The old ${one ? 'price is' : 'prices are'} back.` : `${one ? 'It is' : 'They are'} back as before.`
}
