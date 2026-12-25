/** Insights › Health of the products and Amazon reports in their new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { adsShown, healthShown, oftenWords, pullState, reportName, riskOf, scoreTone, todoWords, type HealthRow } from './health'

const row = (id: string, more: Partial<HealthRow> = {}): HealthRow => ({ id, sku: id, name: id, brand: null, healthScore: 80, qualityScore: 90, totalUnits30d: 1, totalRevenue30d: 1, totalAvailable: 1, daysOfInventory: 1, stockoutRisk: 'LOW', channelCount: 1, actionTags: [], ...more })
const ROWS = [row('a', { healthScore: 59 }), row('b', { stockoutRisk: 'HIGH' }), row('c', { qualityScore: 20 }), row('d', { qualityScore: null })]

describe('health', () => {
  it('a tile, a chip and the list count the same rows', () => {
    expect((['needs', 'stock', 'quality', 'all'] as const).map((need) => healthShown(ROWS, need).map((r) => r.id).join(''))).toEqual(['a', 'b', 'c', 'abcd'])
  })
  it('codes in words', () => {
    expect([todoWords('stockout_risk'), todoWords('some_new_tag'), riskOf(ROWS[1]).label, scoreTone(70), scoreTone(50), scoreTone(49)]).toEqual(['Order more', 'Some new tag', 'High', 'complete', 'partial', 'missing'])
  })
  it('what is left after the ads, and the list it was given stays as it is', () => {
    const rows = [{ sku: 'x', revenue30d: 100, adSpend30d: 20, roas: 5 }, { sku: 'y', revenue30d: 10, adSpend30d: 30, roas: 0.33 }]
    expect(adsShown(rows).map((r) => [r.sku, r.left])).toEqual([['y', -20], ['x', 80]])
    expect(rows[0].sku).toBe('x')
  })
  it('a report that never came is not "failed"', () => {
    expect(['DONE', 'IN_PROGRESS', 'FATAL', 'NEVER'].map((s) => pullState(s).label)).toEqual(['Here', 'On its way', 'Did not work', 'Not yet'])
  })
  it('a report in simple words, an unknown one as it is called', () => {
    expect([reportName('Settlement (V2)'), reportName('New one'), oftenWords('Daily (T+1)'), oftenWords('Daily (T+2–5)'), oftenWords('On-demand (gated)'), oftenWords('Hourly'), oftenWords('Monthly')]).toEqual(['Payouts', 'New one', 'Each day, up to the day before', 'Each day, 2 to 5 days late', 'When it is needed', 'Each hour', 'Monthly'])
  })
})
