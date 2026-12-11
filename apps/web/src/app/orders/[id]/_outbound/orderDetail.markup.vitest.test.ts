/**
 * Outbound v2 (U18) — server markup of the order page's cards (board O35OrderDetail; Node, no DOM): what each card
 * draws, the read-only Parcels with its Outbound link (never `?id=`), the held controls with their reasons, and none of
 * the removed parts (Mark delivered, Print packing slip, Amazon Buy Shipping).
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  CustomerCard, FinancialsCard, InvoiceCard, ItemsCard, ParcelsCard, ReturnsCard, RoutingCard, ShipToCard, TagsCard, TimelineCard,
} from './OrderDetailCards'
import { EbayMessagesCard, FeedbackCard, ReviewRequestCard, ShipByImpactCard, ShopifyPromotionsCard } from './ChannelCards'
import { NotesCard } from './NotesCard'
import { ADD_TAG_HELD, PARCELS_READ_ONLY, ROUTING_EMPTY, type DetailOrder } from './orderDetailOutbound'

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const noop = () => {}

const ORDER: DetailOrder = {
  id: 'ord_d', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-6630112-7781045', status: 'UNSHIPPED',
  customerName: 'Officina Esempio S.r.l.', customerEmail: 'buyer-q8m2d@example.it', shipByDate: null, deliveredAt: null,
  cancelledAt: null, isPrime: true, isBusinessOrder: true, fulfillmentMethod: 'FBM', totalPrice: 98.9, currencyCode: 'EUR',
  fiscalKind: 'B2B', partitaIva: 'IT00000000000',
  items: [{ id: 'i1', sku: 'AIREON-PNT-GRY-32', quantity: 1, price: 59, productId: 'p1', product: { name: 'AIREON Rain Trousers', thumbnailUrl: null } }],
  shipments: [{ id: 's2', status: 'PACKED', carrierCode: 'SENDCLOUD', serviceName: 'GLS', trackingNumber: null, costCents: null, currencyCode: null }],
  tags: [{ id: 't1', name: 'Split parcels' }],
}

describe('order page cards (O35)', () => {
  const all = [
    html(createElement(ItemsCard, { order: ORDER })),
    html(createElement(ParcelsCard, { order: ORDER })),
    html(createElement(RoutingCard, { order: ORDER, names: { state: 'reading' } })),
    html(createElement(TimelineCard, { events: [], read: true })),
    html(createElement(NotesCard, { orderId: 'ord_d', onAnswer: noop })),
    html(createElement(CustomerCard, { order: ORDER, onContact: noop, contactHeld: null })),
    html(createElement(ShipToCard, { shipTo: { name: 'Officina Esempio S.r.l.', company: null, line1: "Via dell'Esempio 14", line2: null, city: 'Milano', state: 'MI', postalCode: '20121', countryCode: 'IT', phone: null, edited: true } })),
    html(createElement(InvoiceCard, { order: ORDER, invoiceHref: '/api/orders/ord_d/invoice.html', busy: false, onIssue: noop, onSendSdi: noop })),
    html(createElement(FinancialsCard, { order: ORDER, financials: null })),
    html(createElement(ReturnsCard, { order: ORDER })),
    html(createElement(TagsCard, { order: ORDER })),
  ].join('')

  it('draws every board card as a heading, in the board words', () => {
    for (const h of ['Items', 'Parcels', 'Routing decision', 'Timeline', 'Seller notes', 'Customer', 'Ship to', 'Invoice · Fiscal Italia', 'Financials', 'Returns', 'Tags']) {
      expect(all).toContain(`>${h}</h3>`)
    }
  })

  it('Parcels is read-only and links to Outbound by ?order= (&parcel= for the label to buy), never ?id=', () => {
    const parcels = html(createElement(ParcelsCard, { order: ORDER }))
    expect(text(parcels)).toContain(PARCELS_READ_ONLY)
    expect(parcels).toContain('href="/fulfillment/outbound?order=ord_d&amp;parcel=s2"')
    expect(text(parcels)).toContain('Buy and print in Outbound')
    expect(all).not.toMatch(/outbound\?id=/)
  })

  it('none of the removed parts: Mark delivered, Print packing slip, Buy Shipping rates', () => {
    expect(text(all)).not.toMatch(/Mark delivered|Print packing slip|packing-slip|Get rates|Amazon Buy Shipping card/i)
  })

  it('held controls keep their reason: Add tag (Coming later), Save note held while empty (stays rendered for focus)', () => {
    const tags = html(createElement(TagsCard, { order: ORDER }))
    expect(tags).toContain('aria-disabled="true"')
    expect(tags).toContain(ADD_TAG_HELD)
    expect(text(tags)).toContain('Split parcels')
    const notes = html(createElement(NotesCard, { orderId: 'ord_d', onAnswer: noop }))
    expect(notes).toMatch(/aria-disabled="true"[^>]*>[^<]*Save note|Save note/)
    expect(notes).toContain('aria-disabled="true"')
    const held = html(createElement(CustomerCard, { order: ORDER, onContact: noop, contactHeld: 'Restore the order from Trash first' }))
    expect(held).toContain('Restore the order from Trash first')
  })

  it('Customer: buyer, e-mail as e-mail (never as a name), Contact buyer…', () => {
    const c = text(html(createElement(CustomerCard, { order: { ...ORDER, customerName: 'buyer@example.it' }, onContact: noop, contactHeld: null })))
    expect(c).toContain('Buyer No buyer name')
    expect(c).toContain('Contact buyer…')
  })

  it('Invoice: always an Open link (invoice.html); Issue invoice… only in Italy before issuing; Send to SDI once issued', () => {
    expect(text(all)).toContain('Issue invoice…')
    expect(text(all)).toContain('Open draft invoice')
    const de = text(html(createElement(InvoiceCard, { order: { ...ORDER, marketplace: 'DE' }, invoiceHref: '/x', busy: false, onIssue: noop, onSendSdi: noop })))
    expect(de).toContain('Open pro forma')
    expect(de).toContain('Pro forma')
    expect(de).not.toContain('Issue invoice')
    const issued = html(createElement(InvoiceCard, { order: { ...ORDER, fiscalInvoice: { invoiceNumber: 'FT-1', issuedAt: '2026-12-09T09:00:00Z' } }, invoiceHref: '/x', busy: false, onIssue: noop, onSendSdi: noop }))
    expect(text(issued)).toContain('Open invoice')
    expect(text(issued)).not.toContain('Issue invoice')
    expect(text(issued)).toContain('Send to SDI')
    expect(issued).toContain('target="_blank"')
    expect(text(all)).toContain(ROUTING_EMPTY)
    expect(text(all)).toContain('Edited in Nexus')
  })
})

describe('kept cards (lead ruling: only Mark delivered, Print packing slip and Buy Shipping go)', () => {
  it('review request (#review), feedback, ship-by impact draw; eBay and Shopify cards stay away on an Amazon order', () => {
    const all = [ReviewRequestCard, FeedbackCard, ShipByImpactCard, EbayMessagesCard, ShopifyPromotionsCard]
      .map((C) => html(createElement(C as any, { order: ORDER, now: Date.parse('2026-12-09T09:30:00Z') }))).join('')
    expect(all).toContain('id="review"')
    for (const h of ['Review request', 'Manage feedback']) expect(text(all)).toContain(h)
    expect(text(all)).not.toContain('eBay messages')
    expect(text(all)).not.toContain('Shopify promotions')
    expect(text(all)).not.toMatch(/Mark delivered|Print packing slip|Buy Shipping/)
  })
  it('VAT per line on an Italian order', () => {
    const items = html(createElement(ItemsCard, { order: ORDER, onVat: noop }))
    expect(items).toMatch(/aria-label="Italian VAT rate of [^"]+"/)
  })
})
