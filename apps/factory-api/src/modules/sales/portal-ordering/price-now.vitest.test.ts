import { describe, expect, it } from 'vitest'
import { agreedOrListPrice } from '@nexus/factory-domain/sales/pricing/agreed-or-list-price'
import { requestLinePricesOf, requestLineUnitPricesOf } from '../../pricing/portal'
import { priceNowOf } from './price-now'

/**
 * s2-lines-tabs (PR 4): where a Draft / Sent line's price comes from — HAND · AGREED · OFFER · LIST — and our price typed by hand first on
 * a line of any kind. The one price function is the real one; the database is a small made-up reader. Every id and price is made up.
 */
const uuid = (tail: string) => `0197d000-0000-7000-8000-${tail.padStart(12, '0')}`
const PARTY = uuid('1')
const JKT = uuid('2')
const GLV = uuid('3')
const RED = uuid('4')
const COW = uuid('5')
const ROO = uuid('6')
const chain = [{ listId: 'BASE', versionId: 'b1', entries: [{ styleId: JKT, colourwayId: null, unitPrice: '450.000000' }] }] as unknown as Parameters<typeof requestLinePricesOf>[3]
const agreed = [
  { styleId: JKT, materialValueId: COW, year: 2027, unitPrice: '400.000000', state: 'AGREED', step: { fromQty: 1 } },
  { styleId: JKT, materialValueId: ROO, year: 2027, unitPrice: '520.000000', state: 'OFFER', step: { fromQty: 1 } },
]
const db = {
  agreedPrice: { findMany: async ({ where }: { where: { partyId: string; styleId: { in: string[] } } }) => (where.partyId === PARTY ? agreed.filter((row) => where.styleId.in.includes(row.styleId)) : []) },
  agreedPriceStep: { findMany: async () => [{ year: 2027, fromQty: 1 }] },
} as never
const line = (id: string, more: Partial<Parameters<typeof requestLinePricesOf>[4][number]> = {}) => ({ id, styleId: JKT, colourwayId: RED, materialValueId: null, sizes: [{ quantity: 2 }], handUnitPrice: null, ...more })
const request = { companyId: uuid('9'), partyId: PARTY }

describe('requestLineUnitPricesOf: each price with where it comes from', () => {
  it('AGREED · OFFER · LIST · HAND, and none', async () => {
    const lines = [line('agreed', { materialValueId: COW }), line('offer', { materialValueId: ROO }), line('list'), line('hand', { materialValueId: COW, handUnitPrice: '415' }), line('none', { styleId: GLV })]
    const prices = await requestLineUnitPricesOf(db, request, '2027-03-01' as never, chain, lines)
    expect([...prices.entries()].map(([id, price]) => [id, price ? Number(price.unitPrice) : null, price?.source ?? null])).toEqual([
      ['agreed', 400, 'AGREED'],
      ['offer', 520, 'OFFER'],
      ['list', 450, 'LIST'],
      ['hand', 415, 'HAND'],
      ['none', null, null],
    ])
    // The old answer (the price alone) is the same prices: one function, never a second one.
    expect(await requestLinePricesOf(db, request, '2027-03-01' as never, chain, lines)).toEqual(new Map([...prices.entries()].map(([id, price]) => [id, price?.unitPrice ?? null])))
  })

  it('a price typed by hand needs no price behind it (a product with no price at all)', async () => {
    const prices = await requestLineUnitPricesOf(db, request, '2027-03-01' as never, chain, [line('hand', { styleId: GLV, handUnitPrice: '99.5' })])
    expect(prices.get('hand')).toEqual({ unitPrice: '99.5', source: 'HAND' })
  })

  it('the one price function itself never says HAND', () => {
    expect(agreedOrListPrice({ partyId: PARTY, styleId: JKT, colourwayId: RED, materialValueId: null, orderQuantity: 1, day: '2027-03-01' as never }, { listChain: chain, agreed: [] })?.source).toBe('LIST')
  })
})

describe('priceNowOf: what a line of the request says', () => {
  it('our price typed by hand stays the price, whatever the catalogue says today', () => {
    expect(priceNowOf({ unitPrice: '415', source: 'HAND' }, null)).toEqual({ priceNow: '415.00', priceSource: 'HAND' })
    expect(priceNowOf({ unitPrice: '415', source: 'HAND' }, '415')).toEqual({ priceNow: '415.00', priceSource: 'HAND' })
  })
  it('the live price only while the catalogue holds one (a colour no longer offered: no price, so no source)', () => {
    expect(priceNowOf({ unitPrice: '400.000000', source: 'AGREED' }, '400.000000')).toEqual({ priceNow: '400.00', priceSource: 'AGREED' })
    expect(priceNowOf({ unitPrice: '400.000000', source: 'OFFER' }, null)).toEqual({ priceNow: null, priceSource: null })
    expect(priceNowOf(null, null)).toEqual({ priceNow: null, priceSource: null })
  })
  it('no answer asked: the catalogue’s own price is the list’s', () => {
    expect(priceNowOf(undefined, '450')).toEqual({ priceNow: '450.00', priceSource: 'LIST' })
  })
})
