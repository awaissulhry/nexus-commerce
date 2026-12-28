/**
 * Outbound v2 ov2/order-parcels — the Parcels tab's rules (board O08): order of the cards, the chosen rate, the card's
 * words for each state, the confirms, and the "not sure" answers that never say "failed".
 */
import { extrasNote, packNote } from './parcelsModel'
import { describe, expect, it } from 'vitest'
import {
  boughtWords, chosenRateIndex, labelBody, labelIntent, parcelStamp, parcelEvents, parcelList, parcelView, peopleWords, pickedIndex, rateCards, rateKey, serviceBody, sizeWords, splitWords,
  uploadWords, voidedWords, voidWords, weightWords, SPLIT_NO_LINES, SPLIT_ONE_UNIT, type ParcelShipment, type Rate,
} from './parcelsModel'
import { refusalBanner, unknownOutcome } from './refusals'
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
  it('numbers parcels as created and keeps that order (Layout B: the hero says which needs work), drops cancelled ones', () => {
    const o = order([parcel({ id: 'a', status: 'LABEL_PRINTED' }), parcel({ id: 'x', status: 'CANCELLED' }), parcel({ id: 'b', status: 'PACKED' })])
    expect(parcelList(o).map((x) => `${x.p.id}${x.n}`)).toEqual(['a1', 'b2'])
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
    expect(parcelView(o, { p, n: 1 }, { channel: 'Amazon', total: 1, rates: { state: 'read', rates: RATES }, picked: rateKey(RATES[0]) }).carrierHint).toBe('You picked this rate')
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
  it('R12: a label with a stored cost of 0, or none, shows "—" and "No cost stored", never €0.00', () => {
    for (const costCents of [0, null]) {
      const p = parcel({ status: 'LABEL_PRINTED', labelUrl: 'u', trackingNumber: '0099', costCents, serviceName: 'GLS' })
      const v = parcelView(order([p]), { p, n: 1 }, { channel: 'Amazon', total: 1 })
      expect(v.cost).toBe('—')
      expect(v.costHint).toBe('No cost stored')
    }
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
    expect(weightWords({ weightGrams: 2000 })).toBe('2.0 kg')
    expect(weightWords({ weightGrams: null })).toBe('Not weighed yet')
    expect(sizeWords({ lengthCm: '35', widthCm: 25, heightCm: 8 })).toBe('35 × 25 × 8 cm')
    expect(sizeWords({ lengthCm: null, widthCm: 25, heightCm: 8 })).toBe('Size not set')
    expect(uploadWords(parcel({ status: 'SHIPPED' }), 'eBay').word).toBe('Upload pending')
    expect(uploadWords(parcel({ status: 'SHIPPED', trackingPushedAt: 'x' }), 'eBay').word).toBe('Uploaded')
    expect(uploadWords(parcel({ status: 'SHIPPED', trackingPushError: 'eBay refused' }), 'eBay')).toMatchObject({ tone: 'danger', hint: 'eBay refused' })
  })
  it('people: names when stored; with none the words follow the status (a Packed parcel is never "Not picked yet")', () => {
    expect(peopleWords({ status: 'PACKED', pickedByName: 'Luca', packedByName: 'Sara M.' })).toBe('Picked by Luca · packed by Sara M.')
    expect(peopleWords({ status: 'PACKED', packedByName: 'Sara M.' })).toBe('Packed by Sara M.')
    expect(peopleWords({ status: 'READY_TO_PICK' })).toBe('Not picked yet')
    expect(peopleWords({ status: 'DRAFT' })).toBe('Not picked yet')
    expect(peopleWords({ status: 'PICKED' })).toBe('Picked · no name recorded')
    expect(peopleWords({ status: 'PACKED' })).toBe('Packed · no name recorded')
    const packed = parcel({})
    expect(parcelView(order([packed]), { p: packed, n: 1 }, { channel: 'Amazon', total: 1 }).people).toBe('Packed · no name recorded')
    expect(peopleWords({ status: 'SHIPPED' })).toBe('No picker or packer recorded')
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
  it('times in the popup\'s one form (R5): "Bought today 10:12" (in a sentence), scans "Thu 10 Dec 15:18" — no comma, no relative "ago"', () => {
    const now = new Date(2026, 11, 11, 12, 0).getTime()
    const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).toISOString()
    const p = parcel({ status: 'LABEL_PRINTED', labelUrl: 'u', labelPrintedAt: at(11, 10, 12), carrierShipmentId: 'a' })
    expect(parcelView(order([p]), { p, n: 1 }, { channel: 'Amazon', total: 1, now }).carrierHint).toBe('Bought today 10:12')
    const old = parcel({ status: 'LABEL_PRINTED', labelUrl: 'u', labelPrintedAt: at(9, 16, 43), carrierShipmentId: 'a' })
    expect(parcelView(order([old]), { p: old, n: 1 }, { channel: 'Amazon', total: 1, now }).carrierHint).toBe('Bought Wed 9 Dec 16:43')
    const ev = parcelEvents(parcel({ status: 'SHIPPED', shippedAt: at(10, 9, 0), trackingEvents: [{ id: 'e', occurredAt: at(10, 15, 18), description: 'In transit' }] }), 'eBay', now)
    expect(ev.map((s) => s.when)).toEqual(['Yesterday 15:18', 'Yesterday 09:00'])
    expect(ev.every((s) => s.at === undefined)).toBe(true)
  })
})

describe('not sure answers never say failed', () => {
  it('unknownOutcome: no answer, gateway, bare 500 — not a coded refusal', () => {
    expect(unknownOutcome(null, null)).toBe(true)
    for (const s of [500, 502, 503, 504]) expect(unknownOutcome(s, { error: 'x' })).toBe(true)
    expect(unknownOutcome(502, { code: 'CARRIER_REFUSED' })).toBe(false)
    expect(unknownOutcome(409, null)).toBe(false)
    // The key layer: the same keyed step still runs, or its key already ran another attempt → not known.
    expect(unknownOutcome(409, { error: 'The same request is still running. Wait for its result before sending it again.' })).toBe(true)
    expect(unknownOutcome(422, { error: 'This Idempotency-Key was already used for a different request.' })).toBe(true)
    // The carrier did not answer: coded, still not known (lead RE-REVIEW A1).
    expect(unknownOutcome(502, { code: 'LABEL_STATE_UNKNOWN' })).toBe(true)
    expect(unknownOutcome(502, { code: 'VOID_STATE_UNKNOWN' })).toBe(true)
  })
  it('buyAnswer: bought (the server\'s service and price, not the screen\'s) · not sure · refused', () => {
    const bought = { status: 'LABEL_PRINTED', serviceName: 'BRT Express Plus', costCents: 640, currencyCode: 'EUR', trackingNumber: 'BRT123' }
    expect(buyAnswer({ ok: true, status: 200, body: bought }, 2, 'Amazon')).toMatchObject({ tone: 'success', title: 'Label bought: BRT Express Plus · €6.40' })
    expect(buyAnswer({ ok: true, status: 200, body: {} }, 2, 'Amazon').title).toBe('Label bought')
    const unsure = buyAnswer({ ok: false, status: 503, body: null }, 1, 'Amazon')
    expect(unsure.title).toBe('Not sure if the label was bought')
    expect(unsure.title + (unsure.desc ?? '')).not.toMatch(/fail/i)
    expect(buyAnswer({ ok: false, status: 409, body: { code: 'ADDRESS_INVALID' } }, 1, 'Amazon').title).toBe('The address did not pass the check')
  })
})

describe('lead FIX ov2/order-parcels: the picked rate, the guard answers, words from the answer', () => {
  it('a pick is kept by key (source:carrier:service), never by list position; gone from a new list → no pick', () => {
    expect(rateKey(RATES[1])).toBe('SENDCLOUD:GLS:GLS Business Parcel 0-2 kg')
    const reordered = [RATES[2], RATES[1], RATES[0]]
    expect(pickedIndex(reordered, rateKey(RATES[1]))).toBe(1)
    expect(pickedIndex(reordered, rateKey(RATES[0]))).toBe(2)
    expect(pickedIndex([RATES[0]], rateKey(RATES[2]))).toBeNull()
    expect(pickedIndex(RATES, null)).toBeNull()
    const p = parcel({})
    const v = parcelView(order([p]), { p, n: 1 }, { channel: 'Amazon', total: 1, rates: { state: 'read', rates: reordered }, picked: rateKey(RATES[0]) })
    expect(v.rateIndex).toBe(2)
    expect(v.buyPrice).toBe(5.9)
    expect(rateCards(reordered, 2, { index: 0, named: false }).map((c) => c.key)).toEqual(reordered.map(rateKey))
  })
  it('the buy body names the rate the person saw: source, service, carrier, price in cents', () => {
    expect(labelBody(RATES[0])).toEqual({ source: 'AMAZON_BUY_SHIPPING', serviceName: 'BRT Express', carrier: 'BRT', priceCents: 590, currencyCode: 'EUR' })
    expect(labelBody({ ...RATES[1], priceEur: 6.2000001 }).priceCents).toBe(620)
    expect(labelBody({ ...RATES[1], currencyCode: 'GBP' }).currencyCode).toBe('GBP')
    expect(rateCards([{ ...RATES[1], currencyCode: 'GBP' }], 0, { index: 0, named: false })[0].price).toBe('£6.20')
  })
  it('a keyed step names the parcel\'s state: a new label (new version) never replays an old answer', () => {
    expect(parcelStamp({ version: 3, status: 'LABEL_PRINTED' })).toBe('v3')
    expect(parcelStamp({ version: 4, status: 'LABEL_PRINTED' })).not.toBe(parcelStamp({ version: 3, status: 'LABEL_PRINTED' }))
    expect(parcelStamp({ status: 'LABEL_PRINTED', labelPrintedAt: 't1', carrierShipmentId: 'a' }))
      .not.toBe(parcelStamp({ status: 'LABEL_PRINTED', labelPrintedAt: 't2', carrierShipmentId: 'b' }))
  })
  it('bought and voided words come from the answer', () => {
    expect(boughtWords({ serviceName: 'GLS', costCents: 620, currencyCode: 'EUR', trackingNumber: 'T1' }, 3))
      .toEqual({ title: 'Label bought: GLS · €6.20', desc: 'Parcel 3 has its tracking number T1. Print the label, then mark it shipped.' })
    expect(voidedWords({ status: 'PACKED' }, 2).desc).toMatch(/^Parcel 2 is Packed again\./)
    expect(voidedWords({ status: 'DRAFT' }, 2).desc).toMatch(/^Parcel 2 is Not packed again\./)
    expect(voidedWords(null, 2).desc).toMatch(/^Parcel 2 has no label now\./)
  })
  it('the guard codes: nothing bought (RATE_GONE, PRICE_CHANGED) vs money moved (server words, never "Nothing was done twice")', () => {
    expect(refusalBanner(409, { code: 'RATE_GONE' }).desc).toMatch(/Nothing was bought/)
    expect(refusalBanner(409, { code: 'PRICE_CHANGED', now: { priceCents: 710 } }).title).toBe('The price changed to €7.10')
    expect(refusalBanner(409, { code: 'PRICE_CHANGED', now: { priceCents: 710, currencyCode: 'GBP' } }).title).toBe('The price changed to £7.10')
    const bought = refusalBanner(409, { code: 'LABEL_BOUGHT_STATE_CHANGED', error: 'A label was bought (Amazon shipment X) but the shipment changed meanwhile; check it in Seller Central.' })
    expect(bought).toMatchObject({ tone: 'danger', desc: 'A label was bought (Amazon shipment X) but the shipment changed meanwhile; check it in Seller Central.', reload: true })
    const voided = refusalBanner(409, { code: 'VOIDED_STATE_CHANGED', error: 'Voided at Sendcloud; the shipment changed meanwhile.' })
    expect(voided.desc).toBe('Voided at Sendcloud; the shipment changed meanwhile.')
    for (const b of [bought, voided]) expect(JSON.stringify(b)).not.toMatch(/Nothing was done twice|Nothing was changed/)
    const mismatch = refusalBanner(409, { code: 'SOURCE_MISMATCH', error: 'The parcel is set to Sendcloud; the picked rate is Amazon Buy Shipping. Nothing was bought.' })
    expect(mismatch).toMatchObject({ tone: 'info', desc: 'The parcel is set to Sendcloud; the picked rate is Amazon Buy Shipping. Nothing was bought.' })
    expect(refusalBanner(409, { code: 'SOURCE_MISMATCH' }).desc).toMatch(/Nothing was bought/)
    expect(JSON.stringify(mismatch)).not.toMatch(/not offered any more/)
    for (const code of ['RATE_GONE', 'PRICE_CHANGED', 'LABEL_BOUGHT_STATE_CHANGED', 'VOIDED_STATE_CHANGED', 'SOURCE_MISMATCH']) {
      expect(JSON.stringify(refusalBanner(409, { code }))).not.toContain(code)
    }
  })
})

describe('buy answer (lead N2)', () => {
  it('a coded LABEL_STATE_UNKNOWN shows the server\'s words and keeps Buy held; a bare 503 keeps the generic words', async () => {
    const { buyAnswer } = await import('./ParcelsTab')
    const coded = buyAnswer({ ok: false, status: 502, body: { code: 'LABEL_STATE_UNKNOWN', carrier: 'SENDCLOUD', error: 'Sendcloud did not answer the label request; check parcel 123 in Sendcloud.' } }, 1, 'eBay')
    expect(coded).toMatchObject({ tone: 'warning', title: 'Sendcloud did not answer', reload: true })
    expect(coded.desc).toBe('Sendcloud did not answer the label request; check parcel 123 in Sendcloud. Buy stays held until the order is read again.')
    expect(coded.desc).not.toMatch(/if the parcel shows Label printed/)
    const bare = buyAnswer({ ok: false, status: 503, body: null }, 1, 'eBay')
    expect(bare.title).toBe('Not sure if the label was bought')
  })
})

describe('labelIntent: one purchase name for the Parcels tab and the ship queue banner', () => {
  const rate = { source: 'SENDCLOUD', carrier: 'BRT', serviceName: 'BRT Express', serviceCode: 'b1', priceEur: 6.4 }
  it('parcel + stamp + rate + the exact price sent', () => {
    const p = { id: 's1', status: 'DRAFT', version: 3, labelPrintedAt: null, carrierShipmentId: null }
    expect(labelIntent(p, rate, labelBody(rate))).toBe('print-label:s1:v3:SENDCLOUD:BRT:BRT Express:640:EUR')
  })
  it('a new parcel state or a new price is a new intent', () => {
    const p = { id: 's1', status: 'DRAFT', version: 3, labelPrintedAt: null, carrierShipmentId: null }
    expect(labelIntent({ ...p, version: 4 }, rate, labelBody(rate))).not.toBe(labelIntent(p, rate, labelBody(rate)))
    expect(labelIntent(p, rate, { priceCents: 700, currencyCode: 'EUR' })).toBe('print-label:s1:v3:SENDCLOUD:BRT:BRT Express:700:EUR')
  })
})

describe('what a shipping rule also asks for', () => {
  const x = { signature: true, insuredCents: 45_000, pack: 'Big box', note: 'Fragile', rule: 'Helmets' }
  it('at the prices: signature and insurance, and that only Amazon labels get them', () => {
    expect(extrasNote(x)).toBe('The rule “Helmets” asks for a signature and insurance up to €450. The Amazon Buy Shipping prices include it. A Sendcloud label does not get it.')
    expect([extrasNote(null), extrasNote({ pack: 'Big box' })]).toEqual([null, null])
  })
  it('at the pack station: the box and the words', () => {
    expect(packNote(x)).toBe('Pack it in “Big box” and put “Fragile” on it. The rule “Helmets” says so.')
    expect(packNote({ note: 'Fragile', rule: 'R' })).toBe('Put “Fragile” on it. The rule “R” says so.')
    expect(packNote({ signature: true, rule: 'R' })).toBeNull()
  })
  it('a rate says what Amazon protects, and the service of a rule is found by its name', () => {
    const rate = { source: 'AMAZON_BUY_SHIPPING', carrier: 'UPS', serviceName: 'UPS Standard', serviceCode: 'u1', priceEur: 6, protection: { protected: true, lateRisk: true } }
    expect(rateCards([rate], 0, { index: 0, named: false })[0].badges.map((b) => b.word)).toEqual(['Cheapest', 'Protected', 'Late delivery risk'])
    const rates = [{ source: 'SENDCLOUD', carrier: 'poste', serviceName: 'Cheap', serviceCode: '12', priceEur: 4 }, { source: 'SENDCLOUD', carrier: 'gls', serviceName: 'GLS Express', serviceCode: '11', priceEur: 9 }]
    expect(chosenRateIndex({ carrierCode: 'SENDCLOUD', serviceCode: 'GLS Express', serviceName: null }, rates)).toEqual({ index: 1, named: true })
  })
})
