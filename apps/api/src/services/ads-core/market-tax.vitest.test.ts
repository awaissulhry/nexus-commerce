/** The tax rate of a market: what is known, what is not, and that "not known" is never zero. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
import { MARKET_CATALOGUE } from '../pim/market-catalogue.js'
import { PROVEN_AD_SALES, taxMarket, taxRateOf, taxView, type MarketTaxRow } from './market-tax.js'

const row = (o: Partial<MarketTaxRow>): MarketTaxRow => ({ channel: 'AMAZON', code: 'IT', region: 'EU', vatRate: '22.00', taxInclusive: true, ...o })

describe('taxRateOf', () => {
  it('reads the percent of the market as a fraction', () => {
    expect(taxRateOf([row({})], 'AMAZON', 'IT')).toBe(0.22)
    expect(taxRateOf([row({ vatRate: 19 })], 'AMAZON', 'IT')).toBe(0.19)
  })
  it('one market, however it is written', () => {
    const rows = [row({ code: 'UK', vatRate: '20.00' }), row({ channel: 'EBAY', code: 'UK', vatRate: '20.00' }), row({})]
    for (const market of ['UK', 'GB', 'gb', 'AMAZON_UK', 'A1F83G8C2ARO7P']) expect(taxRateOf(rows, 'AMAZON', market)).toBe(0.2)
    for (const market of ['UK', 'GB', 'EBAY_GB', 'EBAY_UK']) expect(taxRateOf(rows, 'EBAY', market)).toBe(0.2)
    expect(taxRateOf(rows, 'AMAZON', 'APJ6JRA9NG5V4')).toBe(0.22)
  })
  it('the rate of one shop is not the rate of the other', () => {
    expect(taxRateOf([row({})], 'EBAY', 'IT')).toBeNull()
  })
  it('no row, no market, or the bucket of all eBay orders: not known', () => {
    for (const market of ['FR', '', null, undefined, 'EBAY-GLOBAL']) { expect(taxRateOf([row({})], 'AMAZON', market)).toBeNull(); expect(taxRateOf([row({ channel: 'EBAY' })], 'EBAY', market)).toBeNull() }
  })
  it('prices with the tax inside and no rate: not known, never zero', () => {
    for (const vatRate of [null, '', '0.00', 0, -1, 100, 'x']) expect(taxRateOf([row({ vatRate })], 'AMAZON', 'IT')).toBeNull()
  })
  it('"no tax inside" is what the column says when nobody filled it: believed only in North America', () => {
    expect(taxRateOf([row({ taxInclusive: false, vatRate: null })], 'AMAZON', 'IT')).toBeNull()
    expect(taxRateOf([row({ taxInclusive: false })], 'AMAZON', 'IT')).toBeNull()
    expect(taxRateOf([row({ code: 'JP', region: 'FE', taxInclusive: false, vatRate: null })], 'AMAZON', 'JP')).toBeNull()
    expect(taxRateOf([row({ code: 'US', region: 'NA', taxInclusive: false, vatRate: null })], 'AMAZON', 'US')).toBe(0)
  })
  it('every market of the catalogue that has ads of Amazon or eBay is known', () => {
    const rows = MARKET_CATALOGUE.map((m) => ({ channel: m.channel, code: m.code, region: m.region, vatRate: m.vatRate, taxInclusive: m.taxInclusive }))
    for (const m of rows.filter((x) => x.channel === 'AMAZON' || x.channel === 'EBAY')) expect(taxRateOf(rows, m.channel as 'AMAZON' | 'EBAY', m.code), `${m.channel} ${m.code}`).not.toBeNull()
  })
})

describe('taxMarket', () => {
  it('keeps a word it does not know, so that it matches nothing', () => { expect(taxMarket('EBAY', 'EBAY-GLOBAL')).toBe('EBAY-GLOBAL'); expect(taxMarket('AMAZON', null)).toBe('') })
})

describe('taxView', () => {
  it('a market whose ad sales are not proven says so, and eBay needs no proof', () => {
    const v = taxView('AMAZON', true, [row({})], { IT: 'without_tax' })
    expect([v.on, v.rate('IT'), v.counts('IT'), v.counts('DE')]).toEqual([true, 0.22, 'without_tax', null])
    expect(taxView('EBAY', true, [], { IT: 'without_tax' }).counts('IT')).toBeNull()
  })
  it('the list of proven markets names each as the table writes it', () => {
    for (const [market, counts] of Object.entries(PROVEN_AD_SALES)) { expect(taxMarket('AMAZON', market)).toBe(market); expect(['without_tax', 'with_tax']).toContain(counts) }
  })
})
