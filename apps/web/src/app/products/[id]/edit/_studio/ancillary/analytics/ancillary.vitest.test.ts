import { describe, expect, it } from 'vitest'

import { adsHeadline, adsQuery, money, readAds, readEfficiency } from './readAds'
import {
  marketWords, moneyText, priceRangeText, readAvailable, readDaysOfInventory, readPriceRows, readReviews, readSales,
  readStockoutRisk, readTrend, revenueLines, stockSplit,
} from './readAnalytics'
import { termCurrency } from './readAds'
import type { AnalyticsPayload, ListingPrice, ProductAdsPayload } from './types'

const analytics = (over: Partial<AnalyticsPayload['sales']> = {}, more: Partial<AnalyticsPayload> = {}): AnalyticsPayload => ({
  productId: 'p1', sku: 'FAMILY', days: 30, variantCount: 0,
  sales: { totalUnits: 0, revenue: [], totalOrders: 0, avgDailyUnits: 0, stockoutDays: 0, byChannel: [], ...over },
  inventory: { totalAvailable: null, ownAvailable: null, amazonAvailable: null, daysOfInventory: null, stockoutRisk: 'UNKNOWN' },
  pricing: { currentPrices: [], latestBuyBoxPrices: [], latestRepricingDecision: null },
  quality: { latestScore: null, latestScoreAt: null, byChannel: [] },
  reviews: { avgRating: null, reviewCount: 0, recentSpikeCount: 0 },
  variants: [],
  ...more,
})
const row = { channel: 'AMAZON', marketplace: 'IT', units: 24, revenue: 2439.2, currency: 'EUR', orders: 24 }

describe('readSales', () => {
  it('no sales row is "no sale", in words, with the variants it looked at — never 0 units', () => {
    expect(readSales(analytics())).toEqual({ kind: 'noData', note: 'Nexus has no sale of this product in the last 30 days.' })
    expect(readSales(analytics({}, { variantCount: 20, days: 90 }))).toEqual({ kind: 'noData', note: 'Nexus has no sale of this product or its 20 variants in the last 90 days.' })
  })

  it('reports the totals when channel rows exist, for a family too', () => {
    const r = readSales(analytics({ totalUnits: 24, revenue: [{ currency: 'EUR', amount: 2439.2 }], totalOrders: 24, avgDailyUnits: 0.8, byChannel: [row] }, { variantCount: 3 }))
    expect(r).toMatchObject({ kind: 'measured', units: 24, orders: 24, revenue: [{ currency: 'EUR', amount: 2439.2 }] })
  })

  it('🔴 keeps a measured 0 stockout days, and refuses an absent one', () => {
    expect(readSales(analytics({ stockoutDays: 0, byChannel: [row] }))).toMatchObject({ kind: 'measured', stockoutDays: 0 })
    // The server not sending it is not a clean bill of health.
    expect(readSales(analytics({ stockoutDays: undefined as unknown as number, byChannel: [row] }))).toMatchObject({ kind: 'measured', stockoutDays: null })
  })
})

describe('money', () => {
  it('two currencies are two lines, never one number', () => {
    expect(revenueLines([{ currency: 'EUR', amount: 74 }, { currency: 'GBP', amount: 1248.88 }])).toEqual(['€74.00', '£1,248.88'])
    expect(revenueLines([])).toEqual(['—'])
  })
  it('an unknown currency is said, never guessed', () => {
    expect(moneyText(5, null)).toBe('5.00 (currency not known)')
    expect(moneyText(5, 'not a code')).toBe('5.00 not a code')
  })
  it('a price range: one price once, no price is "Not set"', () => {
    expect(priceRangeText(169.9, 179.9, 'EUR')).toBe('€169.90 – €179.90')
    expect(priceRangeText(169.9, 169.9, 'EUR')).toBe('€169.90')
    expect(priceRangeText(0, 0, 'EUR')).toBe('€0.00')
    expect(priceRangeText(null, null, 'EUR')).toBe('Not set')
  })
  it('where the units are', () => {
    expect(stockSplit(147, 92)).toBe('147 in your warehouses · 92 at Amazon (FBA)')
    expect(stockSplit(147, null)).toBeNull()
    expect(stockSplit(null, 92)).toBe('All at Amazon (FBA)')
  })
  it('a market the channel does not say is "All markets"; a store has none', () => {
    expect(marketWords('EBAY-GLOBAL')).toBe('All markets')
    expect(marketWords('GLOBAL')).toBe('—')
    expect(marketWords('it')).toBe('IT')
  })
})

describe('readAvailable — a measured zero is not an absent one', () => {
  it('🔴 shows a real 0, because out of stock is the most actionable number on the page', () => {
    expect(readAvailable(0)).toEqual({ text: '0', known: true })
  })

  it('🔴 never renders an ABSENT value as 0 — that reports out-of-stock when we know least', () => {
    for (const absent of [null, undefined]) {
      expect(readAvailable(absent)).toEqual({ text: 'Not known', known: false })
    }
  })

  it('rejects a non-finite number rather than printing NaN', () => {
    expect(readAvailable(NaN).known).toBe(false)
    expect(readAvailable(Infinity).known).toBe(false)
  })

  it('passes a real count through', () => {
    expect(readAvailable(13)).toEqual({ text: '13', known: true })
  })
})

describe('readDaysOfInventory / readStockoutRisk', () => {
  it('null cover is not calculable, never zero days', () => {
    expect(readDaysOfInventory(null)).toEqual({ text: 'Not known', known: false })
    expect(readDaysOfInventory(0)).toEqual({ text: '0 days', known: true })
  })

  it('UNKNOWN risk never reads as LOW', () => {
    expect(readStockoutRisk('UNKNOWN')).toEqual({ label: 'Not known', tone: 'neutral' })
    expect(readStockoutRisk('LOW')).toEqual({ label: 'Low', tone: 'success' })
    expect(readStockoutRisk('')).toMatchObject({ label: 'Not known' })
    expect(readStockoutRisk('something-new')).toMatchObject({ label: 'Not known' })
  })
})

describe('readTrend', () => {
  const pts = (...units: number[]) => units.map((u, i) => ({ day: `2026-03-${String(i + 1).padStart(2, '0')}`, units: u }))

  it('one point, or no sale on any day, is not a chart', () => {
    expect(readTrend(pts(5)).empty).toBe(true)
    expect(readTrend([]).empty).toBe(true)
    expect(readTrend(pts(0, 0, 0)).empty).toBe(true)
    expect(readTrend(pts(0, 2)).empty).toBe(false)
  })

  it('keeps every day, a day without a sale as 0, with the average of the seven days up to it', () => {
    const r = readTrend(pts(7, 0, 0, 0, 0, 0, 0, 7))
    expect(r.max).toBe(7)
    expect(r.rows[0]).toEqual({ day: '1 Mar', units: 7, average: 7 })
    expect(r.rows[6]).toEqual({ day: '7 Mar', units: 0, average: 1 })
    expect(r.rows[7]).toEqual({ day: '8 Mar', units: 7, average: 1 })
  })

  it('drops non-finite readings rather than drawing through them', () => {
    expect(readTrend([...pts(1, 2), { day: '2026-03-09', units: NaN }]).rows).toHaveLength(2)
  })
})

describe('readEfficiency — ACOS null is not 0%', () => {
  it('spend with no sales is named, not shown as a percentage', () => {
    const r = readEfficiency({ spendCents: 759, adSalesCents: 0, acos: null })
    expect(r).toEqual({ kind: 'spentNoSales', label: 'No sales' })
  })

  it('never renders 0% for a campaign that returned nothing', () => {
    expect(readEfficiency({ spendCents: 759, adSalesCents: 0, acos: null }).label).not.toMatch(/0/)
  })

  it('no spend is its own state', () => {
    expect(readEfficiency({ spendCents: 0, adSalesCents: 0, acos: null }).kind).toBe('noSpend')
  })

  it('a real ACOS is a percentage', () => {
    expect(readEfficiency({ spendCents: 100, adSalesCents: 400, acos: 25 }))
      .toEqual({ kind: 'acos', percent: 25, label: '25.0%' })
  })
})

describe('adsQuery — the ASIN is the one that matches', () => {
  it('carries every identifier the product has', () => {
    const q = adsQuery({ productId: 'p1', sku: 'GALE-JACKET', asin: 'B0FXFA789A', windowDays: 7 })
    expect(q).toContain('productId=p1')
    expect(q).toContain('sku=GALE-JACKET')
    expect(q).toContain('asin=B0FXFA789A')
  })

  it('omits the ones it does not have rather than sending empty strings', () => {
    const q = adsQuery({ productId: 'p1', sku: null, asin: null, windowDays: 30 })
    expect(q).not.toContain('sku=')
    expect(q).not.toContain('asin=')
  })
})

describe('readAds / adsHeadline', () => {
  const payload = (over: Partial<ProductAdsPayload> = {}): ProductAdsPayload => ({
    windowDays: 7, productAds: 103,
    campaigns: [
      { id: 'a', externalCampaignId: '1', name: 'Gale FR', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'FR', status: 'PAUSED', impressions: 0, clicks: 0, orders: 0, spendCents: 0, adSalesCents: 0, currencyCode: 'EUR', acos: null },
      { id: 'b', externalCampaignId: '2', name: 'Gale DE', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'DE', status: 'ENABLED', impressions: 4613, clicks: 16, orders: 0, spendCents: 759, adSalesCents: 0, currencyCode: 'EUR', acos: null },
      { id: 'c', externalCampaignId: '3', name: 'Gale IT', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', status: 'ENABLED', impressions: 900, clicks: 9, orders: 2, spendCents: 300, adSalesCents: 1200, currencyCode: 'EUR', acos: 25 },
    ],
    searchTerms: [],
    summary: { campaignCount: 74, productAdCount: 103, totalSpendCents: 15144, totalAdSalesCents: 49437, acos: 30.6, sbCreatives: 0, multiProductCreatives: 103, windowDays: 7 },
    ...over,
  })

  it('counts campaigns that spent and returned nothing', () => {
    expect(readAds(payload()).spendingNothingBack).toBe(1)
  })

  it('counts campaigns with no impressions, whatever their status says', () => {
    expect(readAds(payload()).silent).toBe(1)
  })

  it('leads with money that returned nothing, not with the campaign count', () => {
    const h = adsHeadline(readAds(payload()))
    expect(h).toBe('€151.44 spent in 7 days · 1 campaign spent money and sold nothing · 1 was not shown to anyone.')
  })

  it('🔴 a read that FAILED is not known — it never says that no ads are running', () => {
    const failed = readAds(null, 'Request failed (500)')
    expect(failed).toMatchObject({ hasAds: false, failed: 'Request failed (500)' })
    expect(adsHeadline(failed)).toBe('Nexus could not read the ads, so it does not know if this product is advertised.')
    expect(adsHeadline(failed, { isParent: true })).not.toMatch(/No ads/)
  })

  it('says plainly when a product has no ads; a family names the way to its variants', () => {
    expect(adsHeadline(readAds(payload({ productAds: 0 })), { isParent: false })).toBe('No ads are running for this product.')
    // The parent has no ad row of its own while its variants do: "No ads" would be true of the row, false of the family.
    expect(adsHeadline(readAds(payload({ productAds: 0 })), { isParent: true })).toBe('Nexus keeps ads per variant. Open a variant in the list above to see its ads.')
  })

  it('🔴 never adds the spend of two currencies: one line per currency', () => {
    const campaigns = payload().campaigns.map((c, i) => (i === 1 ? { ...c, currencyCode: 'GBP', adSalesCents: 1518 } : c))
    expect(readAds(payload({ campaigns })).money).toEqual([
      { currency: 'GBP', spendCents: 759, adSalesCents: 1518, acos: 50 },
      { currency: 'EUR', spendCents: 300, adSalesCents: expect.any(Number), acos: expect.any(Number) },
    ])
    // One currency keeps the server's own summary.
    expect(readAds(payload()).money).toEqual([{ currency: 'EUR', spendCents: 15144, adSalesCents: 49437, acos: 30.6 }])
  })

  it('a search term spends in its market’s currency, or in none when that is not known', () => {
    const campaigns = payload().campaigns
    expect(termCurrency({ marketplace: 'DE' }, campaigns)).toBe('EUR')
    expect(termCurrency({ marketplace: 'UK' }, campaigns)).toBeNull()
  })

  it('money comes from integer cents', () => {
    expect(money(15144, 'EUR')).toBe('€151.44')
    expect(money(0, null)).toBe('0.00')
  })
})

describe('readPriceRows — joined on the place, never on array position', () => {
  const price = (marketplace: string, amount: number | null, more: Partial<ListingPrice> = {}): ListingPrice =>
    ({ channel: 'AMAZON', marketplace, listing: null, account: null, currency: 'EUR', price: amount, priceTo: amount, ...more })
  const box = (marketplace: string, buyBoxPrice: number | null) => ({ channel: 'AMAZON', marketplace, buyBoxPrice })

  it('🔴 a missing buy box row does not shift every row below it under the wrong label', () => {
    const rows = readPriceRows({ currentPrices: [price('DE', 99), price('IT', 105), price('ES', 110)], latestBuyBoxPrices: [box('IT', 101), box('ES', 108)] })
    expect(rows.map((r) => [r.market, r.price, r.buyBox])).toEqual([['DE', '€99.00', null], ['IT', '€105.00', '€101.00'], ['ES', '€110.00', '€108.00']])
  })

  it('names each listing and its account, so two rows of one market are told apart, with their own keys', () => {
    const rows = readPriceRows({ currentPrices: [price('IT', 105), price('IT', 99, { listing: 'Gift set', account: 'Outlet' })], latestBuyBoxPrices: [box('IT', 101)] })
    expect(rows.map((r) => [r.channel, r.listing, r.price, r.buyBox])).toEqual([['Amazon', 'Main listing', '€105.00', '€101.00'], ['Amazon', 'Gift set · Outlet', '€99.00', '€101.00']])
    expect(new Set(rows.map((r) => r.key)).size).toBe(2)
  })

  it('a price that is not set says so and borrows none; no listing is no row', () => {
    expect(readPriceRows({ currentPrices: [price('DE', null)], latestBuyBoxPrices: [box('IT', 101)] })[0]).toMatchObject({ price: 'Not set', priceKnown: false, buyBox: null })
    expect(readPriceRows({ currentPrices: [], latestBuyBoxPrices: [box('IT', 101)] })).toEqual([])
  })
})

describe('readReviews — the Reviews card', () => {
  const reviews = (over: Partial<AnalyticsPayload['reviews']> = {}): AnalyticsPayload['reviews'] =>
    ({ avgRating: null, reviewCount: 0, recentSpikeCount: 0, ...over })

  it('is empty only when no channel holds anything (an older server sends no byChannel)', () => {
    expect(readReviews(reviews())).toEqual({ empty: true, stats: [] })
    expect(readReviews(undefined).empty).toBe(true)
    expect(readReviews(reviews({ byChannel: [] })).empty).toBe(true)
  })

  it('one star channel: the average and the count, no repeated channel line', () => {
    const r = readReviews(reviews({ avgRating: 4.25, reviewCount: 12, byChannel: [{ channel: 'AMAZON', kind: 'stars', rating: 4.3, count: 12 }] }))
    // Amazon's stars say where they come from (audit B13): only reviews a person imported.
    expect(r.stats).toEqual([{ label: 'Rating · Amazon from imported reviews', value: '4.3' }, { label: 'Reviews', value: '12' }, { label: 'Open alerts', value: '0' }])
  })

  it('eBay seller feedback alone is a % positive, never stars, and never "no reviews"', () => {
    const r = readReviews(reviews({ byChannel: [{ channel: 'EBAY', kind: 'positive', rating: 98.5, count: 40 }] }))
    expect(r.empty).toBe(false)
    expect(r.stats).toEqual([{ label: 'eBay positive · 40 feedback', value: '98.5%' }, { label: 'Open alerts', value: '0' }])
  })

  it('several channels: one line each', () => {
    const r = readReviews(reviews({
      avgRating: 4.4, reviewCount: 13, recentSpikeCount: 1,
      byChannel: [{ channel: 'AMAZON', kind: 'stars', rating: 4.3, count: 12 }, { channel: 'SHOPIFY', kind: 'stars', rating: 5, count: 1 }],
    }))
    expect(r.stats.map((s) => `${s.label}: ${s.value}`)).toEqual(['Rating · Amazon from imported reviews: 4.4', 'Reviews: 13', 'Amazon · 12 reviews imported: 4.3', 'Shopify · 1 review: 5.0', 'Open alerts: 1'])
  })
})
