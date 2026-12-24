import { describe, expect, it } from 'vitest'
import { comesBackWords, deletedByWords, deletedWhenWords, forGoodPlan, restoredWords, rowsWords, usedInWords, type DeletedRow } from './deletedModel'

const row = (sku: string, over: Partial<DeletedRow> = {}): DeletedRow => ({
  id: sku, sku, name: sku, imageUrl: null, of: null, deletedAt: '2026-12-24T08:00:00Z', deletedBy: null,
  comesBackWith: { sizes: 0, photos: 0, sizesDeletedEarlier: 0 }, usedIn: { orders: 0, listings: 0, liveListings: 0 }, ...over,
})

describe('the Deleted view', () => {
  it('says what comes back, where it was used and who deleted it', () => {
    expect(comesBackWords({ sizes: 3, photos: 1, sizesDeletedEarlier: 0 })).toBe('with 3 variations and 1 photo')
    expect(comesBackWords({ sizes: 0, photos: 0, sizesDeletedEarlier: 0 })).toBe('')
    expect(usedInWords({ orders: 1, listings: 4, liveListings: 0 })).toBe('1 order · 4 listings')
    expect(usedInWords({ orders: 0, listings: 0, liveListings: 0 })).toBe('Nothing')
    expect(deletedByWords(null)).toBe('Not known')
    expect(deletedByWords({ id: 'u', name: 'Ada', via: 'claude' })).toBe('Ada, by Claude')
  })
  it('says when, by calendar days', () => {
    const now = new Date(2026, 11, 24, 0, 30).getTime()
    expect(deletedWhenWords(new Date(2026, 11, 24, 0, 5).toISOString(), now)).toBe('today 00:05')
    expect(deletedWhenWords(new Date(2026, 11, 23, 23, 55).toISOString(), now)).toBe('yesterday')
    expect(deletedWhenWords(new Date(2026, 11, 15, 12, 0).toISOString(), now)).toBe('9 days ago')
  })
  it('never takes a product for good while it still sells', () => {
    const sells = row('A', { usedIn: { orders: 0, listings: 4, liveListings: 3 } })
    expect(forGoodPlan([sells, row('B')])).toMatchObject({ goes: [{ sku: 'B' }], stays: [{ sku: 'A' }] })
  })
  it('says what a restore did, the refused one with its reason', () => {
    expect(rowsWords([row('A')])).toBe('A')
    expect(restoredWords([row('A')], { withSizes: 3 })).toBe('A is back, with 3 variations.')
    expect(restoredWords([row('A'), row('B')], { withMainProducts: 1 })).toBe('2 products are back, with 1 main product.')
    expect(restoredWords([row('A'), row('B')], { refused: [{ sku: 'B', reason: 'It was joined.' }] })).toBe('1 product is back. B: It was joined.')
    expect(restoredWords([row('B')], { refused: [{ sku: 'B', reason: 'It was joined.' }] })).toBe('Nothing came back. B: It was joined.')
  })
})
