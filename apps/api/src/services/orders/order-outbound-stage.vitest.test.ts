/**
 * Outbound v2 (O33 / O35 "Open in Outbound") — the Outbound page an order stands on, by the same rules the pages list
 * their rows by (shipment tabs, tracking Failed / Missing, MCF, FBA).
 */
import { describe, expect, it } from 'vitest'
import { outboundStage, type StageOrder, type StageShipment } from './order-outbound-stage.js'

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
