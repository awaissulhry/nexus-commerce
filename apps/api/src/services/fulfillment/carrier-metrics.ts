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

/** One label as its cost is counted: what it cost, in which money, on which day it was bought (the shipment's day when no label day is kept). */
export interface LabelCost { costCents: number | null; currencyCode?: string | null; labelPrintedAt?: Date | null; createdAt?: Date }
export interface ForeignLabels {
  /** Counted in euro, each label at the rate of its own day (the rates that Insights uses: services/numbers/sales.ts readRates). */
  converted: Array<{ currency: string; count: number }>
  /** No rate of this money is stored: in no total and no average, shown in its own money. */
  apart: Array<{ currency: string; count: number; totalCostCents: number }>
}
const dayOf = (s: LabelCost): string => (s.labelPrintedAt ?? s.createdAt ?? new Date()).toISOString().slice(0, 10)

/** Every label in euro cents, a label without a rate as null; and what was not in euro. Two kinds of money are never added. */
export function labelCostsInEuro<T extends LabelCost>(shipments: readonly T[], perEuro: (currency: string, day: string) => number | null): { costs: Array<{ costCents: number | null }>; foreign: ForeignLabels } {
  const converted = new Map<string, number>(), apart = new Map<string, { count: number; totalCostCents: number }>()
  const costs = shipments.map((s) => {
    const cost = knownLabelCostCents(s.costCents), currency = (s.currencyCode ?? 'EUR').toUpperCase()
    if (cost == null || currency === 'EUR') return { costCents: cost }
    const rate = perEuro(currency, dayOf(s))
    if (rate && rate > 0) { converted.set(currency, (converted.get(currency) ?? 0) + 1); return { costCents: Math.round(cost / rate) } }
    const own = apart.get(currency) ?? { count: 0, totalCostCents: 0 }
    apart.set(currency, { count: own.count + 1, totalCostCents: own.totalCostCents + cost })
    return { costCents: null }
  })
  return { costs, foreign: { converted: [...converted].map(([currency, count]) => ({ currency, count })), apart: [...apart].map(([currency, own]) => ({ currency, ...own })) } }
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
