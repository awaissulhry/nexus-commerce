// EV.0 — contract invariants.
//
// These are not tests of behaviour; they are the properties the catalogue has
// to hold for anything downstream to be safe. Each one has a failure mode that
// would otherwise show up as a silent production defect.

import { describe, it, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  EVENTS,
  EVENT_TYPES,
  getEventDefinition,
  parseEventPayload,
  deriveSubject,
  isEventType,
  eventsByContext,
  type EventDefinition,
} from './catalog.js'
import { eventEnvelopeSchema, parseEventEnvelope, serialiseEnvelope, deserialiseEnvelope } from './envelope.js'

const defs = Object.values(EVENTS) as EventDefinition[]

describe('catalogue shape', () => {
  it('registers every event under its own type string', () => {
    // A key that disagrees with its `type` makes lookup-by-type return the
    // wrong definition — and every consumer dispatches on `type`.
    for (const [key, def] of Object.entries(EVENTS)) {
      expect(def.type).toBe(key)
    }
  })

  it('has no duplicate type strings', () => {
    const types = defs.map((d) => d.type)
    expect(new Set(types).size).toBe(types.length)
  })

  it('gives every event a positive integer version', () => {
    for (const def of defs) {
      expect(Number.isInteger(def.version)).toBe(true)
      expect(def.version).toBeGreaterThan(0)
    }
  })

  it('gives every event a context and a description', () => {
    for (const def of defs) {
      expect(def.context).toBeTruthy()
      expect(def.description.length).toBeGreaterThan(10)
    }
  })

  it('exposes EVENT_TYPES sorted and complete', () => {
    expect([...EVENT_TYPES]).toEqual([...EVENT_TYPES].sort())
    expect(EVENT_TYPES.length).toBe(defs.length)
  })

  it('carries no `ts` or `ping` — time lives on the envelope, keepalive is transport', () => {
    // The nine in-process buses each carried a `ts` field and a `ping` event.
    // Both were normalised away on the way in; this is what stops them coming
    // back one payload at a time.
    expect(EVENT_TYPES).not.toContain('ping')
    for (const def of defs) {
      const shape = (def.schema as unknown as { shape?: Record<string, unknown> }).shape
      if (shape) expect(Object.keys(shape)).not.toContain('ts')
    }
  })
})

describe('payload validation', () => {
  it('rejects an unknown event type with an actionable message', () => {
    expect(() => getEventDefinition('does.not.exist')).toThrow(/Unknown event type/)
    expect(isEventType('does.not.exist')).toBe(false)
  })

  it('rejects an unknown key rather than silently stripping it', () => {
    // The failure this prevents: a publisher misspells a field, zod strips it,
    // and the event ships having quietly lost data no one notices for weeks.
    expect(() => parseEventPayload('product.updated', { productId: 'p1', raeson: 'typo' })).toThrow(
      /Invalid payload/,
    )
  })

  it('rejects a missing required field', () => {
    expect(() => parseEventPayload('listing.synced', { listingId: 'l1' })).toThrow(/Invalid payload/)
  })

  it('accepts a valid payload and returns it typed', () => {
    const payload = parseEventPayload('listing.synced', { listingId: 'l1', status: 'SUCCESS', durationMs: 12 })
    expect(payload.listingId).toBe('l1')
    expect(payload.status).toBe('SUCCESS')
  })

  it('enforces enum membership', () => {
    expect(() => parseEventPayload('listing.synced', { listingId: 'l1', status: 'MAYBE' })).toThrow()
  })
})

describe('listing.values_changed — the live-sync hint of the sheet and the Matrix', () => {
  const valid = {
    productId: 'root', reason: 'matrix',
    listings: [{ listingId: 'l-it', productId: 'child', version: 4 }, { listingId: 'l-de', productId: 'child', version: 7 }],
    fields: ['quantityMode', 'quantity', 'stockBuffer', 'syncState', 'fulfilment', 'price', 'salePrice', 'externalListingId', 'offer', 'fulfilmentSettings', 'offerDraft'],
  }

  it('accepts every declared field and partitions by the family root', () => {
    const payload = parseEventPayload('listing.values_changed', valid)
    expect(payload.listings).toHaveLength(2)
    expect(deriveSubject('listing.values_changed', payload)).toBe('root')
    expect(getEventDefinition('listing.values_changed').context).toBe('catalog')
  })

  it('is strict at the top and on each listing: an unknown key is refused', () => {
    expect(() => parseEventPayload('listing.values_changed', { ...valid, accountId: 'a1' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('listing.values_changed', { ...valid, listings: [{ listingId: 'l', productId: 'p', version: 1, sku: 'S' }] })).toThrow(/Invalid payload/)
  })

  it('refuses an unknown field, an empty list, a negative or fractional version and more than 500 listings', () => {
    expect(() => parseEventPayload('listing.values_changed', { ...valid, fields: ['title'] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('listing.values_changed', { ...valid, fields: [] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('listing.values_changed', { ...valid, listings: [] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('listing.values_changed', { ...valid, listings: [{ listingId: 'l', productId: 'p', version: -1 }] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('listing.values_changed', { ...valid, listings: [{ listingId: 'l', productId: 'p', version: 1.5 }] })).toThrow(/Invalid payload/)
    const many = Array.from({ length: 501 }, (_, i) => ({ listingId: `l${i}`, productId: 'p', version: 1 }))
    expect(() => parseEventPayload('listing.values_changed', { ...valid, listings: many })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('listing.values_changed', { ...valid, listings: many.slice(0, 500) })).not.toThrow()
  })
})

describe('inventory.cases_changed (Step 3 cases)', () => {
  it('carries a count at one location and a case-pack change (no location), partitioned by product', () => {
    const count = parseEventPayload('inventory.cases_changed', { productId: 'p1', locationId: 'loc1', counts: [{ unitsPerCase: 12, before: 4, after: 3 }], sizes: [12, 6], reason: 'count' })
    expect(deriveSubject('inventory.cases_changed', count)).toBe('p1')
    expect(getEventDefinition('inventory.cases_changed').context).toBe('inventory')
    const pack = parseEventPayload('inventory.cases_changed', { productId: 'p1', locationId: null, counts: [], sizes: [], reason: 'case-pack' })
    expect(pack.locationId).toBeNull()
  })

  it('refuses an unknown key, a negative or fractional count, a zero case size and an unknown reason', () => {
    const valid = { productId: 'p1', locationId: 'loc1', counts: [{ unitsPerCase: 12, before: 4, after: 3 }], sizes: [12], reason: 'count' }
    expect(() => parseEventPayload('inventory.cases_changed', { ...valid, sku: 'S' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('inventory.cases_changed', { ...valid, counts: [{ unitsPerCase: 12, before: 4, after: -1 }] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('inventory.cases_changed', { ...valid, counts: [{ unitsPerCase: 12, before: 1.5, after: 3 }] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('inventory.cases_changed', { ...valid, sizes: [0] })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('inventory.cases_changed', { ...valid, reason: 'sale' })).toThrow(/Invalid payload/)
  })
})

describe('inventory.transfer_changed (Stock W2-2)', () => {
  it('carries the transfer, its status and the business, partitioned by transfer; refuses an unknown status or key', () => {
    const valid = { transferId: 't1', status: 'IN_TRANSIT', workspaceId: 'w1' }
    expect(deriveSubject('inventory.transfer_changed', parseEventPayload('inventory.transfer_changed', valid))).toBe('t1')
    expect(getEventDefinition('inventory.transfer_changed').context).toBe('inventory')
    expect(() => parseEventPayload('inventory.transfer_changed', { ...valid, status: 'SHIPPED' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('inventory.transfer_changed', { ...valid, productId: 'p1' })).toThrow(/Invalid payload/)
  })
})

describe('pick_batch.changed (Outbound B1)', () => {
  it('carries the batch, its status, warehouse and shipments, partitioned by batch; refuses an unknown status or more than 500 shipments', () => {
    const valid = { batchId: 'b1', status: 'PICKED', warehouseId: 'wh1', shipmentIds: ['s1', 's2'] }
    expect(deriveSubject('pick_batch.changed', parseEventPayload('pick_batch.changed', valid))).toBe('b1')
    expect(getEventDefinition('pick_batch.changed').context).toBe('fulfillment')
    expect(() => parseEventPayload('pick_batch.changed', { ...valid, status: 'DONE' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('pick_batch.changed', { ...valid, shipmentIds: Array.from({ length: 501 }, (_, i) => `s${i}`) })).toThrow(/Invalid payload/)
  })
})

describe('fba.removal_changed + fba.removal_shipment (Outbound R1)', () => {
  it('carry the removal, its status and SKUs, or the parcel; refuse an unknown status, extra keys or more than 200 SKUs', () => {
    const valid = { removalId: 'r1', status: 'SENT', productIds: ['p1'] }
    expect(deriveSubject('fba.removal_changed', parseEventPayload('fba.removal_changed', valid))).toBe('r1')
    expect(getEventDefinition('fba.removal_changed').context).toBe('fulfillment')
    expect(() => parseEventPayload('fba.removal_changed', { ...valid, status: 'DONE' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.removal_changed', { ...valid, sku: 'S' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.removal_changed', { ...valid, productIds: Array.from({ length: 201 }, (_, i) => `p${i}`) })).toThrow(/Invalid payload/)
    const parcel = parseEventPayload('fba.removal_shipment', { removalId: 'r1', removalShipmentId: 'rs1' })
    expect(deriveSubject('fba.removal_shipment', parcel)).toBe('rs1')
    expect(getEventDefinition('fba.removal_shipment').context).toBe('fulfillment')
    expect(() => parseEventPayload('fba.removal_shipment', { removalId: 'r1', removalShipmentId: '' })).toThrow(/Invalid payload/)
  })
})

describe('fba.plan_changed (Step 4 Send to FBA)', () => {
  it('carries the plan, its status and step and its SKUs, partitioned by plan', () => {
    const changed = parseEventPayload('fba.plan_changed', { planId: 'pl1', status: 'CREATING', step: 'CREATE', productIds: ['p1'] })
    expect(deriveSubject('fba.plan_changed', changed)).toBe('pl1')
    expect(getEventDefinition('fba.plan_changed').context).toBe('fulfillment')
    const closed = parseEventPayload('fba.plan_changed', { planId: 'pl1', status: 'CANCELLED', step: null, productIds: [] })
    expect(closed.step).toBeNull()
  })

  it('refuses an unknown key, an empty plan or status, a missing step and more than 200 SKUs', () => {
    const valid = { planId: 'pl1', status: 'QUEUED', step: 'CREATE', productIds: ['p1'] }
    expect(() => parseEventPayload('fba.plan_changed', { ...valid, sku: 'S' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.plan_changed', { ...valid, planId: '' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.plan_changed', { ...valid, status: '' })).toThrow(/Invalid payload/)
    const { step: _step, ...noStep } = valid
    expect(() => parseEventPayload('fba.plan_changed', noStep)).toThrow(/Invalid payload/)
    const many = Array.from({ length: 201 }, (_, i) => `p${i}`)
    expect(() => parseEventPayload('fba.plan_changed', { ...valid, productIds: many })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.plan_changed', { ...valid, productIds: many.slice(0, 200) })).not.toThrow()
  })
})

describe('readiness.updated (Listing readiness rebuild §3) — the live event of the Listing readiness page', () => {
  it('carries the family root only, partitioned by it, in the catalog context', () => {
    const payload = parseEventPayload('readiness.updated', { rootProductId: 'fam_1' })
    expect(payload).toEqual({ rootProductId: 'fam_1' })
    expect(deriveSubject('readiness.updated', payload)).toBe('fam_1')
    expect(getEventDefinition('readiness.updated').context).toBe('catalog')
    expect(isEventType('readiness.updated')).toBe(true)
  })

  it('refuses an empty or missing root and any other key (no state, no rows: the page re-reads)', () => {
    expect(() => parseEventPayload('readiness.updated', { rootProductId: '' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('readiness.updated', {})).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('readiness.updated', { productId: 'fam_1' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('readiness.updated', { rootProductId: 'fam_1', pending: true })).toThrow(/Invalid payload/)
  })
})

describe('subject derivation', () => {
  it('derives a non-empty subject for every event from a minimal payload', () => {
    // Every definition must be able to produce a partition key. A definition
    // whose extractor reads a field that does not exist returns undefined —
    // which would partition every event of that type onto the same shard and
    // silently serialise the whole platform.
    const samples: Record<string, unknown> = {
      'product.created': { productId: 'p1' },
      'product.updated': { productId: 'p1' },
      'product.media.changed': { productId: 'p1', layer: 'SHARED' },
      'product.deleted': { productId: 'p1' },
      'listing.created': { listingId: 'l1' },
      'listing.updated': { listingId: 'l1' },
      'listing.deleted': { listingId: 'l1' },
      'listing.syncing': { listingId: 'l1' },
      'listing.synced': { listingId: 'l1', status: 'SUCCESS' },
      'listing.values_changed': { productId: 'p1', listings: [{ listingId: 'l1', productId: 'p2', version: 4 }], fields: ['quantity'] },
      'listing.publish_action_changed': { productId: 'p1', listingIds: ['l1'], column: 'status', value: 'inactive' },
      'readiness.updated': { rootProductId: 'p1' },
      'wizard.submitted': { wizardId: 'w1', productId: 'p1', status: 'LIVE' },
      'bulk.progress': { jobId: 'j1', processed: 1, total: 2, succeeded: 1, failed: 0 },
      'bulk.completed': { jobId: 'j1', status: 'DONE' },
      'agent.change.executed': { changeId: 'c1', approvalId: 'a1', tool: 'set-price', via: 'claude', decisionVia: null },
      'agent.change.undone': { changeId: 'c1', undoneByApprovalId: 'a2' },
      'agent.autorun.paused': { autonomyId: 'au1', automatic: false, failures: null, handedBack: 0 },
      'inventory.stock_changed': {
        productId: 'p1', locationId: 'loc1', movementId: 'm1', change: -1,
        quantityBefore: 5, quantityAfter: 4, available: 4, poolTotal: 4, reason: 'ORDER_PLACED',
      },
      'inventory.cases_changed': { productId: 'p1', locationId: 'loc1', counts: [{ unitsPerCase: 12, before: 4, after: 3 }], sizes: [12], reason: 'count' },
      'inventory.transfer_changed': { transferId: 't1', status: 'READY', workspaceId: 'w1' },
      'inventory.reserved': {
        productId: 'p1', reservationId: 'rs1', locationId: 'loc1', quantity: 2, kind: 'HARD', availableAfter: 2,
      },
      'inventory.reservation_released': {
        productId: 'p1', reservationId: 'rs1', quantity: 2, kind: 'HARD', availableAfter: 4,
      },
      'inventory.reservation_consumed': { productId: 'p1', reservationId: 'rs1', quantity: 2, kind: 'HARD' },
      'inventory.stockout': {
        productId: 'p1', sku: 'SUIT-48', locationId: 'loc1', previousAvailable: 1, availableNow: 0,
      },
      'inventory.stockout_cleared': {
        productId: 'p1', sku: 'SUIT-48', locationId: null, availableNow: 3,
      },
      'inventory.oversell_risk_detected': {
        productId: 'p1', sku: 'SUIT-48', poolAvailable: 2, maxChannelCommitment: 5, excessUnits: 3,
        commitments: [{ listingId: 'cl1', channel: 'EBAY', marketplace: 'IT', quantity: 5 }],
      },
      'inbound.created': { shipmentId: 's1' },
      'inbound.updated': { shipmentId: 's1' },
      'inbound.received': { shipmentId: 's1' },
      'inbound.discrepancy': { shipmentId: 's1' },
      'inbound.cancelled': { shipmentId: 's1' },
      'fba.plan_changed': { planId: 'pl1', status: 'WAITING_FOR_CHOICE', step: 'CONFIRM', productIds: ['p1', 'p2'] },
      'fba.removal_changed': { removalId: 'r1', status: 'DRAFT', productIds: ['p1'] },
      'fba.automation_run': { runId: 'run1', ruleId: 'ru1', status: 'DONE', proposals: 1, skipped: 0 },
      'fba.proposal_changed': { proposalId: 'pr1', ruleId: 'ru1', status: 'PENDING', planId: null, productIds: ['p1'] },
      'supply.status_changed': { productId: 'p1', sku: 'S1', from: null, to: { level: 'LOW', nextPage: 'replenishment', nextWords: 'Reorder 40' }, cause: 'movement', at: '2026-12-14T10:00:00.000Z' },
      'fba.removal_shipment': { removalId: 'r1', removalShipmentId: 'rs1' },
      'shipment.created': { shipmentId: 's1' },
      'shipment.updated': { shipmentId: 's1' },
      'shipment.deleted': { shipmentId: 's1' },
      'pick_batch.changed': { batchId: 'b1', status: 'OPEN', warehouseId: 'wh1', shipmentIds: ['s1'] },
      'tracking.event': { shipmentId: 's1', code: 'IN_TRANSIT' },
      'order.shipped': { orderId: 'o1' },
      'order.created': { orderId: 'o1', channel: 'SHOPIFY' },
      'order.updated': { orderId: 'o1', channel: 'SHOPIFY' },
      'order.cancelled': { orderId: 'o1' },
      'customer.message.sent': { messageId: 'm1', orderId: 'o1', channel: 'SHOPIFY', route: 'EMAIL', outcome: 'DRY_RUN' },
      'message.received': { threadId: 't1', channel: 'EBAY', marketplace: null },
      'message.thread.changed': { threadId: 't1' },
      'message.writing': { threadId: 't1', userId: 'u1' },
      'refund.issued': { refundId: 'f1', returnId: 'r1', orderId: 'o1', channel: 'EBAY', outcome: 'OK' },
      'invoice.issued': { kind: 'INVOICE', documentId: 'i1', number: '00001/2026', orderId: 'o1', refundId: null },
      'return.created': { returnId: 'r1', channel: 'SHOPIFY' },
      'analytics.salesReport.refreshed': { day: '2026-08-31', marketplacesProcessed: 3 },
      'sales.drift.detected': {
        day: '2026-08-31', marketplace: null, orderSumCents: 1, aggregateSumCents: 2, deltaCents: -1, deltaPct: 0.5,
      },
      'sync.dlq.threshold': { depth: 3, threshold: 1, queueArn: null },
      'sync.latency.breach': { channel: 'AMAZON', p95Ms: 9, thresholdMs: 5, window: '1h' },
      'sync.realtime.degraded': { reason: 'redis down' },
      'sync.oversell.clamped': { sku: 'SUIT-48', channel: 'EBAY', requested: 5, clampedTo: 2, available: 2 },
      'sync.reconcile.drift': { channel: 'AMAZON', metric: 'quantity', driftPct: 4 },
      'sync.drift.cumulative': { channel: 'AMAZON', absDriftUnits: 12, windowHours: 24 },
      'sync.conflict.stale': { count: 4, olderThanDays: 7 },
      'api-call.recorded': {
        id: 'a1', channel: 'AMAZON', marketplace: null, operation: 'putListing', statusCode: 200,
        success: true, latencyMs: 120, errorType: null, errorMessage: null,
      },
      'competitive.buyBoxLost': {
        asin: 'B01', marketplaceId: 'A1PA6795UKMFR9', ourPrice: null, winnerPrice: null,
        currency: 'EUR', winnerSellerId: null, winnerFulfillmentType: null,
      },
      'listing.suppressed': { asin: 'B01', sku: 'SKU1', marketplaceId: 'A1PA6795UKMFR9', status: 'SUPPRESSED' },
      'feed.processing.finished': { feedId: 'f1', processingStatus: 'DONE', jobId: null, productId: null },
      'flat_file_feed.status_changed': {
        feedId: 'f1', processingStatus: 'DONE', marketplace: null, productType: null,
        messagesWithError: null, terminal: true,
      },
      'publication.status_changed': {
        publicationId: 'pub1', batchId: null, productId: 'p1', channel: 'AMAZON', marketplace: 'IT',
        accountId: 'acct1', aliasKey: '', status: 'ACCEPTED', terminal: true,
      },
      'ebay_push.status_changed': { jobId: 'j1', taskId: 't1', status: 'DONE', pushed: 1, failed: 0 },
      'account.health.changed': { accountStatus: 'WARNING', marketplaceId: 'A1PA6795UKMFR9' },
      'shopify.schema.changed': { accountId: 'shopify-A' },
      'campaign.mutated': { campaignId: 'c1', channel: 'AMAZON', action: 'updated' },
      'campaign.metrics.refreshed': { channel: 'AMAZON', rows: 10 },
      'budget.rebalanced': { budgetId: 'b1', dryRun: false, totalShiftCents: 100 },
      'rule.executed': { ruleId: 'r1', executionId: 'e1', status: 'SUCCESS' },
      'automation.rule.fired': {
        executionId: null, ruleId: 'r1', ruleName: 'n', trigger: 't', status: 'CAP_EXCEEDED',
        dryRun: false, durationMs: null, marketplace: null, campaignId: null, campaignName: null,
        externalCampaignId: null, actionCount: 0,
      },
      'ads.bid-brain.run-completed': {
        runId: 'bb-1', mode: 'live', campaignIds: ['c1'],
        writes: [{ actionLogId: 'l1', entityId: 't1', field: 'bid', from: 30, to: 36 }, { actionLogId: null, entityId: 'c1', field: 'placementBidding', from: null, to: null }],
      },
      'po.created': { poId: 'po1', poNumber: 'PO-1' },
      'po.transitioned': { poId: 'po1', poNumber: 'PO-1', fromStatus: 'DRAFT', toStatus: 'SENT' },
      'po.updated': { poId: 'po1' },
      'po.deleted': { poId: 'po1' },
      'po.restored': { poId: 'po1' },
      'po.received': { poId: 'po1', shipmentId: 's1' },
      'review.created': { reviewId: 'rv1', channel: 'AMAZON' },
      'review.negative': { reviewId: 'rv1', channel: 'AMAZON' },
      'review.spike.detected': { spikeId: 'sp1', productId: null, marketplace: 'IT', category: 'c', multiplier: null },
      'review.responded': { reviewId: 'rv1', channel: 'AMAZON' },
    }

    // Every registered event needs a sample — a new event with no sample fails
    // here rather than shipping with an unexercised subject extractor.
    for (const type of EVENT_TYPES) {
      expect(samples, `no sample payload for "${type}"`).toHaveProperty(type)
      const payload = parseEventPayload(type, samples[type])
      const subject = deriveSubject(type, payload as never)
      expect(subject, `empty subject for "${type}"`).toBeTruthy()
      expect(typeof subject).toBe('string')
    }
  })
})

describe('envelope', () => {
  const valid = {
    id: randomUUID(),
    type: 'product.updated',
    version: 1,
    occurredAt: new Date().toISOString(),
    accountId: null,
    subject: 'p1',
    correlationId: randomUUID(),
    causationId: null,
    source: 'api',
    payload: { productId: 'p1' },
  }

  it('accepts a well-formed envelope', () => {
    expect(eventEnvelopeSchema.safeParse(valid).success).toBe(true)
  })

  it('rejects a blank subject — the partition key cannot be empty', () => {
    expect(eventEnvelopeSchema.safeParse({ ...valid, subject: '' }).success).toBe(false)
  })

  it('rejects a non-uuid id — the id is the idempotency key', () => {
    expect(eventEnvelopeSchema.safeParse({ ...valid, id: 'not-a-uuid' }).success).toBe(false)
  })

  it('round-trips through serialise/deserialise unchanged', () => {
    const back = deserialiseEnvelope(serialiseEnvelope(parseEventEnvelope(valid)))
    expect(back).toEqual(valid)
  })
})

describe('context mapping', () => {
  it('the inventory context is populated (it was EMPTY before EV.2)', () => {
    // The platform moved stock constantly and published nothing about it.
    // If this ever returns to zero, the oversell watchdog has no input.
    expect(eventsByContext('inventory').length).toBeGreaterThanOrEqual(6)
  })

  it('records that order-events carried five different contexts', () => {
    // The finding that motivated the catalogue. These types all lived on ONE
    // in-process bus (order-events.service.ts) despite belonging to five
    // bounded contexts. Asserting it keeps the seam visible to whoever does
    // the extraction.
    expect(getEventDefinition('order.created').context).toBe('orders')
    expect(getEventDefinition('analytics.salesReport.refreshed').context).toBe('analytics')
    expect(getEventDefinition('sync.oversell.clamped').context).toBe('observability')
    expect(getEventDefinition('competitive.buyBoxLost').context).toBe('channel')
    expect(getEventDefinition('order.shipped').context).toBe('fulfillment')
  })

  it('assigns every event to a context that has at least one event', () => {
    for (const def of defs) {
      expect(eventsByContext(def.context).length).toBeGreaterThan(0)
    }
  })
})

describe('MCP full control C8 — what Claude’s changes did, for the bell and the audit', () => {
  const executed = { changeId: 'chg_1', approvalId: 'apr_1', tool: 'set-price', via: 'claude', decisionVia: 'auto' }

  it('declares the three agent events in the operations context', () => {
    for (const type of ['agent.change.executed', 'agent.change.undone', 'agent.autorun.paused']) {
      expect(isEventType(type), type).toBe(true)
      expect(getEventDefinition(type).context).toBe('operations')
    }
  })

  it('carries ids, names and counts only: an argument, a value or a price is refused', () => {
    expect(parseEventPayload('agent.change.executed', executed)).toEqual(executed)
    expect(parseEventPayload('agent.change.executed', { ...executed, decisionVia: null }).decisionVia).toBeNull()
    expect(() => parseEventPayload('agent.change.executed', { ...executed, args: { price: 25 } })).toThrow()
    expect(() => parseEventPayload('agent.change.executed', { ...executed, after: { price: 25 } })).toThrow()
    expect(parseEventPayload('agent.change.undone', { changeId: 'chg_1', undoneByApprovalId: 'apr_2' })).toEqual({ changeId: 'chg_1', undoneByApprovalId: 'apr_2' })
    expect(() => parseEventPayload('agent.change.undone', { changeId: 'chg_1', undoneByApprovalId: 'apr_2', before: 18 })).toThrow()
    const paused = { autonomyId: 'aut_1', automatic: true, failures: 5, handedBack: 2 }
    expect(parseEventPayload('agent.autorun.paused', paused)).toEqual(paused)
    expect(() => parseEventPayload('agent.autorun.paused', { ...paused, reason: 'free text' })).toThrow()
  })

  it('partitions a change by its id, a pause by its business’s brake row', () => {
    expect(deriveSubject('agent.change.executed', executed)).toBe('chg_1')
    expect(deriveSubject('agent.change.undone', { changeId: 'chg_1', undoneByApprovalId: 'apr_2' })).toBe('chg_1')
    expect(deriveSubject('agent.autorun.paused', { autonomyId: 'aut_1', automatic: false, failures: null, handedBack: 0 })).toBe('aut_1')
  })
})

describe('sheet publish, build shape v2 — a waiting Action or Status value changed', () => {
  it('carries the family, the rows, the column and the value (null when cleared), partitioned by the family', () => {
    const set = { productId: 'fam_1', listingIds: ['cl_1', 'cl_2'], column: 'send', value: 'full' }
    expect(parseEventPayload('listing.publish_action_changed', set)).toEqual(set)
    expect(parseEventPayload('listing.publish_action_changed', { ...set, column: 'status', value: null }).value).toBeNull()
    expect(deriveSubject('listing.publish_action_changed', set as never)).toBe('fam_1')
  })

  it('refuses an unknown column or value, an empty row list and anything beyond ids and words', () => {
    const set = { productId: 'fam_1', listingIds: ['cl_1'], column: 'status', value: 'inactive' }
    expect(() => parseEventPayload('listing.publish_action_changed', { ...set, column: 'price' })).toThrow()
    expect(() => parseEventPayload('listing.publish_action_changed', { ...set, value: 'paused' })).toThrow()
    expect(() => parseEventPayload('listing.publish_action_changed', { ...set, listingIds: [] })).toThrow()
    expect(() => parseEventPayload('listing.publish_action_changed', { ...set, setBy: 'u1' })).toThrow()
  })
})

describe('fba.automation_run / fba.proposal_changed (visual pass B5d)', () => {
  it('a run carries its rule, status and counts, partitioned by run', () => {
    const run = parseEventPayload('fba.automation_run', { runId: 'r1', ruleId: 'ru1', status: 'DONE', proposals: 2, skipped: 1 })
    expect(deriveSubject('fba.automation_run', run)).toBe('r1')
    expect(getEventDefinition('fba.automation_run').context).toBe('fulfillment')
    expect(() => parseEventPayload('fba.automation_run', { ...run, status: 'RUNNING' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.automation_run', { ...run, proposals: -1 })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('fba.automation_run', { ...run, extra: 1 })).toThrow(/Invalid payload/)
  })

  it('a proposal carries its status, the draft and up to 200 SKUs, partitioned by proposal', () => {
    const valid = { proposalId: 'pr1', ruleId: 'ru1', status: 'APPROVED', planId: 'pl1', productIds: ['p1'] }
    expect(deriveSubject('fba.proposal_changed', parseEventPayload('fba.proposal_changed', valid))).toBe('pr1')
    expect(parseEventPayload('fba.proposal_changed', { ...valid, status: 'PENDING', planId: null }).planId).toBeNull()
    expect(() => parseEventPayload('fba.proposal_changed', { ...valid, status: 'SENT' })).toThrow(/Invalid payload/)
    const many = Array.from({ length: 201 }, (_, i) => `p${i}`)
    expect(() => parseEventPayload('fba.proposal_changed', { ...valid, productIds: many })).toThrow(/Invalid payload/)
  })
})

describe('supply.status_changed (FBA v3 FB-4)', () => {
  const valid = { productId: 'p1', sku: 'S1', from: { level: 'OK', nextPage: null }, to: { level: 'CRITICAL', nextPage: 'outbound', nextWords: 'Send 30 to Amazon' }, cause: 'amazon_inventory', at: '2026-12-14T10:00:00.000Z' }
  it('carries from (or null) and to, partitioned by product, in the fulfillment context', () => {
    expect(deriveSubject('supply.status_changed', parseEventPayload('supply.status_changed', valid))).toBe('p1')
    expect(parseEventPayload('supply.status_changed', { ...valid, from: null }).from).toBeNull()
    expect(getEventDefinition('supply.status_changed').context).toBe('fulfillment')
  })
  it('refuses an unknown level, page, cause or key', () => {
    expect(() => parseEventPayload('supply.status_changed', { ...valid, to: { ...valid.to, level: 'HIGH' } })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('supply.status_changed', { ...valid, from: { level: 'OK', nextPage: 'orders' } })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('supply.status_changed', { ...valid, cause: 'cron' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('supply.status_changed', { ...valid, coverDays: 3 })).toThrow(/Invalid payload/)
  })
})

describe('customer.message.sent and the live hints of Messages', () => {
  const sent = { messageId: 'm1', channel: 'EBAY', route: 'EBAY', outcome: 'SENT' }

  it('takes the shape of the release before (an order) and a chat without an order', () => {
    expect(deriveSubject('customer.message.sent', parseEventPayload('customer.message.sent', { ...sent, orderId: 'o1' }))).toBe('o1')
    expect(deriveSubject('customer.message.sent', parseEventPayload('customer.message.sent', { ...sent, orderId: null, threadId: 't1', route: 'AMAZON_MAIL', outcome: 'UNKNOWN' }))).toBe('m1')
  })

  it('never a word or a name: an unknown key is refused', () => {
    expect(() => parseEventPayload('customer.message.sent', { ...sent, body: 'Hello' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('message.received', { threadId: 't1', channel: 'EBAY', words: 'Hello' })).toThrow(/Invalid payload/)
    expect(() => parseEventPayload('message.thread.changed', { threadId: 't1', buyer: 'x' })).toThrow(/Invalid payload/)
  })
})
