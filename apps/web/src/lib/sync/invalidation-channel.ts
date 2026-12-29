/**
 * Phase 10d — cross-page / cross-tab invalidation via BroadcastChannel.
 *
 * Why this exists
 * ───────────────
 * Phase 1 audit verified the pages are silos: edit a product on
 * /products and /listings doesn't know until its 30s polling tick (or,
 * for the Health/Matrix/Drafts lenses, never). Cross-page invalidation
 * fixes the gap without WebSocket/SSE infrastructure (you explicitly
 * chose smart polling, Option C).
 *
 * Mechanism
 * ─────────
 * Browser-native BroadcastChannel on the well-known name
 * 'nexus:invalidations'. Any open tab on the same origin can post an
 * event when it mutates data, and any other tab subscribing to that
 * event type triggers its own refetch on next render.
 *
 *   // After a successful mutation:
 *   emitInvalidation({ type: 'product.updated', id: productId, fields: ['basePrice'] })
 *
 *   // On a page that renders products / listings / etc.:
 *   useInvalidationChannel(
 *     ['product.updated', 'listing.updated', 'bulk-job.completed'],
 *     (event) => { refetch() }
 *   )
 *
 * Event vocabulary
 * ────────────────
 * Type-safe enum-style. New types added as the codebase grows; the
 * hook accepts a subset so each page only fires when a relevant event
 * arrives. `id` is optional (not every invalidation has a single
 * subject — bulk operations affect many rows).
 *
 * SSR safety
 * ──────────
 * BroadcastChannel doesn't exist in Node. The factory checks
 * `typeof BroadcastChannel === 'undefined'` and returns no-op shims
 * for the server — pages can call emit/subscribe at any phase
 * without guarding.
 */

'use client'

import { useEffect, useRef } from 'react'

const CHANNEL_NAME = 'nexus:invalidations'

export type InvalidationType =
  | 'shopify.schema.changed'
  | 'product.updated'
  | 'product.created'
  | 'product.deleted'
  // Images rebuild P1 — a family's photo plan changed (`id` = the family root).
  | 'product-media.changed'
  | 'listing.updated'
  | 'listing.created'
  | 'listing.deleted'
  // Sheet publish parity, step 2 — a product sheet publication changed status (sent, waiting for the channel, settled
  // by the server's result sweep). `id` = the publication; `meta` carries the family and the exact destination.
  | 'publication.status_changed'
  | 'wizard.submitted'
  | 'wizard.created'
  | 'wizard.deleted'
  | 'bulk-job.completed'
  | 'pim.changed'
  | 'channel-connection.changed'
  // P.3 — saved-view + alert events. Cross-tab visibility for the
  // saved-views dropdown and the ManageAlertsModal so a user editing
  // alerts in one tab doesn't see stale state in another.
  | 'saved-view.changed'
  | 'saved-view-alert.changed'
  // O.26 — outbound shipment events. Cross-tab sync for the Pending
  // tab + Shipments tab + sidebar badge so a pack action in tab A
  // refreshes the Pending list in tab B without polling.
  | 'shipment.created'
  | 'shipment.updated'
  | 'shipment.deleted'
  | 'order.shipped'
  // Returns — a press on a return (yes, checked, paid, swapped, a note). `meta.returnId` = which; null = several.
  | 'return.changed'
  // W6.2 — scheduled bulk-action events. Cross-tab sync for the
  // schedules drawer so creating a schedule in one tab updates the
  // list in another.
  | 'schedule.created'
  | 'schedule.updated'
  | 'schedule.deleted'
  // PE.1 — channel pricing updated from flat file or product edit page.
  // Consumed by ChannelPricingSection + ChannelInventorySection to
  // re-fetch without a full page reload.
  | 'channel-pricing.updated'
  // S.X — stock mutation events. Emitted after adjustments / transfers so
  // the stock workspace and any other open stock tab refreshes immediately.
  | 'stock.adjusted'
  | 'stock.transferred'
  // Amazon sheet gaps — the SSE bridge's narrow stock fact (`id` = the product whose stock moved; never mapped onto
  // 'stock.adjusted') and listing values of one family changing (`id` = the family root; `meta` carries `listings`
  // with their versions and `fields`). The product sheet and the Matrix re-read through `listingValuesLive.ts`.
  | 'inventory.stock_changed'
  | 'listing.values_changed'
  // Outbound visual pass B5d — the FBA automation changed: a run finished (`id` = the run, meta.subtype 'fba-run') or a
  // proposal was made / edited / approved / skipped / undone / expired (`id` = the proposal, meta.subtype 'fba-proposal').
  // The FBA home (header, Proposals, Run log) re-reads; nothing else listens.
  | 'fba.automation_changed'
  // Listing readiness rebuild §3 — one family's readiness rows changed (rebuilt, or marked pending while it is re-checked).
  // `id` = the family root; `meta.rootProductId` the same. Only the Listing readiness page re-reads on it (that family);
  // the Products list does not listen to it.
  | 'readiness.updated'
  // F-RT.1 — inbound shipment events. Originally H.14 wired this through
  // a per-page EventSource; now flows through useInboundEvents → here so
  // stock / replenishment / returns / POs (anything that cares about
  // arriving inventory) refreshes within ~200ms.
  | 'inbound.created'
  | 'inbound.updated'
  | 'inbound.received'
  | 'inbound.discrepancy'
  | 'inbound.cancelled'
  // PO.4 — purchase-order lifecycle events. Drives the list +
  // detail page on cross-tab updates and from the inbound SSE pipe
  // when a peer browser receives against a PO.
  | 'po.created'
  | 'po.updated'
  | 'po.transitioned'
  | 'po.deleted'
  | 'po.restored'
  | 'po.received'
  // ISR v2 (R NEED 310) — a Replenishment suggestion changed in this browser: dismissed, restored, or drafted into a PO.
  // `id` = the product; `meta.subtype` 'dismissed' | 'restored' | 'drafted'. Suggestions, the ?sku= window and the
  // flow strip re-read; other tabs see it through the channel.
  | 'replenishment.suggestion_changed'
  // RT.1 — Rules & Automation. The eleven ads pages were the last silo in the app: a bid band set
  // on Apply Rules was invisible on Bid until a manual reload, and the tab badges were fetched once
  // per session. Nine subjects, not eleven pages, because pages share subjects — a negation shows on
  // both Negative Targeting and Keyword Harvest, and both should refresh from one emit.
  //
  // 🔴 These carry the operator's OWN writes only. A change made by an ENGINE arrives on the other
  // rail (the per-page cursor poll in `_shared/useCursorPoll.ts`) and deliberately offers a banner
  // instead of applying itself — "never yank rows out from under someone reading". That the two
  // rails are separate is what makes "mine instant, theirs offered" free: nothing has to tag or
  // compare an origin, because only your own tabs can emit here.
  | 'ads.rule.changed'
  | 'ads.bid.changed'
  | 'ads.budget.changed'
  | 'ads.placement.changed'
  | 'ads.schedule.changed'
  | 'ads.negative.changed'
  | 'ads.keyword.changed'
  | 'ads.guardrail.changed'
  | 'ads.suggestion.changed'
  // Reviews area (2026-10-26) — the operator's own review writes, so the rail badge, the Reviews sub-sidebar and the
  // open Reviews pages in other tabs re-read. Arriving reviews come on the review stream (GET /api/reviews/events).
  | 'review.updated' // triage: status, owner, tags, note; mood and themes; a bulk change
  | 'review.replied' // a reply sent, or marked as responded
  | 'review.imported' // an import, or its undo
  | 'review.request.updated' // a review request snoozed, skipped, sent now or allowed again
  | 'review.mailer.changed' // sending paused, resumed or run now
  | 'review.rule.changed' // review-request rules, first-try timing, send hours
  | 'review.settings.changed' // Reviews settings
  | 'review.alert.changed' // Insights › Alerts: acknowledged, resolved, reopened (one or a bulk), fixes suggested
  | 'review.fix.changed' // Insights › Fixes: sent for approval, withdrawn, made a task, edited, dismissed, brought back
  | 'review.brief.generated' // Insights › Brief: a new brief written

export interface InvalidationEvent {
  type: InvalidationType
  /** Subject id when the event has a single subject (productId, listingId, …). */
  id?: string
  /** Optional field-level granularity: `['basePrice', 'totalStock']`. */
  fields?: string[]
  /** Free-form metadata (bulk-job id, count of affected rows, etc.). */
  meta?: Record<string, unknown>
  /**
   * Source page that emitted the event — useful for debugging the
   * "who told who" story. Set automatically by emitInvalidation().
   */
  origin?: string
  /** ms since epoch when the event was emitted. */
  emittedAt?: number
}

/**
 * Lazily-created singleton BroadcastChannel. Built at first call so
 * SSR and tests don't pay the cost. Unrefenced channels GC fine; we
 * never .close() the singleton because it lives the lifetime of the tab.
 */
let _channel: BroadcastChannel | null = null
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined') return null
  if (typeof BroadcastChannel === 'undefined') return null
  if (!_channel) _channel = new BroadcastChannel(CHANNEL_NAME)
  return _channel
}

/**
 * Emit an invalidation. Same-tab listeners are also notified so a
 * single page that has multiple components listening (e.g. a sidebar
 * count + a main grid) refresh together when the page itself
 * mutates data.
 */
export function emitInvalidation(event: InvalidationEvent): void {
  const channel = getChannel()
  if (!channel) return
  const enriched: InvalidationEvent = {
    ...event,
    origin: event.origin ?? (typeof window !== 'undefined' ? window.location.pathname : undefined),
    emittedAt: event.emittedAt ?? Date.now(),
  }
  try {
    channel.postMessage(enriched)
    // BroadcastChannel does NOT deliver to the sender's own listeners
    // by default (per spec). Re-dispatch via a custom event on window
    // so same-tab subscribers fire too — that's the typical
    // expectation for "I changed something, refresh my own UI."
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('nexus:invalidation-local', { detail: enriched }),
      )
    }
  } catch (err) {
    // Logging only; an emit failure can't fail the user's mutation.
    if (typeof console !== 'undefined') {
      // eslint-disable-next-line no-console
      console.warn('[invalidation] emit failed', err, event)
    }
  }
}

/**
 * Subscribe to one or more invalidation event types. The callback
 * fires for every matching message, both from other tabs (via
 * BroadcastChannel) and from the same tab (via the local custom event
 * re-dispatch).
 *
 * The callback is wrapped in a ref so the caller can change it on
 * each render without triggering re-subscribes — a common foot-gun
 * with useEffect-driven event listeners.
 */
export function useInvalidationChannel(
  types: InvalidationType[] | InvalidationType,
  callback: (event: InvalidationEvent) => void,
): void {
  const callbackRef = useRef(callback)
  callbackRef.current = callback

  // Stable string set the effect can compare without retriggering on
  // a fresh array literal each render.
  const typesKey = useRef('')
  const wantedTypes = Array.isArray(types) ? types : [types]
  const nextKey = wantedTypes.slice().sort().join(',')

  useEffect(() => {
    typesKey.current = nextKey
    const wanted = new Set(wantedTypes)
    const channel = getChannel()

    const handler = (event: InvalidationEvent) => {
      if (!wanted.has(event.type)) return
      callbackRef.current(event)
    }

    const channelHandler = (e: MessageEvent<InvalidationEvent>) => handler(e.data)
    const localHandler = (e: Event) => {
      const detail = (e as CustomEvent<InvalidationEvent>).detail
      if (detail) handler(detail)
    }

    channel?.addEventListener('message', channelHandler)
    if (typeof window !== 'undefined') {
      window.addEventListener('nexus:invalidation-local', localHandler)
    }

    return () => {
      channel?.removeEventListener('message', channelHandler)
      if (typeof window !== 'undefined') {
        window.removeEventListener('nexus:invalidation-local', localHandler)
      }
    }
    // typesKey acts as a stable signature so the effect only re-runs
    // when the *set* of subscribed types changes, not when the caller
    // passes a fresh array literal each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nextKey])
}
