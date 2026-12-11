/**
 * Outbound v2 (U18) — the order page's words (board O35OrderDetail, order D 402-6630112-7781045 of FIXTURES.json).
 */
import { describe, expect, it } from 'vitest'
import {
  ADD_TAG_HELD, buyerName, contactHeld, contactView, customerFacts, financialsView, headerView, invoiceView, issueAnswer,
  itemsView, ordersWithUs, outboundHref, parcelsView, returnsView, reviewHeld, ROUTING_EMPTY, routingView, tagsView,
  timelineSteps, trashWords, type DetailOrder,
  channelMessagesLink, deliveryFacts, ebayMessages, feeRows, feedbackView, paymentMethod, reviewCard, shipByImpact, shopifyPromotions,
} from './orderDetailOutbound'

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
    expect(h.sub).toMatch(/^Amazon IT · Officina Esempio S\.r\.l\. · ordered Tue 8 Dec/)
    expect(h.tags.map((t) => t.word)).toEqual(['Unshipped · label to buy', 'Prime', 'Business', 'FBM', expect.stringMatching(/^Due today \d\d:\d\d$/)])
  })

  it('never shows an e-mail as the buyer name', () => {
    expect(buyerName({ customerName: 'buyer@example.it' })).toBeNull()
    expect(headerView(order({ customerName: 'buyer@example.it' }), NOW).sub).toContain('No buyer name')
    expect(customerFacts(order({ customerName: '' }))[0]).toEqual({ label: 'Buyer', value: 'No buyer name' })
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
    expect(routingView(order({ routingDecisions: [{ ...decision, ruleId: 'gone', warehouseId: 'w9' }] }), read)).toMatchObject({ rule: 'A rule since deleted', warehouse: 'A warehouse no longer in Nexus', ruleLinked: false })
    expect(routingView(order({ routingDecisions: [{ ...decision, warehouseId: 'w9' }] }), { state: 'reading' })).toMatchObject({ rule: 'Reading the name…', warehouse: 'Reading the name…' })
    expect(routingView(order({ routingDecisions: [{ ...decision, warehouseId: 'w9' }] }), { state: 'failed' })).toMatchObject({ rule: 'Name not read', warehouse: 'Name not read' })
  })

  it('no decision → null (the card says it is empty); two decisions → "the latest of 2"', () => {
    expect(routingView(order(), read)).toBeNull()
    expect(ROUTING_EMPTY).toMatch(/^No decision saved/)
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

  it('items · VAT in it · shipping · total; fees and payout only once the channel settled', () => {
    const v = financialsView(order(), { rollup: { gross: 98.9, fees: 14.84, net: 84.06 }, transactions: [{}] })
    expect(v.rows).toEqual([
      { label: 'Items', value: '€98.90' }, { label: 'VAT in it', value: '€17.83' }, { label: 'Shipping charged', value: '€0.00' },
      { label: 'Order total', value: '€98.90', total: true }, { label: 'Paid with', value: 'Standard' }, { label: 'Amazon fees', value: '−€14.84' }, { label: 'Payout', value: '€84.06', total: true },
    ])
    const none = financialsView(order(), null)
    expect(none.rows.map((r) => r.label)).toEqual(['Items', 'VAT in it', 'Shipping charged', 'Order total', 'Paid with'])
    expect(none.note).toMatch(/^Amazon has not settled this order yet/)
    expect(financialsView(order({ status: 'PENDING', totalPrice: 0 }), null).rows[3].value).toBe('Awaiting payment')
  })
})

describe('returns, timeline, tags, actions', () => {
  it('returns link to Returns; empty says when one can be opened', () => {
    expect(returnsView(order({ returns: [{ id: 'r1', rmaNumber: 'RMA-1', status: 'IN_TRANSIT' }] })).rows[0]).toEqual({ key: 'r1', rma: 'RMA-1', status: 'In transit', href: '/fulfillment/returns?id=r1' })
    expect(returnsView(order()).empty).toBe('No return on this order. A return can be opened after delivery.')
  })

  it('timeline newest first; the buyer placed it', () => {
    const steps = timelineSteps([{ at: '2026-12-08T15:40:00Z', kind: 'placed', label: 'Order placed' }, { at: '2026-12-09T09:12:00Z', kind: 'shipped', label: 'Shipment  0001 shipped' }])
    expect(steps.map((s) => [s.label, s.detail])).toEqual([['Shipment 0001 shipped', undefined], ['Order placed', 'Buyer']])
  })

  it('tags by name; Add tag is Coming later with its reason', () => {
    expect(tagsView(order({ tags: [{ id: 't1', name: 'B2B' }] }))).toEqual([{ key: 't1', word: 'B2B' }])
    expect(ADD_TAG_HELD).toBe('Coming later: there is no route to add a tag to an order yet.')
  })

  it('Request a review is held until delivery, never on eBay, once per order', () => {
    expect(reviewHeld(order())).toBe('The order must be delivered first')
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z', channel: 'EBAY' }))).toMatch(/^eBay asks/)
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z', reviewRequests: [{ status: 'SENT', sentAt: '2026-12-15T10:00:00Z' }] }))).toBe('Already asked on 15 Dec 2026: one review request per order')
    expect(reviewHeld(order({ deliveredAt: '2026-12-10T10:00:00Z' }))).toBeNull()
  })

  it('Trash words name the channel; Contact buyer saves a draft, Amazon needs a kind of message', () => {
    expect(trashWords(order()).sub).toBe('It leaves every list. Nothing is sent to Amazon.')
    expect(contactView(order())).toMatchObject({ title: 'Message to Officina Esempio S.r.l.', sub: 'Amazon buyer messaging · Italian · saved as a draft', templateRequired: true })
    expect(contactView(order({ channel: 'SHOPIFY', marketplace: 'DE', customerName: 'x@y.z' }))).toMatchObject({ title: 'Message to the buyer', sub: 'E-mail · English · saved as a draft', templateRequired: false })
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
    expect(paymentMethod(order())).toBe('Standard')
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
