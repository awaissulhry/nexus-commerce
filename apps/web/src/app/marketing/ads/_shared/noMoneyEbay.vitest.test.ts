/**
 * The eBay listings for a person whose rights leave numbers out of the answer: the fees and sales (ad spend), what a sale leaves
 * (margins), the cost of the product (costs). A dash with its reason, never a zero, "NaN", "no cost", "no sale" or the sum of a part.
 */
import { describe, expect, it } from 'vitest'
import type { AdsManagerAdLine } from '@nexus/shared/ads-manager'
import { money as gridMoney } from '../campaigns/_grid/format'
import { askListings, listingGroups, mayNeedWhy, type WireListing, type WireListings } from '../campaigns/_manager/ebayListings'
import { keptWhy, unknownWords } from '../campaigns/_manager/windows/EbayWindows'
import { listingOf } from '../campaigns/_one/listings'
import { money } from '../campaigns/_manager/format'
import { mapMetrics, type Derived } from '../ebay/_lib/types'
import { NEEDS_MARGINS, whole } from './whole'

const listing = (itemId: string, over: Partial<WireListing> = {}): WireListing => ({ itemId, marketplace: 'EBAY_IT', title: `Lamp ${itemId}`, priceCents: 4000, currency: 'EUR', quantity: 3, matchStatus: 'MATCHED', imageUrl: null, listing: null, breakEvenAdRatePct: 8, economicsStatus: null, campaigns: [{ id: 'c1', name: 'Rates', fundingModel: 'COST_PER_SALE', adHidden: false }], metrics: { impressions: 100, clicks: 10, adFeesCents: 300, salesCents: 4000, soldQty: 1, acosPct: 7.5 }, ...over })
const wire = (listings: WireListing[], cost: { costPriceCents?: number | null } = { costPriceCents: 1500 }): WireListings => ({ products: [{ productId: 'p1', sku: 'LAMP', name: 'Lamp', hasCost: true, ...cost, listings }], unmatchedListings: [] })
/** As the server sends it without the rights. */
const cut = (l: WireListing): WireListing => { const { breakEvenAdRatePct: _b, ...rest } = l; return { ...rest, metrics: { impressions: 100, clicks: 10, soldQty: 1 } } }

describe('a sum', () => {
  it('is of all of them, or it is none', () => expect([whole([1, 2], (x) => x), whole([1, null], (x) => x), whole([{ n: 1 }, {}] as Array<{ n?: number }>, (x) => x.n), whole([], () => 1)]).toEqual([3, null, null, 0]))
})

describe('the listings of the Ad Manager', () => {
  it('with the rights nothing changed', () => {
    const [g] = listingGroups(wire([listing('1'), listing('2')]), new Map([['c1:1', 9]])), l = g!.listings[0]!
    expect(l).toMatchObject({ feesCents: 300, salesCents: 4000, losesOver: 8, costCents: 1500, hasCost: true }); expect(whole(g!.listings, (x) => x.feesCents)).toBe(600)
    expect(askListings([g!], { q: '', picks: { runs: ['loses'] }, ranges: {}, markets: null })[0]!.listings.map((x) => x.itemId)).toEqual(['1'])
  })
  it('without them the numbers are not there: no zero, and the cost is not called unknown', () => {
    const [g] = listingGroups(wire([cut(listing('1')), cut(listing('2'))], {}), new Map([['c1:1', 9]])), l = g!.listings[0]!
    expect([l.feesCents, l.salesCents, l.losesOver, l.costCents, l.hasCost, l.acos]).toEqual([null, null, undefined, undefined, true, null]); expect([whole(g!.listings, (x) => x.feesCents), money(null, 'EUR')]).toEqual([null, '–'])
    expect(askListings([g!], { q: '', picks: { runs: ['loses'] }, ranges: {}, markets: null })).toEqual([])
  })
  it('a rate can still be set, and the window says why it cannot say if it loses money', () => {
    expect(unknownWords(undefined)).toBe(`${NEEDS_MARGINS}. Nexus checks the rate all the same when you save it.`); expect(unknownWords(null)).toBe('Nexus does not know what a sale of it earns. Add its cost first.')
  })
  it('it has a cost, but there is no exchange rate for its money: nobody reads that a cost would help', () => {
    const [g] = listingGroups(wire([listing('1', { currency: 'SEK', breakEvenAdRatePct: null, economicsStatus: 'MISSING_RATE' }), listing('2', { breakEvenAdRatePct: null, economicsStatus: 'MISSING_COGS' })]), new Map()), of = (id: string) => g!.listings.find((l) => l.itemId === id)!
    expect([of('1').noRate, of('2').noRate]).toEqual([true, undefined])
    const says = unknownWords(of('1').losesOver, of('1').noRate); expect(says).toBe('Nexus has no exchange rate for the money of this listing, so it does not know what a sale of it leaves for ads.'); expect(says).not.toContain('Add')
    // The server may refuse its rate all the same, and asks for a reason: the window has the box for it.
    expect([of('1'), of('2'), { losesOver: undefined }, { losesOver: 12 }].map(mayNeedWhy)).toEqual([true, false, true, false])
    expect(unknownWords(of('2').losesOver, of('2').noRate)).toContain('Add its cost first')
    expect([keptWhy([of('1')]), keptWhy([of('1'), of('1')]), keptWhy([of('2')])]).toEqual(['Nexus has no exchange rate for its money.', 'Nexus has no exchange rate for their money.', 'Nexus does not know the cost. Add it first.'])
    expect(keptWhy([of('1'), of('2')])).toBe('Nexus does not know the cost, or has no exchange rate for the money of the listing.')
    expect([keptWhy([{ losesOver: undefined }]), keptWhy([{ losesOver: 12 }, of('2')])]).toEqual(['you need the permission to see margins for this way.', 'Nexus does not know the tax of its market.'])
    expect(listingOf({ key: 'k', id: 'a', name: 'Lamp', shopItem: '1', market: 'SE', currency: 'SEK', priceCents: 4000, stock: 1, product: { id: 'p1', name: 'Lamp' }, listing: null, losesOverPct: null, noRate: true, campaign: { id: 'c1', name: 'Rates' }, numbers: {} } as unknown as AdsManagerAdLine)).toMatchObject({ noRate: true, hasCost: true, losesOver: null })
  })
  it('the ads of one campaign: the same', () => {
    const ad = { key: 'k', id: 'a', name: 'Lamp', shopItem: '1', market: 'IT', currency: 'EUR', priceCents: 4000, stock: 1, product: null, listing: null, campaign: { id: 'c1', name: 'Rates' }, numbers: { clicks: 10, orders: 1, views: 100 } } as unknown as AdsManagerAdLine
    expect(listingOf(ad)).toMatchObject({ feesCents: null, salesCents: null, acos: null, clicks: 10 })
  })
})

describe('the older eBay pages', () => {
  const metrics = { impressions: 100, clicks: 10, soldQty: 1, ctrPct: 10 } as unknown as Derived
  it('add up to a dash', () => {
    expect([gridMoney(undefined), gridMoney(NaN), gridMoney(1200)]).toEqual(['—', '—', '€12.00'])
    const m = mapMetrics(metrics); expect([gridMoney(m.spendCents), m.roas]).toEqual(['—', null])
  })
})
