import { describe, expect, it } from 'vitest'
import {
  AMAZON_SHIPS_IT, OPEN_IN_OUTBOUND, ORDER_TABS, TRASH_CONFIRM, countWords, fulfilmentOf, invoiceNotice, lensOf, orderLines,
  orderRowView, parcelWords, returnWords, reviewNotice, shipsToWords, showMoreWords, statusWords, tabCount, tabOf,
  trashNotice, type OrderListRow, REVIEWS_HELD, addressFilters, clearedQuery, columnOfSort, filtersOnCount, pageSizeOf, purgeNotice,
  restoreNotice, MARK_SHIPPED_CONFIRM, autoRefreshOf, itemsWords, densityOf, landsOnUnshipped, markShippedNotice, oldListOf,
} from './ordersListOutbound'
import { orderTotalString } from './money'
import { moneyWords } from '../../fulfillment/_lib/money'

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
    expect(v.status).toEqual({ word: 'Processing', tone: 'info' })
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
  })
  it('O33: "Open in Outbound" opens the page of the row\'s stage, titled with its name; the API\'s fulfilment tag wins', () => {
    const at = (outboundStage: string) => orderRowView(row({ channel: 'EBAY', channelOrderId: '13-1', fulfillmentMethod: null, outboundStage }))
    expect(at('labelToBuy')).toMatchObject({ outboundHref: '/fulfillment/outbound/shipments?tab=label_to_buy&q=13-1', outboundWhere: 'Label to buy' })
    expect(at('inTransit')).toMatchObject({ outboundHref: '/fulfillment/outbound/shipments?tab=in_transit&q=13-1', outboundWhere: 'In transit' })
    expect(at('trackingFailed')).toMatchObject({ outboundHref: '/fulfillment/outbound/tracking?tab=failed&q=13-1', outboundWhere: 'Tracking failed' })
    expect(at('trackingMissing')).toMatchObject({ outboundHref: '/fulfillment/outbound/tracking?tab=missing&q=13-1', outboundWhere: 'Tracking to enter' })
    expect(at('mcf')).toMatchObject({ outboundHref: '/fulfillment/outbound/mcf?tab=all&order=o1', outboundWhere: 'Amazon MCF' })
    expect(at('shipQueue')).toMatchObject({ outboundHref: '/fulfillment/outbound?order=o1', outboundWhere: 'Ship queue' })
    // An Amazon order the API says Amazon ships (no merchant evidence) has no link, like FBA.
    expect(orderRowView(row({ fulfillmentMethod: null, outboundStage: 'amazon' }))).toMatchObject({ outboundHref: null, outboundWords: AMAZON_SHIPS_IT })
    expect(orderRowView(row({ channel: 'EBAY', fulfillmentMethod: null, fulfilment: 'Own warehouse' })).fulfilment).toBe('Own warehouse')
    expect(orderRowView(row({ channel: 'EBAY', fulfillmentMethod: null })).fulfilment).toBeNull()
  })
  it('never shows €0.00 for an order Amazon has not priced yet', () => {
    expect(orderTotalString({ totalPrice: 0, currencyCode: 'EUR', status: 'PENDING' })).toBe('Awaiting payment')
    expect(orderTotalString({ totalPrice: 0, currencyCode: 'EUR', status: 'CANCELLED' })).toBe('€0.00')
  })
  it('formats money with the one helper (R6): grouping, each currency its own sign', () => {
    expect(moneyWords(1347, 'EUR')).toBe('€1,347.00')
    expect(moneyWords(12.5, 'GBP')).toBe('£12.50')
    expect(moneyWords(99, 'PLN')).toBe('zł\u00a099.00')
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
  })
  it("reports Trash, restore and purge from the server's own counts, with what it skipped", () => {
    expect(trashNotice({ changed: 3, skipped: 0 }).title).toBe('3 orders moved to Trash')
    expect(trashNotice({ changed: 1, skipped: 2 }).description).toContain('2 orders skipped')
    expect(trashNotice({}).title).toBe('Moved to Trash')
    expect(trashNotice({ changed: 0, skipped: 2 }).tone).toBe('warning')
    expect(restoreNotice({ changed: 2, skipped: 1 })).toMatchObject({ title: '2 orders restored' })
    expect(restoreNotice({ changed: 2, skipped: 1 }).description).toContain('1 order skipped')
    expect(purgeNotice({ purged: 4 }).title).toBe('4 orders deleted permanently')
    // Orders inside their 7 years stay: said with their number and, for one, its day.
    expect(purgeNotice({ purged: 0, kept: [{ channelOrderId: '#1', until: '2033-12-18T00:00:00.000Z' }] })).toEqual({ tone: 'warning', title: '1 order must stay', description: 'Orders must stay at least 7 years. #1 stays until 18 Dec 2033.' })
    expect(purgeNotice({ purged: 2, kept: [{}, {}] }).title).toBe('2 orders deleted permanently, 2 must stay')
  })
  it('reports the invoice and review answers as they came back', () => {
    expect(invoiceNotice({ newlyIssued: 2, alreadyIssued: 1, failed: 0 })).toMatchObject({ tone: 'success', title: 'Invoices issued for 3 orders' })
    expect(invoiceNotice({ newlyIssued: 0, alreadyIssued: 0, failed: 2, errors: [{ error: 'No P.IVA' }] })).toMatchObject({ tone: 'danger' })
    expect(invoiceNotice({ newlyIssued: 0, alreadyIssued: 0, failed: 2, errors: [{ error: 'No P.IVA' }] }).description).toContain('No P.IVA')
    expect(reviewNotice({ counts: { sent: 2, waiting: 1 } })).toMatchObject({ tone: 'success', title: 'Review requests sent' })
    expect(reviewNotice({ counts: { failed: 1 } })).toMatchObject({ tone: 'warning', title: 'No review request sent' })
  })
  it("shows the review sender's own words, counts waiting apart, and names a held send's reason", () => {
    const sent = reviewNotice({ counts: { sent: 2, waiting: 1, not_sent: 1, failed: 0, held: 0 }, words: '2 sent, 1 waiting, 1 not sent' })
    expect(sent.description).toContain('2 sent, 1 waiting, 1 not sent.')
    expect(sent.description).toContain('1 waiting: queued, sent later.')
    const queued = reviewNotice({ counts: { sent: 0, waiting: 3, not_sent: 0, failed: 0, held: 0 }, words: '3 waiting' })
    expect(queued).toMatchObject({ tone: 'success', title: 'Review requests queued' })
    expect(queued.description).not.toContain('5–30 days')
    const paused = 'Sending is paused on Reviews › Requests. Nothing was sent.'
    const held = reviewNotice({
      counts: { sent: 0, waiting: 0, not_sent: 0, failed: 0, held: 2 }, words: '2 held',
      results: [{ outcome: 'held', words: paused }, { outcome: 'held', words: paused }],
    })
    expect(held).toMatchObject({ tone: 'warning', title: 'No review request sent', description: paused })
    expect(held.description).not.toContain('5–30 days')
    expect(REVIEWS_HELD).toContain('Edit orders')
    expect(REVIEWS_HELD).toContain('Manage reviews')
  })
  it('names what is left on the phone list', () => {
    expect(showMoreWords(6, 34)).toBe('Show 28 more')
    expect(showMoreWords(34, 34)).toBeNull()
  })
})

describe('ordersListOutbound — paging, sorting and the address filters', () => {
  it('never pages more than the bulk routes take', () => {
    expect(pageSizeOf('500')).toBe(200)
    expect(pageSizeOf('100')).toBe(100)
    expect(pageSizeOf(null)).toBe(50)
    expect(pageSizeOf('abc')).toBe(50)
  })
  it('maps the server sort back to its column', () => {
    expect(columnOfSort(null)).toBe('order')
    expect(columnOfSort('totalPrice')).toBe('total')
    expect(columnOfSort('nope')).toBeNull()
  })
  it('shows every filter the address holds, counts it, and Clear removes them all', () => {
    const p = new URLSearchParams('status=SHIPPED&fulfillment=FBM&lens=grid&channel=AMAZON,EBAY&customerEmail=a@b.it&marketplace=IT&hasReturn=true&reviewStatus=SENT&orderType=PRIME&search=x&view=v1&dateFrom=2026-01-01&page=3')
    expect(addressFilters(p).map((f) => f.key)).toEqual(['channel', 'customerEmail', 'marketplace', 'orderType', 'reviewStatus', 'hasReturn'])
    expect(addressFilters(p).find((f) => f.key === 'channel')?.label).toContain(', ')
    expect(filtersOnCount(p)).toBe(6 + 3)
    const cleared = new URLSearchParams(clearedQuery(p))
    expect(cleared.toString()).toBe('status=SHIPPED&fulfillment=FBM&lens=grid')
    expect(filtersOnCount(cleared)).toBe(0)
    expect(addressFilters(cleared)).toEqual([])
  })
  it('counts one channel as the field, not a chip', () => {
    const p = new URLSearchParams('channel=AMAZON')
    expect(addressFilters(p)).toEqual([])
    expect(filtersOnCount(p)).toBe(1)
  })
})

describe('ordersListOutbound — kept from the old list until the Owner decides (Q3, Q5, Q6)', () => {
  it('names each status plainly, never a guess (Q3)', () => {
    const word = (status: string, fulfillmentMethod: string | null = 'FBM') => statusWords({ status, fulfillmentMethod }).word
    expect(word('PROCESSING')).toBe('Processing')
    expect(word('PROCESSING', 'FBA')).toBe('Processing')
    expect(word('SHIPPED', 'FBA')).toBe('Shipped by Amazon')
    expect(word('PARTIALLY_SHIPPED')).toBe('Partially shipped')
    expect(word('ON_HOLD')).toBe('On hold')
    expect(word('AWAITING_PAYMENT')).toBe('Awaiting payment')
    expect(word('SOMETHING_NEW')).toBe('Something new')
  })
  it('O33: the status word says where the order stands in Outbound, and only what is true', () => {
    const at = (outboundStage: string | null, status = 'PROCESSING') => statusWords({ status, fulfillmentMethod: 'FBM', outboundStage })
    expect(at('trackingFailed', 'SHIPPED')).toEqual({ word: 'Shipped, tracking failed', tone: 'danger' })
    expect(at('trackingMissing', 'SHIPPED')).toEqual({ word: 'Tracking to enter', tone: 'warning' })
    // Label to buy also lists DRAFT / To pick / Picked parcels: "Packed" would be a guess.
    expect(at('labelToBuy')).toEqual({ word: 'Label to buy', tone: 'warning' })
    expect(at('labelPrinted')).toEqual({ word: 'Label printed', tone: 'info' })
    // R-V7: a parcel on the Exceptions tab (the API's own rule) says so, never Shipped or Label printed.
    expect(at('exceptions', 'SHIPPED')).toEqual({ word: 'Exception', tone: 'danger' })
    expect(at('inTransit', 'SHIPPED')).toEqual({ word: 'Shipped', tone: 'success' })
    expect(at('delivered', 'DELIVERED')).toEqual({ word: 'Delivered', tone: 'success' })
    expect(at('mcf')).toEqual({ word: 'Amazon MCF sends it', tone: 'info' })
    expect(at('mcf', 'SHIPPED')).toEqual({ word: 'Shipped by Amazon (MCF)', tone: 'success' })
    expect(at('amazon', 'SHIPPED')).toEqual({ word: 'Shipped by Amazon', tone: 'success' })
    expect(at('amazon', 'PENDING').word).toBe('Pending')
    // The Ship queue cannot say Ready / Waiting / Snoozed without the queue's reads: the status stays.
    expect(at('shipQueue').word).toBe('Processing')
    // Lead L6: with the queue's own read, the Ship queue's words (as its popup); no word it cannot back.
    for (const [state, word] of [['ready', 'Ready to ship'], ['waiting', 'Waiting for stock'], ['snoozed', 'Snoozed'], ['held', 'On hold']] as const) {
      expect(statusWords({ status: 'PROCESSING', fulfillmentMethod: null, outboundStage: 'shipQueue', queueState: state }).word).toBe(word)
    }
    expect(statusWords({ status: 'PROCESSING', fulfillmentMethod: null, outboundStage: 'shipQueue', queueState: 'waiting' }).tone).toBe('warning')
    expect(statusWords({ status: 'PROCESSING', fulfillmentMethod: null, outboundStage: 'labelToBuy', queueState: 'ready' }).word).toBe('Label to buy')
    expect(statusWords({ status: 'CANCELLED', fulfillmentMethod: null, outboundStage: 'shipQueue', queueState: 'ready' }).word).toBe('Cancelled')
    expect(at(null).word).toBe('Processing')
    // Not paid, on hold, partly shipped or over: the status's own word, whatever Outbound holds.
    expect(at('labelToBuy', 'ON_HOLD').word).toBe('On hold')
    expect(at('inTransit', 'PARTIALLY_SHIPPED').word).toBe('Partially shipped')
    expect(at('mcf', 'CANCELLED').word).toBe('Cancelled')
    expect(at('labelToBuy', 'AWAITING_PAYMENT').word).toBe('Awaiting payment')
  })
  it('lands a bare address on Unshipped, as the old list; never Trash, a search, a buyer or a named tab', () => {
    expect(landsOnUnshipped(new URLSearchParams(''))).toBe(true)
    expect(landsOnUnshipped(new URLSearchParams('fulfillment=FBM&lens=customer'))).toBe(true)
    expect(landsOnUnshipped(new URLSearchParams('status=ALL'))).toBe(false)
    expect(landsOnUnshipped(new URLSearchParams('noInvoice=true'))).toBe(false)
    expect(landsOnUnshipped(new URLSearchParams('search=x'))).toBe(false)
    expect(landsOnUnshipped(new URLSearchParams('customerEmail=a@b.it'))).toBe(false)
    expect(landsOnUnshipped(new URLSearchParams('showDeleted=true'))).toBe(false)
    expect(landsOnUnshipped(new URLSearchParams('list=returns'))).toBe(false)
    expect(ORDER_TABS[0].status).toBe('ALL')
  })
  it('asks once before Mark shipped and reports the answer in words', () => {
    expect(MARK_SHIPPED_CONFIRM.title(2)).toBe('Mark 2 orders shipped?')
    expect(markShippedNotice({ updated: 2, shipped: 2, refused: [] }, 2)).toMatchObject({ tone: 'success', title: '2 orders marked shipped' })
    // The server gives the reason of every order that stayed (services/orders/mark-shipped.ts).
    const part = markShippedNotice({ updated: 1, shipped: 1, refused: [{ orderId: 'x', reason: 'This order is on hold.' }, { orderId: 'y', reason: 'This order is cancelled.' }] }, 3)
    expect(part).toMatchObject({ tone: 'warning', title: '1 order marked shipped', description: '2 orders not shipped: This order is on hold. · This order is cancelled.' })
    expect(markShippedNotice({ updated: 1, refused: [] }, 3).description).toBe('2 orders did not move.')
  })
  it('reads the old lists, density and auto-refresh from what was stored', () => {
    expect(oldListOf('returns')).toBe('returns')
    expect(oldListOf('grid')).toBeNull()
    expect(densityOf('comfortable')).toBe('cozy')
    expect(densityOf(null)).toBe('compact')
    expect(densityOf('spacious')).toBe('spacious')
    expect(autoRefreshOf('5')).toBe(5)
    expect(autoRefreshOf('7')).toBe(0)
  })
})

describe('ordersListOutbound — plural words in the restored lists', () => {
  it('says 1 item, never 1 items', () => {
    expect(itemsWords(1)).toBe('1 item')
    expect(itemsWords(0)).toBe('0 items')
    expect(itemsWords(3)).toBe('3 items')
    expect(itemsWords(1204)).toBe('1,204 items')
  })
})
