/**
 * Outbound v2 ov2/order-overview — the words of an order's lines, stock and shipping (board O07). The order window
 * (orders/_window) reads them.
 */
import { describe, expect, it } from 'vitest'
import { itemsCard, stockFacts, type OverviewOrder } from './overviewModel'

const order = (over: Partial<OverviewOrder> = {}): OverviewOrder => ({
  id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1', status: 'PROCESSING', customerName: 'Giulia Ferri',
  customerEmail: 'g@example.it', shipByDate: '2026-12-08T17:00:00Z', shipBySource: 'CHANNEL', deliveredAt: null, cancelledAt: null,
  latestDeliveryDate: '2026-12-11T12:00:00Z', purchaseDate: '2026-12-07T20:14:00Z', isPrime: true, isBusinessOrder: false, fulfilment: 'FBM',
  totalPrice: 228.9, currencyCode: 'EUR',
  items: [
    { id: 'i1', sku: 'GALE-JKT-BLK-L', quantity: 1, price: 189, title: 'GALE Touring Jacket', variant: 'Black · L', productId: 'p1', itVatRatePct: '22' },
    { id: 'i2', sku: 'XAVIA-GLV-RED-S', quantity: 1, price: 39.9, title: 'XAVIA Summer Gloves', variant: 'Red · S', productId: null, itVatRatePct: '22' },
  ],
  shipments: [],
  ...over,
})

describe('itemsCard', () => {
  it('lines, totals, VAT and free shipping', () => {
    const c = itemsCard(order())
    expect(c.sub).toBe('2 lines · 2 units')
    expect(c.lines[0]).toMatchObject({ lineTotal: '€189.00', qtyPrice: '1 × €189.00', vat: 'IT VAT 22 %', productHref: '/products/p1' })
    expect(c.lines[1].productHref).toBeNull()
    expect(c.lines[0].tags.map((t) => t.word)).toEqual(['Amazon IT', 'FBM', 'Prime'])
    expect(c.itemsTotal).toBe('€228.90')
    expect(c.totalHint).toBe('Free shipping; as the channel sent it')
    expect(c.taxWord).toBe('IT VAT on each line')
  })
  it('shipping in the total; no VAT stored → coming later per channel', () => {
    const c = itemsCard(order({ channel: 'EBAY', totalPrice: 260.9, items: [{ id: 'i', sku: 'S', quantity: 1, price: 241, itVatRatePct: null }] }))
    expect(c.totalHint).toBe('Items + shipping €19.90, as the channel sent it')
    expect(c.taxHint).toBe('Coming later: tax per line for eBay')
    expect(c.lines[0].vat).toBe('Tax not stored')
  })
})

describe('stock, life, shipping', () => {
  const packed = { id: 's1', status: 'PACKED', carrierCode: 'SENDCLOUD', trackingNumber: null, costCents: null, currencyCode: 'EUR', warehouse: { code: 'IT-MAIN', name: 'Main warehouse' } }
  it('stock from the parcels; invoice and returns words', () => {
    expect(stockFacts(order()).stock.word).toBe('Not picked yet')
    expect(stockFacts(order({ shipments: [{ ...packed, status: 'ON_HOLD' }] })).stock.word).toBe('On hold')
    const f = stockFacts(order({ shipments: [packed], fiscalInvoice: null, isBusinessOrder: true, returns: [{ status: 'RECEIVED' }] }))
    expect(f.stock).toMatchObject({ word: 'Picked', sub: '2 units picked from IT-MAIN for this order' })
    expect(f.fiscal).toBe('Business invoice asked')
    expect(f.returns).toBe('1 return · latest received')
  })
})
