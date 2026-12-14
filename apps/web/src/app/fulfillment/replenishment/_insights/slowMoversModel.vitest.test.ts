import { describe, expect, it } from 'vitest'
import {
  BUCKET_WORDS, slowActionConfirm, slowActionRequest, slowActionToast, slowMoversFrom, slowMoversUrl, slowRowWords,
  slowSummaryWords, type SlowMoverRow,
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
    expect(slowMoversFrom({ totals: { rows: 0, totalCapitalTiedUpCents: 0, totalUnits: 0 }, rows: [] })).not.toBeNull()
  })
  it('row and summary words: full euros, "never" for no move', () => {
    expect(slowRowWords(row)).toEqual({ stock: '1,240', capital: '€1,489', lastMove: '214 d', abc: 'D', bucket: 'Dormant (>180 d)' })
    expect(slowRowWords({ ...row, daysSinceLastMovement: null, abcClass: null })).toMatchObject({ lastMove: 'never', abc: '—' })
    expect(slowSummaryWords({ totals: { rows: 12, totalCapitalTiedUpCents: 432_000, totalUnits: 310 }, rows: [] })).toBe('12 SKUs · €4,320 capital tied up · 310 units')
  })
  it('the two actions: path, body and one key name per product', () => {
    expect(slowActionRequest('markdown', 'p1')).toEqual({
      path: '/api/fulfillment/replenishment/slow-movers/p1/suggest-markdown', body: { discountPercent: 10 }, keyName: 'replenishment-slow-movers-markdown:p1',
    })
    expect(slowActionRequest('write-off', 'p1')).toEqual({
      path: '/api/fulfillment/replenishment/slow-movers/p1/flag-write-off', body: {}, keyName: 'replenishment-slow-movers-write-off:p1',
    })
  })
  it('confirm and toast words; a failure carries the server’s words', () => {
    expect(slowActionConfirm('markdown', 'X').title).toBe('Suggest a 10 % markdown for X?')
    expect(slowActionToast('write-off', 'X', true)).toBe('X flagged for write-off review.')
    expect(slowActionToast('markdown', 'X', false, 'Product not found')).toBe('Markdown suggestion for X failed: Product not found')
  })
})
