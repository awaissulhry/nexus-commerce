/** ISR v2 ST-1 — the menu badges from GET /api/stock/nav-counts (SK-2b): a null part shows no badge, never a 0. */
import { describe, expect, it } from 'vitest'
import { stockCountsFrom } from './stockNavCounts'

describe('stockCountsFrom', () => {
  it('keeps the numbers and leaves out the parts the server could not read', () => {
    expect(stockCountsFrom({ reserved: 41, transfersInTransit: 2, countsDue: 7, countsDueCapped: false, recallsOpen: null, skusOut: 14, pushFailures: 1 }))
      .toEqual({ reserved: 41, transfersInTransit: 2, countsDue: 7, skusOut: 14, pushFailures: 1 })
  })

  it('a broken answer is no reading', () => {
    expect(stockCountsFrom(null)).toBeNull()
    expect(stockCountsFrom([])).toBeNull()
    expect(stockCountsFrom({ error: 'boom' })).toBeNull()
  })

  it('drops negative and non-number values', () => {
    expect(stockCountsFrom({ reserved: -1, transfersInTransit: '2', countsDue: 3.7 })).toEqual({ countsDue: 3 })
  })
})
