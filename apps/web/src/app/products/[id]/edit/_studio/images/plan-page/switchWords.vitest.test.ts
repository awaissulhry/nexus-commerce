import { describe, expect, it } from 'vitest'
import { decideRows, type PlaceToDecide } from './switchWords'

describe('places that would get other photos', () => {
  const change = (extra: Partial<PlaceToDecide['changes'][number]> = {}): PlaceToDecide['changes'][number] => ({ market: null, who: null, whole: true, kind: 'photos', before: ['a'], after: ['b'], ...extra })
  const rows = (channel: 'AMAZON' | 'EBAY' | 'SHOPIFY', place: Partial<PlaceToDecide>) => decideRows([{ key: 'k', stops: [], notes: [], changes: [], ...place }], (_key, market) => `Place${market ? ` ${market}` : ''}`, () => channel)
  it('names the place, the market and the sizes of each difference', () => {
    expect(rows('AMAZON', { changes: [change({ market: 'DE', who: 'Nero', whole: false }), change({ market: 'DE' }), change({ who: 'Nero', whole: false, kind: 'mark' })] }).map(r => r.place))
      .toEqual(['Place DE · Nero', 'Place DE · main product', 'Place · Nero · colour swatch'])
    expect(rows('EBAY', { changes: [change()] })[0]).toMatchObject({ place: 'Place · photos of the listing', before: ['a'], after: ['b'], text: [] })
  })
  it('says once what would stop a publish, also when no photo differs', () => {
    expect(rows('EBAY', { stops: ['front is 300 px.'] })).toEqual([{ id: 'k', place: 'Place', before: [], after: [], text: ['eBay would stop the next publish: front is 300 px.'], same: true }])
    expect(rows('SHOPIFY', { notes: ['A list cannot be read.'], changes: [change(), change({ who: 'Giallo', whole: false })] }).map(r => r.text)).toEqual([['A list cannot be read.'], []])
  })
})
