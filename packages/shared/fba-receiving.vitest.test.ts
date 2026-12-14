import { describe, expect, it } from 'vitest'
import { fbaAmazonAhead, fbaPlanReceiving, isAmazonShippedOrLater, type FbaReceivingShipmentInput } from './fba-receiving'

const item = (productId: string, sent: number, received: number, extra: Partial<FbaReceivingShipmentInput['items'][number]> = {}) =>
  ({ productId, sku: `SKU-${productId}`, msku: `M-${productId}`, fnsku: null, quantitySent: sent, quantityReceived: received, quantityShippedAmazon: null, ...extra })
const shipment = (id: string, status: string, items: FbaReceivingShipmentInput['items'], extra: Partial<FbaReceivingShipmentInput> = {}): FbaReceivingShipmentInput =>
  ({ id, shipmentConfirmationId: `FBA15${id}`, destinationFc: 'MXP5', status, amazonStatus: status, shippedAt: '2026-12-01T10:00:00.000Z', amazonShippedSeenAt: null, receivedSyncedAt: null, items, ...extra })

describe('isAmazonShippedOrLater', () => {
  it('SHIPPED and every later step; never cancelled / deleted / error / working', () => {
    for (const s of ['SHIPPED', 'IN_TRANSIT', 'DELIVERED', 'CHECKED_IN', 'RECEIVING', 'CLOSED', 'receiving']) expect(isAmazonShippedOrLater(s)).toBe(true)
    for (const s of ['WORKING', 'READY_TO_SHIP', 'CANCELLED', 'DELETED', 'ERROR', null, '']) expect(isAmazonShippedOrLater(s)).toBe(false)
  })
})

describe('fbaPlanReceiving', () => {
  it('is null while nothing left', () => {
    expect(fbaPlanReceiving([shipment('A', 'WORKING', [item('p1', 10, 0)], { shippedAt: null, amazonStatus: 'WORKING' })])).toBeNull()
    expect(fbaPlanReceiving([])).toBeNull()
  })

  it('sums per SKU across shipments: sent, received, diff, missing, extra; not final while receiving', () => {
    const r = fbaPlanReceiving([
      shipment('A', 'RECEIVING', [item('p1', 96, 96), item('p2', 72, 58, { fnsku: 'X00P2', quantityShippedAmazon: 72 })], { receivedSyncedAt: '2026-12-10T08:00:00.000Z' }),
      shipment('B', 'IN_TRANSIT', [item('p3', 24, 26)], { receivedSyncedAt: '2026-12-10T09:00:00.000Z' }),
    ])!
    expect(r).toMatchObject({ sent: 192, received: 180, missing: 14, extra: 2, final: false, closedShort: false, syncedAt: '2026-12-10T09:00:00.000Z' })
    expect(r.lines.map(l => [l.sku, l.sent, l.received, l.diff])).toEqual([['SKU-p1', 96, 96, 0], ['SKU-p2', 72, 58, -14], ['SKU-p3', 24, 26, 2]])
    expect(r.lines[1]).toMatchObject({ fnsku: 'X00P2', amazonShipped: 72 })
    expect(r.lines[0].amazonShipped).toBeNull()
  })

  it('one SKU in two shipments: one line, a part per shipment', () => {
    const r = fbaPlanReceiving([shipment('A', 'CLOSED', [item('p1', 10, 10)]), shipment('B', 'CLOSED', [item('p1', 6, 4)])])!
    expect(r.lines).toHaveLength(1)
    expect(r.lines[0]).toMatchObject({ sent: 16, received: 14, diff: -2 })
    expect(r.lines[0].shipments.map(s => [s.shipmentConfirmationId, s.sent, s.received])).toEqual([['FBA15A', 10, 10], ['FBA15B', 6, 4]])
    expect(r).toMatchObject({ final: true, closedShort: true, missing: 2 })
  })

  it('closed in full is final, not short', () => {
    expect(fbaPlanReceiving([shipment('A', 'CLOSED', [item('p1', 5, 5)])])).toMatchObject({ final: true, closedShort: false })
  })
})

describe('fbaAmazonAhead', () => {
  it('a shipment Amazon shows shipped that Nexus did not mark', () => {
    const list = [
      shipment('A', 'SHIPPED', [], { shippedAt: '2026-12-01T00:00:00.000Z', amazonShippedSeenAt: '2026-12-01T01:00:00.000Z' }),
      shipment('B', 'IN_TRANSIT', [], { shippedAt: null, amazonStatus: 'IN_TRANSIT', amazonShippedSeenAt: new Date('2026-12-02T00:00:00.000Z') }),
    ]
    expect(fbaAmazonAhead(list)).toEqual({ shipmentId: 'B', shipmentConfirmationId: 'FBA15B', amazonStatus: 'IN_TRANSIT', since: '2026-12-02T00:00:00.000Z' })
    expect(fbaAmazonAhead(list.slice(0, 1))).toBeNull()
  })
})
