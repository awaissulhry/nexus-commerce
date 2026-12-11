/**
 * Outbound › Ship queue — the pure logic of ticking and acting on many orders (boards O02d, O04, O03, O05; plan U2
 * PR 2). No React: the tests import it in Node.
 *
 *   matchingQueries(state, total)     "Select all N matching": the pending-orders reads that list every matching order
 *   uniqueOrders(pages)               those pages as one list (an order that moved between two reads counts once)
 *   bulkChunks(ids)                   a bulk call takes at most 200 order ids (bulk-create, hold/release/snooze/wake)
 *   bulkCreateLabel(n)                "Create shipment" · "Create 64 shipments"
 *   addCreateAnswer / createResult    the bulk-create answers of every call → the bulk result modal (the API's own
 *                                     reasons; "Retry n failed" sends only the failed ids)
 *   addVerbAnswer / verbTallyWords    the same for Release · Snooze · Wake
 *   rateColumnShown(tab)              Waiting for stock has no Carrier · rate column (board O03)
 *   waitingOffer(…)                   the empty Ready tab offers "Show waiting for stock (n)" (board O05)
 *   refreshErrorWords(error, at)      the refresh-error banner keeps the rows and says when they were read
 */
import type { ShipQueueParams, ShipQueueTab } from '../_lib/outboundParams'
import { chunk, shipQueueApiQuery, type QueueAnswer, type QueueOrder, type Skipped } from './queueModel'

/** The bulk endpoints' limit per call (bulk-create, outbound/orders/{hold,release,snooze,wake}). */
export const BULK_MAX = 200

/** Ids in calls of at most 200, in order. */
export function bulkChunks<T>(ids: readonly T[]): T[][] {
  return chunk(ids, BULK_MAX)
}

// ── Select all N matching ────────────────────────────────────────────────────────────────────────────────────────────

/** The reads (`GET pending-orders?…`) that list all `total` matching orders: the same tab and filters, 200 a page. */
export function matchingQueries(state: ShipQueueParams, total: number): string[] {
  const pages = Math.max(1, Math.ceil(Math.max(0, total) / BULK_MAX))
  return Array.from({ length: pages }, (_, i) => shipQueueApiQuery({ ...state, page: i + 1, pageSize: BULK_MAX }))
}

/** The pages as one list, in order; an order read twice (it moved while the pages were read) counts once. */
export function uniqueOrders(pages: readonly (readonly QueueOrder[])[]): QueueOrder[] {
  const seen = new Set<string>()
  const out: QueueOrder[] = []
  for (const page of pages) for (const o of page) if (!seen.has(o.id)) { seen.add(o.id); out.push(o) }
  return out
}

// ── Create shipments, in calls of 200 ────────────────────────────────────────────────────────────────────────────────

/** The bulk bar's Create words (boards O02d, O04): one order → "Create shipment", more → "Create 64 shipments". */
export function bulkCreateLabel(n: number): string {
  return n > 1 ? `Create ${n} shipments` : 'Create shipment'
}

export interface CreateTally {
  asked: number
  created: number
  errors: { orderId: string; reason: string }[]
}

export const NO_CREATE: CreateTally = { asked: 0, created: 0, errors: [] }

export type CreateCallAnswer =
  | { ok: true; created: number; errors: { orderId: string; reason: string }[] }
  | { ok: false; why: string }

/** One bulk-create call into the tally. A refused or failed call: every id it sent got no shipment, for its reason. */
export function addCreateAnswer(tally: CreateTally, ids: readonly string[], answer: CreateCallAnswer): CreateTally {
  if (!answer.ok) return { asked: tally.asked + ids.length, created: tally.created, errors: [...tally.errors, ...ids.map((orderId) => ({ orderId, reason: answer.why }))] }
  return { asked: tally.asked + ids.length, created: tally.created + answer.created, errors: [...tally.errors, ...answer.errors] }
}

/** One failed row of the result modal: the order number and the API's reason (the DS `BulkResultRow` shape). */
export interface ResultRow { id: string; label: string; ok: boolean; reason?: string }

/** The bulk result modal (board O02d): "3 orders got no shipment" · "61 of 64 shipments were created." · Retry 3 failed. */
export function createResult(tally: CreateTally, labelOf: (orderId: string) => string): {
  title: string; subtitle: string; rows: ResultRow[]; retryLabel: string; note: string
} {
  const n = tally.errors.length
  return {
    title: `${n} ${n === 1 ? 'order' : 'orders'} got no shipment`,
    subtitle: `${tally.created} of ${tally.asked} shipments were created.`,
    rows: tally.errors.map((e) => ({ id: e.orderId, label: labelOf(e.orderId), ok: false, reason: e.reason })),
    retryLabel: `Retry ${n} failed`,
    note: 'The created shipments moved to Shipments. These orders stay in the queue.',
  }
}

/** The orders a Retry sends: only those whose ids failed, in the order they were asked. */
export function retryOrders(failedIds: readonly string[], asked: readonly QueueOrder[]): QueueOrder[] {
  const failed = new Set(failedIds)
  return asked.filter((o) => failed.has(o.id))
}

// ── Release · Snooze · Wake, in calls of 200 ─────────────────────────────────────────────────────────────────────────

export interface VerbTally { changed: number; skipped: Skipped[]; until?: string; failed: number; firstError: string | null }

export const NO_VERB: VerbTally = { changed: 0, skipped: [], failed: 0, firstError: null }

export type VerbCallAnswer =
  | { ok: true; released?: number; snoozed?: number; woken?: number; until?: string; skipped?: Skipped[] }
  | { ok: false; why: string }

/** One Release / Snooze / Wake call into the tally; a failed call counts its ids as not changed, with its reason. */
export function addVerbAnswer(tally: VerbTally, ids: readonly string[], answer: VerbCallAnswer): VerbTally {
  if (!answer.ok) return { ...tally, failed: tally.failed + ids.length, firstError: tally.firstError ?? answer.why }
  return {
    changed: tally.changed + (answer.released ?? answer.snoozed ?? answer.woken ?? 0),
    skipped: [...tally.skipped, ...(answer.skipped ?? [])],
    until: answer.until ?? tally.until,
    failed: tally.failed,
    firstError: tally.firstError,
  }
}

/** A failed call's words after the verb's own toast ("12 orders not changed: Nexus answered 503."). */
export function verbFailedWords(tally: VerbTally): string | null {
  if (tally.failed === 0) return null
  return `${tally.failed} ${tally.failed === 1 ? 'order' : 'orders'} not changed: ${tally.firstError ?? 'Nexus did not answer.'}`
}

// ── Tabs and empty states ────────────────────────────────────────────────────────────────────────────────────────────

/** Waiting for stock shows no Carrier · rate column (board O03): its orders have no shipment and no rate to buy yet. */
export function rateColumnShown(tab: ShipQueueTab): boolean {
  return tab !== 'waiting'
}

/**
 * The empty Ready tab (board O05 "Nothing to ship — all caught up") offers the orders that wait for stock:
 * "Show waiting for stock (n)", only when the server counts some and no filter is on (a filtered list says
 * "No orders match" instead).
 */
export function waitingOffer(tab: ShipQueueTab, filtered: boolean, answer: Pick<QueueAnswer, 'counts'> | null): string | null {
  const n = answer?.counts?.tabs?.waiting
  if (tab !== 'ready' || filtered || typeof n !== 'number' || n <= 0) return null
  return `Show waiting for stock (${n})`
}

/** The refresh-error banner's sentence (board O05): the error, then when the rows on screen were read. */
export function refreshErrorWords(error: string, at: number): string {
  const d = new Date(at)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${error} The rows below are from the last read (${time}).`
}
