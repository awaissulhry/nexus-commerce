/**
 * ISR v2 RP-4c — the what-if planner honours params.fromDate / toDate. Pure: planScenario with a fixed "today".
 * The old behaviour (no dates) is pinned by scenario-planner.service.test.ts and re-checked here.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ default: {} }))

import { planScenario, type BaselineRec } from './scenario-planner.service.js'

const today = new Date('2026-12-14T10:00:00Z')
// Planning window of this SKU: 14 days lead time + 7 safety days = 2026-12-14 .. 2027-01-03.
const rec = (over: Partial<BaselineRec> = {}): BaselineRec => ({
  id: 'rec-1', sku: 'JKT-1', productId: 'p1', reorderQuantity: 10, reorderPoint: 30, velocity: 2,
  leadTimeDays: 14, safetyDays: 7, unitCostCents: 1000, landedCostPerUnitCents: null, preferredSupplierId: 'sup-a',
  daysOfStockLeft: 20, effectiveStock: 40, ...over,
})

describe('SUPPLIER_SWAP', () => {
  it('🔴 a percent only where a cost is known today: never "+Infinity% cost"', () => {
    const note = (unitCostCents: number) => planScenario({ kind: 'SUPPLIER_SWAP', params: { targetSupplierId: 'sup-b' }, baseline: [rec({ unitCostCents })], targetSupplierCostBySku: new Map([['JKT-1', 1500]]), today }).recommendations[0].note
    expect([note(0), note(1000), note(2000)]).toEqual(['no cost known today', '+50% cost', '-25% cost'])
  })
})

describe('a cost that nobody knows', () => {
  const plain = rec({ id: 'known' }), blind = rec({ id: 'blind', sku: 'JKT-2', unitCostCents: null }), zero = rec({ id: 'zero', sku: 'JKT-3', unitCostCents: 0 })
  const rows = (out: ReturnType<typeof planScenario>) => out.recommendations.map((r) => [r.id, r.baselineCostCents, r.scenarioCostCents, r.deltaCostCents])
  it('🔴 is not 0: the row says "not known" (null), and the sum says how many rows are missing in it', () => {
    const out = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100 }, baseline: [plain, blind, zero], today })
    expect(rows(out)).toEqual([['known', 10_000, 84_000, 74_000], ['blind', null, null, null], ['zero', null, null, null]])
    expect(out.summary).toMatchObject({ recsAffected: 3, totalUnitsDelta: 222, totalCostDeltaCents: 74_000, costNotKnown: 2 })
    expect(out.warnings).toEqual(['The cost of 2 SKUs is not known, so they are not in the cost of this what-if.'])
  })
  it('all known: nothing is said; the same pieces cost the same, known or not', () => {
    expect(planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100 }, baseline: [plain], today })).toMatchObject({ summary: { costNotKnown: 0 }, warnings: [] })
    expect(rows(planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 0 }, baseline: [rec({ id: 'blind', unitCostCents: null, reorderQuantity: 90 })], today }))).toEqual([['blind', null, null, 0]])
    expect(rows(planScenario({ kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 60 }, baseline: [rec({ id: 'blind', unitCostCents: null })], today }))).toEqual([['blind', null, null, null]])
  })
  it('another supplier: his price is known and ours is not, or the other way round', () => {
    const swap = (unitCostCents: number | null, target?: number) => planScenario({ kind: 'SUPPLIER_SWAP', params: { targetSupplierId: 'sup-b' }, baseline: [rec({ id: 'r', unitCostCents })], targetSupplierCostBySku: new Map(target ? [['JKT-1', target]] : []), today })
    expect(rows(swap(null, 1500))).toEqual([['r', null, 15_000, null]])
    expect(swap(null, 1500).summary).toMatchObject({ recsAffected: 1, totalCostDeltaCents: 0, costNotKnown: 1 })
    expect(rows(swap(1000))).toEqual([['r', 10_000, null, null]])
    expect(swap(1000).summary).toMatchObject({ recsAffected: 0, costNotKnown: 1 })
  })
})

describe('PROMOTIONAL_UPLIFT', () => {
  it('no dates: the whole planning window is lifted (old behaviour)', () => {
    const out = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100 }, baseline: [rec()], today })
    // 2/day × 2 × 21 days = 84
    expect(out.recommendations[0].scenarioQty).toBe(84)
    expect(out.warnings).toEqual([])
  })

  it('a window covering the whole planning window gives the same answer as no dates', () => {
    const out = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, fromDate: '2026-12-01', toDate: '2027-02-01' }, baseline: [rec()], today })
    expect(out.recommendations[0].scenarioQty).toBe(84)
  })

  it('lifts only the days inside the window', () => {
    // 2026-12-28 .. 2027-01-03 = 7 of the 21 days: 2 × 21 + 2 × 1.0 × 7 = 56
    const out = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, fromDate: '2026-12-28', toDate: '2027-01-31' }, baseline: [rec()], today })
    expect(out.recommendations[0].scenarioQty).toBe(56)
  })

  it('a window after the planning window leaves the SKU out and says so', () => {
    const out = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, fromDate: '2027-03-01', toDate: '2027-03-10' }, baseline: [rec()], today })
    expect(out.recommendations).toEqual([])
    expect(out.summary.recsAffected).toBe(0)
    expect(out.warnings).toEqual([expect.stringMatching(/1 SKU left out/)])
  })

  it('a window that ended before today changes nothing', () => {
    const out = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, fromDate: '2026-11-01', toDate: '2026-12-13' }, baseline: [rec()], today })
    expect(out.recommendations).toEqual([])
    expect(out.warnings[0]).toMatch(/ended before today/)
  })

  it('only fromDate: open-ended from that day; only toDate: from today', () => {
    const from = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, fromDate: '2027-01-01' }, baseline: [rec()], today })
    expect(from.recommendations[0].scenarioQty).toBe(2 * 21 + 2 * 3) // 01-01 .. 01-03
    const to = planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 100, toDate: '2026-12-15' }, baseline: [rec()], today })
    expect(to.recommendations[0].scenarioQty).toBe(2 * 21 + 2 * 2) // 12-14 .. 12-15
  })

  it('a reversed or unreadable window throws (the run is stored FAILED with the reason)', () => {
    expect(() => planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 10, fromDate: '2027-02-01', toDate: '2027-01-01' }, baseline: [rec()], today })).toThrow(/before fromDate/)
    expect(() => planScenario({ kind: 'PROMOTIONAL_UPLIFT', params: { upliftPct: 10, fromDate: 'soon' }, baseline: [rec()], today })).toThrow(/not a date/)
  })
})

describe('LEAD_TIME_DISRUPTION and SUPPLIER_SWAP', () => {
  const near = rec({ id: 'near', sku: 'NEAR', leadTimeDays: 30, safetyDays: 0 }) // reaches 2027-01-12
  const short = rec({ id: 'short', sku: 'SHORT', leadTimeDays: 5, safetyDays: 0 }) // reaches 2026-12-18

  it('a disruption from 2027-01-01 hits the SKU whose next order is still open then, not the short one', () => {
    const out = planScenario({ kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 14, fromDate: '2027-01-01', toDate: '2027-01-31' }, baseline: [near, short], today })
    expect(out.recommendations.map((r) => r.sku)).toEqual(['NEAR'])
    const all = planScenario({ kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 14 }, baseline: [near, short], today })
    expect(all.recommendations.map((r) => r.sku)).toEqual(['NEAR', 'SHORT'])
  })

  it('a supplier filter is not counted as "left out by the window"', () => {
    const other = rec({ id: 'o', sku: 'OTHER', preferredSupplierId: 'sup-b' })
    const out = planScenario({ kind: 'LEAD_TIME_DISRUPTION', params: { extraDays: 7, supplierId: 'sup-a', fromDate: '2026-12-14' }, baseline: [rec(), other], today })
    expect(out.recommendations.map((r) => r.sku)).toEqual(['JKT-1'])
    expect(out.warnings).toEqual([])
  })

  it('a swap applies to SKUs the window reaches', () => {
    const costs = new Map([['NEAR', 800], ['SHORT', 800]])
    const out = planScenario({ kind: 'SUPPLIER_SWAP', params: { targetSupplierId: 'sup-b', fromDate: '2027-01-05' }, baseline: [near, short], today, targetSupplierCostBySku: costs })
    expect(out.recommendations.map((r) => r.sku)).toEqual(['NEAR'])
    expect(out.summary.totalCostDeltaCents).toBe(10 * 800 - 10 * 1000)
  })
})
