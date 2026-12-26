/**
 * The eBay listings for a person whose rights leave numbers out of the answer: the fees and sales (ad spend), what a sale leaves
 * (margins), the cost of the product (costs). A dash with its reason, never a zero, "NaN", "no cost", "no sale" or the sum of a part.
 */
import { describe, expect, it } from 'vitest'
import type { AdsManagerAdLine } from '@nexus/shared/ads-manager'
import { money as gridMoney } from '../campaigns/_grid/format'
import { askListings, listingGroups, type WireListing, type WireListings } from '../campaigns/_manager/ebayListings'
import { unknownWords } from '../campaigns/_manager/windows/EbayWindows'
import { listingOf } from '../campaigns/_one/listings'
import { money } from '../campaigns/_manager/format'
import { mapMetrics, type Derived } from '../ebay/_lib/types'
import { currencyTotals, moneyPerCurrency } from '../ebay/_lib/currencyTotals'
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
    const totals = currencyTotals([metrics, metrics], () => 'EUR', (r) => r.adFeesCents, (r) => r.salesCents); expect(moneyPerCurrency(totals, (t) => t.feesCents)).toBe('—')
  })
})
