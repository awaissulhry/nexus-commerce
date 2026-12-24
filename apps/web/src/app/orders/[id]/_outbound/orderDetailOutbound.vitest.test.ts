/**
 * Outbound v2 (U18) — the order page's words (board O35OrderDetail, order D 402-6630112-7781045 of FIXTURES.json).
 */
import { describe, expect, it } from 'vitest'
import {
  ADD_TAG_HELD, buyerName, contactHeld, buyerTemplates, contactView, customerFacts, dueWords, financialsView, headerView, invoiceView, issueAnswer,
  itemsView, ordersWithUs, outboundHref, parcelsView, returnsView, reviewHeld, ROUTING_EMPTY, ROUTING_LINK, routingView, tagsView,
  timelineSteps, trashWords, ISSUE_CONFIRM, type DetailOrder,
  channelMessagesLink, deliveryFacts, ebayMessages, feeRows, feedbackView, paymentMethod, reviewCard, shipByImpact, shopifyPromotions,
} from './orderDetailOutbound'
import { clockWords, whenInSentence, whenWords } from '../../../fulfillment/_lib/whenWords'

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
  it('O35: number, "channel · buyer · ordered", state + Prime + Business + FBM + due today with the hour', () => {
    const h = headerView(order(), NOW)
    expect(h.title).toBe('402-6630112-7781045')
    expect(h.sub).toMatch(/^Amazon IT · Officina Esempio S\.r\.l\. · Ordered Tue 8 Dec/)
    expect(h.tags.map((t) => t.word)).toEqual(['Unshipped · label to buy', 'Prime', 'Business', 'FBM', expect.stringMatching(/^Due Today \d\d:\d\d$/)])
  })

  it('Business from amazonMetadata.IsBusinessOrder when the read sends no isBusinessOrder (GET /api/orders/:id)', () => {
    const words = (o: DetailOrder) => headerView(o, NOW).tags.map((t) => t.word)
    expect(words(order({ isBusinessOrder: undefined, amazonMetadata: { IsBusinessOrder: true } }))).toContain('Business')
    expect(words(order({ isBusinessOrder: undefined, amazonMetadata: { IsBusinessOrder: false } }))).not.toContain('Business')
    expect(words(order({ isBusinessOrder: undefined, amazonMetadata: null }))).not.toContain('Business')
  })

  it('never shows an e-mail as the buyer name', () => {
    expect(buyerName({ customerName: 'buyer@example.it' })).toBeNull()
    expect(headerView(order({ customerName: 'buyer@example.it' }), NOW).sub).toContain('No buyer name')
    expect(customerFacts(order({ customerName: '' }))[0]).toEqual({ label: 'Buyer', value: 'No buyer name' })
  })

  it('R5: the ship-by tag keeps the board words through the one helper (no own time format)', () => {
    const at = '2026-12-08T17:00:00Z'
    const clock = clockWords(at)
    expect(clock).toMatch(/^\d\d:\d\d$/)
    expect(dueWords('Due today', at)).toBe(`Due Today ${clock}`)
    expect(dueWords('Due tomorrow', at)).toBe(`Due Tomorrow ${clock}`)
    expect(dueWords('Overdue', at)).toBe(`Overdue since ${whenInSentence(at)}`)
    expect(dueWords('This week', at)).toBe('This week')
    expect(dueWords('Due today', null)).toBe('Due today')
  })

  it('a shipped order says Shipped, without "Unshipped" and without a ship-by tag', () => {
    const shipped = order({ shipments: order().shipments.map((s) => ({ ...s, status: 'SHIPPED' })) })
    expect(headerView(shipped, NOW).tags[0].word).toBe('Shipped')
    expect(headerView(shipped, NOW).tags.some((t) => /Due|Overdue/.test(t.word))).toBe(false)
  })
})

describe('customer', () => {
  it('Buyer · E-mail · Orders with us · Business (P.IVA)', () => {
    expect(customerFacts(order())).toEqual([
      { label: 'Buyer', value: 'Officina Esempio S.r.l.' }, { label: 'E-mail', value: 'buyer-q8m2d@example.it' },
      { label: 'Orders with us', value: '3' }, { label: 'Business', value: 'P.IVA IT00000000000' },
    ])
  })
  it('the read keeps 10 other orders: past that it says "11 or more", never a guess', () => {
    expect(ordersWithUs({ customerHistory: Array(10).fill({}) })).toBe('11 or more')
    expect(ordersWithUs({})).toBe('1')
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

  it('parcels read-only: source · service · cost, SKUs (+ split from), weight · size, tracking, when', () => {
    const v = parcelsView(order())
    expect(v.count).toBe('2 parcels')
    expect(v.rows[0]).toMatchObject({ title: 'Parcel 1', word: 'Label printed', service: 'Amazon Buy Shipping · BRT Express', cost: '€6.40', track: '0000447122318801', size: '0.9 kg · 35 × 25 × 8 cm' })
    expect(v.rows[0].when).toMatch(/^Label /)
    expect(v.rows[1]).toMatchObject({ title: 'Parcel 2', word: 'Packed', cost: 'Label to buy', items: 'XAVIA-GLV-RED-S · split from parcel 1', track: null, when: 'No label yet' })
  })

  it('the link goes to Outbound by ?order= (with the parcel that needs a label), never the dead ?id=', () => {
    expect(parcelsView(order()).link).toEqual({ words: 'Buy and print in Outbound', href: '/fulfillment/outbound?order=ord_d&parcel=s2' })
    const done = order({ shipments: order().shipments.map((s) => ({ ...s, status: 'SHIPPED' })) })
    expect(parcelsView(done).link).toEqual({ words: 'Open in Outbound', href: outboundHref('ord_d') })
    expect(outboundHref('a b')).toBe('/fulfillment/outbound?order=a%20b')
    expect(parcelsView(order({ shipments: [] })).rows).toEqual([])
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
    expect(ROUTING_EMPTY).toMatch(/^No decision saved/)
    // The rule's link follows Outbound's route table (Settings › Warehouse routing).
    expect(ROUTING_LINK).toBe('/fulfillment/outbound/routing')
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

  it('issue answers in words', () => {
    expect(issueAnswer({ newlyIssued: 1 }).title).toBe('Invoice issued')
    expect(issueAnswer({ alreadyIssued: 1 }).title).toBe('The invoice was already issued')
    expect(issueAnswer({ failed: 1, errors: [{ error: 'Set the business P.IVA first' }] } as never)).toMatchObject({ tone: 'danger', desc: 'Set the business P.IVA first' })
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
    expect(ISSUE_CONFIRM.sub).toBe('This takes the next invoice number. It cannot be undone.')
  })
})

describe('returns, timeline, tags, actions', () => {
  it('returns link to Returns; empty says when one can be opened', () => {
    // The Returns page reads no `?id=`: its search (`?q=`) by the RMA number, else the order's number.
    expect(returnsView(order({ returns: [{ id: 'r1', rmaNumber: 'RMA-1', status: 'IN_TRANSIT' }] })).rows[0]).toEqual({ key: 'r1', rma: 'RMA-1', status: 'In transit', href: '/fulfillment/returns?q=RMA-1' })
    const noRma = returnsView(order({ returns: [{ id: 'r2', rmaNumber: null, status: 'REQUESTED' }] })).rows[0]!
    expect(noRma.href).toBe(`/fulfillment/returns?q=${encodeURIComponent(order().channelOrderId)}`)
    expect(returnsView(order()).empty).toBe('No return on this order. A return can be opened after delivery.')
  })

  it('timeline newest first; the buyer placed it', () => {
    const steps = timelineSteps([{ at: '2026-12-08T15:40:00Z', kind: 'placed', label: 'Order placed' }, { at: '2026-12-09T09:12:00Z', kind: 'shipped', label: 'Shipment  0001 shipped' }], NOW)
    // R5: the time in the one helper's words, never "24 hours ago"; who did it after it.
    expect(steps.map((s) => [s.label, s.detail])).toEqual([
      ['Shipment 0001 shipped', whenWords('2026-12-09T09:12:00Z', { now: NOW })],
      ['Order placed', `${whenWords('2026-12-08T15:40:00Z', { now: NOW })} · Buyer`],
    ])
    expect(steps[0].detail).toMatch(/^Today \d\d:\d\d$/)
  })

  it('tags by name; Add tag is Coming later with its reason', () => {
    expect(tagsView(order({ tags: [{ id: 't1', name: 'B2B', color: '#2563eb' }, { id: 't2', name: 'X', color: 'red;x' }] })))
      .toEqual([{ key: 't1', word: 'B2B', color: '#2563eb' }, { key: 't2', word: 'X', color: null }])
    expect(ADD_TAG_HELD).toBe('Coming later: there is no route to add a tag to an order yet.')
  })

  it('Request a review is held until delivery, never on eBay, once per order', () => {
    expect(reviewHeld(order())).toBe('The order must be delivered first')
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z', channel: 'EBAY' }))).toMatch(/^eBay asks/)
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z', reviewRequests: [{ status: 'SENT', sentAt: '2026-12-15T10:00:00Z' }] }))).toBe('Already asked on Tue 15 Dec: one review request per order')
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z' }))).toBeNull()
  })

  it('Trash words name the channel; Contact buyer saves a draft, Amazon needs a kind of message', () => {
    expect(trashWords(order()).sub).toBe('It leaves every list. Nothing is sent to Amazon.')
    expect(contactView(order())).toMatchObject({ title: 'Message to Officina Esempio S.r.l.', sub: 'Amazon buyer messaging · Italian · saved as a draft', templateRequired: true })
    expect(contactView(order({ channel: 'SHOPIFY', marketplace: 'DE', customerName: 'x@y.z' }))).toMatchObject({ title: 'Message to the buyer', sub: 'E-mail · German · saved as a draft', templateRequired: false })
    expect(contactView(order({ channel: 'SHOPIFY', marketplace: null })).sub).toBe('E-mail · the buyer’s language · saved as a draft')
    // Amazon refuses two of the three kinds: they stay in the list, grey, with the reason.
    expect(buyerTemplates('AMAZON').filter((t) => !t.held).map((t) => t.id)).toEqual(['address-check'])
    expect(buyerTemplates('AMAZON')[0].label).toContain('Amazon forbids shipping news')
    expect(buyerTemplates('EBAY').every((t) => !t.held)).toBe(true)
    expect(contactHeld({ amazon: true, template: '', text: 'Ciao', saving: false })).toMatch(/^Pick a kind of message first/)
    expect(contactHeld({ amazon: false, template: '', text: ' ', saving: false })).toMatch(/^Write a message/)
    expect(contactHeld({ amazon: false, template: '', text: 'Ciao', saving: false })).toBeNull()
    expect(contactHeld({ amazon: true, template: 'shipping-update', text: '', saving: true })).toBe('Saving…')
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
    expect(channelMessagesLink(order())?.href).toMatch(/^https:\/\/sellercentral\.amazon\.it\/messaging/)
    expect(channelMessagesLink(order({ channel: 'SHOPIFY', customerEmail: 'a@b.it' }))?.href).toBe('mailto:a@b.it')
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
  it('parcel lines name the product; the shipped date stays after delivery', () => {
    const v = parcelsView(order({ shipments: [{ id: 's1', status: 'DELIVERED', carrierCode: 'SENDCLOUD', serviceName: 'GLS', trackingNumber: 'T1', costCents: 500, currencyCode: 'EUR',
      shippedAt: '2026-12-08T10:00:00Z', deliveredAt: '2026-12-09T10:00:00Z', items: [{ id: 'si1', sku: 'AIREON-PNT-GRY-32', quantity: 1, orderItemId: 'i1' }] } as never] }))
    expect(v.rows[0].items).toContain('AIREON Rain Trousers')
    expect(v.rows[0].when).toMatch(/^Shipped .* · Delivered /)
  })
  it('routing: the score breakdown per warehouse, with names', () => {
    const v = routingView(order({ routingDecisions: [{ id: 'd1', warehouseId: 'w1', method: 'scored', ruleId: null, createdAt: '2026-12-09T07:02:00Z',
      scoreSummary: { w1: { total: 0.9, stock: 1, distance: 0.8 } } } as never] }), { state: 'failed' })
    expect(v?.breakdown).toEqual([{ label: 'IT-MAIN · Riccione main warehouse', value: 'total 0.9 · stock 1 · distance 0.8' }])
  })
  it('trash banner says since when', () => {
    expect(trashWords(order({ deletedAt: '2026-12-09T08:00:00Z' })).banner).toMatch(/^In Trash since /)
  })
})
