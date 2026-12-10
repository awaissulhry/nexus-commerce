/**
 * Outbound v2 ov2/order-parcels — the Parcels tab's rules (board O08): order of the cards, the chosen rate, the card's
 * words for each state, the confirms, and the "not sure" answers that never say "failed".
 */
import { describe, expect, it } from 'vitest'
import {
  chosenRateIndex, parcelEvents, parcelList, parcelView, rateCards, serviceBody, sizeWords, splitWords, uploadWords, voidWords, weightWords,
  SPLIT_NO_LINES, SPLIT_ONE_UNIT, type ParcelShipment, type Rate,
} from './parcelsModel'
import { unknownOutcome } from './refusals'
import { buyAnswer } from './ParcelsTab'

const RATES: Rate[] = [
  { source: 'AMAZON_BUY_SHIPPING', carrier: 'BRT', serviceName: 'BRT Express', serviceCode: 'bs-1', priceEur: 5.9 },
  { source: 'SENDCLOUD', carrier: 'GLS', serviceName: 'GLS Business Parcel 0-2 kg', serviceCode: '101', priceEur: 6.2 },
  { source: 'SENDCLOUD', carrier: 'Poste Italiane', serviceName: 'Poste Delivery Business Standard', serviceCode: '102', priceEur: 7.1 },
]

const parcel = (over: Partial<ParcelShipment>): ParcelShipment => ({
  id: 'a1', status: 'PACKED', carrierCode: 'SENDCLOUD', trackingNumber: null, costCents: null, currencyCode: 'EUR',
  items: [{ id: 'si1', sku: 'GALE-JKT-BLK-L', quantity: 1 }], warehouse: { code: 'IT-MAIN', name: 'Main' }, ...over,
})

const order = (shipments: ParcelShipment[]) => ({
  id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-1', status: 'PROCESSING', customerName: 'Giulia Ferri',
  shipByDate: null, deliveredAt: null, cancelledAt: null, isPrime: true, totalPrice: 98.9, currencyCode: 'EUR',
  items: [
    { id: 'i1', sku: 'GALE-JKT-BLK-L', quantity: 1, title: 'GALE Touring Jacket', variant: 'Black · L', thumbnailUrl: null },
    { id: 'i2', sku: 'XAVIA-GLV-RED-S', quantity: 2, title: 'XAVIA Summer Gloves', variant: 'Red · S', thumbnailUrl: 'x.jpg' },
  ],
  shipments,
})

describe('parcelList', () => {
  it('numbers parcels as created, puts the ones that need a label or tracking first, drops cancelled ones', () => {
    const o = order([parcel({ id: 'a', status: 'LABEL_PRINTED' }), parcel({ id: 'x', status: 'CANCELLED' }), parcel({ id: 'b', status: 'PACKED' })])
    expect(parcelList(o).map((x) => `${x.p.id}${x.n}`)).toEqual(['b2', 'a1'])
  })
})

describe('chosenRateIndex', () => {
  it('finds the parcel\'s own service by source + code, then by name; else the cheapest', () => {
    expect(chosenRateIndex({ carrierCode: 'SENDCLOUD', serviceCode: '101', serviceName: null }, RATES)).toEqual({ index: 1, named: true })
    expect(chosenRateIndex({ carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: 'Poste Delivery Business Standard' }, RATES)).toEqual({ index: 2, named: true })
    // Same code on another source is not the parcel's service.
    expect(chosenRateIndex({ carrierCode: 'AMAZON_BUY_SHIPPING', serviceCode: '101', serviceName: null }, RATES)).toEqual({ index: 0, named: false })
  })
  it('the service body sets the carrier to the rate\'s source', () => {
    expect(serviceBody(RATES[1])).toEqual({ carrierCode: 'SENDCLOUD', serviceCode: '101', serviceName: 'GLS Business Parcel 0-2 kg' })
  })
})

describe('parcelView', () => {
  it('a parcel to label: rate words, price, Compare rates, split held for one unit', () => {
    const p = parcel({ serviceCode: '101' })
    const o = order([p])
    const v = parcelView(o, { p, n: 1 }, { channel: 'Amazon', total: 1, rates: { state: 'read', rates: RATES } })
    expect(v.title).toBe('Parcel 1')
    expect(v.status).toEqual({ tone: 'info', word: 'Packed' })
    expect(v.carrier).toBe('Sendcloud · GLS Business Parcel 0-2 kg')
    expect(v.carrierHint).toBe('The service set on the parcel')
    expect(v.cost).toBe('€6.20')
    expect(v.costHint).toBe('Price of the chosen rate; paid when you buy')
    expect(v.buyPrice).toBe(6.2)
    expect(v.canRate).toBe(true)
    expect(v.splitHeld).toBe(SPLIT_ONE_UNIT)
    expect(v.upload).toEqual({ tone: 'neutral', word: 'Not sent yet', hint: 'Sent to Amazon when the parcel is marked shipped' })
  })
  it('before the label an estimated cost is not shown as a label price', () => {
    const p = parcel({ costCents: 620 })
    const v = parcelView(order([p]), { p, n: 1 }, { channel: 'Amazon', total: 1, rates: { state: 'read', rates: RATES } })
    expect(v.cost).toBe('€5.90')
    expect(v.costHint).toBe('Price of the chosen rate; paid when you buy')
  })
  it('a picked rate says so; with no rates the cost asks to compare', () => {
    const p = parcel({ serviceCode: '101' })
    const o = order([p])
    expect(parcelView(o, { p, n: 1 }, { channel: 'Amazon', total: 1, rates: { state: 'read', rates: RATES }, picked: 0 }).carrierHint).toBe('You picked this rate')
    const none = parcelView(o, { p, n: 1 }, { channel: 'Amazon', total: 1, rates: { state: 'read', rates: [] } })
    expect(none.cost).toBe('—')
    expect(none.costHint).toBe('Compare rates to see the price')
    expect(none.buyPrice).toBeNull()
  })
  it('a split child names its parent and its units; a two-unit parcel can split', () => {
    const a = parcel({ id: 'a', status: 'LABEL_PRINTED' })
    const b = parcel({ id: 'b', splitFromShipmentId: 'a', items: [{ id: 'si2', sku: 'XAVIA-GLV-RED-S', quantity: 2 }] })
    const o = order([a, b])
    const v = parcelView(o, { p: b, n: 2 }, { channel: 'Amazon', total: 2 })
    expect(v.title).toBe('Parcel 2 of 2')
    expect(v.sub).toBe('Split from parcel 1 · 2 units')
    expect(v.lines[0]).toMatchObject({ title: 'XAVIA Summer Gloves', variant: 'Red · S', image: 'x.jpg', qty: 2, shipmentItemId: 'si2' })
    expect(v.canSplit).toBe(true)
    expect(v.splitHeld).toBeNull()
  })
  it('a parcel with no lines of its own carries the whole order and does not split here', () => {
    const p = parcel({ items: [] })
    const v = parcelView(order([p]), { p, n: 1 }, { channel: 'Amazon', total: 1 })
    expect(v.lines.map((l) => l.sku)).toEqual(['GALE-JKT-BLK-L', 'XAVIA-GLV-RED-S'])
    expect(v.splitHeld).toBe(SPLIT_NO_LINES)
  })
  it('labelled: Print label from the stored file; void on Sendcloud; Amazon without its shipment id → Seller Central', () => {
    const sc = parcel({ status: 'LABEL_PRINTED', labelUrl: 'https://l/1.pdf', trackingNumber: '0099', costCents: 640, serviceName: 'GLS' })
    const v = parcelView(order([sc]), { p: sc, n: 1 }, { channel: 'Amazon', total: 1 })
    expect(v.labelled && v.canVoid && !v.voidInSellerCentral).toBe(true)
    expect(v.printHeld).toBeNull()
    expect(v.cost).toBe('€6.40')
    expect(v.costHint).toBe('Label price from Sendcloud')
    expect(v.trackingHint).toBe('From the label')
    const amz = parcel({ status: 'LABEL_PRINTED', carrierCode: 'AMAZON_BUY_SHIPPING', labelUrl: 'u', carrierShipmentId: null })
    const w = parcelView(order([amz]), { p: amz, n: 1 }, { channel: 'Amazon', total: 1 })
    expect(w.canVoid).toBe(false)
    expect(w.voidInSellerCentral).toBe(true)
  })
  it('manual carrier: tracking form until typed; then shippable with Print label held (no label)', () => {
    const m = parcel({ carrierCode: 'MANUAL' })
    const v = parcelView(order([m]), { p: m, n: 1 }, { channel: 'eBay', total: 1 })
    expect(v.needsTracking).toBe(true)
    expect(v.canRate).toBe(false)
    expect(v.carrier).toBe('Manual carrier')
    expect(v.trackingHint).toBe('Enter it below')
    const t = parcel({ carrierCode: 'MANUAL', trackingNumber: 'RR1IT', trackingCarrier: 'Poste Italiane' })
    const w = parcelView(order([t]), { p: t, n: 1 }, { channel: 'eBay', total: 1 })
    expect(w.labelled).toBe(true)
    expect(w.carrier).toBe('Manual carrier · Poste Italiane')
    expect(w.printHeld).toMatch(/manual carrier has no label/)
    expect(w.voidRule).toBe('No label was bought: Mark shipped sends the tracking you typed.')
  })
  it('on hold: no rates, the reason shown', () => {
    const h = parcel({ status: 'ON_HOLD', heldReason: 'buyer asked to wait' })
    const v = parcelView(order([h]), { p: h, n: 1 }, { channel: 'Amazon', total: 1 })
    expect(v.canRate).toBe(false)
    expect(v.held).toBe('buyer asked to wait')
  })
})

describe('small words', () => {
  it('weight, size, upload', () => {
    expect(weightWords({ weightGrams: 900 })).toBe('0.9 kg')
    expect(weightWords({ weightGrams: null })).toBe('Not weighed (rates use 1.5 kg)')
    expect(sizeWords({ lengthCm: '35', widthCm: 25, heightCm: 8 })).toBe('35 × 25 × 8 cm')
    expect(sizeWords({ lengthCm: null, widthCm: 25, heightCm: 8 })).toBe('Size not set')
    expect(uploadWords(parcel({ status: 'SHIPPED' }), 'eBay').word).toBe('Upload pending')
    expect(uploadWords(parcel({ status: 'SHIPPED', trackingPushedAt: 'x' }), 'eBay').word).toBe('Uploaded')
    expect(uploadWords(parcel({ status: 'SHIPPED', trackingPushError: 'eBay refused' }), 'eBay')).toMatchObject({ tone: 'danger', hint: 'eBay refused' })
  })
  it('rate cards: Cheapest on the first, On the parcel on the parcel\'s own', () => {
    const cards = rateCards(RATES, 1, { index: 1, named: true })
    expect(cards[0].badges.map((b) => b.word)).toEqual(['Cheapest'])
    expect(cards[1].badges.map((b) => b.word)).toEqual(['On the parcel'])
    expect(cards[1].checked).toBe(true)
    expect(cards[2].price).toBe('€7.10')
  })
  it('void and split confirms', () => {
    const p = parcel({ status: 'LABEL_PRINTED', carrierCode: 'AMAZON_BUY_SHIPPING', serviceName: 'BRT Express', costCents: 640 })
    const w = voidWords({ n: 1 }, p, 'Amazon')
    expect(w.title).toBe('Void the label of parcel 1?')
    expect(w.sub).toBe('Amazon Buy Shipping · BRT Express · €6.40')
    expect(w.list[0]).toMatch(/Amazon refunds/)
    const lines = [{ key: 'a' }, { key: 'b' }] as never
    expect(splitWords(lines, new Set(), 1)).toEqual({ yes: 'Tick some lines, not all', ok: false })
    expect(splitWords(lines, new Set(['a', 'b']), 1).ok).toBe(false)
    expect(splitWords(lines, new Set(['a']), 1)).toEqual({ yes: 'Move 1 line to parcel 2', ok: true })
  })
  it('shipped parcel events: shipped then the wait; with scans newest first and shipped last', () => {
    expect(parcelEvents(parcel({ status: 'SHIPPED', shippedAt: 't' }), 'eBay').map((s) => s.key)).toEqual(['shipped', 'wait'])
    const scans = parcelEvents(parcel({ status: 'SHIPPED', trackingEvents: [{ id: 'e2', occurredAt: 't2', description: 'Out for delivery' }, { id: 'e0', occurredAt: 't0', code: 'ANNOUNCED' }] }), 'eBay')
    expect(scans.map((s) => s.key)).toEqual(['e2', 'shipped'])
  })
})

describe('not sure answers never say failed', () => {
  it('unknownOutcome: no answer, gateway, bare 500 — not a coded refusal', () => {
    expect(unknownOutcome(null, null)).toBe(true)
    for (const s of [500, 502, 503, 504]) expect(unknownOutcome(s, { error: 'x' })).toBe(true)
    expect(unknownOutcome(502, { code: 'CARRIER_REFUSED' })).toBe(false)
    expect(unknownOutcome(409, null)).toBe(false)
  })
  it('buyAnswer: bought · not sure · refused', () => {
    expect(buyAnswer({ ok: true, status: 200, body: {} }, 2, RATES[0], 'Amazon')).toMatchObject({ tone: 'success', title: 'Label bought: BRT Express · €5.90' })
    const unsure = buyAnswer({ ok: false, status: 503, body: null }, 1, RATES[0], 'Amazon')
    expect(unsure.title).toBe('Not sure if the label was bought')
    expect(unsure.title + (unsure.desc ?? '')).not.toMatch(/fail/i)
    expect(buyAnswer({ ok: false, status: 409, body: { code: 'ADDRESS_INVALID' } }, 1, null, 'Amazon').title).toBe('The address did not pass the check')
  })
})
