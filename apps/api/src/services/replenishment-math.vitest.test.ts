/**
 * Replenishment plan R4 (PR A4): safety stock counts the days without sales.
 */
import { describe, expect, it } from 'vitest'
import { computeRecommendation, dailyDemandStdDev, safetyStock, zeroFillDailySeries } from './replenishment-math.service.js'

const since = new Date('2026-11-01T00:00:00Z')

describe('zeroFillDailySeries', () => {
  it('5 units on 3 of 30 days gives σ > 0 and safety stock > 0', () => {
    const series = [
      { day: '2026-11-03', units: 5 },
      { day: '2026-11-12', units: 5 },
      { day: '2026-11-25', units: 5 },
    ]
    expect(dailyDemandStdDev(series.map((p) => p.units))).toBe(0)
    const filled = zeroFillDailySeries(series, since, 30)
    expect(filled).toHaveLength(30)
    expect(filled.reduce((a, b) => a + b, 0)).toBe(15)
    const sigma = dailyDemandStdDev(filled)
    expect(sigma).toBeGreaterThan(0)
    expect(safetyStock({ velocity: 0.5, demandStdDev: sigma, leadTimeDays: 14, servicePercent: 95 })).toBeGreaterThan(0)
  })

  it('adds two rows of the same day into one value', () => {
    const filled = zeroFillDailySeries([{ day: '2026-11-02', units: 2 }, { day: '2026-11-02', units: 3 }], since, 3)
    expect(filled).toEqual([0, 5, 0])
  })

  it('leaves out days outside the window, such as today', () => {
    const filled = zeroFillDailySeries([{ day: '2026-10-31', units: 9 }, { day: '2026-11-04', units: 9 }], since, 3)
    expect(filled).toEqual([0, 0, 0])
  })

  it('an empty series gives zeros, and σ 0', () => {
    const filled = zeroFillDailySeries([], since, 7)
    expect(filled).toEqual([0, 0, 0, 0, 0, 0, 0])
    expect(dailyDemandStdDev(filled)).toBe(0)
  })
})

describe('computeRecommendation — Replenishment plan B2', () => {
  // 2 a day, no spread, 10-day lead time, no cost basis: base order = 30 days = 60.
  const base = { velocity: 2, demandStdDev: 0, leadTimeDays: 10, unitCostCents: null, moq: 1, casePack: null }

  it('without the new inputs it keeps the old answer (velocity × lead time + safety)', () => {
    const r = computeRecommendation(base)
    expect([r.reorderPoint, r.reorderQuantity]).toEqual([20, 60])
  })

  it('the reorder point uses the demand over the lead time when given (a season inside the lead time)', () => {
    const r = computeRecommendation({ ...base, leadTimeDemand: 55 })
    expect(r.reorderPoint).toBe(55)
  })

  it('stock far below the reorder point → the order covers the gap, then MOQ and case pack', () => {
    const r = computeRecommendation({ ...base, leadTimeDemand: 200, effectiveStock: 10, casePack: 25 })
    // shortfall 190 > base 60 → 190 → case pack 25 → 200
    expect(r.reorderQuantity).toBe(200)
    expect(r.constraintsApplied).toEqual(expect.arrayContaining(['TOPPED_UP_TO_REORDER_POINT', 'CASE_PACK_ROUNDED_UP']))
  })

  it('stock near the reorder point → the base order stands', () => {
    const r = computeRecommendation({ ...base, effectiveStock: 15 })
    expect(r.reorderQuantity).toBe(60)
    expect(r.constraintsApplied).not.toContain('TOPPED_UP_TO_REORDER_POINT')
  })

  it("a rule's reorder point override still wins, and the top-up uses it", () => {
    const r = computeRecommendation({ ...base, ruleReorderPoint: 100, leadTimeDemand: 20, effectiveStock: 0 })
    expect([r.reorderPoint, r.reorderQuantity]).toEqual([100, 100])
  })
})
