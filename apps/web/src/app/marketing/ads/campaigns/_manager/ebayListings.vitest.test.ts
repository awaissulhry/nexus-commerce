/** eBay's listings under their products. Made-up listings. */
import { describe, expect, it } from 'vitest'
import { sendSteps } from './send'
import { winsSteps } from './windows/EbayWindows'
import { askListings, generalRate, homeOf, listingGroups, type WireListing, type WireListings } from './ebayListings'

const l = (itemId: string, over: Partial<WireListing> = {}): WireListing => ({
  itemId, marketplace: 'EBAY_IT', title: `Boot ${itemId}`, priceCents: 5000, currency: 'EUR', quantity: 9, matchStatus: 'MATCHED', imageUrl: null, listing: { linked: true, productId: 'p1', name: 'Trail Boot', aliasId: null, label: 'Main listing' }, breakEvenAdRatePct: 20, economicsStatus: 'OK',
  campaigns: [{ id: 'c1', name: 'General IT', fundingModel: 'COST_PER_SALE', adHidden: false }], metrics: { impressions: 100, clicks: 10, adFeesCents: 500, salesCents: 9000, soldQty: 1, acosPct: 5.5 }, ...over,
})
const alias = (id: string, sold: number, over: Partial<WireListing> = {}) => l(id, { listing: { linked: true, productId: 'p1', name: 'Trail Boot', aliasId: 'a', label: 'Second title' }, metrics: { ...l(id).metrics, soldQty: sold }, ...over })
const wire: WireListings = {
  products: [{ productId: 'v1', sku: 'B-1', name: 'Trail Boot 42', hasCost: true, costPriceCents: 2000, listings: [l('1'), alias('2', 5), l('3', { marketplace: 'EBAY_DE' })] }, { productId: 'v2', sku: 'H-1', name: 'Hat', hasCost: false, costPriceCents: null, listings: [l('4', { listing: null, campaigns: [], breakEvenAdRatePct: null })] }],
  unmatchedListings: [l('5', { listing: null, matchStatus: 'UNMATCHED', campaigns: [] })],
}
const groups = listingGroups(wire, new Map([['c1:1', 8], ['c1:2', 25]]))
const ask = (over: Partial<Parameters<typeof askListings>[1]>) => askListings(groups, { q: '', picks: {}, ranges: {}, markets: null, ...over }).flatMap((g) => g.listings.map((x) => x.itemId)).sort()

describe('the listings of eBay', () => {
  it('stand under their product and market, the best seller first', () => {
    const boot = groups.find((g) => g.name === 'Trail Boot' && g.market === 'IT')!
    expect(boot.listings.map((x) => x.itemId)).toEqual(['2', '1'])
    expect([boot.best?.itemId, boot.stock]).toEqual(['2', 9])
    expect(groups).toHaveLength(4)
  })
  it('one listing alone is not "the best"', () => expect(groups.find((g) => g.market === 'DE')!.best).toBeNull())
  it('its rate comes from its ad', () => expect(generalRate(groups.find((g) => g.name === 'Trail Boot' && g.market === 'IT')!.listings[1]!)).toBe(8))
  it('a listing without an ad joins the campaign of the best one, or of a sister when the best one has none', () => {
    const boots = (...listings: WireListing[]) => listingGroups({ products: [{ ...wire.products[0]!, listings }], unmatchedListings: [] }, new Map([['c1:1', 8], ['c1:2', 25]]))[0]!
    expect(homeOf(boots(l('1'), alias('2', 5)))).toEqual({ id: 'c1', name: 'General IT', marketplace: 'EBAY_IT', rate: 25 })
    // The best one is out: before, there was no campaign to join, and "Only the best one" took the sisters out and promoted nobody.
    const out = boots(l('1'), alias('2', 5, { campaigns: [] })); expect(out.best?.itemId).toBe('2'); expect(homeOf(out)).toEqual({ id: 'c1', name: 'General IT', marketplace: 'EBAY_IT', rate: 8 })
    expect(homeOf(boots(l('1', { campaigns: [] }), alias('2', 5, { campaigns: [] })))).toBeNull()
  })
  it('filters: any tick in one, all filters together', () => {
    expect(ask({ picks: { match: ['unmatched', 'no_cost'] } })).toEqual(['4', '5'])
    expect(ask({ picks: { runs: ['no_ads'], match: ['matched'] } })).toEqual(['4'])
    expect(ask({ picks: { runs: ['loses'] } })).toEqual(['2'])
    expect(ask({ picks: { which: ['other'] }, markets: new Set(['IT']) })).toContain('2')
  })
  it('finds words, numbers and a market', () => {
    expect(ask({ q: 'second' })).toEqual(['2'])
    expect(ask({ markets: new Set(['DE']) })).toEqual(['3'])
    expect(ask({ ranges: { rate: '20..' } })).toEqual(['2'])
  })
})

describe('"Which one wins?": only the best one', () => {
  const g = listingGroups({ products: [{ ...wire.products[0]!, listings: [l('1'), alias('2', 5, { campaigns: [] })] }], unmatchedListings: [] }, new Map([['c1:1', 8]]))[0]!
  const press = async (promote: { status: number; body: Record<string, unknown> }) => {
    const sent: string[] = []
    const out = await sendSteps(winsSteps(g, new Set([g.best!.key]), homeOf(g), 8), { send: async (r) => { sent.push(r.path.replace(/.*ebay-ads\//, '')); await new Promise((ok) => setTimeout(ok, 5)); return /promote/.test(r.path) ? promote : { status: 200, body: { ok: true } } } })
    return { sent, out: out.map((o) => o.state) }
  }
  it('it goes in first, then its sister goes out', async () => {
    expect((await press({ status: 200, body: { ok: true } })).sent).toEqual(['promote', 'campaigns/c1/ads/remove'])
  })
  it('eBay does not take it: its sister stays, so the product keeps an ad', async () => {
    const { sent, out } = await press({ status: 422, body: { error: 'This listing cannot be promoted.' } })
    expect(sent).toEqual(['promote']); expect(out).toEqual(['refused', 'refused'])
  })
})
