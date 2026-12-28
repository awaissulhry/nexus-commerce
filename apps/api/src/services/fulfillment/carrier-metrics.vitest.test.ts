/**
 * Outbound v2 Carrier Metrics (O31c) — carrier-metrics.ts: no stored cost (0 or none, lead RULING R12) is not a price, so a
 * manual carrier's average reads "—" (null), not "€0.00"; a bought label keeps its price; the last label is the later of
 * the stored time and the newest shipment. Pure.
 */
import { describe, expect, it } from 'vitest'
import { knownLabelCostCents, labelCostSummary, labelCostsInEuro, lastLabelAt } from './carrier-metrics.js'

describe('knownLabelCostCents', () => {
  it('does not count a cost of 0 or none as a price (a manual label buys nothing)', () => {
    expect(knownLabelCostCents(0)).toBeNull()
    expect(knownLabelCostCents(null)).toBeNull()
    expect(knownLabelCostCents(undefined)).toBeNull()
    expect(knownLabelCostCents(Number.NaN)).toBeNull()
  })
  it('counts a real cost', () => {
    expect(knownLabelCostCents(590)).toBe(590)
    expect(knownLabelCostCents(412)).toBe(412)
  })
})

describe('labelCostSummary', () => {
  it('gives no average when no shipment stores a cost (the window shows "—", not €0.00)', () => {
    expect(labelCostSummary([{ costCents: 0 }, { costCents: 0 }])).toEqual({ totalCostCents: 0, costSamples: 0, avgCostCents: null })
    expect(labelCostSummary([{ costCents: null }])).toEqual({ totalCostCents: 0, costSamples: 0, avgCostCents: null })
    expect(labelCostSummary([])).toEqual({ totalCostCents: 0, costSamples: 0, avgCostCents: null })
  })
  it('averages only the stored costs', () => {
    expect(labelCostSummary([{ costCents: 0 }, { costCents: 600 }, { costCents: 400 }])).toEqual({ totalCostCents: 1000, costSamples: 2, avgCostCents: 500 })
    expect(labelCostSummary([{ costCents: 412 }, { costCents: null }, { costCents: 413 }])).toEqual({ totalCostCents: 825, costSamples: 2, avgCostCents: 413 })
  })
})

describe('lastLabelAt', () => {
  const a = new Date('2026-12-09T08:00:00Z')
  const b = new Date('2026-12-10T08:58:00Z')
  it('reads the newest shipment when nothing stored a last label (manual labels)', () => {
    expect(lastLabelAt(null, b)).toEqual(b)
  })
  it('keeps the later of the two, and none when neither is known', () => {
    expect(lastLabelAt(a, b)).toEqual(b)
    expect(lastLabelAt(b, a)).toEqual(b)
    expect(lastLabelAt(a, null)).toEqual(a)
    expect(lastLabelAt(null, null)).toBeNull()
  })
})

describe('labels in other money (window Metrics)', () => {
  const at = (day: string) => new Date(`${day}T10:00:00Z`)
  const rates = (currency: string, day: string) => (currency === 'GBP' ? (day < '2026-12-10' ? 0.8 : 0.9) : null)
  it('each at the rate of its own day; one without a rate stands apart and is never added', () => {
    const { costs, foreign } = labelCostsInEuro([
      { costCents: 500, currencyCode: 'EUR' }, { costCents: 600, currencyCode: null }, { costCents: 800, currencyCode: 'GBP', labelPrintedAt: at('2026-12-05') }, { costCents: 900, currencyCode: 'GBP', labelPrintedAt: at('2026-12-12') },
      { costCents: 12_000, currencyCode: 'SEK', createdAt: at('2026-12-12') }, { costCents: 0, currencyCode: 'SEK' },
    ], rates)
    expect(costs.map((c) => c.costCents)).toEqual([500, 600, 1000, 1000, null, null])
    expect(labelCostSummary(costs)).toEqual({ totalCostCents: 3100, costSamples: 4, avgCostCents: 775 })
    expect(foreign).toEqual({ converted: [{ currency: 'GBP', count: 2 }], apart: [{ currency: 'SEK', count: 1, totalCostCents: 12_000 }] })
  })
})
