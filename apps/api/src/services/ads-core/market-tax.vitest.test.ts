/** The tax rate of a market: what is known, what is not, and that "not known" is never zero. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))
import { MARKET_CATALOGUE } from '../pim/market-catalogue.js'
import { knownFrom, type MarketTaxRow } from '../../test-support/known-tax.js'
import type { TaxedShop } from './left-for-ads.js'
import { countedRates, PROVEN_AD_SALES, taxMarket, taxRateOf as rateOf, taxView as viewOf } from './market-tax.js'

const taxRateOf = (rows: MarketTaxRow[], shop: TaxedShop, market: string | null | undefined) => rateOf(knownFrom(rows, shop), shop, market)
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
  it('a country has one rate, whichever shop said it: the same one that Insights and the prices count with', () => {
    expect(taxRateOf([row({})], 'EBAY', 'IT')).toBe(0.22)
    expect(taxRateOf([row({ channel: 'EBAY', vatRate: 21 }), row({})], 'EBAY', 'IT')).toBe(0.22)
  })
  it('what a person set for the country wins, from its day on; for a part of the country it says nothing about the market', () => {
    const at = (day: string, ...set: Array<[string, number, string?]>) => rateOf(knownFrom([row({})], 'AMAZON', set.map(([fromDay, ratePercent, area = '']) => ({ country: 'IT', area, ratePercent, fromDay })), day), 'AMAZON', 'IT')
    expect([at('2026-12-31', ['2027-01-01', 23]), at('2027-01-01', ['2027-01-01', 23]), at('2027-06-01', ['2027-01-01', 23], ['2027-05-01', 25])]).toEqual([0.22, 0.23, 0.25])
    expect(at('2027-01-01', ['2026-01-01', 0, 'LIVIGNO'])).toBe(0.22)
    // A 0 that a person typed is a rate; the 0 of an empty column is not.
    expect(at('2027-01-01', ['2026-01-01', 0])).toBe(0)
  })
  it('a rate that a person set makes a market known that had none; the till of North America stays without', () => {
    const set = ['PL', 'US'].map((country) => ({ country, area: '', ratePercent: 23, fromDay: '2026-01-01' })), known = knownFrom([row({ code: 'US', region: 'NA', taxInclusive: false, vatRate: null })], 'AMAZON', set)
    expect([rateOf(known, 'AMAZON', 'PL'), rateOf(known, 'AMAZON', 'US')]).toEqual([0.23, 0])
  })
  it('no row, no market, or the bucket of all eBay orders: not known', () => {
    for (const market of ['FR', '', null, undefined, 'EBAY-GLOBAL']) { expect(taxRateOf([row({})], 'AMAZON', market)).toBeNull(); expect(taxRateOf([row({ channel: 'EBAY' })], 'EBAY', market)).toBeNull() }
  })
  it('prices with the tax inside and no rate: not known, never zero', () => {
    for (const vatRate of [null, '', '0.00', 0, -1, 100, 'x']) expect(taxRateOf([row({ vatRate })], 'AMAZON', 'IT')).toBeNull()
  })
  it('"no tax inside" is what the column says when nobody filled it: believed only in North America', () => {
    expect(taxRateOf([row({ taxInclusive: false, vatRate: null })], 'AMAZON', 'IT')).toBeNull()
    // A rate without "it is inside": in Europe it always is, and Insights and the prices take it so too.
    expect(taxRateOf([row({ taxInclusive: false })], 'AMAZON', 'IT')).toBe(0.22)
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
    const v = viewOf('AMAZON', true, knownFrom([row({})]), { IT: 'without_tax' })
    expect([v.on, v.rate('IT'), v.counts('IT'), v.counts('DE')]).toEqual([true, 0.22, 'without_tax', null])
    expect(viewOf('EBAY', true, knownFrom([], 'EBAY'), { IT: 'without_tax' }).counts('IT')).toBeNull()
  })
  it('the list of proven markets names each as the table writes it', () => {
    for (const [market, counts] of Object.entries(PROVEN_AD_SALES)) { expect(taxMarket('AMAZON', market)).toBe(market); expect(['without_tax', 'with_tax']).toContain(counts) }
  })
  it('🔴 on: a market counts with the rate that its switch took over, not with one that changed since; off, or not pressed: with the one that is known', () => {
    const known = knownFrom([row({ vatRate: 25 }), row({ code: 'FR', vatRate: 20 })], 'EBAY'), counted = countedRates({ IT: { pct: 22, was: 20 }, FR: { pct: 19 } })
    const on = viewOf('EBAY', true, known, {}, ['IT'], counted), off = viewOf('EBAY', false, known, {}, ['IT'], counted)
    expect([on.rate('EBAY_IT'), on.known('IT'), on.before('IT')]).toEqual([0.22, 0.25, 0.2])
    expect([on.rate('FR'), on.before('FR'), off.rate('IT'), off.before('IT')]).toEqual([0.2, null, 0.25, null])
    // A rate that is taken away is no other rate.
    expect(viewOf('EBAY', true, knownFrom([], 'EBAY'), {}, ['IT'], counted).rate('IT')).toBe(0.22)
    expect(on.key).not.toBe(viewOf('EBAY', true, known, {}, ['IT'], countedRates({ IT: { pct: 25, was: 22 } })).key)
  })
  it('what is stored about the rates is read with care', () => { for (const x of [null, undefined, [], 'x', { IT: null }, { IT: { pct: '22' } }]) expect(countedRates(x)).toEqual({}) })
})
