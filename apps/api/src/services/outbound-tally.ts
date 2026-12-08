/**
 * SAFE-2 (Bulk Operations) — what one save sent to the channels, counted where it happens.
 *
 * A bulk save (`products/bulk-save.service.ts`) runs every unit through the row writer, and the writer runs the master
 * price cascade, the price door, the content cascade and the rest. Each of them creates its queue rows through the ONE
 * creation path (`outbound-rows.ts`, `enqueueOutboundRowsInstant`), and the cascade decides its refusals itself. So the
 * count is taken there, into the tally of the save that is running (AsyncLocalStorage), and nowhere else:
 *   - queued  — a row born PENDING (it leaves after its hold);
 *   - held    — a row born SKIPPED (kept in Nexus: a paused listing, a draft; sent on resume or Publish);
 *   - refused — a listing the master price cascade did not store or send: another currency, outside the product's
 *               floor or ceiling, outside the seller's minimum or maximum price on Amazon.
 *
 * Outside a tally (every other caller) nothing is counted and nothing changes. A unit that is rolled back to its
 * savepoint contributes nothing: the bulk save keeps a unit's tally only when its savepoint held.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

export interface OutboundSends {
  queued: number
  held: number
  refused: number
  refusedBy: { currency: number; productBounds: number; amazonBounds: number }
}

export const emptySends = (): OutboundSends => ({ queued: 0, held: 0, refused: 0, refusedBy: { currency: 0, productBounds: 0, amazonBounds: 0 } })

const current = new AsyncLocalStorage<OutboundSends>()

/** Run `work` with `tally` as the tally its rows and refusals are counted into. */
export function countSendsInto<T>(tally: OutboundSends, work: () => Promise<T>): Promise<T> {
  return current.run(tally, work)
}

/** Count rows that were just created (the data they were created with). */
export function noteCreatedRows(rows: ReadonlyArray<object>): void {
  const tally = current.getStore()
  if (!tally) return
  for (const row of rows) {
    const status = String((row as { syncStatus?: unknown }).syncStatus ?? '')
    if (status === 'PENDING') tally.queued++
    else if (status === 'SKIPPED') tally.held++
  }
}

/** Count the listings the master price cascade refused. */
export function noteRefusedListings(counts: { currency?: number; productBounds?: number; amazonBounds?: number }): void {
  const tally = current.getStore()
  if (!tally) return
  for (const kind of ['currency', 'productBounds', 'amazonBounds'] as const) {
    const n = counts[kind] ?? 0
    tally.refusedBy[kind] += n
    tally.refused += n
  }
}

/** Add one tally to another (a unit's into its operation's). */
export function addSends(into: OutboundSends, from: OutboundSends): void {
  into.queued += from.queued
  into.held += from.held
  into.refused += from.refused
  for (const kind of ['currency', 'productBounds', 'amazonBounds'] as const) into.refusedBy[kind] += from.refusedBy[kind]
}
