/**
 * Outbound v2 (U18) — the order page's words (board O35OrderDetail, order D 402-6630112-7781045 of FIXTURES.json).
 */
import { describe, expect, it } from 'vitest'
import { financialsView, invoiceView, itemsView, noReasonHeld, REASON_OPTIONS, vatOptions, reviewHeld, routingView, type DetailOrder, deliveryFacts, ebayMessages, feeRows, feedbackView, paymentMethod, reviewCard, shipByImpact, shopifyPromotions } from './orderDetail'
import { clockWords } from '../../../fulfillment/_lib/whenWords'

const NOW = Date.parse('2026-12-09T09:30:00Z')

function order(over: Partial<DetailOrder> = {}): DetailOrder {
  return {
    id: 'ord_d', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-6630112-7781045', status: 'UNSHIPPED',
    customerName: 'Officina Esempio S.r.l.', customerEmail: 'buyer-q8m2d@example.it', purchaseDate: '2026-12-08T15:40:00Z',
    shipByDate: '2026-12-09T17:00:00Z', deliveredAt: null, cancelledAt: null, isPrime: true, isBusinessOrder: true,
    fulfillmentMethod: 'FBM', totalPrice: 98.9, currencyCode: 'EUR', partitaIva: 'IT00000000000', codiceDestinatario: '0000000',
    fiscalKind: 'B2B', customerHistory: [{}, {}],
    items: [
      { id: 'i1', sku: 'AIREON-PNT-GRY-32', quantity: 1, price: 59, productId: 'p1', product: { name: 'AIREON Rain Trousers', thumbnailUrl: null } },
      { id: 'i2', sku: 'XAVIA-GLV-RED-S', quantity: 1, price: 39.9, productId: null, product: null },
    ],
    shipments: [
      { id: 's1', status: 'LABEL_PRINTED', carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'BRT Express', trackingNumber: '0000447122318801', costCents: 640, currencyCode: 'EUR',
        weightGrams: 900, lengthCm: 35, widthCm: 25, heightCm: 8, labelPrintedAt: '2026-12-09T09:12:00Z', warehouseId: 'w1', warehouse: { code: 'IT-MAIN', name: 'Riccione main warehouse' },
        items: [{ id: 'si1', sku: 'AIREON-PNT-GRY-32', quantity: 1 }] },
      { id: 's2', status: 'PACKED', carrierCode: 'SENDCLOUD', serviceName: 'GLS Business Parcel 0-2 kg', trackingNumber: null, costCents: null, currencyCode: null,
        weightGrams: 400, lengthCm: 25, widthCm: 18, heightCm: 6, splitFromShipmentId: 's1', items: [{ id: 'si2', sku: 'XAVIA-GLV-RED-S', quantity: 1 }] },
    ],
    ...over,
  }
}

describe('header', () => {

  it('R5: the ship-by tag keeps the board words through the one helper (no own time format)', () => {
    const at = '2026-12-08T17:00:00Z'
    const clock = clockWords(at)
    expect(clock).toMatch(/^\d\d:\d\d$/)
  })
})

describe('items and parcels', () => {
  it('lines with title (SKU when the product is gone), qty × price, line total; Picked once every parcel is packed', () => {
    const v = itemsView(order())
    expect(v.sub).toBe('2 lines · 2 units')
    expect(v.lines.map((l) => [l.title, l.qtyPrice, l.lineTotal])).toEqual([['AIREON Rain Trousers', '1 × €59.00', '€59.00'], ['XAVIA-GLV-RED-S', '1 × €39.90', '€39.90']])
    expect(v.stock.word).toBe('Picked')
    expect(itemsView(order({ shipments: [] })).stock.word).toBe('No shipment yet')
  })
})

describe('routing decision', () => {
  const decision = { id: 'rd1', warehouseId: 'w1', method: 'rule', ruleId: 'r1', createdAt: '2026-12-09T06:02:00Z' }
  const read = { state: 'read' as const, rules: new Map([['r1', 'Italy orders → IT-MAIN']]), warehouses: new Map([['w2', { code: 'DE-1', name: 'Berlin' }]]) }

  it('names, never ids: warehouse code · name, rule name, when, scores', () => {
    const v = routingView(order({ routingDecisions: [decision] }), read)!
    expect(v.tag).toEqual({ tone: 'info', word: 'Rule match' })
    expect(v.warehouse).toBe('IT-MAIN · Riccione main warehouse')
    expect(v.rule).toBe('Italy orders → IT-MAIN')
    expect(v.ruleLinked).toBe(true)
    expect(v.scores).toBe('— (a rule matched)')
    expect(JSON.stringify(v)).not.toMatch(/"(w1|r1)"/)
  })

  it('scored: each warehouse by its code; a deleted rule or warehouse is said in words; reading / failed say so', () => {
    const scored = { ...decision, method: 'scored', ruleId: null, warehouseId: 'w2', scoreSummary: { w1: { total: 0.4 }, w2: { total: 0.82 } } }
    expect(routingView(order({ routingDecisions: [scored] }), read)!.scores).toBe('IT-MAIN 0.4 · DE-1 0.82')
    // R4: the routing log's words and tones (Scored was success here, neutral on the log).
    expect(routingView(order({ routingDecisions: [scored] }), read)!.tag).toEqual({ tone: 'neutral', word: 'Scored' })
    expect(routingView(order({ routingDecisions: [{ ...decision, method: 'hold' }] }), read)!.tag).toEqual({ tone: 'neutral', word: 'Held stock' })
    expect(routingView(order({ routingDecisions: [{ ...decision, method: 'explicit' }] }), read)!.tag).toEqual({ tone: 'neutral', word: 'Chosen by hand' })
    expect(routingView(order({ routingDecisions: [{ ...decision, ruleId: 'gone', warehouseId: 'w9' }] }), read)).toMatchObject({ rule: 'A rule since deleted', warehouse: 'A warehouse no longer in Nexus', ruleLinked: false })
    expect(routingView(order({ routingDecisions: [{ ...decision, warehouseId: 'w9' }] }), { state: 'reading' })).toMatchObject({ rule: 'Reading the name…', warehouse: 'Reading the name…' })
    expect(routingView(order({ routingDecisions: [{ ...decision, warehouseId: 'w9' }] }), { state: 'failed' })).toMatchObject({ rule: 'Name not read', warehouse: 'Name not read' })
  })

  it('no decision → null (the card says it is empty); two decisions → "the latest of 2"', () => {
    expect(routingView(order(), read)).toBeNull()
    expect(routingView(order({ routingDecisions: [decision, decision] }), read)!.more).toBe('The latest of 2 decisions')
  })
})

describe('invoice and financials', () => {
  it('Italy B2B: Not issued, tax ids, FatturaPA; issued with SDI status; B2C holds Send to SDI with its reason', () => {
    const v = invoiceView(order())
    expect(v).toMatchObject({ title: 'Invoice · Fiscal Italia', issued: false, taxIds: 'P.IVA IT00000000000 · SDI 0000000', format: 'FatturaPA (B2B)', sdiHeld: null })
    expect(v.tag.word).toBe('Not issued')
    expect(invoiceView(order({ fiscalInvoice: { invoiceNumber: 'FT-2026-01184', issuedAt: '2026-12-09T09:00:00Z', sdiStatus: 'PENDING' } })).tag)
      .toEqual({ tone: 'success', word: 'Issued FT-2026-01184 · SDI pending' })
    expect(invoiceView(order({ fiscalKind: 'B2C' })).sdiHeld).toBe('Only a B2B invoice (FatturaPA) goes to SDI')
    expect(invoiceView(order({ marketplace: 'DE' })).title).toBe('Invoice')
  })

  it('items · VAT in it · total · VAT in the total; no invented shipping; gross, fees, payout and transactions once settled', () => {
    const v = financialsView(order({ totalPrice: 104.9 }), { rollup: { gross: 104.9, fees: 14.84, net: 90.06 }, transactions: [
      { id: 'tx1', transactionType: 'Order', transactionDate: '2026-12-10T00:00:00Z', amount: 104.9 },
      { id: 'tx2', transactionType: 'Refund', transactionDate: '2026-12-11T00:00:00Z', amount: -39.9 },
    ] })
    expect(v.rows).toEqual([
      { label: 'Items', value: '€98.90' }, { label: 'VAT in it', value: '€17.83' },
      { label: 'Order total', value: '€104.90', total: true }, { label: 'VAT in the total', value: '€18.92' },
      { label: 'Paid with', value: 'Paid at Amazon' }, { label: 'Gross', value: '€104.90' }, { label: 'Amazon fees', value: '−€14.84' }, { label: 'Payout', value: '€90.06', total: true },
    ])
    expect(v.rows.map((r) => r.label)).not.toContain('Shipping charged')
    expect(v.transactions).toEqual([
      { key: 'tx1', type: 'Order', on: 'Thu 10 Dec', amount: '€104.90', refund: false },
      { key: 'tx2', type: 'Refund', on: 'Fri 11 Dec', amount: '-€39.90', refund: true },
    ])
    const none = financialsView(order(), null)
    expect(none.rows.map((r) => r.label)).toEqual(['Items', 'VAT in it', 'Order total', 'VAT in the total', 'Paid with'])
    expect(none.transactions).toEqual([])
    expect(none.note).toMatch(/^Amazon has not settled this order yet/)
    expect(financialsView(order({ status: 'PENDING', totalPrice: 0 }), null).rows[2].value).toBe('Awaiting payment')
  })

  it('items (IT): unit price without VAT and VAT per line, subtotals; ASIN and Order Item ID under the SKU (the old maths)', () => {
    const v = itemsView(order({ items: [
      { id: 'i1', sku: 'A', quantity: 2, price: 61, productId: null, externalLineItemId: '0123456789', product: { name: 'A', amazonAsin: 'B0TEST1234' } },
      { id: 'i2', sku: 'B', quantity: 1, price: 10.4, productId: null, itVatRatePct: 4, product: null },
    ] }))
    expect(v.lines[0]).toMatchObject({ ids: 'ASIN B0TEST1234 · Order Item ID 0123456789', vatWords: '€50.00 each without VAT · VAT €22.00' })
    expect(v.lines[1]).toMatchObject({ ids: null, vatWords: '€10.00 each without VAT · VAT €0.40' })
    expect(v.subtotal).toEqual([{ label: 'Items without VAT', value: '€110.00' }, { label: 'Items with VAT', value: '€132.40' }, { label: 'VAT in it', value: '€22.40' }])
    const de = itemsView(order({ marketplace: 'DE' }))
    expect(de.subtotal).toBeNull()
    expect(de.lines[0].vatWords).toBeNull()
  })

  it('invoice: open link always (pro forma outside Italy); empty tax ids say what a B2B invoice needs', () => {
    expect(invoiceView(order({ marketplace: 'DE' }))).toMatchObject({ open: 'Open pro forma', tag: { word: 'Pro forma' } })
    expect(invoiceView(order()).open).toBe('Open draft invoice')
    expect(invoiceView(order({ fiscalInvoice: { invoiceNumber: 'FT-1', issuedAt: '2026-12-09T09:00:00Z' } })).open).toBe('Open invoice')
    expect(invoiceView(order({ partitaIva: null, codiceDestinatario: null })).taxHint).toMatch(/^A B2B invoice needs/)
  })
})

describe('a line with 0 % VAT', () => {
  const lines = (...items: Array<{ itVatRatePct?: string | number | null; itVatNature?: string | null }>) => ({ items: items.map((it, i) => ({ id: `i${i}`, sku: 'TEST-SKU', quantity: 1, price: 10, ...it })) })
  it('🔴 the electronic invoice waits until somebody said why; then it can go', () => {
    expect(noReasonHeld(lines({ itVatRatePct: null }, { itVatRatePct: 22 }))).toBeNull()
    expect(noReasonHeld(lines({ itVatRatePct: '0' }, { itVatRatePct: 22 }))).toContain('why a line has 0 %')
    expect(noReasonHeld(lines({ itVatRatePct: '0', itVatNature: 'N3.1' }, { itVatRatePct: null }))).toBeNull()
    expect(noReasonHeld(lines({ itVatRatePct: 0, itVatNature: 'N3.1' }, { itVatRatePct: 0, itVatNature: 'N7' }))).toContain('different reasons')
  })
  it('the reasons are plain words with their code; a line without a rate says what counts, or that nobody knows', () => {
    expect(REASON_OPTIONS.map((o) => o.label).slice(0, 2)).toEqual(['Choose the reason', 'Sent outside the EU (N3.1)'])
    expect([vatOptions(22)[0].label, vatOptions(null)[0].label]).toEqual(['22% (default)', 'Not set'])
  })
})

describe('returns, timeline, tags, actions', () => {

  it('Request a review is held until delivery, never on eBay, once per order', () => {
    expect(reviewHeld(order())).toBe('The order must be delivered first')
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z', channel: 'EBAY' }))).toMatch(/^eBay asks/)
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z', reviewRequests: [{ status: 'SENT', sentAt: '2026-12-15T10:00:00Z' }] }))).toBe('Already asked on Tue 15 Dec: one review request per order')
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z' }))).toBeNull()
  })
})

describe('kept from the old page (only the three U18 removals go)', () => {
  it('ship-by impact: Amazon FBM only, in words', () => {
    expect(shipByImpact(order({ fulfillmentMethod: 'FBA' }), NOW)).toBeNull()
    expect(shipByImpact(order({ channel: 'EBAY' }), NOW)).toBeNull()
    expect(shipByImpact(order(), NOW)).toMatchObject({ tone: 'warning', word: 'At risk', tracking: true })
    expect(shipByImpact(order({ shipByDate: '2026-12-09T08:00:00Z' }), NOW)).toMatchObject({ tone: 'danger', word: 'Overdue' })
    expect(shipByImpact(order({ shippedAt: '2026-12-09T08:00:00Z' }), NOW)).toMatchObject({ tone: 'success', word: 'On time' })
    expect(shipByImpact(order({ shippedAt: '2026-12-09T19:00:00Z' }), NOW)).toMatchObject({ word: 'Late', reason: /2 h after ship-by/ })
  })
  it('fees: the breakdown across transactions, only the fees that are there', () => {
    expect(feeRows(order(), null)).toEqual([])
    expect(feeRows(order(), { rollup: { gross: 98.9, fees: 15, net: 83.9 }, transactions: [{ amazonFee: 10 }, { amazonFee: 2, fbaFee: 0, otherFees: 3 }] }))
      .toEqual([{ label: 'Amazon referral', value: '−€12.00' }, { label: 'Other fees', value: '−€3.00' }])
  })
  it('payment, delivery facts and the channel messages link', () => {
    expect(paymentMethod(order())).toBe('Paid at Amazon')
    expect(paymentMethod(order({ amazonMetadata: { PaymentMethod: 'COD' } }))).toBe('Cash on delivery')
    expect(paymentMethod(order({ channel: 'ETSY' }))).toBe('Not stored')
    expect(paymentMethod(order({ channel: 'SHOPIFY', shopifyMetadata: { payment_gateway_names: ['paypal'] } }))).toBe('paypal')
    expect(deliveryFacts(order()).map((f) => f.label)).toEqual(['Ship by', 'Deliver by'])
  })
  it('review request, feedback, eBay note, Shopify promotions', () => {
    expect(reviewCard(order()).note).toMatch(/^Wait until the order is delivered/)
    expect(reviewCard(order({ reviewRequests: [{ status: 'SENT', statusWords: 'Sent', sentAt: '2026-12-09T08:00:00Z' }] })).status).toBe('Sent')
    expect(feedbackView(order({ feedback: { channel: 'none', read: false, words: '', feedback: null } }))).toBeNull()
    expect(feedbackView(order({ feedback: { channel: 'amazon', read: true, words: '', feedback: { id: 'f1', postedAt: '2026-12-01T00:00:00Z', rating: 5, text: 'Ottimo' } } }))?.feedback?.kind).toBe('5-star feedback')
    expect(ebayMessages(order())).toBeNull()
    expect(ebayMessages(order({ channel: 'EBAY', ebayMetadata: { buyerCheckoutNotes: 'Lasciare al portiere', buyer: { username: 'mr_b' } } }))).toMatchObject({ note: 'Lasciare al portiere', buyer: 'mr_b' })
    expect(shopifyPromotions(order({ channel: 'SHOPIFY', shopifyMetadata: {} }))).toBeNull()
    expect(shopifyPromotions(order({ channel: 'SHOPIFY', shopifyMetadata: { discount_codes: [{ code: 'BF10', amount: '10', type: 'percentage' }], total_discounts: '9.89' } })))
      .toMatchObject({ codes: [{ code: 'BF10', off: '−10%' }], total: '€9.89' })
  })
})

describe('review fixes: parcels, routing breakdown, trash date', () => {
  it('routing: the score breakdown per warehouse, with names', () => {
    const v = routingView(order({ routingDecisions: [{ id: 'd1', warehouseId: 'w1', method: 'scored', ruleId: null, createdAt: '2026-12-09T07:02:00Z',
      scoreSummary: { w1: { total: 0.9, stock: 1, distance: 0.8 } } } as never] }), { state: 'failed' })
    expect(v?.breakdown).toEqual([{ label: 'IT-MAIN · Riccione main warehouse', value: 'total 0.9 · stock 1 · distance 0.8' }])
  })
})
