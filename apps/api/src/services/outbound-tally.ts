/**
 * SAFE-2 (Bulk Operations) — what one save sent to the channels, counted where it happens.
 *
 * A bulk save (`products/bulk-save.service.ts`) runs every unit through the row writer, and the writer runs the master
 * price cascade, the price door, the content cascade and the rest. Each of them creates its queue rows through the ONE
 * creation path (`outbound-rows.ts`, `enqueueOutboundRowsInstant`), and the cascade decides its refusals itself. So the
 * count is taken there, into the tally of the save that is running (AsyncLocalStorage), and nowhere else:
 *   - queued  — a row born PENDING (it leaves after its hold). A row created without a status is PENDING: that is the
 *               column's default (`OutboundSyncQueue.syncStatus`);
 *   - held    — a row born SKIPPED (kept in Nexus: a paused listing, a draft; sent on resume or Publish);
 *   - refused — a listing the master price cascade did not store or send: another currency, outside the product's
 *               floor or ceiling, outside the seller's minimum or maximum price on Amazon;
 *   - listings, markets (SAFE-3) — the distinct live listings the queued rows go to, and on how many markets
 *               (channel · marketplace): "reaches 1,180 live listings on 9 markets". `queued` counts rows, so a listing
 *               that gets a price and a title counts two rows and one listing. The markets are read from the listings
 *               (`sendsOf`'s caller), never from a row's `targetRegion`: rows hold the REGION there (eBay DE and eBay
 *               IT are both "EU").
 *
 * Outside a tally (every other caller) nothing is counted and nothing changes. A unit that is rolled back to its
 * savepoint contributes nothing: the bulk save keeps a unit's tally only when its savepoint held.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

/** The answer's numbers (JSON). */
export interface OutboundSends {
  queued: number
  held: number
  refused: number
  refusedBy: { currency: number; productBounds: number; amazonBounds: number }
  listings: number
  markets: number
}

/** A running count: the numbers so far, plus the id of each live listing a queued row goes to. */
export interface OutboundTally {
  queued: number
  held: number
  refused: number
  refusedBy: { currency: number; productBounds: number; amazonBounds: number }
  readonly live: Set<string>
}

const REFUSALS = ['currency', 'productBounds', 'amazonBounds'] as const

export const emptyTally = (): OutboundTally => ({ queued: 0, held: 0, refused: 0, refusedBy: { currency: 0, productBounds: 0, amazonBounds: 0 }, live: new Set() })

/** The answer for a tally; `markets` = the distinct channel · marketplace of its live listings, read by the caller. */
export function sendsOf(tally: OutboundTally, markets: number): OutboundSends {
  return { queued: tally.queued, held: tally.held, refused: tally.refused, refusedBy: { ...tally.refusedBy }, listings: tally.live.size, markets }
}

const current = new AsyncLocalStorage<OutboundTally>()

/** Run `work` with `tally` as the tally its rows and refusals are counted into. */
export function countSendsInto<T>(tally: OutboundTally, work: () => Promise<T>): Promise<T> {
  return current.run(tally, work)
}

type CreatedRow = { syncStatus?: unknown; channelListingId?: unknown }

/** Count rows that were just created (the data they were created with; a missing column takes its default). */
export function noteCreatedRows(rows: ReadonlyArray<object>): void {
  const tally = current.getStore()
  if (!tally) return
  for (const row of rows as ReadonlyArray<CreatedRow>) {
    const status = String(row.syncStatus ?? 'PENDING')
    if (status === 'SKIPPED') { tally.held++; continue }
    if (status !== 'PENDING') continue
    tally.queued++
    if (typeof row.channelListingId === 'string') tally.live.add(row.channelListingId)
  }
}

/** Count the listings the master price cascade refused. */
export function noteRefusedListings(counts: { currency?: number; productBounds?: number; amazonBounds?: number }): void {
  const tally = current.getStore()
  if (!tally) return
  for (const kind of REFUSALS) {
    const n = counts[kind] ?? 0
    tally.refusedBy[kind] += n
    tally.refused += n
  }
}

/** Add one tally to another (a unit's into its operation's). */
export function addTally(into: OutboundTally, from: OutboundTally): void {
  into.queued += from.queued
  into.held += from.held
  into.refused += from.refused
  for (const kind of REFUSALS) into.refusedBy[kind] += from.refusedBy[kind]
  for (const listingId of from.live) into.live.add(listingId)
}
