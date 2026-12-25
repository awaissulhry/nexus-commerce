import { describe, expect, it } from 'vitest'
import type { SaleRow } from '../_lib/answers'
import { dayLines, endWords, howWords, keepTogether, kindWords, mainVerb, sameWords, stateLines, verbWords, whereLines } from './saleRows'

const row = (over: Partial<SaleRow> = {}): SaleRow => ({
  id: 's', kind: 'SALE', when: 'RUNNING', name: 'Winter', products: [{ key: 'a', name: 'Boots', colour: null, photo: null }], productCount: 1, sizes: 6, how: { type: 'PERCENT', value: 15, currency: null },
  where: ['AMAZON:IT', 'EBAY:IT', 'SHOPIFY:GLOBAL'], whereNames: ['Amazon IT', 'eBay IT', 'Shopify'], firstDay: '2027-01-05', lastDay: '2027-01-31', day: 3, days: 27, sold: null, lowest: null,
  state: { code: 'LIVE', words: 'Live on 3' }, stock: null, overlaps: [], problems: [], actions: ['END', 'CHANGE'], ask: null, ...over,
})

describe('a row of Sales and offers', () => {
  it('days: running, planned, ended, without an end, a price change', () => {
    expect(dayLines(row())).toEqual({ days: '5 Jan – 31 Jan', at: 'day 3 of 27', part: 3 / 27 })
    expect(dayLines(row({ when: 'PLANNED', day: 1 }))).toMatchObject({ at: 'tomorrow', part: null })
    expect(dayLines(row({ when: 'ENDED', day: 4 })).at).toBe('4 days ago')
    expect(dayLines(row({ lastDay: null, days: null }))).toMatchObject({ days: 'since 5 Jan', at: 'no last day' })
    expect(dayLines(row({ kind: 'PRICE_CHANGE', when: 'PLANNED', firstDay: '2027-01-15', lastDay: null, day: 8 }))).toMatchObject({ days: 'from Fri 15 Jan', at: 'in 8 days' })
  })
  it('how much, what kind, where', () => {
    expect(howWords(row())).toBe('−15 %')
    expect(howWords(row({ how: { type: 'AMOUNT', value: 10, currency: 'EUR' } }))).toBe('−€10.00')
    expect(howWords(row({ how: { type: 'FROM_TO', value: null, currency: 'EUR', fromCents: 12990, toCents: 13490 } }))).toBe('€129.90 → €134.90')
    expect(howWords(row({ how: { type: 'FROM_TO', value: null, currency: 'EUR', fromCents: 5000, toCents: 6000, toMost: 6600 } }))).toBe('€50.00 → €60.00–€66.00')
    expect([keepTogether('€50.00 → €60.00–€66.00'), keepTogether('−5 % for 2+, −8 % for 3+')]).toEqual(['€50.00 →\u00a0€60.00–€66.00', '−5\u00a0%\u00a0for\u00a02+, −8\u00a0%\u00a0for\u00a03+'])
    expect(howWords(row({ how: { type: 'TIERS', value: null, currency: null, tiers: [{ minQty: 2, percentOff: 8 }] } }))).toBe('−8 % for 2+')
    expect(kindWords(row({ where: ['EBAY:DE'] }))).toBe('Markdown')
    expect(whereLines(row())).toEqual(['Amazon IT', 'eBay IT · Shopify'])
    expect(whereLines(row({ kind: 'PRICE_CHANGE', whereNames: [] }))[0]).toBe('No market follows it')
  })
  it('🔴 a price that is not back comes before everything; the question says what happens on the channel', () => {
    expect(mainVerb({ when: 'ENDED', actions: ['AGAIN', 'PUT_BACK'] })).toBe('PUT_BACK')
    expect([mainVerb({ when: 'RUNNING', actions: ['CHANGE', 'END'] }), mainVerb({ when: 'PLANNED', actions: ['END', 'CHANGE'] }), mainVerb({ when: 'ENDED', actions: [] })]).toEqual(['END', 'CHANGE', null])
    expect(stateLines(row({ state: { code: 'NOT_BACK', words: '1 price not back' }, problems: [{ sku: 'a', where: 'eBay IT', words: 'still €59.90' }] }))).toEqual({ pill: '1 price not back', note: 'eBay IT: still €59.90' })
    expect(sameWords([{ sku: 'a', where: 'eBay IT', words: 'no photo' }, { sku: 'b', where: 'Shopify', words: 'x' }, { sku: 'c', where: 'eBay IT', words: 'no photo' }])).toEqual([{ where: 'eBay IT', words: 'no photo', skus: ['a', 'c'] }, { where: 'Shopify', words: 'x', skus: ['b'] }])
    expect(endWords(row())).toContain('on Amazon IT, eBay IT, Shopify. The sale ends on the channel too')
    expect(endWords(row({ kind: 'BUY_MORE' }))).toContain('for good')
    expect(verbWords('BY_HAND', row({ where: ['ETSY:GLOBAL'] }))).toBe('Open Etsy')
  })
})
