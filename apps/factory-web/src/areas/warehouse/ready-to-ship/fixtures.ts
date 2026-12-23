import { defineDesignScreen } from '../../../lib/design/design-screen'
import type { CustomerGroup, ShipmentLine } from './model'
import { ReadyToShipView, type ReadyToShipViewModel } from './view/ReadyToShipView'

/**
 * Shipping in the design index (`/design/SCR-owb-ready-to-ship`): To send (orders nobody asked for, what is started, what waits for the
 * driver), one customer ticked, two customers ticked (the button says why), a planner, a reader, nothing ready, a part that failed, and the
 * tab On the way. Made-up data only.
 */

const GROUPS: readonly CustomerGroup[] = [
  {
    partyId: 'party-a',
    code: 'C-ALPHA',
    name: 'Brand Alpha',
    pieces: 9,
    orders: [
      { salesOrderId: 'so-1', number: 'SO-2026-0101', customerRef: 'PO-ALPHA-12', title: 'Club jacket', pieces: 5, ordered: 5, promised: '2026-12-02' },
      { salesOrderId: 'so-2', number: 'SO-2026-0102', customerRef: null, title: 'Race gloves +1', pieces: 4, ordered: 10, promised: null },
    ],
  },
  { partyId: 'party-b', code: 'C-BETA', name: 'Brand Beta', pieces: 12, orders: [{ salesOrderId: 'so-3', number: 'SO-2026-0103', customerRef: 'PO-BETA-7', title: 'Leather suit', pieces: 12, ordered: 12, promised: '2026-11-30' }] },
]
const ship = (over: Partial<ShipmentLine>): ShipmentLine => ({ newLabelsMissing: [], id: 'sh-1', siteId: 'site-1', partyId: 'party-1', number: 'SH-2026-0041', status: 'DRAFT', customer: 'Brand Alpha', orders: ['SO-2026-0099'], garments: 6, parcels: 1, carrier: null, at: '2026-11-27T09:00:00.000Z', to: { kind: 'customer', name: 'Brand Alpha' }, leftAt: null, tracking: [], held: false, leg: null, expectedAt: null, arrivedAt: null, deliveredAt: null, noWayBack: false, noteDay: null, note: null, labelled: false, arrived: false, fetched: false, by: { kind: 'COURIER', name: 'GLS' }, trackingLink: null, pack: null, paper: 'MISSING', weightKg: null, packedAt: null, version: 1, ...over })
const SHIPS: readonly ShipmentLine[] = [
  ship({}),
  ship({ id: 'sh-2', number: 'SH-2026-0040', status: 'PACKED', customer: 'Brand Beta', orders: ['SO-2026-0098', 'SO-2026-0097'], garments: 20, parcels: 3, carrier: 'GLS', to: { kind: 'customer', name: 'Brand Beta' }, tracking: ['1Z999AA10123456784'], paper: 'THERE', weightKg: '21.4000', packedAt: '2026-11-26T09:00:00.000Z' }),
  ship({ id: 'sh-3', number: 'SH-2026-0039', status: 'PACKED', customer: 'Brand Alpha', garments: 1, carrier: 'GLS', pack: { id: 'pack-6', seq: 6 }, weightKg: '3.2000', packedAt: '2026-11-26T10:00:00.000Z' }),
  ship({ id: 'sh-4', number: 'SH-2026-0038', status: 'PACKED', customer: 'Brand Alpha', garments: 2, carrier: 'GLS', paper: 'THERE', weightKg: '4.0000', packedAt: '2026-11-26T11:00:00.000Z' }),
]
const WAY: readonly ShipmentLine[] = [
  ship({ id: 'sh-5', number: 'SH-2026-0030', status: 'SHIPPED', customer: 'Brand Beta', carrier: 'GLS', paper: 'THERE', leftAt: '2026-11-25T14:00:00.000Z', expectedAt: '2026-11-28T09:00:00.000Z', tracking: ['1Z999AA10123456700'] }),
  ship({ id: 'sh-6', number: 'SH-2026-0029', status: 'SHIPPED', to: { kind: 'warehouse', name: 'Seedport warehouse' }, leg: 'ON_THE_WAY', paper: 'THERE', leftAt: '2026-11-24T14:00:00.000Z' }),
]
const base: ReadyToShipViewModel = {
  prefix: '/w/DEMO',
  plan: true,
  groups: { state: 'ready', value: GROUPS },
  ticked: new Set(),
  picked: { orders: 0, customers: 0, pieces: 0 },
  send: true,
  one: { words: { key: 'act.makeShipment' }, held: { key: 'held.pick' } },
  drafts: [],
  busy: false,
  problem: null,
  pack: true,
  mayTakeBack: true,
  tab: 'send',
  shipments: { state: 'ready', value: SHIPS },
  counts: { send: { n: 7, more: false }, way: { n: 2, more: false }, warehouse: { n: 1, more: false } },
}

export const designScreen = defineDesignScreen<ReadyToShipViewModel>({
  screen: 'SCR-owb-ready-to-ship',
  title: 'Shipping: to send, on the way, in our warehouse, arrived, all',
  view: ReadyToShipView,
  cases: [
    { id: 'normal', label: 'Two customers, nothing ticked', model: base, note: 'The act waits: "Tick the orders of one customer".' },
    {
      id: 'one-customer',
      label: 'Two orders of Brand Alpha ticked',
      model: { ...base, ticked: new Set(['so-1', 'so-2']), picked: { orders: 2, customers: 1, pieces: 9 }, one: { words: { key: 'act.together', params: { count: 2 } }, held: null }, drafts: [{ shipmentId: 'sh-1', number: 'SH-2026-0041' }] },
      note: 'One shipment for the 2 orders, and Add to SH-2026-0041 (a draft of Brand Alpha).',
    },
    {
      id: 'two-customers',
      label: 'Orders of two customers ticked',
      model: { ...base, ticked: new Set(['so-1', 'so-3']), picked: { orders: 2, customers: 2, pieces: 17 }, one: { words: { key: 'act.oneShipment', params: { count: 2 } }, held: { key: 'held.twoCustomers', params: { count: 2 } } } },
      note: 'The button stays and says why: two customers never travel in one shipment.',
    },
    { id: 'plan-only', label: 'A planner without pack and send', model: { ...base, send: false, pack: false, mayTakeBack: false }, note: 'Each order says Plan a shipment… (walk 57).' },
    { id: 'read-only', label: 'A reader without the plan right', model: { ...base, plan: false, send: false, pack: false, mayTakeBack: false }, note: 'No tick boxes, no acts.' },
    { id: 'empty', label: 'Nothing is ready', model: { ...base, groups: { state: 'ready', value: [] }, shipments: { state: 'ready', value: [] }, counts: { send: { n: 0, more: false }, way: { n: 0, more: false } } } },
    { id: 'way', label: 'On the way', model: { ...base, tab: 'way', shipments: { state: 'ready', value: WAY } } },
    { id: 'failed', label: 'The orders could not be read', model: { ...base, groups: { state: 'failed', problem: 'problem.read.unavailable' } } },
  ],
})
