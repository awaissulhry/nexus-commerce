import { describe, expect, it } from 'vitest'
import {
  AMAZON_SHIPS_IT, OPEN_IN_OUTBOUND, ORDER_TABS, TRASH_CONFIRM, countWords, fulfilmentOf, invoiceNotice, lensOf, moneyWords, orderLines,
  orderRowView, outboundHref, parcelWords, returnWords, reviewNotice, shipsToWords, showMoreWords, statusWords, tabCount, tabOf, totalWords,
  trashNotice, type OrderListRow,
} from './ordersListOutbound'

const row = (over: Partial<OrderListRow> = {}): OrderListRow => ({
  id: 'o1',
  channel: 'AMAZON',
  marketplace: 'IT',
  channelOrderId: '402-8812345-1102231',
  status: 'PROCESSING',
  fulfillmentMethod: 'FBM',
  totalPrice: 228.9,
  currencyCode: 'EUR',
  customerName: 'Giulia Ferri',
  customerEmail: 'giulia.ferri@example.it',
  shippingAddress: { countryCode: 'it' },
  purchaseDate: '2026-12-07T20:14:00.000Z',
  createdAt: '2026-12-07T20:14:00.000Z',
  itemCount: 2,
  shipmentCount: 0,
  isPrime: true,
  isBusinessOrder: false,
  items: [
    { id: 'i1', sku: 'GALE-JKT-BLK-L', quantity: 1, price: 189, productId: 'p1' },
    { id: 'i2', sku: 'XAVIA-GLV-RED-S', quantity: 1, price: 39.9, productId: 'p2' },
  ],
  firstItem: { sku: 'GALE-JKT-BLK-L', quantity: 1, productName: 'GALE Touring Jacket', variant: 'Black · L', thumbnailUrl: 'https://img/1.jpg' },
  ...over,
})

describe('ordersListOutbound — tabs', () => {
  it('has the six tabs of the board, in order, keyed 1–6', () => {
    expect(ORDER_TABS.map((t) => t.label)).toEqual(['All', 'Pending', 'Unshipped', 'Shipped', 'Cancelled', 'No invoice uploaded'])
    expect(ORDER_TABS.map((t) => t.key)).toEqual(['1', '2', '3', '4', '5', '6'])
  })
  it('reads the tab from the address, old single-status links included', () => {
    expect(tabOf(null, false)).toBe('all')
    expect(tabOf('ALL', false)).toBe('all')
    expect(tabOf('PROCESSING,ON_HOLD', false)).toBe('unshipped')
    expect(tabOf('PROCESSING', false)).toBe('unshipped')
    expect(tabOf('SHIPPED', false)).toBe('shipped')
    expect(tabOf('CANCELLED,REFUNDED,RETURNED', false)).toBe('cancelled')
    expect(tabOf('PENDING', true)).toBe('noInvoice')
    expect(tabOf('WHATEVER', false)).toBe('all')
  })
  it('shows no count before the counts are read, the server\'s count after', () => {
    expect(tabCount(null, 'all')).toBeUndefined()
    const stats = { total: 34, pending: 0, unshipped: 22, shipped: 11, cancelled: 0, noInvoice: 3 }
    expect(tabCount(stats, 'unshipped')).toBe(22)
    expect(tabCount(stats, 'pending')).toBe(0)
    expect(tabCount(stats, 'noInvoice')).toBe(3)
  })
})

describe('ordersListOutbound — scope and lens', () => {
  it('maps the fulfilment address to the segmented control', () => {
    expect(fulfilmentOf('FBA')).toBe('FBA')
    expect(fulfilmentOf('fbm')).toBe('FBM')
    expect(fulfilmentOf('FBA,FBM')).toBe('ALL')
    expect(fulfilmentOf(null)).toBe('ALL')
  })
  it('falls back to the Grid lens (an old ?lens=reviews too)', () => {
    expect(lensOf('financials')).toBe('financials')
    expect(lensOf('reviews')).toBe('grid')
    expect(lensOf(null)).toBe('grid')
  })
})

describe('ordersListOutbound — a row', () => {
  it('draws the board\'s order cell, product line and fulfilment tags', () => {
    const v = orderRowView(row())
    expect(v.no).toBe('402-8812345-1102231')
    expect(v.sub).toMatch(/^Amazon IT · \w{3} \d{1,2} Dec \d\d:\d\d$/)
    expect(v.lines).toEqual([
      { sku: 'GALE-JKT-BLK-L', title: 'GALE Touring Jacket', variant: 'Black · L', qty: 1, image: 'https://img/1.jpg' },
      { sku: 'XAVIA-GLV-RED-S', qty: 1 },
    ])
    expect(v.prime).toBe(true)
    expect(v.business).toBe(false)
    expect(v.status).toEqual({ word: 'Ready to ship', tone: 'warning' })
    expect(v.parcels).toBe('No parcel yet')
    expect(v.total).toBe('€228.90')
    expect(v.shipsTo).toBe('IT')
    expect(v.items).toBe('€228.90')
  })
  it('sends every order we ship to Outbound, and FBA nowhere (Amazon ships it)', () => {
    const own = orderRowView(row({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', fulfillmentMethod: 'FBM' }))
    expect(own.outboundHref).toBe('/fulfillment/outbound?order=o1')
    expect(own.outboundWords).toBe(OPEN_IN_OUTBOUND)
    expect(own.sub.startsWith('eBay · ')).toBe(true)
    const fba = orderRowView(row({ fulfillmentMethod: 'FBA', status: 'SHIPPED' }))
    expect(fba.outboundHref).toBeNull()
    expect(fba.outboundWords).toBe(AMAZON_SHIPS_IT)
    expect(fba.status.word).toBe('Shipped by Amazon')
    expect(fba.parcels).toBe('Amazon parcel')
    expect(outboundHref('a b')).toBe('/fulfillment/outbound?order=a%20b')
  })
  it('never shows €0.00 for an order Amazon has not priced yet', () => {
    expect(totalWords({ totalPrice: 0, currencyCode: 'EUR', status: 'PENDING' })).toBe('Awaiting payment')
    expect(totalWords({ totalPrice: 0, currencyCode: 'EUR', status: 'CANCELLED' })).toBe('€0.00')
  })
  it('formats money with grouping, and a currency without a symbol by its code', () => {
    expect(moneyWords(1347, 'EUR')).toBe('€1,347.00')
    expect(moneyWords(12.5, 'GBP')).toBe('£12.50')
    expect(moneyWords(99, 'PLN')).toBe('99.00 PLN')
  })
  it('words parcels, statuses, returns and the ship-to country', () => {
    expect(parcelWords({ shipmentCount: 1, fulfillmentMethod: 'FBM' })).toBe('1 parcel')
    expect(parcelWords({ shipmentCount: 2, fulfillmentMethod: 'FBM' })).toBe('2 parcels')
    expect(statusWords({ status: 'ON_HOLD', fulfillmentMethod: 'FBM' })).toEqual({ word: 'On hold', tone: 'warning' })
    expect(statusWords({ status: 'DELIVERED', fulfillmentMethod: null }).tone).toBe('success')
    expect(returnWords({ hasActiveReturn: true })).toBe('Return open')
    expect(returnWords({ returnCount: 2 })).toBe('2 returns')
    expect(returnWords({})).toBe('No return')
    expect(shipsToWords({ CountryCode: 'DE' })).toBe('DE')
    expect(shipsToWords(null)).toBe('—')
  })
  it('lists the other lines by SKU when the list holds only the first line\'s product', () => {
    expect(orderLines({ items: [], firstItem: null })).toEqual([])
    expect(orderLines({ items: [{ id: 'a', sku: 'S1', quantity: 2, price: 1, productId: null }], firstItem: null })).toEqual([{ sku: 'S1', qty: 2 }])
  })
})

describe('ordersListOutbound — words', () => {
  it('counts orders', () => {
    expect(countWords(1)).toBe('1 order')
    expect(countWords(1204)).toBe('1,204 orders')
  })
  it('asks once before Trash, with the count', () => {
    expect(TRASH_CONFIRM.title(3)).toBe('Move 3 orders to Trash?')
    expect(TRASH_CONFIRM.title(1)).toBe('Move 1 order to Trash?')
    expect(trashNotice(3).title).toBe('3 moved to Trash')
  })
  it('reports the invoice and review answers as they came back', () => {
    expect(invoiceNotice({ newlyIssued: 2, alreadyIssued: 1, failed: 0 })).toMatchObject({ tone: 'success', title: 'Invoices issued for 3 orders' })
    expect(invoiceNotice({ newlyIssued: 0, alreadyIssued: 0, failed: 2, errors: [{ error: 'No P.IVA' }] })).toMatchObject({ tone: 'danger' })
    expect(invoiceNotice({ newlyIssued: 0, alreadyIssued: 0, failed: 2, errors: [{ error: 'No P.IVA' }] }).description).toContain('No P.IVA')
    expect(reviewNotice({ counts: { sent: 2, waiting: 1 } })).toMatchObject({ tone: 'success', title: 'Review requests sent' })
    expect(reviewNotice({ counts: { failed: 1 } })).toMatchObject({ tone: 'warning', title: 'No review request sent' })
  })
  it('names what is left on the phone list', () => {
    expect(showMoreWords(6, 34)).toBe('Show 28 more')
    expect(showMoreWords(34, 34)).toBeNull()
  })
})
