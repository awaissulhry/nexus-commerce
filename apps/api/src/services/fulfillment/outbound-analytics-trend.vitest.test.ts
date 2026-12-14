/**
 * Outbound v2 visual pass (B2) — the analytics trend in Rome days and the time-to-ship spread. Pure: no database.
 */
import { describe, expect, it } from 'vitest'
import { dailyTrend, percentile, slaOutcomeOf, timeToShipBuckets, trendWindow, type TrendRow } from './outbound-analytics-trend.js'

const at = (iso: string) => new Date(iso)
const row = (shippedAt: string, extra: Partial<TrendRow> = {}): TrendRow => ({
  shippedAt: at(shippedAt), purchaseDate: null, shipByDate: null, costEurCents: null, ...extra,
})

describe('dailyTrend — Rome days', () => {
  const now = at('2026-12-11T10:00:00Z')
  const { keys, since } = trendWindow(now, 3)

  it('the window is whole Rome days ending today', () => {
    expect(keys).toEqual(['2026-12-09', '2026-12-10', '2026-12-11'])
    expect(since.toISOString()).toBe('2026-12-08T23:00:00.000Z')
  })

  it('a shipment at 23:30 UTC lands on the next Rome day; empty days are zero', () => {
    const trend = dailyTrend([row('2026-12-09T23:30:00Z')], keys)
    expect(trend.map((p) => [p.date, p.ships])).toEqual([['2026-12-09', 0], ['2026-12-10', 1], ['2026-12-11', 0]])
    expect(trend[0]).toEqual({ date: '2026-12-09', ships: 0, late: 0, onTime: 0, costCents: 0, costCount: 0, medianHours: null })
  })

  it('late / on time per day; no ship-by is neither; a cost-less shipment is in ships, not costCount', () => {
    const rows = [
      row('2026-12-10T10:00:00Z', { shipByDate: at('2026-12-10T09:00:00Z'), costEurCents: 500, purchaseDate: at('2026-12-09T10:00:00Z') }),
      row('2026-12-10T11:00:00Z', { shipByDate: at('2026-12-10T12:00:00Z'), costEurCents: 300, purchaseDate: at('2026-12-10T05:00:00Z') }),
      row('2026-12-10T12:00:00Z', { purchaseDate: at('2026-12-10T00:00:00Z') }),
    ]
    const day = dailyTrend(rows, keys)[1]
    expect(day).toEqual({ date: '2026-12-10', ships: 3, late: 1, onTime: 1, costCents: 800, costCount: 2, medianHours: 12 })
  })

  it('rows outside the window are left out; a shipment with no shippedAt is never counted', () => {
    const trend = dailyTrend([row('2026-12-08T22:59:00Z'), { ...row('2026-12-10T10:00:00Z'), shippedAt: null }], keys)
    expect(trend.reduce((s, p) => s + p.ships, 0)).toBe(0)
  })
})

describe('the shared rules', () => {
  it('slaOutcomeOf: after the ship-by is late, on it is on time', () => {
    expect(slaOutcomeOf(at('2026-12-10T10:00:01Z'), at('2026-12-10T10:00:00Z'))).toBe('late')
    expect(slaOutcomeOf(at('2026-12-10T10:00:00Z'), at('2026-12-10T10:00:00Z'))).toBe('onTime')
    expect(slaOutcomeOf(at('2026-12-10T10:00:00Z'), null)).toBeNull()
  })

  it('percentile: floor(n × p) of the sorted list', () => {
    expect(percentile([], 0.5)).toBeNull()
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(3)
    expect(percentile([1, 2, 3, 4], 0.99)).toBe(4)
  })
})

describe('timeToShipBuckets', () => {
  it('< 12 · 12–24 · 24–48 · 48–72 · ≥ 72 h, lower edge in; Σ = the samples', () => {
    const buckets = timeToShipBuckets([-1, 0, 11.99, 12, 23.9, 24, 47, 48, 71.9, 72, 500])
    expect(buckets.map((b) => [b.key, b.count])).toEqual([['LT_12H', 3], ['H12_24', 2], ['H24_48', 2], ['H48_72', 2], ['GT_72H', 2]])
    expect(buckets[4]).toEqual({ key: 'GT_72H', fromHours: 72, toHours: null, count: 2 })
    expect(timeToShipBuckets([]).every((b) => b.count === 0)).toBe(true)
  })
})
