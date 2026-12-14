// S.4 — In-process event bus for listing + product mutations.
//
// P-RT.1 — bus also carries product.* events (product.updated /
// created / deleted), published by productEventService so the
// /products workspace receives sub-200ms updates from any mutation
// path (operator edit, webhook, bulk job). Same SSE endpoint
// (/api/listings/events) — adding a parallel route would have meant
// a second EventSource per tab for no benefit.
//
// Mirrors apps/api/src/services/inbound-events.service.ts. SSE
// subscribers convert these events to writes on the response stream;
// frontend consumers dispatch them to the existing invalidation
// channel so usePolledList et al. refresh in <200ms instead of
// waiting for the next 30s polling tick.
//
// Single-process design — fine for current Railway scale (one API
// instance). Horizontal scaling adds Redis pub/sub or BullMQ events
// later without changing the public API (publishListingEvent /
// subscribeListingEvents / getListenerCount).
//
// Event payloads stay lightweight ({ type, listingId, ts, ... }):
// subscribers fetch fresh state on receipt. Sending full DB rows
// through SSE would couple the wire format to the schema and force
// the client to apply deltas — refresh-on-event is simpler and
// always correct.

export type ListingEvent =
  | { type: 'shopify.schema.changed'; accountId: string; ts: number }
  | { type: 'listing.synced'; listingId: string; status: 'SUCCESS' | 'FAILED' | 'TIMEOUT' | 'NOT_FOUND' | 'NOT_IMPLEMENTED'; durationMs?: number; ts: number }
  | { type: 'listing.syncing'; listingId: string; ts: number } // emitted at start so cells can flip to amber instantly
  | { type: 'listing.updated'; listingId: string; reason?: string; ts: number }
  | { type: 'listing.created'; listingId: string; ts: number }
  | { type: 'listing.deleted'; listingId: string; ts: number }
  // Amazon sheet gaps — values a person sees on listings of one family changed (Mode, Qty, Buffer, sync state, fulfilment,
  // price, offer, ASIN). `productId` is the family root; the sheet and the Matrix re-read those rows. Raised only after
  // commit, by `announceListingValues` (listing-values-events.ts). Mirrors the catalogue's listing.values_changed.
  | {
      type: 'listing.values_changed'
      productId: string
      listings: Array<{ listingId: string; productId: string; version: number }>
      fields: EventPayload<'listing.values_changed'>['fields']
      reason?: string
      ts: number
    }
  // DR-C.3 — wizard.submitted fires when ListingWizard.status leaves
  // DRAFT (→ SUBMITTED/LIVE/FAILED). Step9Submit also broadcasts the
  // same event over BroadcastChannel for same-browser tabs, but if
  // the operator closes the source tab mid-submit those tabs never
  // hear about it — only the SSE path closes that gap.
  | { type: 'wizard.submitted'; wizardId: string; productId: string; status: 'SUBMITTED' | 'LIVE' | 'FAILED'; ts: number }
  | { type: 'bulk.progress'; jobId: string; processed: number; total: number; succeeded: number; failed: number; ts: number }
  | { type: 'bulk.completed'; jobId: string; status: string; ts: number }
  // P-RT.1 — product aggregate events. Emitted by productEventService
  // after the underlying mutation commits. The web client dispatches
  // these into the existing invalidation channel so ProductsWorkspace
  // + DraftsClient + the edit page tabs refresh within ~250ms of any
  // mutation path (operator save, Shopify webhook, bullmq sync worker,
  // flat-file import). Payload stays minimal — subscribers refetch.
  | { type: 'product.updated'; productId: string; reason?: string; ts: number }
  | { type: 'product.created'; productId: string; ts: number }
  | { type: 'product.deleted'; productId: string; ts: number }
  // Images rebuild P1 — a family's photo plan changed on one layer (`layer` = SHARED, CHANNEL:EBAY, LISTING:…).
  // The Media page and the Information sheet's Product media column refetch; `productId` is the family root.
  | { type: 'product.media.changed'; productId: string; layer: string; ts: number }
  // Listing readiness rebuild §3 — one family's readiness rows changed: rebuilt, or marked pending while it is re-checked.
  // Raised only after COMMIT, once per family per transaction, by `announceReadinessUpdated` (pim/readiness-events.ts).
  // The Listing readiness page re-reads that family. Mirrors the catalogue's readiness.updated.
  | { type: 'readiness.updated'; rootProductId: string; ts: number }
  // Sheet publish parity, step 2 — a product sheet publication changed status (sent, waiting for the channel,
  // settled by the result sweep or a status read). `productId` is the family; open sheets and the publish
  // history refetch the publication's rows. Mirrors the catalogue's publication.status_changed.
  | {
      type: 'publication.status_changed'
      publicationId: string
      batchId?: string | null
      productId: string
      channel: string
      marketplace: string
      accountId: string
      aliasKey: string
      status: string
      terminal: boolean
      ts: number
    }
  // Build shape v2 (2026-10-04) — a row's waiting Status or Action value changed (`publish-action.service.ts`). Open
  // sheets of the family refetch their values; nothing was sent. Mirrors the catalogue's listing.publish_action_changed.
  | { type: 'listing.publish_action_changed'; productId: string; listingIds: string[]; column: 'send' | 'status'; value: string | null; ts: number }
  // EV.3 — raised by the API on every stock movement and fanned out here, so
  // an open grid's stock column can move for a change made anywhere. Payload
  // mirrors the catalogue's inventory.stock_changed.
  | {
      type: 'inventory.stock_changed'
      productId: string
      locationId: string
      movementId: string
      change: number
      quantityBefore: number
      quantityAfter: number
      available: number
      poolTotal: number
      reason: string
      orderId?: string | null
      ts: number
    }
  // Step 3 (cases) — sealed cases were counted at a location (`reason: 'count'`), or a SKU's case pack changed
  // (`reason: 'case-pack'`, `locationId` and the counts null). Raised on the DURABLE lane by stock-cases.service.ts and
  // fanned out here like inventory.stock_changed, so an open stock editor or Matrix re-reads. Mirrors the catalogue.
  | {
      type: 'inventory.cases_changed'
      productId: string
      locationId: string | null
      counts: Array<{ unitsPerCase: number; before: number; after: number }>
      sizes: number[]
      reason: 'count' | 'case-pack'
      ts: number
    }
  // Step 4 (Send to FBA) — a plan changed status or step (created, a step ran, waiting for a choice, shipped, at Amazon,
  // failed, cancelled). Raised on the DURABLE lane in the transaction that moves the plan and fanned out here, so an open
  // Matrix re-reads its "Inbound +N" and the plans drawer its plan. Mirrors the catalogue's fba.plan_changed.
  | { type: 'fba.plan_changed'; planId: string; status: string; step: string | null; productIds: string[]; ts: number }
  // Visual pass B5d — the FBA automation: a run finished, a proposal changed. Durable (outbox) and fanned out here so the
  // open FBA pages (proposals, run log, SKUs) re-read. Mirror the catalogue's fba.automation_run / fba.proposal_changed.
  | { type: 'fba.automation_run'; runId: string; ruleId: string; status: 'DONE' | 'SKIPPED' | 'FAILED'; proposals: number; skipped: number; ts: number }
  | {
      type: 'fba.proposal_changed'
      proposalId: string
      ruleId: string
      status: 'PENDING' | 'OBSERVED' | 'APPROVED' | 'SKIPPED' | 'EXPIRED'
      planId: string | null
      productIds: string[]
      ts: number
    }
  | { type: 'ping'; ts: number }

type Listener = (event: ListingEvent) => void

// ── EV.3 — the same bus, from the shared factory ────────────────────────────
//
// The three exported functions below are UNCHANGED in signature and in
// synchronous behaviour: all 20 publish call sites (across 5 files) and both
// subscribers are untouched, and a local subscriber still receives an event in
// the same tick it was published.
//
// EV.1 rewired this bus by hand for cross-replica delivery. That hand-written
// version is now lib/events/bus.ts, shared by every bus — this file was the
// template and is the first consumer, which is deliberate: it is the one
// already running in production, so if the factory reproduces it exactly the
// abstraction is proven against something real rather than something new.
//
// This is the EPHEMERAL lane. These are refresh hints: a dropped one costs a
// grid a few seconds until its next poll. Domain facts — anything stock, money
// or state-machine shaped — go through publishEvent(tx, …) and the outbox.

import { createCrossReplicaBus } from '../lib/events/bus.js'
import type { EventPayload, EventType } from '@nexus/events'

/**
 * The catalogue types this bus carries. A remote event outside this set
 * belongs to another bus and must not be delivered here, or an SSE client
 * subscribed to listings would start receiving purchase orders.
 *
 * `inventory.stock_changed` is on the list even though it is raised on the
 * DURABLE lane: the SSE fan-out is how a stock change reaches an open grid,
 * and /products/next already subscribes to a stock invalidation that nothing
 * server-side had ever raised.
 */
const LISTING_BUS_TYPES_LIST = [
  'shopify.schema.changed',
  'listing.synced', 'listing.syncing', 'listing.updated', 'listing.created', 'listing.deleted', 'listing.values_changed',
  'wizard.submitted', 'product.updated', 'product.created', 'product.deleted', 'product.media.changed',
  'bulk.progress', 'bulk.completed', 'inventory.stock_changed', 'publication.status_changed', 'listing.publish_action_changed',
  // Step 3 — durable like inventory.stock_changed; the bus is how a case count or a case pack reaches an open screen.
  'inventory.cases_changed',
  // Step 4 — durable too; the bus is how a Send-to-FBA plan's move reaches an open Matrix and the plans drawer.
  'fba.plan_changed',
  // Visual pass B5d — durable too; the bus is how an FBA automation run or proposal change reaches the open FBA pages.
  'fba.automation_run', 'fba.proposal_changed',
  // Listing readiness rebuild §3 — a rebuild in the worker or the scheduler reaches the API's open pages through this list.
  'readiness.updated',
] as const satisfies readonly EventType[]

const bus = createCrossReplicaBus<ListingEvent>({
  name: 'listing-sse',
  types: LISTING_BUS_TYPES_LIST,
})

export function publishListingEvent(event: ListingEvent): void {
  bus.publish(event)
}

export function subscribeListingEvents(listener: Listener): () => void {
  return bus.subscribe(listener)
}

export function getListenerCount(): number {
  return bus.listenerCount()
}

/** Attach this process to listing events raised on OTHER replicas. */
export async function startListingEventIntake(): Promise<void> {
  await bus.startIntake()
}

export async function stopListingEventIntake(): Promise<void> {
  await bus.stopIntake()
}
