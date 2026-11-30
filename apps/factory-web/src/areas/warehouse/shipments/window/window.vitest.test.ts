import { describe, expect, it } from 'vitest'
import type { ReadyOrder, Shipment } from '../api'
import type { Transport } from '../booking/api'
import type { Holds } from '../holds/api'
import { carrierOf, carrierWriteOf, dayOf, dueSeenOf, etaOf, footOf, headOf, holdOf, mayOf, moreOrdersOf, noCarrierOf, parcelsOf, phaseOf, splitOk } from './model'

/**
 * owr-s3-5 step 2 (prototype ship.js shipModal; plan.md "a second door"; PL-review OVR B4) — the shipment window, pure: the state, the
 * carrier chips and what each writes on the Warehouse's own commands, the parcels with their pieces, what may still go on it, the hold,
 * "No carrier yet", and the foot's ONE next step by the two rights (plan · pack and send). Made-up data only.
 */

const SEND = { plan: true, send: true }
const PLAN = { plan: true, send: false }

const line = (id: string, parcelId: string | null, salesOrderId: string, quantity = 1, size = '50'): Shipment['lines'][number] => ({
  id,
  version: 1,
  parcelId,
  workOrderId: 'wo-1',
  workOrderNumber: 'WO-1',
  batchNumber: null,
  workOrderSizeId: `wos-${id}`,
  salesOrderLineId: `sol-${id}`,
  salesOrderId,
  styleId: 'st-1',
  styleCode: 'DEMO-JKT-01',
  styleName: 'Demo jacket',
  colourwayId: 'cw-1',
  colourwayCode: 'NER',
  colourwayName: 'Nero',
  size,
  quantity,
  serialTracked: false,
  serials: [],
})
const parcel = (id: string, seq: number): Shipment['parcels'][number] => ({ id, version: 1, seq, grossWeightKg: null, lengthCm: null, widthCm: null, heightCm: null, trackingNumber: null, labelledAt: null, garments: 0 })
const shipment = (over: Partial<Shipment> = {}): Pick<Shipment, 'parcels' | 'lines' | 'salesOrders' | 'salesOrder' | 'salesOrderId' | 'partyId' | 'transportBy' | 'carrierName' | 'carrierCode'> => ({
  parcels: [parcel('p-1', 1), parcel('p-2', 2)],
  lines: [line('l-1', 'p-1', 'so-1', 2), line('l-2', 'p-1', 'so-2', 2), line('l-3', 'p-2', 'so-1', 1, '52'), line('l-4', null, 'so-2')],
  salesOrders: [
    { id: 'so-1', number: 'SO-2026-0041', customerRef: null, status: 'IN_PRODUCTION' },
    { id: 'so-2', number: 'SO-2026-0043', customerRef: null, status: 'IN_PRODUCTION' },
  ],
  salesOrder: { number: 'SO-2026-0041', customerRef: null, status: 'IN_PRODUCTION' },
  salesOrderId: 'so-1',
  partyId: 'party-1',
  transportBy: 'CARRIER',
  carrierName: null,
  carrierCode: null,
  ...over,
})

describe('the shipment window: state and head', () => {
  it('a draft, packed, on its way, done; the head tile follows ship.js SH_STATE (at our warehouse: the warehouse tile)', () => {
    expect(phaseOf('DRAFT')).toBe('draft')
    expect(phaseOf('PACKED')).toBe('packed')
    expect(phaseOf('SHIPPED')).toBe('shipped')
    expect(phaseOf('DELIVERED')).toBe('done')
    expect(phaseOf('CANCELLED')).toBe('done')
    expect(headOf('DRAFT', false)).toEqual({ tone: 'slate', icon: 'draft' })
    expect(headOf('PACKED', false)).toEqual({ tone: 'violet', icon: 'packed' })
    expect(headOf('SHIPPED', false)).toEqual({ tone: 'emerald', icon: 'shipped' })
    expect(headOf('SHIPPED', true)).toEqual({ tone: 'slate', icon: 'warehouse' })
    expect(headOf('DELIVERED', false)).toEqual({ tone: 'emerald', icon: 'delivered' })
  })
})

describe('who carries it', () => {
  it('the chip it has now: the customer collects · our own driver · a carrier by name · another carrier kept by its own name · none', () => {
    expect(carrierOf({ transportBy: 'RECIPIENT', carrierName: null, carrierCode: null }, null)).toEqual({ chip: 'CUSTOMER', other: null })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: null, carrierCode: null }, { arrangement: 'OWN_VAN' })).toEqual({ chip: 'OWN', other: null })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: 'gls', carrierCode: null }, { arrangement: 'MANUAL_CARRIER' })).toEqual({ chip: 'GLS', other: null })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: 'BRT', carrierCode: 'brt' }, { arrangement: 'CARRIER' })).toEqual({ chip: null, other: 'BRT' })
    expect(carrierOf({ transportBy: 'CARRIER', carrierName: null, carrierCode: null }, { arrangement: 'CARRIER' })).toEqual({ chip: null, other: null })
  })

  it('a chip writes on the Warehouse commands: own transport (our van, a carrier by hand) or the customer collects', () => {
    expect(carrierWriteOf('OWN')).toEqual({ kind: 'arrange', mode: 'OWN_VAN', carrierName: null })
    expect(carrierWriteOf('DHL')).toEqual({ kind: 'arrange', mode: 'MANUAL_CARRIER', carrierName: 'DHL' })
    expect(carrierWriteOf('CUSTOMER')).toEqual({ kind: 'recipient' })
  })

  it('"No carrier yet": before it leaves, after it left; never for a planner, never once chosen', () => {
    const none = { chip: null, other: null }
    expect(noCarrierOf('draft', none, SEND)).toBe('before')
    expect(noCarrierOf('shipped', none, SEND)).toBe('after')
    expect(noCarrierOf('done', none, SEND)).toBeNull()
    expect(noCarrierOf('draft', none, PLAN)).toBeNull()
    expect(noCarrierOf('draft', { chip: 'GLS', other: null }, SEND)).toBeNull()
  })

  it('the expected arrival: the date field\'s day as noon UTC; blank clears it', () => {
    expect(etaOf('2026-12-04')).toBe('2026-12-04T12:00:00.000Z')
    expect(etaOf('')).toBeNull()
    expect(dayOf('2026-12-04T12:00:00.000Z')).toBe('2026-12-04')
    expect(dayOf(null)).toBe('')
  })
})

describe('the parcels', () => {
  it('each parcel with its pieces and how many orders share the box; the pieces in no parcel last; the tracking number as told', () => {
    const transport = { parcels: [{ id: 'p-1', seq: 1, label: null, typed: { number: 'GLS-EXAMPLE-1', url: null }, may: { allowed: true, refusal: null } }] } as unknown as Pick<Transport, 'parcels'>
    const boxes = parcelsOf(shipment(), transport)
    expect(boxes.map((box) => [box.seq, box.pieces, box.orders, box.tracking, box.trackingMay])).toEqual([
      [1, 4, 2, 'GLS-EXAMPLE-1', true],
      [2, 1, 1, '', false],
      [null, 1, 1, '', false],
    ])
    expect(boxes[0]!.rows[0]).toEqual({ lineId: 'l-1', order: 'SO-2026-0041', label: 'DEMO-JKT-01 · Nero · 50', quantity: 2 })
    expect(parcelsOf(shipment({ parcels: [], lines: [] }), null)).toHaveLength(1)
  })

  it('Move to a new shipment: some pieces, never all', () => {
    expect(splitOk(new Set(['l-1']), 4)).toBe(true)
    expect(splitOk(new Set(), 4)).toBe(false)
    expect(splitOk(new Set(['l-1', 'l-2', 'l-3', 'l-4']), 4)).toBe(false)
  })
})

describe('what may still go on it', () => {
  it('the same customer\'s orders with ready pieces that may join (the read\'s verdict), each with what it adds', () => {
    const ready = (salesOrderId: string, partyId: string, shippable: number, allowed: boolean | null): ReadyOrder =>
      ({ salesOrderId, number: `SO-${salesOrderId}`, partyId, shipsWith: allowed === null ? null : { allowed, why: null }, cells: [{ workOrderSizeId: `wos-${salesOrderId}`, shippable }] }) as unknown as ReadyOrder
    const more = moreOrdersOf(shipment(), [ready('so-1', 'party-1', 2, null), ready('so-9', 'party-1', 3, true), ready('so-8', 'party-1', 3, false), ready('so-7', 'party-2', 3, true), ready('so-6', 'party-1', 0, true)])
    expect(more.map((order) => [order.salesOrderId, order.pieces, order.onIt])).toEqual([
      ['so-1', 2, true],
      ['so-9', 3, false],
    ])
    expect(more[1]!.cells).toEqual([{ workOrderSizeId: 'wos-so-9', quantity: 3 }])
  })
})

describe('the hold and the foot', () => {
  it('a payment that is due: said BEFORE Ship it on a draft or a packed shipment (the read\'s paymentDue); never once it left', () => {
    expect(dueSeenOf('draft', true)).toBe(true)
    expect(dueSeenOf('packed', true)).toBe(true)
    expect(dueSeenOf('shipped', true)).toBe(false)
    expect(dueSeenOf('draft', undefined)).toBe(false)
  })

  it('the hold in force: who, why, and whether this reader may lift it', () => {
    const holds = { holds: [{ id: 'h-1', inForce: false, placedBy: 'A', words: 'old', mayRelease: true }, { id: 'h-2', inForce: true, placedBy: 'Demo Person', words: 'The customer asked to wait', mayRelease: false }] } as unknown as Pick<Holds, 'holds'>
    expect(holdOf(holds)).toEqual({ id: 'h-2', by: 'Demo Person', why: 'The customer asked to wait', mayLift: false })
    expect(holdOf(null)).toBeNull()
  })

  it('what may change: a draft not held → its pieces; draft or packed → carrier, hold, cancel; numbers until delivered (pack and send)', () => {
    expect(mayOf('draft', false, SEND)).toEqual({ edit: true, open: true, track: true })
    expect(mayOf('draft', true, SEND)).toEqual({ edit: false, open: true, track: true })
    expect(mayOf('packed', false, PLAN)).toEqual({ edit: false, open: true, track: false })
    expect(mayOf('shipped', false, SEND)).toEqual({ edit: false, open: false, track: true })
    expect(mayOf('done', false, SEND)).toEqual({ edit: false, open: false, track: false })
  })

  it('the foot: Mark as packed + Ship it now · Unpack + Ship it · It arrived / Mark delivered · a planner reads who sends · held: Close', () => {
    const input = { held: false, rights: SEND, toOurWarehouse: false, arrivedMay: false, deliveredMay: true, warnings: null }
    expect(footOf('draft', input)).toEqual({ act: { kind: 'ship', words: 'shipNow' }, more: 'pack', planner: false })
    expect(footOf('packed', input)).toEqual({ act: { kind: 'ship', words: 'ship' }, more: 'unpack', planner: false })
    expect(footOf('packed', { ...input, warnings: ['PAYMENT_DUE_AT_SHIP'] })).toEqual({ act: { kind: 'ship', words: 'anyway' }, more: 'unpack', planner: false })
    expect(footOf('shipped', input)).toEqual({ act: { kind: 'delivered' }, more: null, planner: false })
    expect(footOf('shipped', { ...input, toOurWarehouse: true, arrivedMay: true })).toEqual({ act: { kind: 'arrived' }, more: null, planner: false })
    expect(footOf('draft', { ...input, held: true })).toEqual({ act: null, more: null, planner: false })
    expect(footOf('draft', { ...input, rights: PLAN })).toEqual({ act: null, more: null, planner: true })
    expect(footOf('done', input)).toEqual({ act: null, more: null, planner: false })
  })
})
