import { describe, expect, it } from 'vitest'
import type { ReadyOrder, ShipmentRow } from '../shipments/api'
import { leaveTogether, addLinesOf, addressOf, addressText, byCustomer, chipCountOf, chipCountWords, chipOf, chipQuery, oneShipmentBody, oneShipmentHeld, oneShipmentWords, rowActOf, selectionOf, SHIPMENT_CHIPS, shipmentLinesOf, tabOf, toggled, toggledCustomer, foundIn, onTheWayRows, packOrdersOf, toSendRows, type ShipmentLine, hasGoods } from './model'
import { titleOf } from '../../sales/orders/record/shipments/ways/model'
// N33
import { READY_FILTERS, SHIPMENT_FILTERS } from '@nexus/factory-domain/views/filters/lists/shipping'
import { readTerm } from '@nexus/factory-domain/views/filters/spec'
import { readyOrders } from '../shipments/api'
import type { ApiClient } from '../../../lib/api/client'

/**
 * owb-ss3 step 3.4 (design plan § 5n "Shipping › Ready to ship") — the page, pure: the orders with ready garments BY CUSTOMER; the
 * ONE-customer rule of "One shipment for the n orders" (two customers: the button says why); the body of the ONE draft and of "Add to
 * SH-…"; the chips Open · On the way · Arrived · All. Made-up data only (Brand Alpha, Brand Beta).
 */

const cell = (id: string, shippable: number) => ({ workOrderSizeId: id, workOrderId: 'wo-1', workOrderNumber: 'WO-0001', batchNumber: null, siteId: 'site-a', salesOrderLineId: 'line-1', lineSeq: 10, styleCode: 'DEMO-JKT-01', styleName: 'Jacket', colourwayCode: 'BLK', colourwayName: 'Black', size: '50', pieces: shippable, released: shippable, reversed: 0, onShipments: 0, shippable, serialTracked: false })
const ready = (id: string, number: string, party: 'A' | 'B', cells: ReturnType<typeof cell>[]): ReadyOrder => ({
  salesOrderId: id,
  number,
  customerRef: party === 'A' ? `PO-${number.slice(-3)}` : null,
  status: 'READY',
  companyId: 'co-1',
  partyId: `party-${party}`,
  party: party === 'A' ? { code: 'C-ALPHA', legalName: 'Brand Alpha' } : { code: 'C-BETA', legalName: 'Brand Beta' },
  shipsWith: null,
  cells,
})

const ORDERS = [
  ready('so-3', 'SO-2026-0103', 'B', [cell('b1', 2)]),
  ready('so-2', 'SO-2026-0102', 'A', [cell('a2', 3)]),
  ready('so-1', 'SO-2026-0101', 'A', [cell('a1', 4), cell('a1b', 1)]),
  ready('so-4', 'SO-2026-0104', 'A', [cell('a4', 0)]),
]

describe('every order with ready garments, by customer', () => {
  it('the customers by name, each one\'s orders by number, its pieces; an order with nothing to ship is not listed', () => {
    const groups = byCustomer(ORDERS)
    expect(groups.map((group) => group.name)).toEqual(['Brand Alpha', 'Brand Beta'])
    expect(groups[0]!.orders.map((row) => row.number)).toEqual(['SO-2026-0101', 'SO-2026-0102'])
    expect(groups[0]!.pieces).toBe(8)
    expect(groups[0]!.orders[0]).toEqual({ salesOrderId: 'so-1', number: 'SO-2026-0101', customerRef: 'PO-101', title: 'Jacket', pieces: 5, ordered: null, promised: null })
    expect(byCustomer([])).toEqual([])
  })

  it('the tick boxes: one order; the box beside a customer ticks all its orders, again: none', () => {
    const groups = byCustomer(ORDERS)
    expect([...toggled(new Set(), 'so-1')]).toEqual(['so-1'])
    expect([...toggled(new Set(['so-1']), 'so-1')]).toEqual([])
    expect([...toggledCustomer(new Set(['so-1']), groups[0]!)].sort()).toEqual(['so-1', 'so-2'])
    expect([...toggledCustomer(new Set(['so-1', 'so-2']), groups[0]!)]).toEqual([])
  })
})

describe('owb-ss-lm1a (ship.js officeShip): each order as the prototype draws it', () => {
  it('"NUMBER · what it is": the first style, "+N" with more; "2 of 2 pieces ready · promised …" from the read', () => {
    expect(titleOf({ cells: [cell('x', 1), { ...cell('y', 1), styleName: 'Gloves' }, cell('z', 1)] })).toBe('Jacket +1')
    expect(titleOf({ cells: [] })).toBe('')
    const [row] = byCustomer([{ ...ready('so-9', 'SO-2026-0109', 'A', [cell('c9', 2)]), ordered: 2, shipBy: { day: '2026-12-02' } }])[0]!.orders
    expect(row).toMatchObject({ title: 'Jacket', pieces: 2, ordered: 2, promised: '2026-12-02' })
  })

  it('its own act: Ship… when all is ready, Ship the ready pieces… when some, Plan a shipment… without pack and send, none without the plan right', () => {
    expect(rowActOf({ pieces: 2, ordered: 2 }, { plan: true, send: true })).toEqual({ key: 'act.ship' })
    expect(rowActOf({ pieces: 1, ordered: 3 }, { plan: true, send: true })).toEqual({ key: 'act.shipReady' })
    expect(rowActOf({ pieces: 1, ordered: null }, { plan: true, send: true })).toEqual({ key: 'act.ship' })
    expect(rowActOf({ pieces: 2, ordered: 2 }, { plan: true, send: false })).toEqual({ key: 'act.plan' })
    expect(rowActOf({ pieces: 2, ordered: 2 }, { plan: false, send: false })).toBeNull()
  })

  it('every chip counts its first page ("100+" beyond)', () => {
    expect(chipCountOf({ shipments: [1, 2], nextCursor: null })).toEqual({ n: 2, more: false })
    expect(chipCountWords({ n: 100, more: true })).toBe('100+')
    expect(chipCountWords({ n: 0, more: false })).toBe('0')
    expect(chipCountWords(undefined)).toBeUndefined()
  })
})

describe('One shipment for the n orders: ONE customer only', () => {
  const groups = byCustomer(ORDERS)
  const held = (ids: string[], plan = true) => oneShipmentHeld({ plan, selection: selectionOf(groups, new Set(ids)), busy: false })

  it('nothing ticked waits; two customers never travel together (the button says why); the right first', () => {
    expect(held([])).toEqual({ key: 'held.pick' })
    expect(held(['so-1', 'so-3'])).toEqual({ key: 'held.twoCustomers', params: { count: 2 } })
    expect(held(['so-1', 'so-2'])).toBeNull()
    expect(held(['so-1'], false)).toEqual({ key: 'held.noRight' })
    expect(oneShipmentHeld({ plan: true, selection: selectionOf(groups, new Set(['so-1'])), busy: true })).toEqual({ key: 'held.busy' })
  })

  it('the words: one order "Make a shipment", several "One shipment for the n orders"; the selection counts pieces', () => {
    expect(oneShipmentWords(1)).toEqual({ key: 'act.makeShipment' })
    expect(oneShipmentWords(2)).toEqual({ key: 'act.oneShipment', params: { count: 2 } })
    expect(selectionOf(groups, new Set(['so-1', 'so-2']))).toMatchObject({ orderIds: ['so-1', 'so-2'], pieces: 8 })
  })

  it('the body: the first ticked order first, salesOrderIds when several, every released line, to the customer', () => {
    expect(oneShipmentBody(ORDERS, ['so-1', 'so-2'])).toEqual({
      salesOrderId: 'so-1',
      salesOrderIds: ['so-1', 'so-2'],
      destination: { kind: 'CUSTOMER' },
      lines: [{ workOrderSizeId: 'a1', quantity: 4 }, { workOrderSizeId: 'a1b', quantity: 1 }, { workOrderSizeId: 'a2', quantity: 3 }],
    })
    expect(oneShipmentBody(ORDERS, ['so-2'])).toEqual({ salesOrderId: 'so-2', destination: { kind: 'CUSTOMER' }, lines: [{ workOrderSizeId: 'a2', quantity: 3 }] })
    expect(oneShipmentBody(ORDERS, [])).toBeNull()
    expect(addLinesOf(ORDERS, ['so-2', 'so-1'])).toEqual([{ workOrderSizeId: 'a2', quantity: 3 }, { workOrderSizeId: 'a1', quantity: 4 }, { workOrderSizeId: 'a1b', quantity: 1 }])
  })
})

describe('the shipments part: Open · Shipped · Arrived · All', () => {
  it('each chip\'s filter; an unknown address chip is Open', () => {
    expect(SHIPMENT_CHIPS).toEqual(['open', 'onTheWay', 'arrived', 'all'])
    expect(chipQuery('open')).toEqual({ open: true })
    expect(chipQuery('onTheWay')).toEqual({ status: 'SHIPPED' })
    expect(chipQuery('arrived')).toEqual({ status: 'DELIVERED' })
    expect(chipQuery('all')).toEqual({})
    expect(chipOf('arrived')).toBe('arrived')
    expect(chipOf('nonsense')).toBe('open')
    expect(chipOf(null)).toBe('open')
  })

  it('a row in a few words: the orders it carries (the first alone on an older answer), the day it left else was made', () => {
    const row = { id: 'sh-1', number: 'SEED-SH-0041', status: 'SHIPPED', partyName: 'Brand Alpha', salesOrderId: 'so-1', salesOrderNumber: 'SO-2026-0101', garments: 8, parcels: 2, carrierName: 'GLS', carrierCode: 'gls', shippedAt: '2026-11-25T09:00:00.000Z', createdAt: '2026-11-24T09:00:00.000Z' } as unknown as ShipmentRow
    expect(shipmentLinesOf([row])).toEqual([{ id: 'sh-1', number: 'SEED-SH-0041', status: 'SHIPPED', customer: 'Brand Alpha', orders: ['SO-2026-0101'], garments: 8, parcels: 2, carrier: 'GLS', at: '2026-11-25T09:00:00.000Z', to: { kind: 'customer', name: 'Brand Alpha' }, leftAt: '2026-11-25T09:00:00.000Z', tracking: [], held: false, waitsForCredit: false, leg: null, newLabelsMissing: [], expectedAt: null, arrivedAt: null, deliveredAt: null, pack: null, paper: 'MISSING', weightKg: null, packedAt: null, version: 1, noWayBack: false, noteDay: null, note: null, labelled: false, arrived: false, fetched: false, by: { kind: 'COURIER', name: 'GLS' }, trackingLink: null }])
    // its invoice travels with it: no way back once it left; goods the customer fetches
    expect(shipmentLinesOf([{ ...row, status: 'DELIVERED', transportBy: 'RECIPIENT', invoiceTravels: true } as unknown as ShipmentRow])[0]).toMatchObject({ noWayBack: true, arrived: true, fetched: true })
    // what the page asks of a packed one: its package, its paper, its weight
    expect(shipmentLinesOf([{ ...row, package: { id: 'pack-6', seq: 6 }, ddtRequired: true, ddt: { id: 'ddt-1', number: 'DDT-1' }, grossWeightKg: '4.2000', packedAt: '2026-11-25T08:00:00.000Z', version: 7 } as unknown as ShipmentRow])[0]).toMatchObject({ pack: { id: 'pack-6', seq: 6 }, paper: 'THERE', weightKg: '4.2000', packedAt: '2026-11-25T08:00:00.000Z', version: 7 })
    expect(shipmentLinesOf([{ ...row, ddtRequired: false } as unknown as ShipmentRow])[0]!.paper).toBe('NONE')
    // owb-ss-lm1a (ship.js shRow): its tracking numbers; owr-s3-fin2 (row 25; ship.js:56 destWord): where it goes — the customer's short
    // name, our warehouse, or straight to the brand's customer
    expect(shipmentLinesOf([{ ...row, shipTo: { city: 'Milan', country: 'IT' }, trackingNumbers: ['1Z999'] } as unknown as ShipmentRow])[0]).toMatchObject({ to: { kind: 'customer', name: 'Brand Alpha' }, tracking: ['1Z999'] })
    expect(shipmentLinesOf([{ ...row, partyTradeName: 'Alpha' } as unknown as ShipmentRow])[0]!.to).toEqual({ kind: 'customer', name: 'Alpha' })
    expect(shipmentLinesOf([{ ...row, leg: { warehouseName: 'Milan warehouse', state: 'AT_OUR_WAREHOUSE', arrivedAt: '2026-11-26T09:00:00.000Z', forwardedAt: null } } as unknown as ShipmentRow])[0]).toMatchObject({ to: { kind: 'warehouse', name: 'Milan warehouse' }, leg: 'AT_OUR_WAREHOUSE', arrivedAt: '2026-11-26T09:00:00.000Z' })
    expect(shipmentLinesOf([{ ...row, deliverDirectly: true, shipTo: { city: 'Torino', country: 'IT', name: 'Rider Shop' }, held: true } as unknown as ShipmentRow])[0]).toMatchObject({ to: { kind: 'direct', name: 'Rider Shop' }, held: true })
    const two = { ...row, salesOrders: [{ id: 'so-1', number: 'SO-2026-0101', customerRef: null }, { id: 'so-2', number: 'SO-2026-0102', customerRef: null }], shippedAt: null, carrierName: null } as unknown as ShipmentRow
    expect(shipmentLinesOf([two])[0]).toMatchObject({ orders: ['SO-2026-0101', 'SO-2026-0102'], carrier: 'gls', at: '2026-11-24T09:00:00.000Z', leftAt: null })
  })
})

describe('N33: one filter bar over the orders and the shipments', () => {
  const A = '11111111-1111-4111-8111-111111111111'
  const term = `customer:${A};carrier:gls,SENDER;shipBy:late`

  it('the bar, the tab and Find are the address, and it reads back as it was written; To send is the bare address', () => {
    expect(addressOf(new URLSearchParams(''))).toEqual({ f: '', tab: 'send', q: '' })
    const address = { f: term, tab: 'arrived' as const, q: 'Alpha' }
    expect(addressOf(new URLSearchParams(addressText('/p', address).slice(3)))).toEqual(address)
    expect(addressText('/p', { f: '', tab: 'send', q: '' })).toBe('/p')
  })

  it('an address of before opens its tab; the old warehouse address opens on its own', () => {
    expect(tabOf(null, 'onTheWay')).toBe('way')
    expect(tabOf(null, 'open')).toBe('send')
    expect(tabOf('nonsense', null)).toBe('send')
    expect(addressOf(new URLSearchParams(''), 'warehouse').tab).toBe('warehouse')
    expect(addressOf(new URLSearchParams('tab=way'), 'warehouse').tab).toBe('way')
  })

  it("one term asks both parts: every field of the page's bar is a field of Shipments", () => {
    expect(readTerm(READY_FILTERS, term, () => true).problems).toEqual([])
    expect(readTerm(SHIPMENT_FILTERS, term, () => true).problems).toEqual([])
    const shipments = new Map(SHIPMENT_FILTERS.fields.map((field) => [field.key as string, field.kind as string]))
    for (const field of READY_FILTERS.fields) expect(shipments.get(field.key)).toBe(field.kind)
  })

  it('every page of the orders is read, each with the bar', async () => {
    const asked: unknown[] = []
    const api = { get: async (_path: string, options: { query: Record<string, unknown> }) => (asked.push(options.query), asked.length === 1 ? { orders: [ORDERS[0]], nextCursor: 'next' } : { orders: [ORDERS[1]], nextCursor: null }) } as unknown as ApiClient
    expect((await readyOrders(api, term)).map((order) => order.number)).toEqual(['SO-2026-0103', 'SO-2026-0102'])
    expect(asked).toEqual([{ f: term, cursor: undefined, limit: 200 }, { f: term, cursor: 'next', limit: 200 }])
  })
})

describe('what stands under each tab', () => {
  const line = (over: Partial<ShipmentLine>) => ({ id: 'x', status: 'DRAFT', pack: null, leg: null, held: false, paper: 'MISSING', ...over }) as ShipmentLine

  it('To send: started ones of ours (a package\'s own card shows its), and every packed one; On the way: not what lies in our warehouse', () => {
    const rows = [line({ id: 'a' }), line({ id: 'b', pack: { id: 'p', seq: 1 } }), line({ id: 'c', status: 'PACKED', pack: { id: 'p', seq: 1 } })]
    expect(toSendRows(rows).started.map((row) => row.id)).toEqual(['a'])
    expect(toSendRows(rows).packed.map((row) => row.id)).toEqual(['c'])
    expect(onTheWayRows([line({ id: 'd', status: 'SHIPPED', leg: 'AT_OUR_WAREHOUSE' }), line({ id: 'e', status: 'SHIPPED', leg: 'ON_THE_WAY' })]).map((row) => row.id)).toEqual(['e'])
  })

  it('Find: a customer shows all its orders, a number or a title only its own; the pieces follow', () => {
    const groups = byCustomer(ORDERS)
    expect(foundIn(groups, '')).toHaveLength(2)
    expect(foundIn(groups, 'alpha').map((group) => group.orders.length)).toEqual([2])
    const one = foundIn(groups, '0102')
    expect(one).toHaveLength(1)
    expect(one[0]).toMatchObject({ pieces: 3 })
    expect(foundIn(groups, 'nobody')).toEqual([])
  })

  it('the ticked orders for the window Pack…, in the order they were ticked', () => {
    expect(packOrdersOf(ORDERS, ['so-1', 'so-2'])).toEqual([
      { id: 'so-1', number: 'SO-2026-0101', partyId: 'party-A', lines: [{ workOrderSizeId: 'a1', quantity: 4 }, { workOrderSizeId: 'a1b', quantity: 1 }] },
      { id: 'so-2', number: 'SO-2026-0102', partyId: 'party-A', lines: [{ workOrderSizeId: 'a2', quantity: 3 }] },
    ])
  })
})

describe('"all of them left" is one truck, not every box that waits', () => {
  const line = (id: string, over: Partial<ShipmentRow> = {}) => shipmentLinesOf([{ id, number: id, status: 'PACKED', partyName: 'Alpha S.r.l.', partyTradeName: 'Alpha', salesOrderId: 'so-1', salesOrderNumber: 'SO-1', garments: 1, parcels: 1, transportBy: 'CARRIER', carrierName: 'DHL', carrierCode: null, shippedAt: null, createdAt: '2026-12-01T09:00:00.000Z', ddtRequired: true, ddt: { id: 'd', number: 'DDT-1' }, ...over } as unknown as ShipmentRow])[0]!
  it('one button for each who brings it, when more than one box waits for them', () => {
    const rows = [line('a'), line('b', { carrierName: 'dhl ' }), line('c', { carrierName: 'GLS' }), line('d', { transportBy: 'SENDER' }), line('e', { transportBy: 'SENDER' }), line('f', { transportBy: 'RECIPIENT', partyId: 'p1' }), line('g', { partyId: 'p2', transportBy: 'RECIPIENT', partyTradeName: 'Beta' }), line('h', { ddt: null }), line('i', { held: true })]
    expect(leaveTogether(rows).map((group) => [group.by.kind, group.by.name, group.rows.map((row) => row.id)])).toEqual([
      ['COURIER', 'DHL', ['a', 'b']],
      ['OUR_DRIVER', null, ['d', 'e']],
    ])
  })
  it('one truck stands at one site, and two customers of one name each fetch their own', () => {
    const rows = [
      line('a', { siteId: 's1' }), line('b', { siteId: 's1' }), line('c', { siteId: 's2' }), line('d', { siteId: 's2' }), line('e', { siteId: 's3' }),
      line('f', { transportBy: 'RECIPIENT', siteId: 's1', partyId: 'p1' }), line('g', { transportBy: 'RECIPIENT', siteId: 's1', partyId: 'p2' }), line('h', { transportBy: 'RECIPIENT', siteId: 's1', partyId: 'p2' }),
    ]
    expect(leaveTogether(rows).map((group) => [group.by.kind, group.siteId, group.rows.map((row) => row.id)])).toEqual([
      ['COURIER', 's1', ['a', 'b']],
      ['COURIER', 's2', ['c', 'd']],
      ['THEY_COLLECT', 's1', ['g', 'h']],
    ])
    // One site only: nobody needs its name.
    expect(leaveTogether(rows.slice(0, 2)).map((group) => group.siteId)).toEqual([null])
  })
  it('the customer reads by the name they trade under, never the legal one', () => {
    expect(line('a').customer).toBe('Alpha')
    expect(shipmentLinesOf([{ id: 'z', number: 'z', status: 'PACKED', partyName: 'Alpha S.r.l.', partyTradeName: null, garments: 1, parcels: 1, createdAt: '2026-12-01T09:00:00.000Z' } as unknown as ShipmentRow])[0]!.customer).toBe('Alpha S.r.l.')
  })
})

describe('who a new package may be for', () => {
  it('also a customer whose goods lie only in our warehouse; each customer once, by name', () => {
    const ready = [{ partyId: 'p2', name: 'Seed Racing', companyId: 'c1' }]
    const at = (partyId: string, name: string) => ({ customer: { partyId, name } })
    const sites = [{ companyId: 'c1', atWarehouse: [at('p1', 'Demo Riders'), at('p2', 'Seed Racing')] }, { atWarehouse: [at('p1', 'Demo Riders')] }]
    expect(hasGoods(ready, sites, 'c9')).toEqual([{ partyId: 'p1', name: 'Demo Riders', companyId: 'c1' }, ready[0]])
    expect(hasGoods([], [{ atWarehouse: [at('p3', 'Third')] }], 'c9')).toEqual([{ partyId: 'p3', name: 'Third', companyId: 'c9' }])
  })
})
