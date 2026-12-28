import { describe, expect, it } from 'vitest'
import { comparePlaces } from './compare'
import { placeId, placeLayouts, placeLines } from './places'
import { buyerViews } from './buyer'
import { AMAZON, AMAZON_DE, EBAY, OUTLET, SHARED_SETS, ids, languages, testRead } from './testRead'

const read = testRead({ SHARED: SHARED_SETS, [OUTLET]: { values: { 'color:black': ids('b2', 'b1', 'b3') } }, [AMAZON_DE]: { values: { 'color:black': ids('b1', 'spare') } } })
const layouts = placeLayouts(read, languages), lines = placeLines(read, null, layouts)
describe('compare the places', () => {
  it('says for each place how its row differs; another language of a photo is the same photo', () => {
    expect(comparePlaces(read, lines, layouts, 'value:color:black', 'shared').map(p => `${p.line.title}: ${p.words}`)).toEqual([
      'Shared photos: The others are compared with it', 'Amazon · all markets: Same photos', 'Amazon · DE: 1 other, 2 missing', 'eBay · IT: Same photos', 'eBay · IT · Outlet: Other order', 'Shopify · Online shop: Same photos'])
    const ebay = comparePlaces(read, lines, layouts, 'value:color:black', placeId({ key: EBAY, market: null }))
    expect(ebay.find(p => p.line.title.endsWith('Outlet'))).toMatchObject({ words: 'Other order', photos: [{ id: 'b2', differs: true }, { id: 'b1', differs: true }, { id: 'b3', differs: false }, { id: 'chart-it', differs: false }, { id: 'care', differs: false }] })
  })
  it('only Amazon and Shared have safety photos', () => expect(comparePlaces(read, lines, layouts, 'safety', 'shared').map(p => p.line.title)).toEqual(['Shared photos', 'Amazon · all markets', 'Amazon · DE']))
})
describe('what buyers see', () => {
  it('Amazon: one gallery for each colour, and one for a size that differs', () => {
    const own = testRead({ SHARED: { ...SHARED_SETS, skus: { 'bk-xl': ids('fit') } } })
    expect(buyerViews(own, placeLayouts(own, languages).get(placeId({ key: AMAZON, market: null }))!).map(v => `${v.label}: ${v.photos.join(' ')}`)).toEqual(['Nero: b1 b2 b3 chart-it care', 'Nero · BK-XL: fit chart-it care', 'Giallo: y1 y2 chart-it care'])
  })
  it('eBay: the listing, then each colour', () => expect(buyerViews(read, layouts.get(placeId({ key: EBAY, market: null }))!).map(v => v.label)).toEqual(['The listing', 'Nero', 'Giallo']))
})
