import { describe, expect, it } from 'vitest'
import {
  BUCKET_WORDS, markdownConfirm, markdownRequest, markdownToast, slowMoversFrom, slowMoversUrl, slowRowWords,
  slowSummaryWords, writeOffHref, type SlowMoverRow,
} from './slowMoversModel'

const row: SlowMoverRow = {
  id: 'p1', sku: 'MOSS-KEY-BLK', name: 'MOSS Key Ring', abcClass: 'D', totalStock: 1240, unitCostCents: 120,
  capitalTiedUpCents: 148_850, lastMovementAt: null, daysSinceLastMovement: 214, bucket: 'DORMANT',
}

describe('slow movers', () => {
  it('reads the bucket as the old card did', () => {
    expect(slowMoversUrl('DORMANT')).toBe('/api/fulfillment/replenishment/slow-movers?bucket=DORMANT&limit=50')
    expect(BUCKET_WORDS.SLOW).toBe('Slow (>90 d)')
  })
  it('a broken answer is a failed read, never "none"', () => {
    expect(slowMoversFrom({ error: 'x' })).toBeNull()
    expect(slowMoversFrom({ totals: { rows: 0, totalCapitalTiedUpCents: 0, withoutCost: 0, totalUnits: 0 }, rows: [] })).not.toBeNull()
  })
  it('row and summary words: full euros, "never" for no move', () => {
    expect(slowRowWords(row)).toEqual({ stock: '1,240', capital: '€1,489', lastMove: '214 d', abc: 'D', bucket: 'Dormant (>180 d)' })
    expect(slowRowWords({ ...row, daysSinceLastMovement: null, abcClass: null })).toMatchObject({ lastMove: 'never', abc: '—' })
    expect(slowSummaryWords({ totals: { rows: 12, totalCapitalTiedUpCents: 432_000, withoutCost: 0, totalUnits: 310 }, rows: [] })).toBe('12 SKUs · €4,320 capital tied up · 310 units')
  })
  it('no known cost is "—", never €0, and the summary says how many it misses and how many rows are shown', () => {
    expect(slowRowWords({ ...row, unitCostCents: null, capitalTiedUpCents: null }).capital).toBe('—')
    expect(slowSummaryWords({ totals: { rows: 60, totalCapitalTiedUpCents: 432_000, withoutCost: 2, totalUnits: 310 }, rows: [row] }))
      .toBe('60 SKUs · €4,320 capital tied up · 2 without a cost · 310 units · the first 1 shown')
    expect(slowSummaryWords({ totals: { rows: 1, totalCapitalTiedUpCents: 0, withoutCost: 1, totalUnits: 3 }, rows: [row] }))
      .toBe('1 SKU · — capital tied up · 1 without a cost · 3 units')
  })
  it('the markdown suggestion: path, body and one key name per product', () => {
    expect(markdownRequest('p1')).toEqual({
      path: '/api/fulfillment/replenishment/slow-movers/p1/suggest-markdown', body: { discountPercent: 10 }, keyName: 'replenishment-slow-movers-markdown:p1',
    })
  })
  it('confirm and toast words; a failure carries the server’s words', () => {
    expect(markdownConfirm('X').title).toBe('Suggest a 10 % markdown for X?')
    expect(markdownToast('X', false, 'Product not found')).toBe('Markdown suggestion for X failed: Product not found')
  })
  it('Write off opens the product on Stock › Insights › Slow movers, with the days that show it there', () => {
    const at = '/fulfillment/stock/insights?view=slow-movers&q=MOSS-KEY-BLK'
    expect(writeOffHref(row)).toBe(at)
    expect(writeOffHref({ ...row, daysSinceLastMovement: null })).toBe(at)
    expect(writeOffHref({ ...row, daysSinceLastMovement: 75 })).toBe(`${at}&idle=60`)
    expect(writeOffHref({ ...row, daysSinceLastMovement: 30 })).toBe(`${at}&idle=30`)
    expect(writeOffHref({ ...row, daysSinceLastMovement: 29 })).toBeNull()
  })
})
