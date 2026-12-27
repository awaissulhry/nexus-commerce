// EV.0 — the event catalogue.
//
// This file is the platform's event contract. Every event that crosses a
// process boundary is declared here, once, with a schema and an owning
// context. Nothing may be published that is not in this list — the pre-push
// guard (scripts/check-event-contract.mjs) fails a push that tries.
//
// ── What this catalogue IS ──────────────────────────────────────────────────
// A transcription. These events are not invented: they are the events the
// platform ALREADY raises, across nine in-process buses that were written
// independently and never shared a vocabulary (the `inventory` context is the
// one exception — it was EMPTY, and EV.2 added its seven events):
//
//   listing-events · inbound-events · outbound-events · order-events
//   marketing-events · ads-execution-events · po-events · review-events
//   sync-logs-events
//
// Writing them down in one place is what turns nine private EventEmitters into
// one published contract. It also surfaced something none of the nine could
// show on its own: `order-events` alone carries events from FIVE different
// bounded contexts (orders, analytics, observability, channel, fulfilment).
// That is a seam, and it is recorded here in `context` so a later extraction
// can cut along it instead of guessing.
//
// ── Two normalisations applied on the way in ────────────────────────────────
// 1. `ts` is gone from every payload. It is `occurredAt` on the envelope now.
//    A payload that carries its own timestamp invites two answers to one
//    question, and they drift.
// 2. `ping` is gone. It was an SSE keepalive — a transport concern, never a
//    domain fact. The SSE layer keeps emitting it; the bus does not carry it.
//
// Payload schemas are STRICT: an unknown key is a hard parse failure, not a
// silent strip. A publisher with a typo'd field should fail loudly at the
// boundary rather than ship an event that quietly lost data.

import { z } from 'zod'

/**
 * The bounded contexts. These are the intended service boundaries — the units
 * that may one day deploy independently — and, for now, the Postgres schema
 * names that own the corresponding tables.
 */
export type EventContext =
  | 'catalog'
  | 'inventory'
  | 'orders'
  | 'channel'
  | 'fulfillment'
  | 'purchasing'
  | 'advertising'
  | 'reviews'
  | 'analytics'
  | 'observability'
  | 'operations'

export interface EventDefinition<S extends z.ZodType = z.ZodType> {
  /** Wire type string. Unique across the catalogue. */
  readonly type: string
  /** Payload contract version. A breaking payload change ships as a new version. */
  readonly version: number
  /** Which bounded context owns (and may publish) this event. */
  readonly context: EventContext
  /** One line: what real-world fact this records. */
  readonly description: string
  /** Strict payload schema. */
  readonly schema: S
  /**
   * Derives the envelope `subject` — the aggregate id, and therefore the
   * partition key for subject affinity (not a processing-order guarantee). Living on the
   * definition rather than at each call site is what stops two publishers of
   * the same event from disagreeing about how it partitions.
   */
  readonly subject: (payload: z.infer<S>) => string
}

function defineEvent<S extends z.ZodType>(def: {
  type: string
  version?: number
  context: EventContext
  description: string
  schema: S
  subject: (payload: z.infer<S>) => string
}): EventDefinition<S> {
  return { version: 1, ...def }
}

// A note on versioning: the registry below is keyed by type string, and each
// definition carries `version: 1`. When a genuinely breaking payload change is
// first needed, that key gains a sibling holding both versions. Building the
// multi-version machinery before a single second version exists would be
// guessing at a shape we have no example of.

export const EVENTS = {
  // ── catalog ───────────────────────────────────────────────────────────────
  // Source: listing-events.service.ts
  'product.created': defineEvent({
    type: 'product.created',
    context: 'catalog',
    description: 'A product was created in the PIM.',
    schema: z.strictObject({ productId: z.string().min(1) }),
    subject: (p) => p.productId,
  }),
  'product.updated': defineEvent({
    type: 'product.updated',
    context: 'catalog',
    description: 'A product aggregate changed; subscribers refetch rather than apply a delta.',
    schema: z.strictObject({ productId: z.string().min(1), reason: z.string().optional() }),
    subject: (p) => p.productId,
  }),
  'product.media.changed': defineEvent({
    type: 'product.media.changed',
    context: 'catalog',
    description: "A family's photo plan changed on one layer (Shared, a channel or a listing); photo surfaces refetch.",
    schema: z.strictObject({ productId: z.string().min(1), layer: z.string().min(1) }),
    subject: (p) => p.productId,
  }),
  'product.deleted': defineEvent({
    type: 'product.deleted',
    context: 'catalog',
    description: 'A product was deleted.',
    schema: z.strictObject({ productId: z.string().min(1) }),
    subject: (p) => p.productId,
  }),
  'listing.created': defineEvent({
    type: 'listing.created',
    context: 'catalog',
    description: 'A channel listing was created.',
    schema: z.strictObject({ listingId: z.string().min(1) }),
    subject: (p) => p.listingId,
  }),
  'listing.updated': defineEvent({
    type: 'listing.updated',
    context: 'catalog',
    description: 'A channel listing changed.',
    schema: z.strictObject({ listingId: z.string().min(1), reason: z.string().optional() }),
    subject: (p) => p.listingId,
  }),
  'shopify.schema.changed': defineEvent({
    type: 'shopify.schema.changed',
    context: 'catalog',
    description: 'The connected Shopify store changed a metafield definition.',
    schema: z.strictObject({ accountId: z.string().min(1) }),
    subject: (p) => p.accountId,
  }),
  'listing.deleted': defineEvent({
    type: 'listing.deleted',
    context: 'catalog',
    description: 'A channel listing was deleted.',
    schema: z.strictObject({ listingId: z.string().min(1) }),
    subject: (p) => p.listingId,
  }),
  'listing.publish_action_changed': defineEvent({
    type: 'listing.publish_action_changed',
    context: 'catalog',
    description: 'A waiting Action or Status value of listing rows was set or cleared (sheet publish, build shape v2); other open sheets refetch.',
    schema: z.strictObject({
      // The family (the main product) the rows belong to.
      productId: z.string().min(1),
      listingIds: z.array(z.string().min(1)).min(1),
      column: z.enum(['send', 'status']),
      // send: partial | full | delete; status: active | inactive | ended | not_listed (a new listing's choice), or null when cleared.
      value: z.enum(['partial', 'full', 'delete', 'active', 'inactive', 'ended', 'not_listed']).nullable(),
    }),
    subject: (p) => p.productId,
  }),
  'listing.syncing': defineEvent({
    type: 'listing.syncing',
    context: 'catalog',
    description: 'A listing sync started; emitted so status cells can flip to amber immediately.',
    schema: z.strictObject({ listingId: z.string().min(1) }),
    subject: (p) => p.listingId,
  }),
  'listing.synced': defineEvent({
    type: 'listing.synced',
    context: 'catalog',
    description: 'A listing sync finished, successfully or not.',
    schema: z.strictObject({
      listingId: z.string().min(1),
      status: z.enum(['SUCCESS', 'FAILED', 'TIMEOUT', 'NOT_IMPLEMENTED']),
      durationMs: z.number().int().nonnegative().optional(),
    }),
    subject: (p) => p.listingId,
  }),
  'listing.values_changed': defineEvent({
    type: 'listing.values_changed',
    context: 'catalog',
    description: "Listing values a person sees (mode, quantity, buffer, sync state, fulfilment, price, offer, ASIN, sells from, business price) changed in one family; the sheet and the Matrix re-read those rows.",
    schema: z.strictObject({
      /** The family root. */
      productId: z.string().min(1),
      listings: z.array(z.strictObject({
        listingId: z.string().min(1),
        productId: z.string().min(1),
        version: z.number().int().nonnegative(),
      })).min(1).max(500),
      fields: z.array(z.enum([
        'quantityMode', 'quantity', 'stockBuffer', 'syncState', 'fulfilment', 'price', 'salePrice',
        'externalListingId', 'offer', 'fulfilmentSettings', 'offerDraft',
        /** "Sells from" (Step 2): the warehouses a listing sells from, in sale order. */
        'stockSource',
        /** Amazon Business (B2B): the business price and quantity tiers Nexus keeps for an Amazon listing. */
        'businessPrice',
      ])).min(1),
      reason: z.string().optional(),
    }),
    subject: (p) => p.productId,
  }),
  // Listing readiness rebuild §3 (2026-10-23) — published by apps/api/src/services/pim/readiness-events.ts after COMMIT,
  // once per family per transaction: by the one materializer (`reconcileFamilyReadiness`, so every rebuild path) and by a
  // pending mark that wrote rows (`markReadinessPending`). The Listing readiness page re-reads that family only.
  // Mirrors `ReadinessUpdatedPayload` (packages/shared/listing-readiness.ts).
  'readiness.updated': defineEvent({
    type: 'readiness.updated',
    context: 'catalog',
    description: "One family's readiness rows changed (rebuilt, or marked pending while it is re-checked); subscribers re-read that family.",
    schema: z.strictObject({
      /** The family root (the main product). */
      rootProductId: z.string().min(1),
    }),
    subject: (p) => p.rootProductId,
  }),
  'wizard.submitted': defineEvent({
    type: 'wizard.submitted',
    context: 'catalog',
    description: 'A listing wizard left DRAFT. Partitioned by product, not wizard: the product is the aggregate.',
    schema: z.strictObject({
      wizardId: z.string().min(1),
      productId: z.string().min(1),
      status: z.enum(['SUBMITTED', 'LIVE', 'FAILED']),
    }),
    subject: (p) => p.productId,
  }),

  // ── inventory ─────────────────────────────────────────────────────────────
  // EV.2. This context was EMPTY: the platform moved stock constantly and
  // published nothing about it. Everything that needed to react had to be
  // wired into cascadeQuantityToListings by hand, which is why there is one
  // push path and no second consumer. `sync.oversell.clamped` existed only as
  // an observability symptom raised at push time, per channel, after the fact.
  'inventory.stock_changed': defineEvent({
    type: 'inventory.stock_changed',
    context: 'inventory',
    description: 'Stock moved at a location. The atomic fact behind every quantity change.',
    schema: z.strictObject({
      productId: z.string().min(1),
      locationId: z.string().min(1),
      movementId: z.string().min(1),
      change: z.number().int(),
      quantityBefore: z.number().int().nonnegative(),
      quantityAfter: z.number().int().nonnegative(),
      /** quantityAfter minus reservations at this location. */
      available: z.number().int(),
      /** Product.totalStock after the move: SUM over WAREHOUSE locations — the
       *  merchant pool. FBA and channel-mirror locations are NOT in it. */
      poolTotal: z.number().int().nonnegative(),
      reason: z.string().min(1),
      orderId: z.string().min(1).nullable().optional(),
    }),
    subject: (p) => p.productId,
  }),
  // Step 3 (Owner D2 = B; several case sizes per SKU, Owner 2026-10-08). Published in the transaction (outbox) by
  // stock/stock-cases.service.ts: setCasesInTx (sealed counts at one location, reason 'count') and setCasePacks /
  // setFbaOwnersIfUnset (a SKU's case pack, reason 'case-pack', locationId null, counts []). A sale that opens a case
  // does not publish it: inventory.stock_changed already says the units moved.
  'inventory.cases_changed': defineEvent({
    type: 'inventory.cases_changed',
    context: 'inventory',
    description: 'Sealed cases were counted at a location, or a SKU\'s case pack (case sizes, case size and weight, FBA prep/label owner) changed.',
    schema: z.strictObject({
      productId: z.string().min(1),
      /** null = the case pack changed (no one location). */
      locationId: z.string().min(1).nullable(),
      /** A count: each case size whose sealed count changed at the location, before → after; [] for a case-pack change. */
      counts: z.array(z.strictObject({
        unitsPerCase: z.number().int().positive(),
        before: z.number().int().nonnegative(),
        after: z.number().int().nonnegative(),
      })),
      /** The SKU's case sizes after the change (units per case, biggest first); [] = no case size. */
      sizes: z.array(z.number().int().positive()),
      reason: z.enum(['count', 'case-pack']),
    }),
    subject: (p) => p.productId,
  }),
  // Stock W2-2 (docs/fulfillment-redesign/stock/plan.md §4). Declared with the StockTransfer table; the transfer
  // service (W2-3) publishes it in the transaction (outbox) on every status change of a transfer between two own
  // warehouses. The units themselves still move through inventory.stock_changed.
  'inventory.transfer_changed': defineEvent({
    type: 'inventory.transfer_changed',
    context: 'inventory',
    description: 'A stock transfer between two own warehouses changed status (ready, shipped, received, closed, cancelled).',
    schema: z.strictObject({
      transferId: z.string().min(1),
      status: z.enum(['DRAFT', 'READY', 'IN_TRANSIT', 'PARTLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED']),
      workspaceId: z.string().min(1),
    }),
    subject: (p) => p.transferId,
  }),
  'inventory.reserved': defineEvent({
    type: 'inventory.reserved',
    context: 'inventory',
    description: 'Stock was reserved against a location. HARD reservations reduce available; SOFT are advisory.',
    schema: z.strictObject({
      productId: z.string().min(1),
      reservationId: z.string().min(1),
      locationId: z.string().min(1),
      quantity: z.number().int().positive(),
      kind: z.enum(['HARD', 'SOFT']),
      availableAfter: z.number().int(),
      orderId: z.string().min(1).nullable().optional(),
    }),
    subject: (p) => p.productId,
  }),
  'inventory.reservation_released': defineEvent({
    type: 'inventory.reservation_released',
    context: 'inventory',
    description: 'A reservation was released back to available stock, by an operator or by TTL expiry.',
    schema: z.strictObject({
      productId: z.string().min(1),
      reservationId: z.string().min(1),
      quantity: z.number().int().positive(),
      kind: z.enum(['HARD', 'SOFT']),
      availableAfter: z.number().int(),
      reason: z.string().nullable().optional(),
    }),
    subject: (p) => p.productId,
  }),
  'inventory.reservation_consumed': defineEvent({
    type: 'inventory.reservation_consumed',
    context: 'inventory',
    description: 'A reservation was consumed — the stock it held actually left.',
    schema: z.strictObject({
      productId: z.string().min(1),
      reservationId: z.string().min(1),
      quantity: z.number().int().positive(),
      kind: z.enum(['HARD', 'SOFT']),
      orderId: z.string().min(1).nullable().optional(),
    }),
    subject: (p) => p.productId,
  }),
  'inventory.stockout': defineEvent({
    type: 'inventory.stockout',
    context: 'inventory',
    description: 'Available stock at a location crossed to zero. Detected before EV.2; never published until now.',
    schema: z.strictObject({
      productId: z.string().min(1),
      sku: z.string().min(1),
      // Nullable because the detector's own hook accepts a null location —
      // matching the real shape rather than inventing a value to satisfy a
      // schema. A fabricated id would partition wrongly and read as truth.
      locationId: z.string().min(1).nullable(),
      previousAvailable: z.number().int(),
      availableNow: z.number().int(),
    }),
    subject: (p) => p.productId,
  }),
  'inventory.stockout_cleared': defineEvent({
    type: 'inventory.stockout_cleared',
    context: 'inventory',
    description: 'Available stock rose above zero again, closing an open stockout.',
    schema: z.strictObject({
      productId: z.string().min(1),
      sku: z.string().min(1),
      locationId: z.string().min(1).nullable(),
      availableNow: z.number().int().positive(),
    }),
    subject: (p) => p.productId,
  }),
  'inventory.oversell_risk_detected': defineEvent({
    type: 'inventory.oversell_risk_detected',
    context: 'inventory',
    description:
      'A single channel is publishing more units than the merchant pool can cover. NOT the sum across ' +
      'channels — listing one pool on several channels is the intended model, so a sum would flag every ' +
      'healthy multi-channel product. The real risk is one listing promising more than exists, which is ' +
      'the window between stock dropping and that channel\'s push landing.',
    schema: z.strictObject({
      productId: z.string().min(1),
      sku: z.string().min(1),
      /** The merchant pool: Product.totalStock (WAREHOUSE locations only). */
      poolAvailable: z.number().int(),
      /** The largest single-channel promise, Amazon EU counted ONCE. */
      maxChannelCommitment: z.number().int().nonnegative(),
      /** maxChannelCommitment - poolAvailable. Always > 0 when this fires. */
      excessUnits: z.number().int().positive(),
      /** ONLY the listings that individually exceed the pool. */
      commitments: z.array(
        z.strictObject({
          listingId: z.string().min(1),
          channel: z.string().min(1),
          /** Null when several marketplaces share one commitment (Amazon EU). */
          marketplace: z.string().nullable(),
          quantity: z.number().int().nonnegative(),
          /** Marketplaces folded into this one commitment, for the operator. */
          sharedWith: z.array(z.string()).optional(),
        }),
      ),
    }),
    subject: (p) => p.productId,
  }),

  // ── operations ────────────────────────────────────────────────────────────
  // Source: listing-events.service.ts (bulk job progress rides the same bus today)
  'bulk.progress': defineEvent({
    type: 'bulk.progress',
    context: 'operations',
    description: 'Progress tick for a long-running bulk job.',
    schema: z.strictObject({
      jobId: z.string().min(1),
      processed: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      succeeded: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
    subject: (p) => p.jobId,
  }),
  'bulk.completed': defineEvent({
    type: 'bulk.completed',
    context: 'operations',
    description: 'A bulk job reached a terminal state.',
    schema: z.strictObject({ jobId: z.string().min(1), status: z.string().min(1) }),
    subject: (p) => p.jobId,
  }),

  // Source: apps/api/src/services/agents/change-record.service.ts and claude-trust.service.ts (MCP full control C8) —
  // what Claude's (and every approved) change did, so the bell can say "Claude ran 40 price changes (auto)". Ids,
  // names and counts only: never a tool's arguments, a value it wrote or money.
  'agent.change.executed': defineEvent({
    type: 'agent.change.executed',
    context: 'operations',
    description: 'An approved change ran and was recorded (AgentChange): which tool, through which door, decided how.',
    schema: z.strictObject({
      changeId: z.string().min(1),
      approvalId: z.string().min(1),
      /** The tool's name (set-price). */
      tool: z.string().min(1),
      /** The door the request came through: app | claude | fleet | system. */
      via: z.string().min(1),
      /** Who decided: nexus (a person) | auto (the business's rule) | claude-confirm; null when not recorded. */
      decisionVia: z.string().nullable(),
    }),
    subject: (p) => p.changeId,
  }),
  'agent.change.undone': defineEvent({
    type: 'agent.change.undone',
    context: 'operations',
    description: 'A recorded change was put back: the undo request that did it ran.',
    schema: z.strictObject({ changeId: z.string().min(1), undoneByApprovalId: z.string().min(1) }),
    subject: (p) => p.changeId,
  }),
  'agent.autorun.paused': defineEvent({
    type: 'agent.autorun.paused',
    context: 'operations',
    description: "Claude's changes that run by rule were paused in a business, by a person or by Nexus after too many failures.",
    schema: z.strictObject({
      /** The business's brake row (AgentAutonomy.id). */
      autonomyId: z.string().min(1),
      /** True when Nexus paused it itself (stale or failed rule-runs). */
      automatic: z.boolean(),
      /** The stale or failed rule-runs in the hour that triggered an automatic pause; null for a person's pause. */
      failures: z.number().int().nonnegative().nullable(),
      /** Changes that were waiting to run by rule and went back to a person. */
      handedBack: z.number().int().nonnegative(),
    }),
    subject: (p) => p.autonomyId,
  }),

  // ── fulfillment ───────────────────────────────────────────────────────────
  // Source: inbound-events.service.ts
  'inbound.created': defineEvent({
    type: 'inbound.created',
    context: 'fulfillment',
    description: 'An inbound shipment was created.',
    schema: z.strictObject({ shipmentId: z.string().min(1) }),
    subject: (p) => p.shipmentId,
  }),
  'inbound.updated': defineEvent({
    type: 'inbound.updated',
    context: 'fulfillment',
    description: 'An inbound shipment changed.',
    schema: z.strictObject({ shipmentId: z.string().min(1), reason: z.string().optional() }),
    subject: (p) => p.shipmentId,
  }),
  'inbound.received': defineEvent({
    type: 'inbound.received',
    context: 'fulfillment',
    description: 'An inbound shipment was received into stock.',
    schema: z.strictObject({ shipmentId: z.string().min(1) }),
    subject: (p) => p.shipmentId,
  }),
  'inbound.discrepancy': defineEvent({
    type: 'inbound.discrepancy',
    context: 'fulfillment',
    description: 'A received inbound shipment did not match what was expected.',
    schema: z.strictObject({ shipmentId: z.string().min(1) }),
    subject: (p) => p.shipmentId,
  }),
  'inbound.cancelled': defineEvent({
    type: 'inbound.cancelled',
    context: 'fulfillment',
    description: 'An inbound shipment was cancelled.',
    schema: z.strictObject({ shipmentId: z.string().min(1) }),
    subject: (p) => p.shipmentId,
  }),
  // Step 4 Send to FBA (2026-10-07). Published in the transaction that moves the plan (publishEvent(tx, …)): the runner
  // at each status / step change, the send service (create, cancel, choice), the ship service (Shipped) and the
  // 15-min status poll (SHIPPED → AT_AMAZON → CLOSED). The web maps it to a Matrix re-read of the FBA cell and the
  // plans drawer. `status` / `step` are @nexus/shared/fba-send's FBA_PLAN_STATUSES / FBA_PLAN_STEPS words.
  'fba.plan_changed': defineEvent({
    type: 'fba.plan_changed',
    context: 'fulfillment',
    description: 'A Send to FBA plan changed status or step (created, a step ran, waiting for a choice, confirmed, shipped, at Amazon, failed, cancelled).',
    schema: z.strictObject({
      /** FbaInboundPlanV2.id */
      planId: z.string().min(1),
      /** The plan's status after the change. */
      status: z.string().min(1).max(40),
      /** The step running or next; null when none. */
      step: z.string().min(1).max(40).nullable(),
      /** The SKUs (product ids) in the plan, so pages showing them re-read. */
      productIds: z.array(z.string().min(1)).max(200),
    }),
    subject: (p) => p.planId,
  }),
  // Outbound visual pass B5d (visual/notes/P3-backend.md PR5d). The FBA automation's daily run (or a person's Run now)
  // finished: published in the transaction that closes the run row (DONE / SKIPPED / FAILED). The FBA pages re-read.
  'fba.automation_run': defineEvent({
    type: 'fba.automation_run',
    context: 'fulfillment',
    description: 'An FBA automation run finished (done, skipped on stale data, or failed).',
    schema: z.strictObject({
      /** FbaAutomationRun.id */
      runId: z.string().min(1),
      /** FbaAutomationRule.id */
      ruleId: z.string().min(1),
      status: z.enum(['DONE', 'SKIPPED', 'FAILED']),
      /** Proposals the run left (PENDING or OBSERVED). */
      proposals: z.number().int().min(0),
      /** SKUs it skipped (stale inbound, rule off, inbound stuck, no case size). */
      skipped: z.number().int().min(0),
    }),
    subject: (p) => p.runId,
  }),
  // B5d — an FBA automation proposal changed: made by a run, edited, approved into a DRAFT (planId), skipped, undone or
  // expired. Published in the transaction that changes it. `status` is the proposal's status after the change.
  'fba.proposal_changed': defineEvent({
    type: 'fba.proposal_changed',
    context: 'fulfillment',
    description: 'An FBA automation proposal was made, edited, approved into a draft, skipped, undone or expired.',
    schema: z.strictObject({
      /** FbaAutomationProposal.id */
      proposalId: z.string().min(1),
      /** FbaAutomationRule.id */
      ruleId: z.string().min(1),
      status: z.enum(['PENDING', 'OBSERVED', 'APPROVED', 'SKIPPED', 'EXPIRED']),
      /** The DRAFT plan an approve made or added to (FbaInboundPlanV2.id); null otherwise. */
      planId: z.string().min(1).nullable(),
      /** The SKUs (product ids) on the proposal, so pages showing them re-read. */
      productIds: z.array(z.string().min(1)).max(200),
    }),
    subject: (p) => p.proposalId,
  }),
  // FBA v3 FB-4. A SKU's supply level (@nexus/shared/supply-status: OUT, CRITICAL, LOW, OK, OVER) or the page of its
  // next step changed. Published by apps/api/src/services/supply/supply-change.service.ts after the change committed
  // (a stock movement, the replenishment recompute, an inbound receive, an FBA plan, the Amazon inventory sync), in a
  // short transaction of its own. `from` is the last published status; null when none is in the outbox (first seen, or
  // pruned). Numbers alone (cover days, units) never publish. Kill switch NEXUS_DISABLE_SUPPLY_STATUS=1.
  'supply.status_changed': defineEvent({
    type: 'supply.status_changed',
    context: 'fulfillment',
    description: 'A SKU\'s supply level or the page of its next step changed (Out, Critical, Low, OK, Over).',
    schema: z.strictObject({
      productId: z.string().min(1),
      sku: z.string().min(1),
      from: z.strictObject({
        level: z.enum(['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER']),
        nextPage: z.enum(['replenishment', 'inbound', 'stock', 'outbound']).nullable(),
      }).nullable(),
      to: z.strictObject({
        level: z.enum(['OUT', 'CRITICAL', 'LOW', 'OK', 'OVER']),
        nextPage: z.enum(['replenishment', 'inbound', 'stock', 'outbound']).nullable(),
        /** The next step in one sentence (SupplyNext.words). */
        nextWords: z.string().min(1).max(500),
      }),
      cause: z.enum(['movement', 'recompute', 'receive', 'fba_plan', 'amazon_inventory']),
      /** ISO time the status was computed. */
      at: z.iso.datetime(),
    }),
    subject: (p) => p.productId,
  }),
  // Outbound R1 (notes/P4-removals-batches-plan.md §A6). Published in the transaction that changes an FBA removal
  // (publishEvent(tx, …), outbox): created, edited, sent, Amazon's feed result, a report sync changed it. `status` is
  // @nexus/shared/fba-removal's FBA_REMOVAL_STATUSES word. No publisher yet: R2 (send) and R3 (sync) add them.
  'fba.removal_changed': defineEvent({
    type: 'fba.removal_changed',
    context: 'fulfillment',
    description: 'An FBA removal order changed (created, edited, sent, accepted or rejected by Amazon, status from Amazon\'s report).',
    schema: z.strictObject({
      /** FbaRemovalOrder.id */
      removalId: z.string().min(1),
      status: z.enum(['DRAFT', 'SENDING', 'SENT', 'REJECTED', 'PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'FAILED']),
      /** The SKUs (product ids) on the removal, so pages showing them re-read. */
      productIds: z.array(z.string().min(1)).max(200),
    }),
    subject: (p) => p.removalId,
  }),
  // Outbound R1 (§A5–A6). Published by the report sync (R3) when a removal parcel is new or changed. Inbound subscribes
  // and makes or updates ONE InboundShipment per removalShipmentId; stock rises only at Inbound's receive.
  'fba.removal_shipment': defineEvent({
    type: 'fba.removal_shipment',
    context: 'fulfillment',
    description: 'Amazon shipped (or updated) a parcel of an FBA removal back to one of our warehouses.',
    schema: z.strictObject({
      /** FbaRemovalOrder.id */
      removalId: z.string().min(1),
      /** FbaRemovalShipment.id */
      removalShipmentId: z.string().min(1),
    }),
    subject: (p) => p.removalShipmentId,
  }),
  // Source: outbound-events.service.ts
  'shipment.created': defineEvent({
    type: 'shipment.created',
    context: 'fulfillment',
    // Outbound T7 — written by createOrderShipmentInTx (the one shipment creator: single, bulk, Buy Shipping, split,
    // create-and-ship) in the creating transaction, through the outbox: a rolled-back create publishes nothing.
    // The added fields are optional so an older event still parses (version 1 kept).
    description: 'An outbound shipment was created (a root shipment or a split child).',
    schema: z.strictObject({
      shipmentId: z.string().min(1),
      orderId: z.string().min(1).nullable().optional(),
      /** Warehouse it ships from; null when none resolved. */
      warehouseId: z.string().min(1).nullable().optional(),
      /** SENDCLOUD, AMAZON_BUY_SHIPPING, MANUAL … */
      carrierCode: z.string().min(1).max(40).optional(),
      /** The parcel set's root for a split child; null for a root shipment. */
      splitFromShipmentId: z.string().min(1).nullable().optional(),
      /** Which path created it: outbound, bulk, buy-shipping, split, ship. */
      source: z.string().min(1).max(40).optional(),
    }),
    subject: (p) => p.shipmentId,
  }),
  'shipment.updated': defineEvent({
    type: 'shipment.updated',
    context: 'fulfillment',
    description: 'An outbound shipment changed status.',
    schema: z.strictObject({ shipmentId: z.string().min(1), status: z.string().optional() }),
    subject: (p) => p.shipmentId,
  }),
  'shipment.deleted': defineEvent({
    type: 'shipment.deleted',
    context: 'fulfillment',
    description: 'An outbound shipment was deleted.',
    schema: z.strictObject({ shipmentId: z.string().min(1) }),
    subject: (p) => p.shipmentId,
  }),
  // Outbound B1 (notes/P4-removals-batches-plan.md §B5). Published in the transaction that changes a pick batch
  // (publishEvent(tx, …), outbox): created, started, picker / mode changed, shipments taken out, picked, cancelled.
  // `status` is @nexus/shared/pick-batch's PICK_BATCH_STATUSES word; `shipmentIds` are the shipments the change touched
  // (all of the batch's on create, pick and cancel), so pages showing them re-read.
  'pick_batch.changed': defineEvent({
    type: 'pick_batch.changed',
    context: 'fulfillment',
    description: 'A pick batch changed (created, started, assigned, shipments taken out, picked, cancelled).',
    schema: z.strictObject({
      /** PickBatch.id */
      batchId: z.string().min(1),
      status: z.enum(['OPEN', 'PICKING', 'PICKED', 'CANCELLED']),
      warehouseId: z.string().min(1),
      shipmentIds: z.array(z.string().min(1)).max(500),
    }),
    subject: (p) => p.batchId,
  }),
  'tracking.event': defineEvent({
    type: 'tracking.event',
    context: 'fulfillment',
    description: 'A carrier tracking event landed for a shipment.',
    schema: z.strictObject({ shipmentId: z.string().min(1), code: z.string().min(1) }),
    subject: (p) => p.shipmentId,
  }),
  'order.shipped': defineEvent({
    type: 'order.shipped',
    context: 'fulfillment',
    // Outbound T7 — once per order: written by ship-shipment.service.ts (the one SHIPPED writer, also the carrier's
    // first scan) in the transaction whose set-once write of Order.shippedAt changed the row (the order row is locked,
    // so two parcels shipped at once give one event). Through the outbox. Added fields optional (version 1 kept).
    description: 'An order was shipped (its first shipment left). Partitioned by order so it stays ordered against the order lifecycle.',
    schema: z.strictObject({
      orderId: z.string().min(1),
      /** The shipment whose leaving shipped the order. */
      shipmentId: z.string().min(1).optional(),
      channel: z.string().optional(),
      /** ISO time it left (Order.shippedAt). */
      shippedAt: z.iso.datetime().optional(),
      /** The order's shipments that had left at that moment. */
      shipmentIds: z.array(z.string().min(1)).max(200).optional(),
    }),
    subject: (p) => p.orderId,
  }),

  // ── orders ────────────────────────────────────────────────────────────────
  // Source: order-events.service.ts
  'order.created': defineEvent({
    type: 'order.created',
    context: 'orders',
    description: 'An order was created on any channel. Carries enough to increment a tile optimistically.',
    schema: z.strictObject({
      orderId: z.string().min(1),
      channel: z.string().min(1),
      channelOrderId: z.string().optional(),
      marketplace: z.string().nullable().optional(),
      fulfillmentMethod: z.string().nullable().optional(),
      totalPriceCents: z.number().int().optional(),
      currencyCode: z.string().nullable().optional(),
    }),
    subject: (p) => p.orderId,
  }),
  'order.updated': defineEvent({
    type: 'order.updated',
    context: 'orders',
    description: 'An order changed.',
    schema: z.strictObject({
      orderId: z.string().min(1),
      channel: z.string().min(1),
      status: z.string().optional(),
      marketplace: z.string().nullable().optional(),
    }),
    subject: (p) => p.orderId,
  }),
  'order.cancelled': defineEvent({
    type: 'order.cancelled',
    context: 'orders',
    description: 'An order was cancelled.',
    schema: z.strictObject({
      orderId: z.string().min(1),
      channel: z.string().optional(),
      marketplace: z.string().nullable().optional(),
      totalPriceCents: z.number().int().optional(),
    }),
    subject: (p) => p.orderId,
  }),
  'customer.message.sent': defineEvent({
    type: 'customer.message.sent',
    context: 'orders',
    description:
      'A message to a buyer went through the buyer-message door (MCP full control 07 O11). Ids, channel, route and outcome only: never its text or the buyer.',
    // Messages (2026-12-24): a chat may have no order, and there are more routes. A process of the release before this one
    // refuses the new shape, so the send service publishes this event only for the old shape until the next release
    // (services/messages/send.service.ts, `sentEventOf`).
    schema: z.strictObject({
      messageId: z.string().min(1),
      orderId: z.string().min(1).nullable().optional(),
      threadId: z.string().min(1).optional(),
      channel: z.string().min(1),
      route: z.enum(['EMAIL', 'AMAZON', 'EBAY', 'AMAZON_MAIL', 'ETSY', 'INSTAGRAM', 'MESSENGER']),
      outcome: z.enum(['SENT', 'DRY_RUN', 'SUPPRESSED', 'FAILED', 'UNKNOWN']),
    }),
    subject: (p) => p.orderId ?? p.messageId,
  }),
  // The Messages page's live hints (services/message-events.service.ts). Ids only: never a buyer's words or name.
  'message.received': defineEvent({
    type: 'message.received',
    context: 'orders',
    description: 'A buyer wrote: a new incoming message was stored in a chat. The page reads the chat again.',
    schema: z.strictObject({ threadId: z.string().min(1), channel: z.string().min(1), marketplace: z.string().nullable().optional() }),
    subject: (p) => p.threadId,
  }),
  'message.thread.changed': defineEvent({
    type: 'message.thread.changed',
    context: 'orders',
    description: 'A chat with a buyer changed (state, owner, a message of ours); the page reads it again.',
    schema: z.strictObject({ threadId: z.string().min(1) }),
    subject: (p) => p.threadId,
  }),
  'message.writing': defineEvent({
    type: 'message.writing',
    context: 'orders',
    description: 'A person of the team is writing an answer in a chat right now; shown for a few seconds, stored nowhere.',
    schema: z.strictObject({ threadId: z.string().min(1), userId: z.string().min(1) }),
    subject: (p) => p.threadId,
  }),
  'refund.issued': defineEvent({
    type: 'refund.issued',
    context: 'orders',
    description:
      'A refund of a return went through (MCP full control 07 O12): on its channel, or recorded as done there (SKIPPED), or left to finish in the channel\'s back office (OK_MANUAL_REQUIRED, NOT_IMPLEMENTED). Ids, channel and outcome only: never the amount or the buyer. A channel failure publishes none.',
    schema: z.strictObject({
      refundId: z.string().min(1),
      returnId: z.string().min(1),
      orderId: z.string().min(1).nullable(),
      channel: z.string().min(1),
      outcome: z.enum(['OK', 'OK_MANUAL_REQUIRED', 'NOT_IMPLEMENTED', 'SKIPPED']),
    }),
    subject: (p) => p.returnId,
  }),
  'invoice.issued': defineEvent({
    type: 'invoice.issued',
    context: 'orders',
    description:
      'A fiscal number was taken (MCP full control 07 O14): an invoice for an order, or a credit note (nota di credito) for a refund, in the business\'s own series. Ids and the number only: never an amount or the buyer. Nothing was sent to SDI.',
    schema: z.strictObject({
      kind: z.enum(['INVOICE', 'CREDIT_NOTE']),
      documentId: z.string().min(1),
      number: z.string().min(1),
      orderId: z.string().min(1).nullable(),
      refundId: z.string().min(1).nullable(),
    }),
    subject: (p) => p.documentId,
  }),
  'return.created': defineEvent({
    type: 'return.created',
    context: 'orders',
    description: 'A return was opened against an order.',
    schema: z.strictObject({
      returnId: z.string().min(1),
      orderId: z.string().min(1).nullable().optional(),
      channel: z.string().min(1),
    }),
    subject: (p) => p.returnId,
  }),

  // ── analytics ─────────────────────────────────────────────────────────────
  // Source: order-events.service.ts — a different context sharing one bus.
  'analytics.salesReport.refreshed': defineEvent({
    type: 'analytics.salesReport.refreshed',
    context: 'analytics',
    description: 'The Amazon T+1 sales-report ingest finished for a day.',
    schema: z.strictObject({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      marketplacesProcessed: z.number().int().nonnegative(),
    }),
    subject: (p) => p.day,
  }),
  'sales.drift.detected': defineEvent({
    type: 'sales.drift.detected',
    context: 'analytics',
    description: 'Per-day revenue disagrees beyond tolerance across the order / aggregate / financial stores.',
    schema: z.strictObject({
      day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      marketplace: z.string().nullable(),
      orderSumCents: z.number().int(),
      aggregateSumCents: z.number().int(),
      deltaCents: z.number().int(),
      deltaPct: z.number(),
      financialSumCents: z.number().int().optional(),
      driftPairs: z
        .array(
          z.strictObject({
            a: z.enum(['order', 'aggregate', 'financial']),
            b: z.enum(['order', 'aggregate', 'financial']),
            deltaCents: z.number().int(),
            deltaPct: z.number(),
          }),
        )
        .optional(),
    }),
    subject: (p) => p.day,
  }),

  // ── observability ─────────────────────────────────────────────────────────
  // Source: order-events.service.ts (sync.*) and sync-logs-events.service.ts
  'sync.dlq.threshold': defineEvent({
    type: 'sync.dlq.threshold',
    context: 'observability',
    description: 'The SP-API dead-letter queue met or exceeded its depth threshold — pushes are bouncing.',
    schema: z.strictObject({
      depth: z.number().int().nonnegative(),
      threshold: z.number().int().nonnegative(),
      queueArn: z.string().nullable(),
    }),
    subject: (p) => p.queueArn ?? 'dlq',
  }),
  'sync.latency.breach': defineEvent({
    type: 'sync.latency.breach',
    context: 'observability',
    description: "A channel's p95 outbound latency exceeded its threshold.",
    schema: z.strictObject({
      channel: z.string().min(1),
      p95Ms: z.number().nonnegative(),
      thresholdMs: z.number().nonnegative(),
      window: z.string().min(1),
    }),
    subject: (p) => p.channel,
  }),
  'sync.realtime.degraded': defineEvent({
    type: 'sync.realtime.degraded',
    context: 'observability',
    description: 'The dispatch path fell back to cron-only, or a channel lost its notification token.',
    schema: z.strictObject({ reason: z.string().min(1) }),
    subject: () => 'realtime',
  }),
  'sync.oversell.clamped': defineEvent({
    type: 'sync.oversell.clamped',
    context: 'observability',
    description: 'An outbound quantity push was clamped to the backing pool — an oversell was prevented.',
    schema: z.strictObject({
      sku: z.string().min(1),
      channel: z.string().min(1),
      marketplace: z.string().nullable().optional(),
      requested: z.number().int(),
      clampedTo: z.number().int(),
      available: z.number().int(),
    }),
    subject: (p) => p.sku,
  }),
  'sync.reconcile.drift': defineEvent({
    type: 'sync.reconcile.drift',
    context: 'observability',
    description: 'Per-channel inventory drift exceeded its percentage threshold.',
    schema: z.strictObject({
      channel: z.string().min(1),
      marketplace: z.string().nullable().optional(),
      metric: z.string().min(1),
      driftPct: z.number(),
    }),
    subject: (p) => p.channel,
  }),
  'sync.drift.cumulative': defineEvent({
    type: 'sync.drift.cumulative',
    context: 'observability',
    description: 'Absolute unit drift across a rolling window breached its limit.',
    schema: z.strictObject({
      channel: z.string().min(1),
      absDriftUnits: z.number().int().nonnegative(),
      windowHours: z.number().int().positive(),
    }),
    subject: (p) => p.channel,
  }),
  'sync.conflict.stale': defineEvent({
    type: 'sync.conflict.stale',
    context: 'observability',
    description: 'Unresolved channel-stock conflicts older than the age threshold were detected.',
    schema: z.strictObject({
      count: z.number().int().nonnegative(),
      olderThanDays: z.number().int().nonnegative(),
    }),
    subject: () => 'conflicts',
  }),
  'api-call.recorded': defineEvent({
    type: 'api-call.recorded',
    context: 'observability',
    description: 'One outbound marketplace API call was recorded, with its latency and outcome.',
    schema: z.strictObject({
      id: z.string().min(1),
      channel: z.string().min(1),
      marketplace: z.string().nullable(),
      operation: z.string().min(1),
      statusCode: z.number().int().nullable(),
      success: z.boolean(),
      latencyMs: z.number().nonnegative(),
      errorType: z.string().nullable(),
      errorMessage: z.string().nullable(),
    }),
    subject: (p) => p.channel,
  }),

  // ── channel ───────────────────────────────────────────────────────────────
  // Source: order-events.service.ts — marketplace-side facts, a third context on that bus.
  'competitive.buyBoxLost': defineEvent({
    type: 'competitive.buyBoxLost',
    context: 'channel',
    description: 'ANY_OFFER_CHANGED showed our seller no longer holds the buy box.',
    schema: z.strictObject({
      asin: z.string().min(1),
      marketplaceId: z.string().min(1),
      ourPrice: z.number().nullable(),
      winnerPrice: z.number().nullable(),
      currency: z.string().min(1),
      winnerSellerId: z.string().nullable(),
      winnerFulfillmentType: z.string().nullable(),
    }),
    subject: (p) => p.asin,
  }),
  'listing.suppressed': defineEvent({
    type: 'listing.suppressed',
    context: 'channel',
    description: 'LISTINGS_ITEM_STATUS_CHANGE showed one of our listings became non-buyable.',
    schema: z.strictObject({
      asin: z.string().min(1),
      sku: z.string().min(1),
      marketplaceId: z.string().min(1),
      status: z.string().min(1),
    }),
    subject: (p) => p.sku,
  }),
  'feed.processing.finished': defineEvent({
    type: 'feed.processing.finished',
    context: 'channel',
    description: 'FEED_PROCESSING_FINISHED resolved for a submitted feed.',
    schema: z.strictObject({
      feedId: z.string().min(1),
      processingStatus: z.string().min(1),
      jobId: z.string().nullable(),
      productId: z.string().nullable(),
    }),
    subject: (p) => p.feedId,
  }),
  'flat_file_feed.status_changed': defineEvent({
    type: 'flat_file_feed.status_changed',
    context: 'channel',
    description: 'A JSON_LISTINGS_FEED submission changed status.',
    schema: z.strictObject({
      feedId: z.string().min(1),
      processingStatus: z.string().min(1),
      marketplace: z.string().nullable(),
      productType: z.string().nullable(),
      messagesWithError: z.number().int().nullable(),
      terminal: z.boolean(),
    }),
    subject: (p) => p.feedId,
  }),
  'publication.status_changed': defineEvent({
    type: 'publication.status_changed',
    context: 'channel',
    description: 'A product sheet publication changed status (sent, waiting for the channel, settled); open sheets and the publish history refetch.',
    schema: z.strictObject({
      publicationId: z.string().min(1),
      batchId: z.string().nullable().optional(),
      productId: z.string().min(1),
      channel: z.string().min(1),
      marketplace: z.string().min(1),
      accountId: z.string().min(1),
      aliasKey: z.string(),
      status: z.string().min(1),
      terminal: z.boolean(),
    }),
    subject: (p) => p.publicationId,
  }),
  'ebay_push.status_changed': defineEvent({
    type: 'ebay_push.status_changed',
    context: 'channel',
    description: 'An eBay feed-mode push job resolved.',
    schema: z.strictObject({
      jobId: z.string().min(1),
      taskId: z.string().min(1),
      status: z.string().min(1),
      pushed: z.number().int().nonnegative(),
      failed: z.number().int().nonnegative(),
    }),
    subject: (p) => p.jobId,
  }),
  'account.health.changed': defineEvent({
    type: 'account.health.changed',
    context: 'channel',
    description: 'ACCOUNT_STATUS_CHANGED — suspension, warning or policy violation. Account-level outage.',
    schema: z.strictObject({
      accountStatus: z.string().min(1),
      marketplaceId: z.string().min(1),
      message: z.string().optional(),
    }),
    subject: (p) => p.marketplaceId,
  }),

  // ── advertising ───────────────────────────────────────────────────────────
  // Source: marketing-events.service.ts
  'campaign.mutated': defineEvent({
    type: 'campaign.mutated',
    context: 'advertising',
    description: 'A campaign on any channel was created, updated, status-changed or deleted.',
    schema: z.strictObject({
      campaignId: z.string().min(1),
      channel: z.string().min(1),
      action: z.enum(['created', 'updated', 'status', 'deleted']),
    }),
    subject: (p) => p.campaignId,
  }),
  'campaign.metrics.refreshed': defineEvent({
    type: 'campaign.metrics.refreshed',
    context: 'advertising',
    description: 'Daily performance metrics were refreshed for a channel/marketplace window.',
    schema: z.strictObject({
      channel: z.string().min(1),
      marketplace: z.string().nullable().optional(),
      rows: z.number().int().nonnegative(),
    }),
    subject: (p) => p.channel,
  }),
  'budget.rebalanced': defineEvent({
    type: 'budget.rebalanced',
    context: 'advertising',
    description: 'A cross-channel budget pool finished a rebalance.',
    schema: z.strictObject({
      budgetId: z.string().min(1),
      dryRun: z.boolean(),
      totalShiftCents: z.number().int(),
    }),
    subject: (p) => p.budgetId,
  }),
  'rule.executed': defineEvent({
    type: 'rule.executed',
    context: 'advertising',
    description: 'A marketing-domain automation rule executed.',
    schema: z.strictObject({
      ruleId: z.string().min(1),
      executionId: z.string().min(1),
      status: z.string().min(1),
    }),
    subject: (p) => p.ruleId,
  }),
  // Source: ads-execution-events.service.ts
  'automation.rule.fired': defineEvent({
    type: 'automation.rule.fired',
    context: 'advertising',
    description:
      'An advertising automation rule fired. executionId is null for CAP_EXCEEDED — a cap refusal is not work, ' +
      'so it persists no execution row, but the event still fires so a capped rule stays visible.',
    schema: z.strictObject({
      executionId: z.string().min(1).nullable(),
      ruleId: z.string().min(1),
      ruleName: z.string(),
      trigger: z.string(),
      status: z.enum(['SUCCESS', 'PARTIAL', 'FAILED', 'DRY_RUN', 'CAP_EXCEEDED']),
      dryRun: z.boolean(),
      durationMs: z.number().nonnegative().nullable(),
      marketplace: z.string().nullable(),
      campaignId: z.string().nullable(),
      campaignName: z.string().nullable(),
      externalCampaignId: z.string().nullable(),
      actionCount: z.number().int().nonnegative(),
    }),
    subject: (p) => p.ruleId,
  }),
  // Source: apps/api/src/services/advertising/bid-brain/shadow.ts (BID BRAIN BB-10)
  'ads.bid-brain.run-completed': defineEvent({
    type: 'ads.bid-brain.run-completed',
    context: 'advertising',
    description:
      'A bid brain run wrote to the campaigns it owns: each keyword bid and placement write it queued or sent, with the ' +
      'action-log row auto-undo judges later. Published only when the run wrote something; the brain never undoes itself.',
    schema: z.strictObject({
      runId: z.string().min(1),
      mode: z.enum(['off', 'shadow', 'live']),
      campaignIds: z.array(z.string().min(1)),
      writes: z.array(z.strictObject({
        actionLogId: z.string().min(1).nullable(),
        entityId: z.string().min(1),
        field: z.enum(['bid', 'placementBidding']),
        from: z.number().nullable(),
        to: z.number().nullable(),
      })),
    }),
    subject: (p) => p.runId,
  }),

  // ── purchasing ────────────────────────────────────────────────────────────
  // Source: po-events.service.ts
  'po.created': defineEvent({
    type: 'po.created',
    context: 'purchasing',
    description: 'A purchase order was created.',
    schema: z.strictObject({ poId: z.string().min(1), poNumber: z.string().min(1) }),
    subject: (p) => p.poId,
  }),
  'po.transitioned': defineEvent({
    type: 'po.transitioned',
    context: 'purchasing',
    description: 'A purchase order moved between statuses.',
    schema: z.strictObject({
      poId: z.string().min(1),
      poNumber: z.string().min(1),
      fromStatus: z.string().min(1),
      toStatus: z.string().min(1),
    }),
    subject: (p) => p.poId,
  }),
  'po.updated': defineEvent({
    type: 'po.updated',
    context: 'purchasing',
    description: 'A purchase order changed.',
    schema: z.strictObject({ poId: z.string().min(1), reason: z.string().optional() }),
    subject: (p) => p.poId,
  }),
  'po.deleted': defineEvent({
    type: 'po.deleted',
    context: 'purchasing',
    description: 'A purchase order was deleted.',
    schema: z.strictObject({ poId: z.string().min(1) }),
    subject: (p) => p.poId,
  }),
  'po.restored': defineEvent({
    type: 'po.restored',
    context: 'purchasing',
    description: 'A deleted purchase order was restored.',
    schema: z.strictObject({ poId: z.string().min(1) }),
    subject: (p) => p.poId,
  }),
  'po.received': defineEvent({
    type: 'po.received',
    context: 'purchasing',
    description: 'A purchase order was received against an inbound shipment.',
    schema: z.strictObject({ poId: z.string().min(1), shipmentId: z.string().min(1) }),
    subject: (p) => p.poId,
  }),

  // ── reviews ───────────────────────────────────────────────────────────────
  // Source: review-events.service.ts
  'review.created': defineEvent({
    type: 'review.created',
    context: 'reviews',
    description: 'A product review landed on any channel.',
    schema: z.strictObject({
      reviewId: z.string().min(1),
      channel: z.string().min(1),
      marketplace: z.string().nullable().optional(),
      rating: z.number().nullable().optional(),
      label: z.enum(['POSITIVE', 'NEUTRAL', 'NEGATIVE']).nullable().optional(),
      productId: z.string().nullable().optional(),
    }),
    subject: (p) => p.reviewId,
  }),
  'review.negative': defineEvent({
    type: 'review.negative',
    context: 'reviews',
    description: 'Fired in addition to review.created when sentiment is NEGATIVE or rating <= 2.',
    schema: z.strictObject({
      reviewId: z.string().min(1),
      channel: z.string().min(1),
      marketplace: z.string().nullable().optional(),
      rating: z.number().nullable().optional(),
      productId: z.string().nullable().optional(),
      productName: z.string().nullable().optional(),
      excerpt: z.string().optional(),
    }),
    subject: (p) => p.reviewId,
  }),
  'review.spike.detected': defineEvent({
    type: 'review.spike.detected',
    context: 'reviews',
    description: 'An abnormal rate of reviews was detected for a product or category.',
    schema: z.strictObject({
      spikeId: z.string().min(1),
      productId: z.string().nullable(),
      marketplace: z.string().min(1),
      category: z.string().min(1),
      multiplier: z.number().nullable(),
    }),
    subject: (p) => p.spikeId,
  }),
  'review.responded': defineEvent({
    type: 'review.responded',
    context: 'reviews',
    description: 'A response was posted to a review.',
    schema: z.strictObject({ reviewId: z.string().min(1), channel: z.string().min(1) }),
    subject: (p) => p.reviewId,
  }),
} as const satisfies Record<string, EventDefinition>

// ── derived types + lookups ─────────────────────────────────────────────────

export type EventType = keyof typeof EVENTS

/** The validated payload type for one event type. */
export type EventPayload<T extends EventType> = z.infer<(typeof EVENTS)[T]['schema']>

/** Every registered type, sorted. Used by the pre-push contract guard. */
export const EVENT_TYPES: readonly EventType[] = Object.freeze(
  (Object.keys(EVENTS) as EventType[]).sort(),
)

export function isEventType(type: string): type is EventType {
  return Object.prototype.hasOwnProperty.call(EVENTS, type)
}

export function getEventDefinition(type: string): EventDefinition {
  if (!isEventType(type)) {
    throw new Error(
      `Unknown event type "${type}". Every event must be declared in packages/events/catalog.ts — ` +
        `publishing an undeclared event is what the contract exists to prevent.`,
    )
  }
  return EVENTS[type] as EventDefinition
}

/**
 * Validate a payload against its declared schema. Strict: an unknown key is a
 * failure, not a silent strip.
 */
export function parseEventPayload<T extends EventType>(type: T, payload: unknown): EventPayload<T> {
  const def = getEventDefinition(type)
  const result = def.schema.safeParse(payload)
  if (!result.success) {
    const detail = result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')
    throw new Error(`Invalid payload for event "${type}": ${detail}`)
  }
  return result.data as EventPayload<T>
}

/** Derive the partition key for an already-validated payload. */
export function deriveSubject<T extends EventType>(type: T, payload: EventPayload<T>): string {
  const def = getEventDefinition(type)
  const subject = def.subject(payload)
  if (typeof subject !== 'string' || subject.length === 0) {
    throw new Error(`Event "${type}" derived an empty subject; a subject is the partition key and cannot be blank.`)
  }
  return subject
}

export function eventsByContext(context: EventContext): EventDefinition[] {
  return (Object.values(EVENTS) as EventDefinition[]).filter((d) => d.context === context)
}
