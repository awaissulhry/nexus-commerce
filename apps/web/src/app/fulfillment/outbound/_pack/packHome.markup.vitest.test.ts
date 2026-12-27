/**
 * Outbound › Pack home — server markup of the parts the page draws (Node, no DOM; boards O15aPackHome,
 * O15aPackHomePhone): the Order and Label cells, the Pack link, the phone row's lines and the scan notices.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement('a', { href, ...rest }, children as never),
}))


const { LabelIdentity, OrderIdentity, PackLink, PhoneRowMeta, ScanNotice } = await import('./PackHomeParts')
const { nextToPack } = await import('./packHomeModel')
type PackRow = import('./packHomeModel').PackRow

const text = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

const ROW: PackRow = nextToPack({
  warehouses: [{
    warehouseId: 'wh1', code: 'IT-MAIN', name: 'Main', shipmentCount: 1, shipments: [{
      shipmentId: 'ov2_ship_4', status: 'PICKED', orderId: 'ov2_order_4', orderRef: '305-7712004-6620138', orderChannel: 'AMAZON', customerName: 'Lukas Berger',
      marketplace: 'DE', fulfilment: 'FBM', isBusinessOrder: true, isPrime: false, pickBatch: { id: 'b', code: 'B-261208-03' }, createdAt: '2026-12-08T08:00:00.000Z',
      carrierCode: 'AMAZON_BUY_SHIPPING', itemCount: 2, totalUnits: 3,
      items: [
        { shipmentItemId: 'a', productId: 'p', sku: 'AIREON-PNT-GRY-32', productName: 'AIREON Rain Trousers', variant: 'Grey · 32', quantity: 1, location: null },
        { shipmentItemId: 'b', productId: 'p', sku: 'AIREON-VEST-YEL-L', productName: 'AIREON Hi-Vis Vest', variant: 'Yellow · L', quantity: 2, location: null },
      ],
    }],
  }],
  totals: { warehouses: 1, shipments: 1, items: 2, units: 3 },
})[0]

describe('Next to pack cells', () => {
  it('Order: the number opens the order popup Next on the first row, who + tags', () => {
    const out = html(createElement(OrderIdentity, { row: ROW, next: true }))
    expect(out).toContain('href="/fulfillment/outbound/pack?order=ov2_order_4"')
    expect(out).toContain('title="Open the order"')
    expect(out).toContain('nds-tag info')
    expect(text(out)).toBe('305-7712004-6620138 Next Amazon DE · Lukas Berger FBM Business')
    expect(text(html(createElement(OrderIdentity, { row: ROW, next: false })))).not.toContain('Next')
  })

  it('Label: the rule\'s service and price over where it is bought; no price says why, muted', () => {
    const ok = html(createElement(LabelIdentity, { read: { state: 'ok', rate: { id: 'x', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'c', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' } } }))
    expect(text(ok)).toBe('Poste Italiane Crono · €5.92 Amazon Buy Shipping')
    const none = html(createElement(LabelIdentity, { read: { state: 'none', why: 'No carrier offers a rate for this parcel.' } }))
    expect(text(none)).toBe('No price No carrier offers a rate for this parcel.')
    expect(none).toContain('nds-cell-muted')
    expect(none).not.toContain('€')
  })

  it('🔴 an order that a person must look at first says why under its label, and on the phone', () => {
    const why = 'The buyer wants size 43, not 42'
    const asked: PackRow = { ...ROW, askFirst: why }
    const rate = { id: 'x', priceEur: 5.92, carrier: 'Poste Italiane', serviceName: 'Poste Italiane Crono', serviceCode: 'c', source: 'AMAZON_BUY_SHIPPING', matched: 'SERVICE' as const }
    expect(text(html(createElement(LabelIdentity, { read: { state: 'ok', rate }, why })))).toBe(`Poste Italiane Crono · €5.92 ${why}`)
    expect(text(html(createElement(LabelIdentity, { read: undefined, why }))), 'the reason stands there before the price does').toBe(`Reading the rate… ${why}`)
    expect(text(html(createElement(PhoneRowMeta, { row: asked })))).toContain(why)
  })

  it('Pack: a link to the station, named by the order', () => {
    const out = html(createElement(PackLink, { row: ROW }))
    expect(out).toContain('href="/fulfillment/outbound/pack/ov2_ship_4"')
    expect(out).toContain('aria-label="Pack 305-7712004-6620138"')
    expect(text(out)).toBe('Pack')
  })

  it('phone row: channel · first SKU, then the tags', () => {
    expect(text(html(createElement(PhoneRowMeta, { row: ROW })))).toBe('Amazon DE · AIREON-PNT-GRY-32 FBM Business')
  })
})

describe('scan notices', () => {
  const clear = () => undefined
  it('nothing → nothing', () => {
    expect(html(createElement(ScanNotice, { notice: null, onClear: clear }))).toBe('')
  })

  it('a match: success, its words, Open the parcel (primary) to the station', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'hit', via: 'Order', row: ROW, why: 'Order number' }, onClear: clear }))
    expect(out).toContain('nds-banner success')
    expect(text(out)).toContain('Order: 305-7712004-6620138 Order number · Amazon DE · Lukas Berger · 3 units FBM Business')
    expect(out).toContain('href="/fulfillment/outbound/pack/ov2_ship_4"')
    expect(out).toContain('nds-btn primary')
  })

  it('several: a choice, one link per parcel', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'several', rows: [ROW, { ...ROW, id: 'ov2_ship_5' }], words: 'Order X has 2 picked parcels: choose the one in your hands.' }, onClear: clear }))
    expect(out).toContain('aria-label="Matching parcels"')
    expect(out.match(/href="\/fulfillment\/outbound\/pack\/ov2_ship_\d"/g)).toHaveLength(2)
    expect(text(out)).toContain('305-7712004-6620138 · AIREON-PNT-GRY-32 × 1, AIREON-VEST-YEL-L × 2')
  })

  it('already packed: info, why, Open in Shipments', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'packed', why: 'Tracking 1 is 2 (eBay), label printed', href: '/fulfillment/outbound/shipments?order=o9&parcel=s9' }, onClear: clear }))
    expect(out).toContain('nds-banner info')
    expect(text(out)).toBe('Already packed Tracking 1 is 2 (eBay), label printed. Nothing to pack here. Open in Shipments')
    expect(out).toContain('href="/fulfillment/outbound/shipments?order=o9&amp;parcel=s9"')
  })

  it('a tracking match is titled by the tracking no.', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'hit', via: 'Tracking', row: ROW, why: 'Tracking TRK-1', code: 'TRK-1' }, onClear: clear }))
    expect(text(out)).toContain('Tracking: TRK-1 Tracking TRK-1 · Amazon DE')
  })

  it('picked after the list was read: success, Open the parcel to its station', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'opened', title: 'Order: NEW-77', shipmentId: 'n1' }, onClear: clear }))
    expect(out).toContain('nds-banner success')
    expect(text(out)).toContain('Order: NEW-77 Picked after this list was read: it opens on the station.')
    expect(out).toContain('href="/fulfillment/outbound/pack/n1"')
  })

  it('on hold: warning, the reason, the Problem shelf, never a station link', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'held', title: 'Order: ref-p9', reason: 'Address check.' }, onClear: clear }))
    expect(out).toContain('nds-banner warning')
    expect(text(out)).toContain('Order: ref-p9 This parcel is on hold: Address check. It does not open here: release it on the Problem shelf first. Problem shelf')
    expect(out).toContain('href="/fulfillment/outbound?tab=held"')
    expect(out).not.toContain('/fulfillment/outbound/pack/')
  })

  it('no match: danger, the words, Clear', () => {
    const out = html(createElement(ScanNotice, { notice: { kind: 'none', words: 'Nothing picked matches "X".' }, onClear: clear }))
    expect(out).toContain('nds-banner danger')
    expect(out).toContain('role="alert"')
    expect(text(out)).toBe('No match Nothing picked matches &quot;X&quot;. Clear')
  })
})
