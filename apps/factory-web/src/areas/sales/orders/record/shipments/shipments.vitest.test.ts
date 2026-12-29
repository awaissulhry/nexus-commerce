import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { render } from '../../../../../lib/record-thread/parts/testing'
import { RecordPicture } from '../../../../../lib/record-picture/view/RecordPicture'
import { describe, expect, it } from 'vitest'
import { carrierOf, httpsOrNull, mayTypeTrackingHere, shownShipments, trackingOf, type ShipmentRow } from './model'
// F-OP-121: where Create shipment… leads.
import { createShipmentDoor, createShipmentHeld } from './model'
import { canOf, order } from '../../_demo/fixtures'
// F-OP-122: shared shipments.
import { alsoCarries, joinableRows } from './model'
import { typedLinkOf } from './model' // F-OP-135
import { trackingBody, trackingProblem } from '../../../../warehouse/shipments/booking/model'
import type { JoinableShipments } from '../../../../warehouse/shipments/api'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../../lib/i18n/messages'

/**
 * F-OP-119 (order page plan N5) — the Shipments tab's rows, pure: who carries each shipment, its tracking, the tracking door (F-OS-304:
 * drawn or not, never held), the cancelled rows behind "Show N cancelled". Every number is made up.
 */

const row = (over: Partial<ShipmentRow> = {}): ShipmentRow => ({
  id: 'sh-1',
  number: 'SH-2026-0041',
  status: 'SHIPPED',
  shippedAt: '2026-11-12T10:00:00.000Z',
  deliveredAt: null,
  version: 3,
  transportBy: 'CARRIER',
  carrier: { code: 'brt', name: 'BRT' },
  tracking: null,
  expectedDeliveryAt: null,
  ddt: { number: '144/2026', date: '2026-11-12' },
  mayTypeTracking: { allowed: true, code: null, why: null },
  withheld: [],
  ...over,
})

describe('who carries it', () => {
  it('our van, the customer collecting, a carrier booked by hand (its typed number), the aggregator’s carrier', () => {
    expect(carrierOf(row({ transportBy: 'SENDER', carrier: null }))).toEqual({ key: 'ship.carrier.ownVan' })
    expect(carrierOf(row({ transportBy: 'RECIPIENT', carrier: null }))).toEqual({ key: 'ship.carrier.collects' })
    expect(carrierOf(row({ tracking: { number: '123', source: 'TYPED', parcels: [], live: false } }))).toEqual({ key: 'ship.carrier.manual', params: { carrier: 'BRT' } })
    expect(carrierOf(row({ carrier: { code: 'seed-express', name: 'Seed Express' }, tracking: { number: null, source: 'PARCELS', parcels: [{ number: 'P1', url: null }], live: true } }))).toEqual({ key: 'ship.carrier.named', params: { name: 'Seed Express' } })
    expect(carrierOf(row({ carrier: { code: 'gls', name: null } }))).toEqual({ key: 'ship.carrier.named', params: { name: 'gls' } })
  })

  it('withheld from a reader without shipping.view: no carrier said, no tracking shown', () => {
    const blind = row({ carrier: null, tracking: null, withheld: ['shipments.detail'], mayTypeTracking: { allowed: false, code: 'NO_RIGHT', why: 'x' } })
    expect(carrierOf(blind)).toBeNull()
    expect(trackingOf(blind)).toBeNull()
    expect(mayTypeTrackingHere(blind)).toBe(false)
    // How it travels is not withheld: our van still says so.
    expect(carrierOf(row({ transportBy: 'SENDER', carrier: null, withheld: ['shipments.detail'] }))).toEqual({ key: 'ship.carrier.ownVan' })
  })
})

describe('its tracking', () => {
  it('a typed number is never live; a label’s parcels keep their https carrier pages only', () => {
    expect(trackingOf(row({ tracking: { number: 'T-123', source: 'TYPED', parcels: [], live: false } }))).toEqual({ typed: 'T-123', live: false, parcels: [] })
    expect(trackingOf(row({ tracking: { number: null, source: 'PARCELS', parcels: [{ number: 'A1', url: 'https://carrier.example.com/A1' }, { number: 'A2', url: 'http://carrier.example.com/A2' }], live: true } }))).toEqual({
      typed: null,
      live: true,
      parcels: [
        { number: 'A1', url: 'https://carrier.example.com/A1' },
        { number: 'A2', url: null },
      ],
    })
    expect(httpsOrNull(' https://x.example.com/1 ')).toBe('https://x.example.com/1')
    expect(httpsOrNull('javascript:alert(1)')).toBeNull()
  })
})

// F-OS-304 (P0-B3, D2): the tracking door is drawn or not — never held with words (the held words went with F-OP-119's card).
describe('Tracking numbers…: drawn only where the read lets this reader type here', () => {
  it('open when the read allows it; a carrier label, not a carrier, cancelled, carrier-tracked, no right or an older answer: not drawn', () => {
    expect(mayTypeTrackingHere(row())).toBe(true)
    for (const code of ['LABELLED', 'NOT_A_CARRIER', 'CANCELLED', 'CARRIER_TRACKED', 'NO_RIGHT', 'SOMETHING_NEW'] as const) expect(mayTypeTrackingHere(row({ mayTypeTracking: { allowed: false, code, why: 'x' } })), code).toBe(false)
    expect(mayTypeTrackingHere(row({ mayTypeTracking: undefined }))).toBe(false)
  })
})

describe('cancelled shipments behind "Show N cancelled"', () => {
  it('hides them until asked, counts them, keeps the read’s order', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b', status: 'CANCELLED' }), row({ id: 'c', status: 'DRAFT' }), row({ id: 'd', status: 'CANCELLED' })]
    const hidden = shownShipments(rows, false)
    expect(hidden.rows.map((entry) => entry.id)).toEqual(['a', 'c'])
    expect(hidden.cancelled).toBe(2)
    expect(shownShipments(rows, true).rows.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(shownShipments([row()], false).cancelled).toBe(0)
  })
})

// ── F-OP-121 (order page plan N6): where Create shipment… leads ──────────────────────────────────────────────────────────────────
describe('F-OP-121: Create shipment… opens in place on the order page', () => {
  const ready = order('READY', { progress: { ...order('READY').progress, released: 6, shipped: 2 } })
  it('in place with the container, else Warehouse’s New shipment with this order chosen', () => {
    expect(createShipmentDoor(ready, canOf('owner'), '/f', true)).toEqual({ kind: 'inPlace' })
    expect(createShipmentDoor(ready, canOf('owner'), '/f', false)).toEqual({ kind: 'warehouse', href: `/f/warehouse/shipments?new=1&order=${encodeURIComponent(ready.id)}` })
  })
  it('nothing without released garments left to ship, on a final order, or without shipping.manage', () => {
    expect(createShipmentDoor({ ...ready, progress: { ...ready.progress, shipped: 6 } }, canOf('owner'), '/f', true)).toBeNull()
    expect(createShipmentDoor({ ...ready, status: 'CANCELLED' }, canOf('owner'), '/f', true)).toBeNull()
    expect(createShipmentDoor(ready, canOf('sales'), '/f', true)).toBeNull()
  })
  it('owr-s2-ov3 (BLOCKS A18): the delivery address still to follow — no door, held with its words (after the right, a final order, nothing ready)', () => {
    const follows = { ...ready, shipTo: null }
    expect(createShipmentDoor(follows, canOf('owner'), '/f', true)).toBeNull()
    expect(createShipmentHeld(follows, canOf('owner'))).toEqual({ key: 'ship.create.held.shipToFollows' })
    expect(createShipmentHeld(follows, canOf('sales'))).toEqual({ key: 'ship.create.held.noRight' })
    expect(createShipmentHeld(ready, canOf('owner'))).toBeNull()
  })
})
// ── end F-OP-121 ──

// ── F-OP-122 (order page plan N6): shared shipments on the order ─────────────────────────────────────────────────────────────────
describe('F-OP-122: a shared shipment names its other orders; the customer’s DRAFTs offer to take this order’s garments', () => {
  it('"Also carries SO-…": every other order of the shipment, never this one; none on a shipment of this order alone', () => {
    const shared = row({ orders: [{ id: 'so-1', number: 'SO-2026-0150', customerRef: 'PO 4471' }, { id: 'so-2', number: 'SO-2026-0151', customerRef: null }] })
    expect(alsoCarries(shared, 'so-1')).toEqual([{ id: 'so-2', number: 'SO-2026-0151' }])
    expect(alsoCarries(shared, 'so-2')).toEqual([{ id: 'so-1', number: 'SO-2026-0150' }])
    expect(alsoCarries(row({ orders: [{ id: 'so-1', number: 'SO-2026-0150', customerRef: null }] }), 'so-1')).toEqual([])
    expect(alsoCarries(row(), 'so-1')).toEqual([])
  })

  it('offers the DRAFTs the order may join (B-OP-047: N6 on); one held for any reason — another currency, site or address — not at all', () => {
    const draft = (shipmentId: string, joinable: { allowed: boolean; code: 'CURRENCY' | 'SITE' | 'SHIP_TO' | 'SHIPMENT_STATE' | null; why: string | null }, status = 'DRAFT') => ({ shipmentId, number: `SH-${shipmentId}`, status, siteId: 'site-1', joinable }) as JoinableShipments['shipments'][number]
    expect(
      joinableRows([
        draft('1', { allowed: false, code: 'CURRENCY', why: 'x' }), // owr-s3-12: CUSTOMER_HOLD is gone (a hold never stops a join)
        draft('2', { allowed: true, code: null, why: null }),
        draft('3', { allowed: false, code: 'SITE', why: 'x' }),
        draft('4', { allowed: false, code: 'SHIP_TO', why: 'x' }),
        draft('5', { allowed: true, code: null, why: null }, 'PACKED'),
      ]),
    ).toEqual([{ shipmentId: '2', number: 'SH-2', siteId: 'site-1', held: null }])
  })

  it('the words exist in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      for (const key of ['ship.join.title', 'ship.join.add']) expect(t(key), `${locale} ${key}`).not.toBe(key)
      expect(t('ship.alsoCarries', { number: 'SO-2026-0151' }), locale).toContain('SO-2026-0151')
      expect(t('ship.joined', { count: 3, number: 'SH-0091' }), locale).toContain('SH-0091')
    }
  })
})
// ── end F-OP-122 ──

// ── F-OP-135 (B-OP-034): the link typed beside a hand-booked carrier's number — the row's Track › ──────────────────────────────────────
describe('F-OP-135: the typed link is the row’s Track › (https only)', () => {
  const typed = (url: string | null | undefined, number: string | null = 'T-123') => row({ tracking: { number, source: 'TYPED', parcels: [], live: false, url } })
  it('an https link typed beside the number; anything else, or no number, none', () => {
    expect(typedLinkOf(typed('https://track.example.com/T-123'))).toBe('https://track.example.com/T-123')
    expect(typedLinkOf(typed('http://track.example.com/T-123'))).toBeNull()
    expect(typedLinkOf(typed('javascript:alert(1)'))).toBeNull()
    expect(typedLinkOf(typed(null))).toBeNull()
    expect(typedLinkOf(typed(undefined))).toBeNull()
    expect(typedLinkOf(typed('https://track.example.com/T-123', null))).toBeNull()
    // A label's parcels keep their own pages; the row has no typed link then.
    expect(typedLinkOf(row({ tracking: { number: null, source: 'PARCELS', parcels: [{ number: 'A1', url: 'https://carrier.example.com/A1' }], live: true, url: null } }))).toBeNull()
  })
  it('the tracking dialog’s "Link (optional, https)": only with its number, the API’s own rule; blank clears it', () => {
    const dialog = (text: string, link?: string) => ({ kind: 'tracking' as const, text, ...(link === undefined ? {} : { link }) })
    expect(trackingProblem(dialog('T-1', 'https://track.example.com/T-1'))).toBeNull()
    expect(trackingProblem(dialog('T-1'))).toBeNull()
    expect(trackingProblem(dialog('', 'https://track.example.com/T-1'))?.key).toBe('transport.form.linkNeedsNumber')
    // op-fx4 (B-OP-034): the number emptied while the shipment has one is Clear it — the link left in the box goes with it, never held.
    expect(trackingProblem(dialog('', 'https://track.example.com/T-1'), 'T-1')).toBeNull()
    expect(trackingProblem(dialog('', 'http://not-https.example.com/T-1'), 'T-1')).toBeNull()
    expect(trackingProblem(dialog('', 'https://track.example.com/T-1'), null)?.key).toBe('transport.form.linkNeedsNumber')
    expect(trackingProblem(dialog('T-2', 'http://track.example.com/T-2'), 'T-1')?.key).toBe('transport.form.trackingLink')
    for (const bad of ['http://track.example.com/T-1', 'https://someone:secret@track.example.com/T-1', 'javascript:alert(1)', `https://track.example.com/${'x'.repeat(500)}`]) expect(trackingProblem(dialog('T-1', bad))?.key, bad).toBe('transport.form.trackingLink')
    expect(trackingBody(dialog(' T-1 ', ' https://track.example.com/T-1 '), 4)).toEqual({ version: 4, trackingNumber: 'T-1', trackingUrl: 'https://track.example.com/T-1' })
    expect(trackingBody(dialog('T-1', ''), 4)).toEqual({ version: 4, trackingNumber: 'T-1', trackingUrl: null })
    // The number cleared clears its link too.
    expect(trackingBody(dialog('', 'https://track.example.com/T-1'), 4)).toEqual({ version: 4, trackingNumber: null, trackingUrl: null })
  })
  it('the words exist in both languages', () => {
    for (const locale of LOCALES) {
      const depth = messagesFor(locale, ['warehouse-shipments-depth'])['warehouse-shipments-depth']!
      for (const key of ['transport.trackingLink', 'transport.trackingLinkHint', 'transport.form.linkNeedsNumber']) expect(createTranslator(locale, depth)(key), `${locale} ${key}`).not.toBe(key)
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      expect(t('ship.track'), locale).not.toBe('ship.track')
      expect(t('ship.trackLink', { number: 'SH-0091' }), locale).toContain('SH-0091')
    }
  })
})
// ── end F-OP-135 ──

// ---- F-OP-308 (order page walk #14, #16): the Shipments card head — its doors together at the end, Create shipment… held with words -----
describe('F-OP-308 → F-OS-101: Create shipment… — the rule held with words (Overview), hidden without the right on the Shipments tab (D2)', () => {
  const ready = order('READY', { progress: { ...order('READY').progress, released: 6, shipped: 2 } })

  it('why it is held: no shipping right first, then a final order, then nothing released waiting; null exactly where the door opens', async () => {
    const { createShipmentHeld } = await import('./model')
    expect(createShipmentHeld(ready, canOf('owner'))).toBeNull()
    expect(createShipmentHeld(ready, canOf('sales'))).toEqual({ key: 'ship.create.held.noRight' })
    expect(createShipmentHeld(ready, canOf('manager'))).toEqual({ key: 'ship.create.held.noRight' })
    expect(createShipmentHeld({ ...ready, status: 'CANCELLED' }, canOf('owner'))).toEqual({ key: 'held.final' })
    expect(createShipmentHeld({ ...ready, status: 'CLOSED' }, canOf('owner'))).toEqual({ key: 'held.final' })
    expect(createShipmentHeld({ ...ready, progress: { ...ready.progress, shipped: 6 } }, canOf('owner'))).toEqual({ key: 'ship.create.held.nothing' })
    expect(createShipmentHeld(order('CONFIRMED'), canOf('owner'))).toEqual({ key: 'ship.create.held.nothing' })
    for (const role of ['owner', 'sales', 'manager'] as const)
      for (const state of [ready, { ...ready, status: 'CANCELLED' as const }, { ...ready, progress: { ...ready.progress, shipped: 6 } }])
        expect(createShipmentHeld(state, canOf(role)) === null, `${role} ${state.status}`).toBe(createShipmentDoor(state, canOf(role), '/f', true) !== null)
  })

  // F-OS-101 (order SHIPMENTS tab; plan D2 — reverses F-OP-308 on this tab): a door the reader may not use is HIDDEN; held with words
  // only by the order's state. createShipmentHeld (above) stays the Overview's Linked records rule.
  it('drawn on the tab: Sales sees no Create shipment… at all; the Owner on a shipped order neither (owr-a-f15, W8: nothing ready → no button, P ship.js:153); both languages', async () => {
    const { renderView } = await import('../../../../../lib/record-thread/parts/testing')
    const { designScreen } = await import('../fixtures')
    const view = designScreen.view as import('react').ComponentType<{ model: unknown }>
    // owb-ss-lm1c: Create shipment… stands in the tab's answer line (the prototype's), just above the sections.
    const section = (html: string) => html.slice(html.indexOf('class="fw-os-ans'))
    const sales = designScreen.cases.find((entry) => entry.id === 'shipments')!.model
    const owner = designScreen.cases.find((entry) => entry.id === 'f-op-129-ship-tracking')!.model
    for (const locale of LOCALES) {
      const hidden = section(renderView(view, sales, locale))
      expect(hidden, locale).not.toContain(locale === 'en' ? 'Create shipment…' : 'Crea spedizione…')
      expect(hidden, locale).not.toContain('aria-description="Making a shipment needs')
      const shipped = section(renderView(view, owner, locale))
      expect(shipped, locale).not.toContain(locale === 'en' ? 'Create shipment' : 'Crea spedizione')
      expect(shipped, locale).not.toContain(locale === 'en' ? 'Everything is shipped.' : 'Tutto spedito.')
    }
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['orders']).orders!)
      for (const key of ['ship.create.held.noRight', 'ship.create.held.nothing', 'held.final']) expect(t(key), `${locale} ${key}`).not.toBe(key)
    }
  })
})
// ---- end F-OP-308

describe('owb-ss-lm4g a held picture is drawn (RecordPicture leaves its "reading" face when held + picture are given)', () => {
  it('this place gives the picture row beside the held address; held + picture draws the image, held alone stays "reading"', () => {
    expect(readFileSync(new URL('./view/WhereSection.tsx', import.meta.url), 'utf8')).toMatch(/picture=\{[^}]*\? \{ styleId: '', styleCode: '', styleName: [a-zA-Z.]+, fileId: null, small: true \} : null\} held=\{/)
    const held = { url: '/api/local-files?token=made-up', expiresAt: '2099-01-01T00:00:00.000Z' }
    const drawn = render(createElement(RecordPicture, { source: 'order', recordId: 'order-1:line-1', number: 'Line 1 · Jacket', size: 'cell', picture: { styleId: '', styleCode: '', styleName: 'Line 1 · Jacket', fileId: null, small: true }, held, read: null }))
    expect(drawn).toContain('src="/api/local-files?token=made-up"')
    expect(drawn).not.toContain('aria-busy')
    const reading = render(createElement(RecordPicture, { source: 'order', recordId: 'order-1:line-2', number: 'Line 2 · Jacket', size: 'cell', held, read: null }))
    expect(reading).not.toContain('<img')
  })
})
