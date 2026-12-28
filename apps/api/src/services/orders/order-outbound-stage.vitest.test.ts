/**
 * Outbound v2 (O33 / O35 "Open in Outbound") — the Outbound page an order stands on, by the same rules the pages list
 * their rows by (shipment tabs, tracking Failed / Missing, MCF, FBA).
 */
import { describe, expect, it } from 'vitest'
import { outboundStage, queueStateOf, type StageOrder, type StageShipment } from './order-outbound-stage.js'

const NOW = new Date('2026-12-11T10:00:00Z')
const parcel = (over: Partial<StageShipment> = {}): StageShipment => ({
  status: 'PACKED', trackingNumber: null, shippedAt: null, createdAt: '2026-12-10T08:00:00Z', trackingMessageLogs: [], ...over,
})
const order = (over: Partial<StageOrder> = {}): StageOrder => ({ channel: 'EBAY', fulfillmentMethod: null, shipments: [], mcfShipments: [], ...over })
const stage = (over: Partial<StageOrder> = {}) => outboundStage(order(over), NOW)

describe('outboundStage', () => {
  it('Amazon ships it: FBA, and an Amazon order without merchant evidence (fail closed)', () => {
    expect(stage({ channel: 'AMAZON', fulfillmentMethod: 'FBA' })).toBe('amazon')
    expect(stage({ channel: 'AMAZON', fulfillmentMethod: null })).toBe('amazon')
    expect(stage({ channel: 'AMAZON', fulfillmentMethod: 'FBM' })).toBe('shipQueue')
  })

  it('MCF: a live MCF request (a cancelled one leaves the order to us)', () => {
    expect(stage({ mcfShipments: [{ status: 'PROCESSING' }] })).toBe('mcf')
    expect(stage({ fulfillmentMethod: 'MCF' })).toBe('mcf')
    expect(stage({ mcfShipments: [{ status: 'CANCELLED' }] })).toBe('shipQueue')
  })

  it('no live parcel (none, cancelled or on hold) → the Ship queue', () => {
    expect(stage()).toBe('shipQueue')
    expect(stage({ shipments: [parcel({ status: 'CANCELLED' })] })).toBe('shipQueue')
    expect(stage({ shipments: [parcel({ status: 'ON_HOLD' })] })).toBe('shipQueue')
  })

  it('each Shipments tab by the parcel status', () => {
    for (const status of ['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED']) expect(stage({ shipments: [parcel({ status })] })).toBe('labelToBuy')
    expect(stage({ shipments: [parcel({ status: 'LABEL_PRINTED' })] })).toBe('labelPrinted')
    const sent = { trackingNumber: '0099', shippedAt: '2026-12-10T12:00:00Z', trackingMessageLogs: [{ channel: 'EBAY', status: 'SUCCESS' }] }
    expect(stage({ shipments: [parcel({ status: 'IN_TRANSIT', ...sent })] })).toBe('inTransit')
    expect(stage({ shipments: [parcel({ status: 'DELIVERED', ...sent })] })).toBe('delivered')
    expect(stage({ shipments: [parcel({ status: 'RETURNED', ...sent })] })).toBe('returned')
  })

  it('R-V7: a parcel on the Exceptions tab is never In transit or Label printed (the tab\'s own rule)', () => {
    const sent = { trackingNumber: '0099', shippedAt: '2026-12-10T12:00:00Z', trackingMessageLogs: [{ channel: 'EBAY', status: 'SUCCESS' }] }
    // In transit with a carrier exception scan, a failed upload, or a Sendcloud parcel with no scan for 72 h.
    expect(stage({ shipments: [parcel({ status: 'IN_TRANSIT', ...sent, lastTrackingCode: 'EXCEPTION', lastTrackingAt: '2026-12-11T08:00:00Z' })] })).toBe('exceptions')
    expect(stage({ shipments: [parcel({ status: 'SHIPPED', ...sent, trackingPushError: 'Refused' })] })).toBe('exceptions')
    expect(stage({ shipments: [parcel({ status: 'SHIPPED', ...sent, carrierCode: 'SENDCLOUD', shippedAt: '2026-12-07T12:00:00Z' })] })).toBe('exceptions')
    expect(stage({ shipments: [parcel({ status: 'SHIPPED', ...sent, carrierCode: 'MANUAL', shippedAt: '2026-12-07T12:00:00Z' })] })).toBe('inTransit')
    // A label printed 48 h ago with no pickup; a fresh one stays Label printed.
    expect(stage({ shipments: [parcel({ status: 'LABEL_PRINTED', labelPrintedAt: '2026-12-09T08:00:00Z' })] })).toBe('exceptions')
    expect(stage({ shipments: [parcel({ status: 'LABEL_PRINTED', labelPrintedAt: '2026-12-11T08:00:00Z' })] })).toBe('labelPrinted')
    // RETURNED keeps its own word; a delivered scan after an exception is Delivered.
    expect(stage({ shipments: [parcel({ status: 'RETURNED', ...sent, lastTrackingCode: 'RETURNED_TO_SENDER' })] })).toBe('returned')
    expect(stage({ shipments: [parcel({ status: 'DELIVERED', ...sent, lastTrackingCode: 'EXCEPTION' })] })).toBe('delivered')
    // Work still to do comes first: a parcel to buy beats an exception.
    expect(stage({ shipments: [parcel({ status: 'IN_TRANSIT', ...sent, lastTrackingCode: 'EXCEPTION' }), parcel({ status: 'PACKED' })] })).toBe('labelToBuy')
  })

  it('a failed or dead upload → Tracking failed, before every other parcel state', () => {
    const failed = parcel({ status: 'SHIPPED', trackingNumber: '1', trackingMessageLogs: [{ channel: 'EBAY', status: 'DEAD_LETTER' }] })
    expect(stage({ shipments: [failed, parcel({ status: 'PACKED' })] })).toBe('trackingFailed')
    expect(stage({ shipments: [parcel({ status: 'SHIPPED', trackingMessageLogs: [{ channel: 'EBAY', status: 'FAILED' }] })] })).toBe('trackingFailed')
  })

  it('Tracking missing: left with a number, no upload row for its channel, inside the Missing tab window', () => {
    const left = { status: 'SHIPPED', trackingNumber: '0099', shippedAt: '2026-12-10T12:00:00Z' }
    expect(stage({ shipments: [parcel(left)] })).toBe('trackingMissing')
    // An upload for another channel does not count; no number, an old parcel or a channel with no upload: not missing.
    expect(stage({ shipments: [parcel({ ...left, trackingMessageLogs: [{ channel: 'SHOPIFY', status: 'SUCCESS' }] })] })).toBe('trackingMissing')
    expect(stage({ shipments: [parcel({ ...left, trackingNumber: ' ' })] })).toBe('inTransit')
    expect(stage({ shipments: [parcel({ ...left, shippedAt: '2026-10-01T12:00:00Z' })] })).toBe('inTransit')
    expect(stage({ channel: 'WOOCOMMERCE', shipments: [parcel(left)] })).toBe('inTransit')
    // Work still to do comes first: a parcel to buy beats a missing upload.
    expect(stage({ shipments: [parcel(left), parcel({ status: 'PACKED' })] })).toBe('labelToBuy')
  })
})

describe('queueStateOf (lead L6: the Orders list says the Ship queue tab, never "Processing")', () => {
  const ready = { readyIds: new Set(['o1']), shortIds: new Set(['o2']) }
  const row = (id: string, over: { shipSnoozedUntil?: string | null; shipments?: Array<{ status: string }> } = {}) => ({ id, shipments: [], ...over })

  it('ready / waiting from the queue\'s own stock read', () => {
    expect(queueStateOf(row('o1'), 'shipQueue', ready, NOW)).toBe('ready')
    expect(queueStateOf(row('o2'), 'shipQueue', ready, NOW)).toBe('waiting')
  })

  it('on hold (a live parcel ON_HOLD) and snoozed win over the stock read; a past snooze does not count', () => {
    expect(queueStateOf(row('o1', { shipments: [{ status: 'ON_HOLD' }] }), 'shipQueue', ready, NOW)).toBe('held')
    expect(queueStateOf(row('o1', { shipSnoozedUntil: '2026-12-11T12:00:00Z' }), 'shipQueue', ready, NOW)).toBe('snoozed')
    expect(queueStateOf(row('o1', { shipSnoozedUntil: '2026-12-11T09:00:00Z' }), 'shipQueue', ready, NOW)).toBe('ready')
  })

  it('🔴 an order without a parcel that a person holds is on hold, as its tab says; one that waits for the buyer or the channel is snoozed', () => {
    const at = (over: object) => queueStateOf({ ...row('o1'), ...over } as never, 'shipQueue', ready, NOW)
    expect(at({ shipSnoozeKind: 'UNTIL_RELEASED' })).toBe('held')
    expect(at({ shipSnoozeKind: 'HOLD', shipSnoozedUntil: '2026-12-11T12:00:00Z' })).toBe('held')
    expect(at({ shipSnoozeKind: 'SIZE_CHECK', shipSnoozedUntil: '2026-12-11T12:00:00Z' })).toBe('snoozed')
    expect(at({ shipSnoozeKind: 'UNTIL_RELEASED', cancelOpen: 'ASKED' })).toBe('snoozed')
  })

  it('no word it cannot back: off the queue, no stock read, or an order the read does not hold', () => {
    expect(queueStateOf(row('o1'), 'labelToBuy', ready, NOW)).toBeNull()
    expect(queueStateOf(row('o1'), 'shipQueue', null, NOW)).toBeNull()
    expect(queueStateOf(row('o9'), 'shipQueue', ready, NOW)).toBeNull()
  })
})
