import { describe, expect, it } from 'vitest'
import type { PartsRow, PriceCell, PriceColumn, PriceSize } from './answers'
import { checkMaster, crossed, followedBy } from './master'

// With these parts a price covers its costs from €38.76 and leaves 15 % from €47.90.
const parts: PartsRow[] = [{ vatPercent: 22, feeShare: 0.15, feeCents: 0, shippingCents: 500, returnsShare: 0.03, costCents: 2000, how: { fee: 'LIST', vat: 'KNOWN' } }]
const column = (channel: string, market: string, currency = 'EUR'): PriceColumn => ({ key: `${channel}:${market}`, channel, channelName: channel === 'AMAZON' ? 'Amazon' : 'eBay', market, name: market, currency, account: null })
const columns = [column('AMAZON', 'IT'), column('AMAZON', 'UK', 'GBP'), column('EBAY', 'IT')]
const cell = (over: Partial<PriceCell> = {}): PriceCell => ({ listingId: 'l', v: 1, priceCents: 5490, why: 'MASTER', normalCents: 5490, whyNormal: 'MASTER', follows: true, keepCents: 0, margin: 0, parts: 0, floorCents: 4790, floorHow: 'COSTS', ceilingCents: null, ...over })
const size = (name: string, cells: Record<string, PriceCell>, over: Partial<PriceSize> = {}): PriceSize => ({ productId: name, sku: name, size: name, sold: 0, costCents: 2000, masterCents: 5490, floorCents: null, ceilingCents: null, minMargin: 15, marginTyped: false, cells, ...over })
const at = { columns, parts, master: 'EUR' }
const look = (cents: number, one = size('M', { 'AMAZON:IT': cell() }), day?: string) => checkMaster([{ size: one, cents }], { ...at, day })

describe('🔴 a new master price asks what the price of one market asks', () => {
  it('549 for 54.90: the comma; a price that is fine asks nothing', () => {
    expect(look(54900).asks).toEqual(['€54.90 becomes €549.00. Is the comma in the right place?'])
    expect(look(6000)).toMatchObject({ asks: [] })
  })
  it('under the costs: what you lose; under 15 %: what is left', () => {
    expect(look(3500).asks).toEqual([expect.stringMatching(/^You lose €\d+\.\d\d for each piece on Amazon IT\.$/)])
    expect(look(4500).asks).toEqual([expect.stringMatching(/^It leaves \d+\u00a0% on Amazon IT\. Under 15 %\.$/)])
  })
  it('the floor, the ceiling and the smallest margin of the product are walls: that size is not changed', () => {
    expect([...look(4000, size('M', {}, { floorCents: 4500 })).no.values()]).toEqual(['Under the floor, €45.00.'])
    expect([...look(9000, size('M', {}, { ceilingCents: 8000 })).no.values()]).toEqual(['Over the ceiling, €80.00.'])
    const strict = size('M', { 'AMAZON:IT': cell({ floorHow: 'MARGIN', floorCents: 8000 }) }, { minMargin: 40, marginTyped: true })
    expect([...look(6000, strict).no.values()]).toEqual(['This product must leave 40\u00a0%: the lowest price on Amazon IT is €80.00.'])
  })
  it('a sale that would stand over the new price is named, not when it is over by then', () => {
    const sale = size('M', { 'EBAY:IT': cell({ sale: { priceCents: 5000, from: null, until: '2027-01-10', name: 'x', saleId: 's' }, floorCents: null, parts: null }) })
    expect(look(4900, sale).asks).toEqual(['The sale on eBay IT asks €50.00: that is no discount any more. The sale goes on until you end it.'])
    expect(look(4900, sale, '2027-01-11').asks).toEqual([])
  })
  it('only the markets that follow it count: no pounds, no own price, nothing that is not on sale; a market with a percent gets its own', () => {
    const one = size('M', { 'AMAZON:IT': cell({ percent: 10 }), 'AMAZON:UK': cell(), 'EBAY:IT': cell({ follows: false }) })
    expect(followedBy(one, 5000, at).map((f) => [f.column.key, f.priceCents])).toEqual([['AMAZON:IT', 5500]])
    expect(followedBy(size('M', { 'AMAZON:IT': cell({ off: 'PAUSED' }) }), 5000, at)).toEqual([])
  })
  it('many sizes: the worst one speaks, the others are counted, and each has its own words', () => {
    const { asks, askOf } = checkMaster(['S', 'M', 'L'].map((name) => ({ size: size(name, { 'AMAZON:IT': cell() }), cents: name === 'L' ? 6000 : name === 'M' ? 3000 : 3500 })), at)
    expect(asks).toEqual([expect.stringMatching(/^You lose €\d+\.\d\d for each piece on Amazon IT, size M\. 1 more size loses money\.$/)])
    expect([...askOf.keys()].sort()).toEqual(['M', 'S'])
  })
})

it('🔴 a floor over the ceiling is refused with words: no price would fit any more', () => {
  const sizes = [size('S', {}), size('M', {}, { floorCents: 5000, ceilingCents: 12000 })]
  expect(crossed(sizes, 'floor', 20000, 'EUR')).toBe('The floor is over the ceiling (€120.00, size M). No price would fit.')
  expect(crossed([sizes[1]], 'ceiling', 4000, 'EUR')).toBe('The ceiling is under the floor (€50.00). No price would fit.')
  expect([crossed(sizes, 'floor', 12000, 'EUR'), crossed(sizes, 'floor', null, 'EUR'), crossed(sizes, 'cost', 99999, 'EUR')]).toEqual([null, null, null])
})
