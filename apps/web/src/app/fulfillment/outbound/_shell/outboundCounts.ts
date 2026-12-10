/**
 * Outbound v2 (P1 §2c) — the menu's counts, framework-free so the tests read them in Node.
 *
 *   shipQueue       GET /api/sidebar/counts → operations.shipQueue (Ready + Waiting for stock, the app rail's badge)
 *   labelToBuy      GET /api/fulfillment/shipments?tab=label_to_buy&pageSize=1 → counts.tabs.labelToBuy
 *   trackingFailed  read only once the Tracking page is live (U8 names its field)
 *
 * A count shows only when it is a whole number above 0. A failed read keeps the last value.
 */
import type { OutboundRoute } from '../_lib/outboundRoutes'

export type OutboundCountKey = NonNullable<OutboundRoute['count']>
export type OutboundCounts = Partial<Record<OutboundCountKey, number>>

const whole = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined

/** The Ship queue count from GET /api/sidebar/counts. */
export function shipQueueFrom(body: unknown): number | undefined {
  return whole((body as { operations?: { shipQueue?: unknown } } | null)?.operations?.shipQueue)
}

/** The Label to buy count from GET /api/fulfillment/shipments?tab=label_to_buy. */
export function labelToBuyFrom(body: unknown): number | undefined {
  return whole((body as { counts?: { tabs?: { labelToBuy?: unknown } } } | null)?.counts?.tabs?.labelToBuy)
}

/** The new readings over the last ones: a reading that failed (undefined) keeps the last value. */
export function mergeCounts(last: OutboundCounts, next: OutboundCounts): OutboundCounts {
  const out: OutboundCounts = { ...last }
  for (const [key, value] of Object.entries(next) as [OutboundCountKey, number | undefined][]) if (value !== undefined) out[key] = value
  return out
}

/** What a menu row shows: the count above 0, else nothing (an unknown count shows no count). */
export function countBadge(counts: OutboundCounts, key: OutboundCountKey | undefined): number | undefined {
  const value = key ? counts[key] : undefined
  return value !== undefined && value > 0 ? value : undefined
}
