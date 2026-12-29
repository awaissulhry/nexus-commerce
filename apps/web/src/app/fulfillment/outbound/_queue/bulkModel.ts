/**
 * Outbound › Ship queue — the pure logic of ticking and acting on many orders (boards O02d, O04, O03, O05; plan U2
 * PR 2). No React: the tests import it in Node.
 *
 *   matchingQuery(state, page)        "Select all N matching": one pending-orders read of the matching orders, 200 a page
 *   uniqueOrders(pages)               those pages as one list (an order that moved between two reads counts once)
 *   bulkChunks(ids)                   a bulk call takes at most 200 order ids (bulk-create, hold/release/snooze/wake)
 *   bulkCreateLabel(n)                "Create shipment" · "Create 64 shipments"
 *   addCreateAnswer / createResult    the bulk-create answers of every call → the bulk result modal (the API's own
 *                                     reasons; "Retry n failed" sends only the failed ids)
 *   addVerbAnswer / verbTallyWords    the same for Release · Snooze · Wake
 *   rateColumnShown(tab)              Waiting for stock and Snoozed have no Carrier · rate column (board O03)
 *   waitingOffer(…)                   the empty Ready tab offers "Show waiting for stock (n)" (board O05)
 *   oneRun()                          a bulk runs once: a second press while one is open sends nothing
 *   allMatchingHolds(…)               does "all matching" still hold after a change of the ticks
 *   countChangedAsk(seen, now, verb)  "74 orders match now, not 64. Create 74 shipments?" before any bulk on all matching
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

/**
 * One read (`GET pending-orders?…`) of the matching orders: the same tab and filters, 200 a page. The page reads page 1,
 * then on to the answer's own `totalPages` (so an order that came in since is read too, and the count can be checked).
 * The server leaves out the orders that a person must look at first, and says how many they are (`leftOut`).
 */
export function matchingQuery(state: ShipQueueParams, page: number): string {
  return `${shipQueueApiQuery({ ...state, page, pageSize: BULK_MAX })}&askFirst=out`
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

/** What a bulk result is about: shipments (Create) or part shipments (Ship what we have). */
export type ResultKind = 'create' | 'part'

/** One failed row of the result modal: the order number and the API's reason (the DS `BulkResultRow` shape). */
export interface ResultRow { id: string; label: string; ok: boolean; reason?: string }

/**
 * The bulk result modal (board O02d): "3 orders got no shipment" · "61 of 64 shipments were created." · Retry 3 failed.
 * Ship what we have says the same of its part shipments ("2 orders got no part shipment").
 */
export function createResult(tally: CreateTally, labelOf: (orderId: string) => string, kind: ResultKind = 'create'): {
  title: string; subtitle: string; rows: ResultRow[]; retryLabel: string; note: string
} {
  const n = tally.errors.length
  const what = kind === 'part' ? 'part shipment' : 'shipment'
  return {
    title: `${n} ${n === 1 ? 'order' : 'orders'} got no ${what}`,
    subtitle: `${tally.created} of ${tally.asked} ${what}s were created.`,
    rows: tally.errors.map((e) => ({ id: e.orderId, label: labelOf(e.orderId), ok: false, reason: e.reason })),
    retryLabel: `Retry ${n} failed`,
    note: kind === 'part'
      ? 'The part shipments moved to Shipments; the rest of each order waits on hold. These orders stay in the queue.'
      : 'The created shipments moved to Shipments. These orders stay in the queue.',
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

/**
 * Waiting for stock (board O03) and Snoozed show no Carrier · rate column: their orders have no shipment and no rate to buy
 * yet (the cell could only say "Create shipment first"). On Snoozed its room goes to the wake time and the SKUs, which
 * the board shows whole (audit queue-order r2).
 */
export function rateColumnShown(tab: ShipQueueTab): boolean {
  return tab !== 'waiting' && tab !== 'snoozed'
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

// ── One run at a time; a changed count asks first ───────────────────────────────────────────────────────────────────

/**
 * A bulk runs once. `run(fn)` starts `fn` unless a run is open (then it sends nothing and answers false); `onChange`
 * says when a run opens and closes (the page holds its verbs with "Working…" meanwhile).
 */
export function oneRun(onChange: (running: boolean) => void = () => {}) {
  let open = false
  return {
    get running() { return open },
    async run(fn: () => Promise<void>): Promise<boolean> {
      if (open) return false
      open = true
      onChange(true)
      try { await fn() } finally { open = false; onChange(false) }
      return true
    },
  }
}

/** A bulk verb's words for n orders, as its button says them (the ask's confirm button). */
export type BulkVerbWords = (n: number) => string

export const BULK_VERB_WORDS = {
  create: (n: number) => bulkCreateLabel(n),
  hold: (n: number) => `Hold ${n} ${n === 1 ? 'order' : 'orders'}`,
  release: (n: number) => `Release ${n} ${n === 1 ? 'order' : 'orders'}`,
  snooze: (n: number) => `Snooze ${n} ${n === 1 ? 'order' : 'orders'}`,
  wake: (n: number) => `Wake ${n} ${n === 1 ? 'order' : 'orders'}`,
  partShip: (n: number) => `Ship what we have for ${n} ${n === 1 ? 'order' : 'orders'}`,
  export: (n: number) => `Export ${n} ${n === 1 ? 'order' : 'orders'}`,
} satisfies Record<string, BulkVerbWords>

/**
 * "Select all N matching" holds while the whole page is ticked: unticking a row (or Clear) gives the page back. A fresh
 * read that takes a ticked row off the page (`rowDataChanged`, the grid's own word) is not an untick.
 */
export function allMatchingHolds(source: string, ticked: number, onPage: number): boolean {
  return source === 'rowDataChanged' || ticked >= onPage
}

/**
 * "Select all N matching" read back a different number (orders came or went since the person looked): the page asks
 * with the real number before it acts — "74 orders match now, not 64. Create 74 shipments?". Same number → null.
 */
export function countChangedAsk(seen: number, now: number, verb: BulkVerbWords): { title: string; confirmLabel: string; consequences: string[] } | null {
  if (seen === now) return null
  return {
    title: `${now} ${now === 1 ? 'order matches' : 'orders match'} now, not ${seen}. ${verb(now)}?`,
    confirmLabel: verb(now),
    consequences: [`The list changed since you selected all ${seen}: orders came in or left the tab. It acts on the ${now} that match now.`],
  }
}
