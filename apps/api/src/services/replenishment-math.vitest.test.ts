/**
 * Replenishment plan R4 (PR A4): safety stock counts the days without sales.
 */
import { describe, expect, it } from 'vitest'
import { dailyDemandStdDev, safetyStock, zeroFillDailySeries } from './replenishment-math.service.js'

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
