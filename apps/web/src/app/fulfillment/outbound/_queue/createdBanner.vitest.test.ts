/**
 * Outbound › Ship queue — the "Shipment created" banner (board O02b): which shipment, which rate (the Parcels tab's
 * choice, never another source's), and the purchase's states (offer → buying → bought / unsure → re-read / refused).
 */
import { describe, expect, it } from 'vitest'
import { labelBody } from '../_order/parcelsModel'
import {
  BANNER_START, BUYING, CREATED_NO_RATE, bannerRateOf, bannerReducer, bannerView, buyRequest, createdShipmentOf,
  type BannerEvent, type BannerShipment, type BannerState,
} from './createdBanner'

const ship = (over: Partial<BannerShipment> = {}): BannerShipment => ({
  id: 's1', status: 'DRAFT', carrierCode: 'SENDCLOUD', serviceCode: null, serviceName: null, version: 1, labelPrintedAt: null,
  carrierShipmentId: null, labelUrl: null, createdAt: '2026-12-11T10:00:00Z', ...over,
})
const AMZ = { source: 'AMAZON_BUY_SHIPPING', carrier: 'Poste Italiane', serviceName: 'Crono', serviceCode: 'a1', priceEur: 4.4 }
const BRT = { source: 'SENDCLOUD', carrier: 'BRT', serviceName: 'BRT Express', serviceCode: 'b1', priceEur: 6.4 }
const GLS = { source: 'SENDCLOUD', carrier: 'GLS', serviceName: 'GLS Euro Business', serviceCode: 'g1', priceEur: 9.85 }
const run = (events: BannerEvent[], from: BannerState = BANNER_START) => events.reduce(bannerReducer, from)
const offer = () => run([{ type: 'order-read', shipments: [ship()] }, { type: 'rates-read', rates: [AMZ, BRT, GLS] }])

describe('which shipment', () => {
  it('the newest that is not cancelled, not on hold and has no label', () => {
    const list = [
      ship({ id: 'old', createdAt: '2026-12-01T10:00:00Z' }),
      ship({ id: 'new', createdAt: '2026-12-11T10:00:00Z' }),
      ship({ id: 'gone', status: 'CANCELLED', createdAt: '2026-12-11T11:00:00Z' }),
      ship({ id: 'held', status: 'ON_HOLD', createdAt: '2026-12-11T11:30:00Z' }),
      ship({ id: 'labelled', status: 'LABEL_PRINTED', createdAt: '2026-12-11T12:00:00Z', labelPrintedAt: '2026-12-11T12:01:00Z' }),
    ]
    expect(createdShipmentOf(list)?.id).toBe('new')
    expect(createdShipmentOf([ship({ id: 'a', createdAt: undefined }), ship({ id: 'b', createdAt: undefined })])?.id).toBe('b')
    expect(createdShipmentOf([ship({ status: 'CANCELLED' })])).toBeNull()
  })

  it('the only fresh shipment is ON_HOLD (a rule held it): no Buy, the words say why, Open the order', () => {
    const s = run([{ type: 'order-read', shipments: [ship({ status: 'ON_HOLD' })] }])
    expect(s.kind).toBe('held-shipment')
    const v = bannerView('402-1', s)
    expect(v.buy).toBeNull()
    expect(v.openOrder).toBe(true)
    expect(v.desc).toContain('on hold')
  })
})

describe('which rate: the Parcels tab choice, never another source', () => {
  it('the parcel\'s own service when the rates name it', () => {
    expect(bannerRateOf(ship({ serviceCode: 'g1' }), [AMZ, BRT, GLS])).toBe(GLS)
  })
  it('else the cheapest of the parcel\'s own source (not a cheaper Amazon rate on a Sendcloud parcel)', () => {
    expect(bannerRateOf(ship(), [AMZ, BRT, GLS])).toBe(BRT)
  })
  it('no rate of its source → nothing offered, Open the order', () => {
    expect(bannerRateOf(ship(), [AMZ])).toBeNull()
    const s = run([{ type: 'order-read', shipments: [ship()] }, { type: 'rates-read', rates: [AMZ] }])
    expect(s.kind).toBe('other-source')
    expect(bannerView('402-1', s)).toMatchObject({ buy: null, openOrder: true })
  })
})

describe('the purchase', () => {
  it('offer: the parcel\'s rate in words, Buy shows a price, and Buy sends exactly that price, keyed like the Parcels tab', () => {
    const s = offer()
    const v = bannerView('402-1', s)
    expect(v.title).toBe('Shipment created for 402-1')
    expect(v.desc).toBe('Rate for its shipment: Sendcloud · BRT Express. The price is shown before you buy.')
    expect(v.buy).toEqual({ amount: { value: 6.4, currency: 'EUR' }, held: null })
    const req = buyRequest(s)!
    expect(req.body).toEqual(labelBody(BRT))
    expect(req.body.priceCents).toBe(Math.round(v.buy!.amount.value * 100))
    expect(req.intent).toBe('print-label:s1:v1:SENDCLOUD:BRT:BRT Express:640:EUR')
    expect(req.path).toBe('/fulfillment/shipments/s1/print-label')
  })

  it('buying: Buy held "Buying a label…", no Dismiss; a second buy does nothing', () => {
    const s = run([{ type: 'buy' }], offer())
    expect(s.kind).toBe('buying')
    expect(bannerView('x', s)).toMatchObject({ buy: { held: BUYING }, dismissable: false })
    expect(run([{ type: 'buy' }], s)).toBe(s)
  })

  it('bought: the server\'s words; nothing more to buy', () => {
    const s = run([{ type: 'buy' }, { type: 'buy-answer', ok: true, flash: { tone: 'success', title: 'Label bought: BRT Express · €6.40', desc: 'd' } }], offer())
    expect(s.kind).toBe('bought')
    expect(bannerView('x', s)).toMatchObject({ title: 'Label bought: BRT Express · €6.40', buy: null, openOrder: false, dismissable: true })
  })

  it('refused (price changed): nothing bought, the words, Open the order, no Buy', () => {
    const s = run([{ type: 'buy' }, { type: 'buy-answer', ok: false, flash: { tone: 'info', title: 'The price changed: nothing was bought' } }], offer())
    expect(bannerView('x', s)).toMatchObject({ title: 'The price changed: nothing was bought', buy: null, openOrder: true })
  })

  it('unsure holds Buy until the re-read is back; label there → bought', () => {
    const unsure = run([{ type: 'buy' }, { type: 'buy-answer', ok: false, flash: { tone: 'warning', title: 'Not sure if the label was bought', reload: true } }], offer())
    expect(unsure.kind).toBe('unsure')
    expect(bannerView('x', unsure).buy?.held).toBe('Reload to check first')
    expect(buyRequest(unsure)).toBeNull()
    expect(run([{ type: 'buy' }], unsure)).toBe(unsure)
    const bought = run([{ type: 'reread', shipments: [ship({ status: 'LABEL_PRINTED', labelPrintedAt: '2026-12-11T12:00:00Z', version: 2 })] }], unsure)
    expect(bought.kind).toBe('bought')
  })

  it('unsure, re-read shows no label → the offer again with the fresh parcel (its new stamp names the next purchase)', () => {
    const unsure = run([{ type: 'buy' }, { type: 'buy-answer', ok: false, flash: { tone: 'warning', title: 'Not sure', reload: true } }], offer())
    const again = run([{ type: 'reread', shipments: [ship({ version: 2 })] }], unsure)
    expect(again.kind).toBe('offer')
    expect(buyRequest(again)!.intent).toBe('print-label:s1:v2:SENDCLOUD:BRT:BRT Express:640:EUR')
    // A failed re-read keeps the old parcel: the same key, so the server replays the first answer.
    const kept = run([{ type: 'reread-failed' }], unsure)
    expect(buyRequest(kept)!.intent).toBe('print-label:s1:v1:SENDCLOUD:BRT:BRT Express:640:EUR')
  })
})

describe('no Buy', () => {
  it('Sendcloud off on a non-Amazon order → the Carriers sentence', () => {
    const v = bannerView('402-1', run([{ type: 'no-carrier' }]))
    expect(v).toMatchObject({ desc: CREATED_NO_RATE, carriersLink: true, buy: null })
  })
  it('no rates at all → the Carriers sentence; a failed read → its reason', () => {
    expect(run([{ type: 'order-read', shipments: [ship()] }, { type: 'rates-read', rates: [] }]).kind).toBe('no-rate')
    expect(bannerView('x', run([{ type: 'failed', why: 'Nexus answered 503' }])).desc).toBe('Its rate could not be read: Nexus answered 503. Compare rates in Shipments.')
    expect(bannerView('x', BANNER_START).desc).toBe('Reading the rate for its shipment…')
  })
})
