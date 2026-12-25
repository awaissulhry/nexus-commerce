/** The window "All markets" in its new build (25 December 2026). */
import { describe, expect, it } from 'vitest'
import { marketsByRegion } from './marketsModel'

const markets = new Map([['IT', 12], ['DE', 0], ['US', 3], ['ZA', 1]]), names = { IT: 'Italy', DE: 'Germany', US: 'United States', ZA: 'South Africa' }
describe('all markets', () => {
  it('stand by part of the world, and an unknown one is not lost', () => {
    expect(marketsByRegion(markets, names, '')).toEqual([{ name: 'Europe', rows: [['IT', 12], ['DE', 0]] }, { name: 'Americas', rows: [['US', 3]] }, { name: 'Other', rows: [['ZA', 1]] }])
  })
  it('are found by name and by code', () => {
    expect([marketsByRegion(markets, names, 'germ')[0].rows, marketsByRegion(markets, names, 'za')[0].name, marketsByRegion(markets, names, 'xx')]).toEqual([[['DE', 0]], 'Other', []])
  })
})
