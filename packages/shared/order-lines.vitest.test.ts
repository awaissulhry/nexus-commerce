import { describe, expect, it } from 'vitest'
import { lineValues, paidOrder, partCents, pieceCents, share } from './order-lines.js'

const line = (pieces: number, price: number, more: object = {}) => ({ pieces, priceCents: Math.round(price * 100), ...more })

describe('what a line is worth', () => {
  it.each([1, 2, 3])('🔴 eBay sends the whole line: %i pieces of €50 are worth it once', (n) => {
    expect(lineValues('EBAY', n * 5000, [line(n, n * 50)])).toEqual([n * 5000])
    // The total was not read, or shipping is as much as the goods: still the whole line.
    expect(lineValues('EBAY', 0, [line(n, n * 50)])).toEqual([n * 5000])
    expect(lineValues('EBAY', n * 5000 + 890, [line(n, n * 50)])).toEqual([n * 5000])
  })
  it('🔴 a cheap eBay line with much shipping is not multiplied', () => {
    expect(lineValues('EBAY', 1800, [line(2, 10)])).toEqual([1000])
  })
  it('an eBay line that an old repair divided is still read right', () => {
    expect(lineValues('EBAY', 10000, [line(2, 50)])).toEqual([10000])
  })
  it.each(['AMAZON', 'SHOPIFY', 'ETSY', 'WOOCOMMERCE', 'MANUAL'])('%s sends one piece', (channel) => {
    for (const n of [1, 2, 3]) expect(lineValues(channel, n * 5000 + 500, [line(n, 50)])).toEqual([n * 5000])
    expect(lineValues(channel, 0, [line(3, 50)])).toEqual([15000])
  })
  it('🔴 a big discount does not turn a Shopify line into a whole line', () => {
    expect(lineValues('SHOPIFY', 4000, [line(2, 50)])).toEqual([10000])
  })
  it('an old Amazon row that holds the whole line is found by the total, and Amazon’s own sum wins', () => {
    expect(lineValues('AMAZON', 10000, [line(2, 100)])).toEqual([10000])
    expect(lineValues('AMAZON', 4000, [line(2, 50, { channelCents: 10000 })])).toEqual([10000])
    // €100 for three pieces is stored as 33.33: the line is still €100.00.
    expect(lineValues('AMAZON', 10000, [line(3, 33.33, { channelCents: 10000 })])).toEqual([10000])
  })
  it('one piece, and some of the pieces', () => {
    expect([pieceCents(10000, 3), partCents(10000, 3, 1), partCents(10000, 3, 2), partCents(10000, 3, 3), partCents(500, 0, 1)]).toEqual([3333, 3333, 6667, 10000, 0])
    expect(share(100, [1, 1, 1])).toEqual([34, 33, 33])
  })
})

describe('what the buyer paid', () => {
  const paid = (o: Parameters<typeof paidOrder>[0]) => { const p = paidOrder(o); return { lines: p.lines.map((l) => l.paid), shipping: p.shipping, other: p.other, discount: p.discount, total: p.total, notes: p.notes } }

  it('nothing special: the lines are the total', () => {
    expect(paid({ channel: 'EBAY', totalCents: 10000, lines: [line(2, 100)] })).toEqual({ lines: [10000], shipping: 0, other: 0, discount: 0, total: 10000, notes: [] })
  })
  it('shipping that the channel names is shipping; a rest without a name is told as one', () => {
    expect(paid({ channel: 'AMAZON', totalCents: 10590, shippingCents: 590, lines: [line(2, 50)] })).toMatchObject({ lines: [10000], shipping: 590, other: 0, total: 10590, notes: [] })
    expect(paid({ channel: 'EBAY', totalCents: 10890, lines: [line(2, 100)] })).toMatchObject({ lines: [10000], shipping: 0, other: 890, total: 10890, notes: ['REST_NOT_NAMED'] })
  })
  it('a discount the channel names for a line stays on that line', () => {
    expect(paid({ channel: 'EBAY', totalCents: 14000, lines: [line(2, 100, { discountCents: 1000 }), line(1, 50, { discountCents: 0 })] }))
      .toMatchObject({ lines: [9000, 5000], discount: 1000, total: 14000, notes: [] })
  })
  it('a discount without a line is shared by value, and says so', () => {
    expect(paid({ channel: 'SHOPIFY', totalCents: 13500, lines: [line(2, 50), line(1, 50)] })).toEqual({ lines: [9000, 4500], shipping: 0, other: 0, discount: 1500, total: 13500, notes: ['DISCOUNT_SHARED'] })
    // One line: it can only be this one.
    expect(paid({ channel: 'SHOPIFY', totalCents: 9000, lines: [line(2, 50)] })).toMatchObject({ lines: [9000], discount: 1000, notes: [] })
  })
  it('a discount with shipping on top: both are seen when the channel names the shipping', () => {
    expect(paid({ channel: 'ETSY', totalCents: 9500, shippingCents: 500, lines: [line(2, 50)] })).toMatchObject({ lines: [9000], shipping: 500, discount: 1000, total: 9500 })
  })
  it('🔴 no total: never a guess, the note says it', () => {
    expect(paid({ channel: 'EBAY', totalCents: 0, lines: [line(2, 100)] })).toMatchObject({ total: 10000, notes: ['NO_TOTAL'] })
    expect(paid({ channel: 'SHOPIFY', totalCents: null, lines: [line(1, 100)] }).notes).toEqual(['NO_TOTAL'])
    // Really free: the channel says the whole price was taken off.
    expect(paid({ channel: 'SHOPIFY', totalCents: 0, lines: [line(1, 100, { discountCents: 10000 })] })).toMatchObject({ total: 0, discount: 10000, notes: [] })
  })
  it('the parts always give the total', () => {
    for (const totalCents of [1, 99, 1234, 10000, 15001, 20000]) for (const channel of ['EBAY', 'AMAZON', 'SHOPIFY']) {
      const p = paidOrder({ channel, totalCents, shippingCents: 499, lines: [line(3, 33.33), line(2, 10.01, { discountCents: 77 }), line(1, 0)] })
      expect(p.lines.reduce((s, l) => s + l.paid, 0) + p.shipping + p.other).toBe(totalCents)
      expect(p.total).toBe(totalCents)
      expect(Math.min(...p.lines.map((l) => l.paid), p.shipping, p.other)).toBeGreaterThanOrEqual(0)
    }
  })
})
