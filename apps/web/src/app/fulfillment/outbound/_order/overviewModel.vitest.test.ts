/**
 * Outbound v2 ov2/order-overview — the Overview tab's words (board O07) and its markup: the Amazon "Edit address" reason
 * is visible text (phone and keyboard), not only a hover.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { AMAZON_ADDRESS_REASON, LABEL_EXISTS_REASON } from '../_shipto/shipToModel'
import { itemsCard, lifeSteps, shippingFacts, stockFacts, type OverviewOrder } from './overviewModel'
import { OverviewTab } from './OverviewTab'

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
  it('where it is: a parcel to label', () => {
    const l = lifeSteps(order({ shipments: [packed] }), 'Label to buy')
    expect(l.steps.map((s) => s.key)).toEqual(['ordered', 'created', 'packed', 'label', 'shipped', 'delivered'])
    expect(l.steps[1].detail).toBe('IT-MAIN · 1 parcel')
    expect(l.steps[3]).toMatchObject({ detail: 'Parcel 1 needs a label', at: null })
  })
  it('where it is + shipping: ONE date form (R5), the same in both cards — never "2 days ago", never a comma', () => {
    const now = new Date(2026, 11, 9, 12, 0).getTime()
    const o = order({ purchaseDate: new Date(2026, 11, 7, 21, 14).toISOString(), shipByDate: new Date(2026, 11, 8, 18, 0).toISOString() })
    const l = lifeSteps(o, 'No shipment yet', now)
    expect(l.steps[0]).toMatchObject({ key: 'ordered', when: 'Mon 7 Dec 21:14' })
    expect(l.steps[0]).not.toHaveProperty('at')
    expect(l.steps[4].detail).toBe('Ship by yesterday 18:00')
    const s = shippingFacts(o, now)
    expect(s.ordered).toBe('Mon 7 Dec 21:14')
    expect(s.ordered).toBe(l.steps[0].when)
    expect(s.shipBy).toBe('Yesterday 18:00')
    const delivered = lifeSteps(order({ deliveredAt: new Date(2026, 11, 9, 9, 20).toISOString() }), 'Delivered', now).steps[5]
    expect(delivered).toMatchObject({ when: 'Today 09:20' })
    expect(lifeSteps(order(), 'x', now).steps[5]).toMatchObject({ at: null })
  })
  it('shipping facts: source, deliver by, ships from, buyer note per channel, tags', () => {
    const s = shippingFacts(order({ shipments: [packed] }))
    expect(s.shipBySource).toBe('Set by Amazon')
    expect(s.from).toBe('IT-MAIN')
    expect(s.note).toEqual({ text: 'None', hint: 'Amazon sends no buyer note' })
    expect(s.tags).toEqual([{ tone: 'neutral', word: 'No tags' }])
    const shop = shippingFacts(order({ channel: 'SHOPIFY', buyerNote: { text: 'Leave it with the concierge.' }, tags: [{ id: 't', name: 'VIP' }], repeatBuyer: { otherOrders: 2 }, latestDeliveryDate: null }))
    expect(shop.note.text).toBe('Leave it with the concierge.')
    expect(shop.tags.map((t) => t.word)).toEqual(['VIP', 'Repeat buyer'])
    expect(shop.deliverBy).toBe('Not sent by Shopify')
    expect(shippingFacts(order({ channel: 'EBAY' })).note.text).toBe('No note stored')
  })
})

describe('OverviewTab markup', () => {
  const render = (o: OverviewOrder) => renderToStaticMarkup(createElement(OverviewTab, {
    order: { ...o, shipTo: { name: 'Giulia Ferri', company: null, line1: 'Via Esempio 14', line2: null, city: 'Milano', state: 'MI', postalCode: '20121', countryCode: 'IT', phone: null, edited: false } },
    channel: 'Amazon', state: { word: 'Label to buy', tone: 'warning' }, shipByTag: { tone: 'danger', label: 'Overdue' },
    run: async () => undefined, busy: false,
  }))
  const text = (html: string) => html.replace(/<[^>]*>/g, ' ')
  /** The opening tag of the button whose text is "Edit address" (fails loudly when there is none). */
  const editButton = (html: string) => {
    const tag = [...html.matchAll(/<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>/g)].map((m) => m[0]).find((b) => text(b).trim() === 'Edit address')
    if (!tag) throw new Error('no Edit address button')
    return tag.slice(0, tag.indexOf('>') + 1)
  }
  it('Where it is shows the absolute time beside the step (no relative "ago"); Buyer, not Customer', () => {
    const t = text(render(order()))
    expect(t).not.toMatch(/\bago\b/)
    expect(t).toMatch(/Ordered\s+(?:Today|Yesterday|\w{3} \d{1,2} Dec) \d{2}:\d{2}/)
    expect(t).toContain('Buyer and ship-to')
    expect(t).not.toContain('Customer')
  })
  it('the Stock / Orders / Returns links are the board\'s flush link buttons (not inline-in-text)', () => {
    const html = render(order())
    for (const word of ['See the holds in Stock', 'Opens Orders in Nexus', 'Opens Returns in Nexus']) {
      const a = [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]).find((x) => text(x).includes(word))
      expect(a, word).toBeTruthy()
      expect(a).toMatch(/class="nds-btn link xs [^"]*kvLink/)
      expect(a).not.toMatch(/\binline\b/)
    }
  })
  it('Amazon: Edit address held, its reason shown as text', () => {
    const html = render(order())
    expect(editButton(html)).toMatch(/aria-disabled="true"/)
    expect(text(html)).toContain(AMAZON_ADDRESS_REASON)
    expect(text(html)).toContain('Phone not sent by Amazon')
  })
  it('eBay before a label: Edit address runs; after a label it says why not', () => {
    const ebay = render(order({ channel: 'EBAY' }))
    expect(text(ebay)).not.toContain(AMAZON_ADDRESS_REASON)
    expect(editButton(ebay)).not.toMatch(/aria-disabled/)
    const labelled = render(order({ channel: 'EBAY', shipments: [{ id: 's', status: 'LABEL_PRINTED', carrierCode: 'SENDCLOUD', trackingNumber: 'x', costCents: 1, currencyCode: 'EUR', labelUrl: 'u' }] }))
    expect(text(labelled)).toContain(LABEL_EXISTS_REASON)
  })
})
