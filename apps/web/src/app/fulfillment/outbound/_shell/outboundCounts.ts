/**
 * Outbound v2 (P1 §2c) — the menu's counts, framework-free so the tests read them in Node.
 *
 * Since the visual pass (P1 §1) they come from the pipeline strip's one read (`pipelineStripModel.ts` countsFromPipeline):
 *   shipQueue       the Queue node (Ready + Waiting for stock)
 *   labelToBuy      the Shipments › Label to buy tab
 *   trackingFailed  uploads failed + stopped
 * A failed read keeps the last reading (`useOutboundPipeline`). A count shows only when it is above 0.
 */
import type { OutboundRoute } from '../_lib/outboundRoutes'

export type OutboundCountKey = NonNullable<OutboundRoute['count']>
export type OutboundCounts = Partial<Record<OutboundCountKey, number>>

/** What a menu row shows: the count above 0, else nothing (an unknown count shows no count). */
export function countBadge(counts: OutboundCounts, key: OutboundCountKey | undefined): number | undefined {
  const value = key ? counts[key] : undefined
  return value !== undefined && value > 0 ? value : undefined
}
