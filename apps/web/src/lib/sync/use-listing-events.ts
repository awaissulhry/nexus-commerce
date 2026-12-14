// S.4 — SSE consumer for /api/listings/events.
//
// One open connection per tab. The hook auto-reconnects on transient
// drops (EventSource native behaviour) and dispatches every event to
// the existing invalidation channel — so any page using usePolledList
// with the relevant invalidationTypes refreshes within ~200ms instead
// of waiting for the next 30s polling tick.
//
// P-RT.1 — bus also carries product.updated / product.created /
// product.deleted (published by productEventService after any Product
// aggregate mutation). /products workspace mounts this hook so a
// Shopify webhook, bullmq worker, or another tab's edit refreshes the
// grid sub-200ms instead of waiting for the next 30s tick.
//
// Why route through the invalidation channel instead of returning
// state directly: every workspace already subscribes to `listing.*`
// invalidation events for cross-tab sync (e.g., a bulk action in one
// tab refreshes other tabs). Mapping SSE events into the same channel
// means the wire protocol upgrade requires zero changes to consumer
// pages — they keep listening to invalidation types they already know
// about. Sharper cadence for free.
//
// Mapping:
//   listing.synced   → invalidation 'listing.updated' (refresh state)
//   listing.syncing  → invalidation 'listing.updated' (cells flip amber)
//   listing.updated  → invalidation 'listing.updated'
//   listing.created  → invalidation 'listing.created'
//   listing.deleted  → invalidation 'listing.deleted'
//   wizard.submitted → invalidation 'wizard.submitted' (DR-C.3 — closes
//                       the closed-source-tab gap when the operator
//                       leaves /products/[id]/list-wizard mid-submit)
//   bulk.progress    → invalidation 'bulk-job.completed' (debounced upstream)
//   bulk.completed   → invalidation 'bulk-job.completed'
//   product.media.changed → invalidation 'product-media.changed' (images rebuild P1)
//   publication.status_changed → invalidation 'publication.status_changed' (sheet publish parity, step 2 — the
//                       open Publish dialog and the sheet's toolbar mark learn a result without a click)
//   listing.values_changed → invalidation 'listing.values_changed' (Amazon sheet gaps — the sheet and the Matrix
//                       stay in step; payload in meta)
//   inventory.stock_changed → invalidation 'inventory.stock_changed' (narrow: NOT 'stock.adjusted')
//   inventory.cases_changed → invalidation 'inventory.stock_changed' with meta.subtype 'cases' (Step 3 — sealed cases
//                       counted, or a SKU's case pack changed; the Matrix re-reads like a stock move)
//   fba.plan_changed → invalidation 'inventory.stock_changed' per product of the plan, meta.subtype 'fba-plan' + planId
//                       (Step 4 Send to FBA — a plan moved: the Matrix re-reads its FBA qty "+N" and the plans drawer
//                       its plans; holds and shipped units move the stock the same way)
//   listing.publish_action_changed → invalidation 'listing.updated' with meta.subtype 'listing.publish_action_changed'
//                       (build shape v2, P8 — a waiting Status or Action value changed; other open sheets of the
//                       family read their Status and Action columns again. Nothing was sent to a channel.)
//   readiness.updated → invalidation 'readiness.updated' (Listing readiness rebuild §3 — one family's readiness was
//                       rebuilt or marked pending; `id` and meta.rootProductId = the family root. Only the Listing
//                       readiness page listens: it re-reads that family. The Products list does not.)
//   ping             → no-op (just confirms liveness)

'use client'

import { useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import { emitInvalidation, type InvalidationEvent } from './invalidation-channel'

interface ListingEvent {
  type: string
  listingId?: string
  productId?: string
  jobId?: string
  reason?: string
  status?: string
  durationMs?: number
  /** readiness.updated — the family root. */
  rootProductId?: string
  ts: number
  [key: string]: any
}

/**
 * Step 4 (Send to FBA) — `fba.plan_changed` ({ planId, status, step, productIds }): a plan changed status or step. No new
 * invalidation type: for each of its products it is a stock fact (units held, inbound, shipped), so it rides the narrow
 * stock type — one `inventory.stock_changed` per product, `meta.subtype 'fba-plan'` + `meta.planId`. The Matrix re-reads
 * (its live rule coalesces the burst) and the plans drawer matches the subtype. A plan with no product still reaches the
 * drawer (`id` = the plan). Never 'stock.adjusted'.
 */
export function fbaPlanInvalidations(event: { planId?: unknown; status?: unknown; step?: unknown; productIds?: unknown }): Array<Omit<InvalidationEvent, 'origin'>> {
  if (typeof event.planId !== 'string' || !event.planId) return []
  const meta = {
    source: 'sse', subtype: 'fba-plan', planId: event.planId,
    status: typeof event.status === 'string' ? event.status : null, step: typeof event.step === 'string' ? event.step : null,
  }
  const productIds = Array.isArray(event.productIds) ? [...new Set(event.productIds.filter((id): id is string => typeof id === 'string' && id.length > 0))] : []
  if (productIds.length === 0) return [{ type: 'inventory.stock_changed', id: event.planId, meta }]
  return productIds.map((productId) => ({ type: 'inventory.stock_changed' as const, id: productId, meta: { ...meta, productId } }))
}

/**
 * Outbound visual pass B5d — `fba.automation_run` ({ runId, ruleId, status, proposals, skipped }) and `fba.proposal_changed`
 * ({ proposalId, ruleId, status, planId, productIds }) → one 'fba.automation_changed' (the FBA home re-reads its header,
 * Proposals and Run log). A proposal approved into a draft also carries `planId`, so the board re-reads that plan too.
 */
export function fbaAutomationInvalidations(event: { type?: unknown; runId?: unknown; proposalId?: unknown; ruleId?: unknown; status?: unknown; planId?: unknown; productIds?: unknown }): Array<Omit<InvalidationEvent, 'origin'>> {
  const run = event.type === 'fba.automation_run'
  const id = run ? event.runId : event.proposalId
  if (typeof id !== 'string' || !id) return []
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const meta = { source: 'sse', subtype: run ? 'fba-run' : 'fba-proposal', ruleId: str(event.ruleId), status: str(event.status), planId: run ? null : str(event.planId) }
  const out: Array<Omit<InvalidationEvent, 'origin'>> = [{ type: 'fba.automation_changed', id, meta }]
  if (meta.planId) out.push(...fbaPlanInvalidations({ planId: meta.planId, status: 'DRAFT', step: null, productIds: event.productIds }))
  return out
}

/**
 * Listing readiness rebuild §3 — `readiness.updated` ({ rootProductId }): one family's readiness rows changed (rebuilt
 * after COMMIT, or marked pending while it is re-checked). Its own invalidation type, `id` = the family root, so the
 * Listing readiness page re-reads that family alone; nothing else listens to it. No root → nothing to re-read.
 */
export function readinessInvalidation(event: { rootProductId?: unknown }): Omit<InvalidationEvent, 'origin'> | null {
  if (typeof event.rootProductId !== 'string' || !event.rootProductId) return null
  return { type: 'readiness.updated', id: event.rootProductId, meta: { source: 'sse', rootProductId: event.rootProductId } }
}

export interface UseListingEventsResult {
  /** True once the SSE stream has produced its initial 'ping' event. */
  connected: boolean
  /** Most recent event observed (any type). Useful for "X listings updated just now" indicators. */
  lastEvent: ListingEvent | null
}

/**
 * @param enabled Open the stream? Defaults to `true`, so every existing caller is unchanged. Pass
 *   `streamsEnabled()` (lib/sync/dev-stream-gate) on a page that must not spend one of the six
 *   per-origin connections while pointed at a local backend — see that file for the measurement.
 */
export function useListingEvents(enabled = true): UseListingEventsResult {
  const [connected, setConnected] = useState(false)
  const [lastEvent, setLastEvent] = useState<ListingEvent | null>(null)
  const sourceRef = useRef<EventSource | null>(null)

  useEffect(() => {
    if (!enabled) return
    if (typeof window === 'undefined') return
    if (typeof EventSource === 'undefined') return

    const url = `${getBackendUrl()}/api/listings/events`
    const source = new EventSource(url, { withCredentials: false })
    sourceRef.current = source

    const handle = (event: MessageEvent) => {
      try {
        const parsed = JSON.parse(event.data) as ListingEvent
        setLastEvent(parsed)

        // Dispatch to the invalidation channel so usePolledList et al.
        // refresh. Pages that don't care simply don't subscribe.
        if (parsed.type === 'shopify.schema.changed') {
          emitInvalidation({ type: 'shopify.schema.changed', id: parsed.accountId, meta: { source: 'sse' } })
        } else if (parsed.type === 'listing.synced' || parsed.type === 'listing.syncing' || parsed.type === 'listing.updated') {
          emitInvalidation({
            type: 'listing.updated',
            id: parsed.listingId,
            meta: { source: 'sse', subtype: parsed.type, ...parsed },
          })
        } else if (parsed.type === 'listing.created') {
          emitInvalidation({ type: 'listing.created', id: parsed.listingId, meta: { source: 'sse' } })
        } else if (parsed.type === 'listing.deleted') {
          emitInvalidation({ type: 'listing.deleted', id: parsed.listingId, meta: { source: 'sse' } })
        } else if (parsed.type === 'wizard.submitted') {
          // DR-C.3 — fan out wizard.submitted from the SSE bus into
          // the cross-tab invalidation channel so /products/drafts,
          // ProductsWorkspace, and the listings workspaces all
          // refresh even when the source wizard tab has been closed.
          emitInvalidation({
            type: 'wizard.submitted',
            id: parsed.wizardId,
            meta: { source: 'sse', productId: parsed.productId, status: parsed.status },
          })
        } else if (parsed.type === 'bulk.progress' || parsed.type === 'bulk.completed') {
          emitInvalidation({
            type: 'bulk-job.completed',
            meta: { source: 'sse', subtype: parsed.type, jobId: parsed.jobId, ...parsed },
          })
        } else if (parsed.type === 'product.updated') {
          // P-RT.1 — dispatch product mutations into the invalidation
          // channel so ProductsWorkspace, DraftsClient, edit-page tabs
          // (all subscribed to 'product.updated') refresh sub-200ms.
          emitInvalidation({
            type: 'product.updated',
            id: parsed.productId,
            meta: { source: 'sse', reason: parsed.reason },
          })
        } else if (parsed.type === 'inventory.stock_changed') {
          // The API's own event name (the EV.1 catalogue's). Since the Amazon sheet gaps lane it is a named listener,
          // so it arrives on every stock movement: it maps to its OWN narrow type, never to 'stock.adjusted' (about 20
          // stock pages refresh whole grids on that). `id` = the product whose stock moved; the sheet and the Matrix
          // re-read a family's quantities when it is one of theirs.
          emitInvalidation({ type: 'inventory.stock_changed', id: parsed.productId, meta: { source: 'sse', productId: parsed.productId } })
        } else if (parsed.type === 'inventory.cases_changed') {
          // Step 3 (cases) — sealed cases were counted at a location, or a SKU's case pack changed (`locationId` null).
          // No new invalidation type: it is a stock fact of one product, so it rides the narrow stock type and the
          // Matrix re-reads (its Case column included). Never 'stock.adjusted'.
          emitInvalidation({ type: 'inventory.stock_changed', id: parsed.productId, meta: { source: 'sse', productId: parsed.productId, subtype: 'cases' } })
        } else if (parsed.type === 'fba.plan_changed') {
          for (const e of fbaPlanInvalidations(parsed)) emitInvalidation(e)
        } else if (parsed.type === 'fba.automation_run' || parsed.type === 'fba.proposal_changed') {
          for (const e of fbaAutomationInvalidations(parsed)) emitInvalidation(e)
        } else if (parsed.type === 'listing.values_changed') {
          // Amazon sheet gaps — Mode, Qty, Buffer, price, fulfilment or ASIN changed on listings of one family
          // (`productId` = the family root). The sheet and the Matrix decide from the payload whether to re-read.
          emitInvalidation({
            type: 'listing.values_changed',
            id: parsed.productId,
            fields: Array.isArray(parsed.fields) ? parsed.fields : undefined,
            meta: { source: 'sse', productId: parsed.productId, listings: parsed.listings, fields: parsed.fields, reason: parsed.reason },
          })
        } else if (parsed.type === 'product.media.changed') {
          // Images rebuild P1 — the family's photo plan changed: the Media page and the Product media column refetch.
          emitInvalidation({ type: 'product-media.changed', id: parsed.productId, meta: { source: 'sse', layer: parsed.layer } })
        } else if (parsed.type === 'publication.status_changed') {
          // The whole payload rides in `meta`: a listener matches its own family and destination there.
          emitInvalidation({
            type: 'publication.status_changed',
            id: parsed.publicationId,
            meta: { source: 'sse', publicationId: parsed.publicationId, productId: parsed.productId, channel: parsed.channel,
              marketplace: parsed.marketplace, accountId: parsed.accountId, aliasKey: parsed.aliasKey, status: parsed.status,
              terminal: parsed.terminal, batchId: parsed.batchId },
          })
        } else if (parsed.type === 'listing.publish_action_changed') {
          // Build shape v2, P8 — a waiting Status or Action value changed (nothing was sent). It IS a listing change, so it
          // rides 'listing.updated'; the sheet's `usePublishActions` matches the subtype and the family (`productId` is
          // the family's main product).
          emitInvalidation({
            type: 'listing.updated',
            id: parsed.productId,
            meta: { source: 'sse', subtype: parsed.type, productId: parsed.productId, listingIds: parsed.listingIds,
              column: parsed.column, value: parsed.value },
          })
        } else if (parsed.type === 'readiness.updated') {
          // Listing readiness rebuild §3 — the family's readiness changed: the Listing readiness page re-reads it.
          const invalidation = readinessInvalidation(parsed)
          if (invalidation) emitInvalidation(invalidation)
        } else if (parsed.type === 'product.created') {
          emitInvalidation({ type: 'product.created', id: parsed.productId, meta: { source: 'sse' } })
        } else if (parsed.type === 'product.deleted') {
          emitInvalidation({ type: 'product.deleted', id: parsed.productId, meta: { source: 'sse' } })
        }
      } catch {
        // Malformed event payload — ignore silently. The bus may have
        // sent a non-JSON heartbeat / comment line that some browsers
        // surface as a message event.
      }
    }

    // Listen on both the generic 'message' (default) and the named
    // event types we publish from the backend (event: type prefix).
    source.addEventListener('message', handle)
    const namedTypes = [
      'shopify.schema.changed',
      'listing.synced',
      'listing.syncing',
      'listing.updated',
      'listing.created',
      'listing.deleted',
      'listing.values_changed',
      'inventory.stock_changed',
      'inventory.cases_changed',
      'fba.plan_changed',
      'fba.automation_run',
      'fba.proposal_changed',
      'wizard.submitted',
      'bulk.progress',
      'bulk.completed',
      // P-RT.1 — product aggregate events
      'product.updated',
      'product.created',
      'product.deleted',
      'product.media.changed',
      'publication.status_changed',
      'listing.publish_action_changed',
      // Listing readiness rebuild §3 — a family's readiness was rebuilt or marked pending.
      'readiness.updated',
      'ping',
    ]
    for (const t of namedTypes) source.addEventListener(t, handle as EventListener)

    source.addEventListener('ping', () => setConnected(true))
    source.onopen = () => setConnected(true)
    source.onerror = () => {
      // EventSource auto-reconnects on transient errors; we just flag
      // the connection as down so the UI can degrade gracefully (the
      // 30s polling cadence kicks back in implicitly because we're not
      // suppressing it — SSE is purely additive).
      setConnected(false)
    }

    return () => {
      source.close()
      sourceRef.current = null
      setConnected(false)
    }
  }, [enabled])

  return { connected, lastEvent }
}
