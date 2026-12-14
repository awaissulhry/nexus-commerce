/**
 * Outbound v2 — Carrier Metrics (board O31cCarrierMetrics): which label costs are real prices, and when a carrier's
 * last label was made. Pure; shared by GET /fulfillment/carriers/:code/metrics (live read), the daily CarrierMetric
 * pre-warm (jobs/carrier-metrics.job.ts) and GET /fulfillment/carriers (lastUsedAt).
 *
 * No stored cost (lead RULING R12): a cost of 0 or none is "not known", never a price. A manual label is written by hand
 * outside Nexus: nothing is bought, so its shipment keeps costCents 0 (or none); a label whose answer carried no price
 * does the same. It never enters the total or the average: with no known cost the average is null and the window shows
 * "—" (board), never "€0.00". A bought label keeps the price the carrier answered.
 */

/** The label cost to count, in cents, or null when no cost is stored (0 or none, R12). */
export function knownLabelCostCents(costCents: number | null | undefined): number | null {
  if (costCents == null || !Number.isFinite(costCents) || costCents <= 0) return null
  return costCents
}

/** Total and average of the known label costs (average null when none is known). */
export function labelCostSummary(
  shipments: ReadonlyArray<{ costCents: number | null }>,
): { totalCostCents: number; costSamples: number; avgCostCents: number | null } {
  let totalCostCents = 0
  let costSamples = 0
  for (const s of shipments) {
    const cost = knownLabelCostCents(s.costCents)
    if (cost == null) continue
    totalCostCents += cost
    costSamples++
  }
  return { totalCostCents, costSamples, avgCostCents: costSamples > 0 ? Math.round(totalCostCents / costSamples) : null }
}

/**
 * When the carrier's last label was made: the later of the stored Carrier.lastUsedAt and its newest printed label
 * (labelPrintedAt; nothing writes lastUsedAt today, so a carrier with labels would read "Last label —").
 */
export function lastLabelAt(stored: Date | null | undefined, newestShipment: Date | null | undefined): Date | null {
  if (!stored) return newestShipment ?? null
  if (!newestShipment) return stored
  return newestShipment.getTime() > stored.getTime() ? newestShipment : stored
}
