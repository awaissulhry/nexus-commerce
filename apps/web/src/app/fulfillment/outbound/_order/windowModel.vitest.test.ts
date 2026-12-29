/**
 * Visual pass §9 (ov2v/w3-order-window) — the order window's hero, tab flags, due line, steps, time bar, stock and money,
 * one test per board O10 state (O10States frames 1–6; 7 and 8 are the frame's own states, in the markup tests).
 */
import { describe, expect, it } from 'vitest'
import type { OrderBlocker } from '@nexus/shared/outbound-order-window'
import { headerOf, heroOf, missingUploads, parcelBlock, tabFlags, uploadRows, type WindowOrder } from './windowModel'

const NOW = new Date(2026, 11, 10, 15, 0).getTime()
const H = 3_600_000
const iso = (ms: number) => new Date(ms).toISOString()
const ctx = { now: NOW, channel: 'eBay' }

const parcel = (o: Partial<WindowOrder['shipments'][number]> = {}): WindowOrder['shipments'][number] => ({
  id: 's1', status: 'PACKED', carrierCode: 'SENDCLOUD', trackingNumber: null, costCents: null, currencyCode: 'EUR', serviceName: 'GLS Business', ...o,
})
const order = (o: Partial<WindowOrder> = {}): WindowOrder => ({
  id: 'o1', channel: 'EBAY', marketplace: 'IT', channelOrderId: '13-11902-44871', status: 'PENDING', customerName: 'Giulia Ferri',
  shipByDate: iso(NOW - 21 * H), deliveredAt: null, cancelledAt: null, isPrime: false, totalPrice: 64.9, currencyCode: 'EUR',
  items: [{ id: 'i1', sku: 'MOSS-BOOT-BRN-43', quantity: 2, price: 29.95 }], shipments: [], purchaseDate: iso(NOW - 60 * H),
  stockState: 'READY', shortLines: [], blockers: [], nextAction: null, uploads: [], ...o,
})
const blocker = (b: Partial<OrderBlocker> & Pick<OrderBlocker, 'kind'>): OrderBlocker => ({ words: '', tab: 'overview', shipmentId: null, since: null, ...b } as OrderBlocker)

describe('heroOf — the O10 states', () => {
  it('1 · ready, overdue: "Late 21 h · Ready to ship", Create shipment, danger', () => {
    const h = heroOf(order({ nextAction: { kind: 'create', label: 'Create shipment', shipmentIds: [], productId: null } as never }), ctx)
    expect(h).toMatchObject({ tone: 'danger', icon: 'alert', title: 'Late 21 h · Ready to ship', label: 'Create shipment', action: { kind: 'create' } })
    expect(h.desc).toContain('Stock covers the line.')
  })

  it('2 · short, nothing in stock: only "Create anyway…" (the server refuses Ship what we have)', () => {
    const h = heroOf(order({
      stockState: 'SHORT', shortLines: [{ sku: 'MOSS-BOOT-BRN-43', productId: 'p1', need: 2, have: 0, reason: 'SHORT' }],
      blockers: [blocker({ kind: 'stock', words: '2 short' })], nextAction: { kind: 'create_anyway', label: 'Create anyway…', shipmentIds: [], productId: null } as never,
    }), ctx)
    expect(h.title).toBe("Can't ship: 2 of 2 MOSS-BOOT-BRN-43 short")
    expect(h).toMatchObject({ tone: 'danger', label: 'Create anyway…', action: { kind: 'create_anyway' } })
    expect(h.desc).toContain('Nothing of this order is in stock yet')
  })

  it('2b · part in stock and the server offers it: "Ship what we have"', () => {
    const h = heroOf(order({
      items: [{ id: 'i1', sku: 'A', quantity: 1, price: 10 }, { id: 'i2', sku: 'B', quantity: 1, price: 10 }],
      stockState: 'SHORT', shortLines: [{ sku: 'B', productId: 'p2', need: 1, have: 0, reason: 'SHORT' }],
      blockers: [blocker({ kind: 'stock' })], nextAction: { kind: 'ship_what_we_have', label: 'Ship what we have', shipmentIds: [], productId: null } as never,
    }), ctx)
    expect(h).toMatchObject({ label: 'Ship what we have', action: { kind: 'ship_what_we_have' } })
  })

  it('3 · held by a rule: the reason, pause icon, warning, Release; Parcels flag "On hold"', () => {
    const o = order({
      shipments: [parcel({ status: 'ON_HOLD', heldReason: 'Address check' })],
      hold: { shipmentId: 's1', reason: 'Rule: buyer asked to wait', heldAt: iso(NOW - 3 * H) },
      blockers: [blocker({ kind: 'hold', shipmentId: 's1', tab: 'parcels' })], nextAction: { kind: 'release', label: 'Release', shipmentIds: ['s1'], productId: null } as never,
    })
    expect(heroOf(o, ctx)).toMatchObject({ tone: 'warning', icon: 'pause', title: 'On hold: Rule: buyer asked to wait', label: 'Release', action: { kind: 'release' } })
    expect(tabFlags(o).parcels).toEqual({ tone: 'warning', word: 'On hold' })
    expect(parcelBlock(o, 's1', null, NOW, 'eBay')).toMatchObject({ tag: 'On hold', words: 'Rule: buyer asked to wait. Release the order to buy a label.' })
  })

  it('4 · two parcels, one labelled: "Parcel 2 needs a label", Buy label for parcel 2, info when not late', () => {
    const o = order({
      shipByDate: iso(NOW + 30 * H),
      shipments: [parcel({ id: 's1', status: 'LABEL_PRINTED', trackingNumber: 'T1', labelPrintedAt: iso(NOW - 2 * H) }), parcel({ id: 's2', status: 'PACKED' })],
    })
    const h = heroOf(o, ctx)
    expect(h).toMatchObject({ tone: 'info', icon: 'go', title: 'Parcel 2 needs a label · due tomorrow', action: { kind: 'buy', shipmentId: 's2', n: 2, of: 2 } })
    expect(h.desc).toMatch(/^Parcel 1 has its label \(printed today 13:00\)\. Parcel 2: Sendcloud · GLS Business/)
    expect(parcelBlock(o, 's2', h, NOW, 'eBay')).toMatchObject({ tag: 'Next step' })
    expect(parcelBlock(o, 's1', h, NOW, 'eBay')).toBeNull()
  })

  it('a manual parcel: its card names the field under the line, not the button at the top (on a phone that is far away)', () => {
    const o = order({ shipments: [parcel({ id: 's1', status: 'PACKED', carrierCode: 'MANUAL', trackingNumber: null })] })
    const h = heroOf(o, ctx)
    expect(h).toMatchObject({ action: { kind: 'tracking', shipmentId: 's1' }, label: 'Enter tracking' })
    expect(parcelBlock(o, 's1', h, NOW, 'eBay')).toEqual({ tone: 'info', tag: 'Next step', words: 'Type the tracking number below and save it.' })
  })

  it('5 · shipped, no scan, tracking never reached eBay: "Send tracking to eBay" first; Activity flag', () => {
    const o = order({
      shipments: [parcel({ status: 'SHIPPED', trackingNumber: 'GLS123', shippedAt: iso(NOW - 8 * 24 * H) })],
      uploads: [{ shipmentId: 's1', channel: 'EBAY', marketplace: 'IT', state: 'MISSING', attempts: 0, maxAttempts: 5, lastError: null, waitingSince: null, waitedMs: null, sentAt: null } as never],
      blockers: [blocker({ kind: 'no_scan', shipmentId: 's1', tab: 'parcels', since: iso(NOW - 8 * 24 * H) })],
      nextAction: { kind: 'check_carrier', label: 'Check with carrier', shipmentIds: ['s1'], productId: null } as never,
    })
    expect(missingUploads(o).map((u) => u.shipmentId)).toEqual(['s1'])
    expect(heroOf(o, ctx)).toMatchObject({ tone: 'danger', title: 'No carrier scan for 8 d · tracking never reached eBay', label: 'Send tracking to eBay', action: { kind: 'send_missing', shipmentIds: ['s1'] } })
    expect(tabFlags(o).activity).toEqual({ tone: 'danger', word: 'Tracking not sent' })
    expect(uploadRows(o, NOW, 'eBay')[0]).toMatchObject({ word: 'Never sent', tone: 'danger' })
  })

  it('5b · no scan, tracking sent: warning, a link to the carrier\'s page', () => {
    const o = order({
      shipments: [parcel({ status: 'IN_TRANSIT', trackingNumber: 'GLS123', trackingCarrier: 'GLS', trackingUrl: 'https://gls.example/t/GLS123', shippedAt: iso(NOW - 72 * H) })],
      uploads: [{ shipmentId: 's1', state: 'SUCCESS', attempts: 1, maxAttempts: 5, sentAt: iso(NOW - 70 * H) } as never],
      blockers: [blocker({ kind: 'no_scan', shipmentId: 's1', since: iso(NOW - 72 * H) })],
    })
    expect(heroOf(o, ctx)).toMatchObject({ tone: 'warning', title: 'No carrier scan for 3 d', label: 'Open GLS tracking', action: { kind: 'link', external: true } })
  })

  it('6 · outside the EU, HS code missing: "Add HS code" opens the product; Customs flag', () => {
    const o = order({
      shipTo: { countryCode: 'GB' },
      shipments: [parcel({ carrierCode: 'MANUAL' })],
      blockers: [blocker({ kind: 'customs', words: 'MOSS-BOOT-BRN-43 has no HS code', tab: 'customs' })],
      nextAction: { kind: 'open_product', label: 'Add HS code', shipmentIds: [], productId: 'p1' } as never,
    })
    const h = heroOf(o, ctx)
    expect(h).toMatchObject({ tone: 'danger', title: 'Customs: MOSS-BOOT-BRN-43 has no HS code', label: 'Add HS code', action: { kind: 'link', href: '/products/p1', external: false } })
    expect(h.desc).toContain('GB is outside the EU')
    expect(tabFlags(o).customs).toEqual({ tone: 'danger', word: '1 HS code missing' })
  })

  it('snoozed with no parcel: Wake', () => {
    const o = order({ snooze: { until: iso(NOW + 5 * H), byName: 'Awa' }, blockers: [blocker({ kind: 'snoozed' })] })
    expect(heroOf(o, ctx)).toMatchObject({ icon: 'pause', label: 'Wake', action: { kind: 'wake' } })
  })

  it('no flag on a tab without a blocker', () => {
    expect(tabFlags(order())).toEqual({})
    expect(tabFlags(null)).toEqual({})
  })
})

describe('header, steps, time bar, stock, money', () => {
  it('the header says buyer · channel · total once (no units) and the tags', () => {
    expect(headerOf(order({ isPrime: true, tags: [{ id: 't', name: 'VIP' }] }))).toEqual({
      subtitle: 'Giulia Ferri · eBay · €64.90',
      tags: [{ tone: 'info', word: 'Prime' }, { tone: 'neutral', word: 'VIP' }],
    })
    expect(headerOf(order({ channel: 'AMAZON', marketplace: 'IT', fulfilment: 'FBM' })).tags[0]).toEqual({ tone: 'neutral', word: 'FBM' })
  })
})
