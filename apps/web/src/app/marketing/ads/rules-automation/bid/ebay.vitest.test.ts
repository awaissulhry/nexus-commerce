import { describe, expect, it } from 'vitest'
import { EBAY_VIEWS, ebayRuleHref, ebayTiles, READY, readyTitle } from './ebay'
import { viewOf } from './address'

const press = () => {}
describe('the page with only eBay chosen', () => {
  it('the rates that lose money and the listings without an ad, each with its reason', () => {
    const t = ebayTiles({ rates: { over: 2, worst: { name: 'Lamp', ratePct: 14, earnsPct: 9.25 }, highest: null }, covered: { withAd: 7, live: 12 } }, false, null, press)
    expect(t.map((x) => [x.label, x.value, x.hint])).toEqual([['Rates over what a sale earns', 2, 'The worst: Lamp, 14% of 9.3%'], ['Listings without an ad', 5, '7 of 12 have one']])
  })
  it('what was not read is a dash, never 0; money that a person may not see is not in the hint', () => {
    expect(ebayTiles(null, false, null, press).map((x) => [x.value, x.hint])).toEqual([['–', 'Not read yet'], ['–', 'Not read yet']])
    expect(ebayTiles(null, true, null, press).map((x) => x.hint)).toEqual(['Could not be read', 'Could not be read'])
    expect(ebayTiles({ rates: null, covered: null }, false, null, press).map((x) => [x.value, x.hint])).toEqual([['–', 'Not known'], ['–', 'Not known']])
    expect(ebayTiles({ rates: { over: 1, worst: { name: 'Lamp' }, highest: null }, covered: { withAd: 3, live: 3 } }, false, null, press).map((x) => [x.value, x.hint])).toEqual([[1, 'The worst: Lamp'], [0, '3 of 3 have one']])
  })
  it('a ready rule opens the maker with it; one that Nexus cannot do has no way there', () => {
    expect(ebayRuleHref(READY[0]!.template!)).toBe('/marketing/ads/ebay/automation/rules/new?template=Fee%20%25%20creep-down%20(CPS)')
    expect(READY.filter((r) => !r.template).map((r) => r.id)).toEqual(['best', 'new']); expect(new Set(READY.map((r) => r.id)).size).toBe(READY.length)
  })
  it('a ready rule has the same plain name on the card and in the maker; one that nobody described keeps its own', () => { expect(readyTitle('Restock re-promote (CPS)')).toBe('Back in stock, back in the ads'); expect(readyTitle('Mine')).toBe('Mine') })
  it('each view has an address; an unknown one is the rules', () => { expect(EBAY_VIEWS.map((v) => viewOf(v.value))).toEqual(['rules', 'rates', 'keywords']); expect(viewOf('x')).toBe('rules') })
})
