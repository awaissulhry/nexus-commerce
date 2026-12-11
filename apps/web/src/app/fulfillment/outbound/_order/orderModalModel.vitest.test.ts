/** Outbound v2 order popup (boards O07–O10): header words, state + the one primary, menu, tabs, refusals. */
import { describe, expect, it } from 'vitest'
import {
  dayWords, orderMenu, orderState, orderSubtitle, orderTabs, primaryWords, shipByTag, startTab, timeWords, CANCEL_HELD,
  type OrderShipment, type OutboundOrder,
} from './orderModalModel'
import { refusalBanner } from './refusals'

const parcel = (over: Partial<OrderShipment> = {}): OrderShipment =>
  ({ id: 's1', status: 'PACKED', carrierCode: 'SENDCLOUD', trackingNumber: null, costCents: null, currencyCode: 'EUR', ...over })

const order = (over: Partial<OutboundOrder> = {}): OutboundOrder => ({
  id: 'o1', channel: 'AMAZON', marketplace: 'IT', channelOrderId: '402-8812345-1102231', status: 'PENDING', customerName: 'Giulia Ferri',
  shipByDate: null, deliveredAt: null, cancelledAt: null, isPrime: true, isBusinessOrder: false, fulfilment: 'FBM', totalPrice: 228.9, currencyCode: 'EUR',
  items: [{ quantity: 1 }, { quantity: 1 }], shipments: [], ...over,
})

describe('header', () => {
  it('says buyer · channel · units · total, as O07', () => {
    expect(orderSubtitle(order())).toBe('Giulia Ferri · Amazon IT · 2 units · €228.90')
    expect(orderSubtitle(order({ channel: 'EBAY', marketplace: 'EBAY-GLOBAL', items: [{ quantity: 1 }] }))).toBe('Giulia Ferri · eBay · 1 unit · €228.90')
  })

  it('ship-by tag: Overdue, Due today, Due tomorrow, This week, else the date; none once shipped', () => {
    const now = new Date(2026, 11, 10, 9, 0).getTime()
    const at = (d: number, h = 18) => new Date(2026, 11, d, h, 0).toISOString()
    expect(shipByTag(order({ shipByDate: at(8) }), now)).toEqual({ tone: 'danger', label: 'Overdue' })
    expect(shipByTag(order({ shipByDate: at(10) }), now)).toEqual({ tone: 'warning', label: 'Due today' })
    expect(shipByTag(order({ shipByDate: at(11) }), now)).toEqual({ tone: 'info', label: 'Due tomorrow' })
    expect(shipByTag(order({ shipByDate: at(14) }), now)).toEqual({ tone: 'neutral', label: 'This week' })
    expect(shipByTag(order({ shipByDate: at(18) }), now)?.label).toBe('Ship by Fri 18 Dec')
    expect(shipByTag(order({ shipByDate: at(8), shipments: [parcel({ status: 'SHIPPED' })] }), now)).toBeNull()
    expect(shipByTag(order(), now)).toBeNull()
  })
})

describe('the popup\'s one date form (R5)', () => {
  const now = new Date(2026, 11, 10, 15, 0).getTime()
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).toISOString()
  it('Today 09:20 · Yesterday 09:20 · Thu 10 Dec 15:18 — weekday, no comma, never "n days ago"', () => {
    expect(timeWords(at(10, 9, 20), now)).toBe('Today 09:20')
    expect(timeWords(at(9, 9, 20), now)).toBe('Yesterday 09:20')
    expect(timeWords(at(7, 21, 14), now)).toBe('Mon 7 Dec 21:14')
    expect(timeWords(new Date(2026, 11, 17, 15, 18).toISOString(), now)).toBe('Thu 17 Dec 15:18')
    expect(timeWords(at(9, 16, 43), now)).not.toMatch(/,|ago/)
    expect(timeWords(null, now)).toBeNull()
    expect(timeWords('nope', now)).toBeNull()
  })
  it('the date alone: Thu 10 Dec', () => {
    expect(dayWords(at(10, 9))).toBe('Thu 10 Dec')
    expect(dayWords(undefined)).toBeNull()
  })
})

describe('state and the one primary (O07 pri)', () => {
  it('walks the board order: held → no shipment → label → tracking → hand over → shipped → delivered', () => {
    expect(orderState(order({ shipments: [parcel({ status: 'ON_HOLD' })] }))).toMatchObject({ word: 'On hold', primary: { kind: 'release' } })
    expect(orderState(order())).toMatchObject({ word: 'No shipment yet', primary: { kind: 'create' } })
    expect(orderState(order({ shipments: [parcel({ status: 'CANCELLED' })] })).word).toBe('No shipment yet')
    expect(orderState(order({ shipments: [parcel({ id: 'a', status: 'LABEL_PRINTED' }), parcel({ id: 'b' })] })))
      .toMatchObject({ word: 'Label to buy', primary: { kind: 'buy', shipmentId: 'b', n: 2, of: 2 } })
    expect(orderState(order({ shipments: [parcel({ carrierCode: 'MANUAL' })] }))).toMatchObject({ word: 'Tracking to enter', primary: { kind: 'tracking', shipmentId: 's1' } })
    expect(orderState(order({ shipments: [parcel({ status: 'LABEL_PRINTED' }), parcel({ id: 's2', carrierCode: 'MANUAL', trackingNumber: 'RR1IT' })] })))
      .toMatchObject({ word: 'Ready to hand over', primary: { kind: 'ship', ids: ['s1', 's2'] } })
    expect(orderState(order({ shipments: [parcel({ status: 'IN_TRANSIT' })] }))).toMatchObject({ word: 'Shipped', primary: { kind: 'deliver' } })
    expect(orderState(order({ deliveredAt: '2026-12-09T10:00:00Z', shipments: [parcel({ status: 'SHIPPED' })] }))).toMatchObject({ word: 'Delivered', primary: null })
  })

  it('a cancelled order gets no shipment: Create shipment is held with the reason (O10c)', () => {
    expect(orderState(order({ status: 'CANCELLED', cancelledAt: '2026-12-09T10:00:00Z' }))).toMatchObject({ word: 'Cancelled', primary: { kind: 'create', held: 'The order is cancelled' } })
  })

  it('names the primary as the board does', () => {
    expect(primaryWords({ kind: 'release' })).toBe('Release the order')
    expect(primaryWords({ kind: 'ship', ids: ['a'] })).toBe('Mark shipped')
    expect(primaryWords({ kind: 'ship', ids: ['a', 'b'] })).toBe('Mark 2 parcels shipped')
    expect(primaryWords({ kind: 'buy', shipmentId: 'b', n: 2, of: 2 })).toBe('Buy label (parcel 2)')
    expect(primaryWords({ kind: 'buy', shipmentId: 'b', n: 2, of: 2 }, { value: 5.9, currency: 'EUR' })).toBe('Buy label · €5.90 (parcel 2)')
    expect(primaryWords({ kind: 'buy', shipmentId: 'b', n: 1, of: 1 }, { value: 6.4, currency: 'EUR' })).toBe('Buy label · €6.40')
    expect(primaryWords({ kind: 'deliver' })).toBe('Mark delivered')
  })
})

describe('More menu', () => {
  it('hold only a parcel before its label; release a held one; deliver once all left; cancel held once shipped', () => {
    expect(orderMenu(order({ shipments: [parcel()] }))).toEqual({ canHold: true, canRelease: false, canDeliver: false, cancelHeld: null })
    expect(orderMenu(order())).toMatchObject({ canHold: false, cancelHeld: null })
    expect(orderMenu(order({ shipments: [parcel({ status: 'ON_HOLD' })] }))).toMatchObject({ canHold: false, canRelease: true })
    expect(orderMenu(order({ shipments: [parcel({ status: 'SHIPPED' })] }))).toMatchObject({ canDeliver: true, cancelHeld: CANCEL_HELD })
  })
})

describe('tabs', () => {
  it('no counts while reading; Parcels counts live parcels, Activity the audit rows', () => {
    expect(orderTabs(null).map((t) => t.count)).toEqual([undefined, undefined, undefined, undefined])
    const o = order({ shipments: [parcel({ activity: [{}, {}] }), parcel({ id: 's2', status: 'CANCELLED', activity: [{}] })], orderActivity: [{}] })
    expect(orderTabs(o).map((t) => [t.label, t.count])).toEqual([['Overview', undefined], ['Parcels', 1], ['Customs', undefined], ['Activity', 4]])
  })

  it('opens on the address tab, else Parcels when a parcel is named, else Overview', () => {
    expect(startTab('customs', null)).toBe('customs')
    expect(startTab('nonsense', 's1')).toBe('parcels')
    expect(startTab(null, null)).toBe('overview')
  })
})

describe('refusals (O10c)', () => {
  it('turns each API code into what happened and what to do; never shows the code', () => {
    expect(refusalBanner(409, { code: 'SHIPMENT_STATE' })).toMatchObject({ tone: 'warning', title: 'Someone else changed this parcel', reload: true })
    expect(refusalBanner(409, { code: 'ORDER_CLOSED' }).title).toBe('This order is cancelled: it gets no new shipment')
    expect(refusalBanner(502, { code: 'CARRIER_REFUSED', carrier: 'SENDCLOUD', reason: 'the parcel is already with the carrier' }).title)
      .toBe('Sendcloud refused: the parcel is already with the carrier')
    expect(refusalBanner(409, { code: 'TRACKING_ALREADY_SENT' }, { channel: 'eBay' }).title).toBe("eBay already has this parcel's tracking")
    for (const code of ['SHIPMENT_EXISTS', 'LABEL_STATE_UNKNOWN', 'VOID_IN_SELLER_CENTRAL', 'VOID_STATE_UNKNOWN', 'ADDRESS_INVALID']) {
      expect(JSON.stringify(refusalBanner(409, { code }))).not.toContain(code)
    }
  })

  it('an unknown refusal shows the API words; a 5xx says it may have happened', () => {
    expect(refusalBanner(400, { error: 'orderIds must be a non-empty array' })).toMatchObject({ title: 'orderIds must be a non-empty array', desc: 'Nothing was changed.' })
    expect(refusalBanner(500, null)).toMatchObject({ title: 'The server did not answer', reload: true })
  })
})
