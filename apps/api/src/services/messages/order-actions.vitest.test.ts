/**
 * Messages — what the buttons beside a chat may do with the parcel, and what the panel says about a wait. Pure: the rules of
 * the wait itself are order-wait.ts; here only that the chat never offers what Fulfillment then refuses or silently skips.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../db.js', () => ({ default: {} }))

import { WAITING_FOR_STOCK } from '../fulfillment/part-shipment.service.js'
import { actionsOf, orderView, type PanelOrder } from './order-panel.js'

const NOW = new Date('2027-01-07T12:00:00Z')
const inHours = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000)
const parcel = (status: string, over: Record<string, unknown> = {}) => ({ status, trackingNumber: null, trackingUrl: null, trackingCarrier: null, carrierCode: 'SENDCLOUD', labelPrintedAt: null, labelUrl: null, heldReason: null, shippedAt: null, ...over })
const order = (over: Record<string, unknown> = {}): PanelOrder => ({
  id: 'o', channel: 'SHOPIFY', marketplace: 'IT', channelOrderId: '1001', status: 'PROCESSING', totalPrice: '10.00', currencyCode: 'EUR', purchaseDate: NOW, createdAt: NOW, shipByDate: inHours(30), shippedAt: null, deliveredAt: null, deliveredAtSource: null, cancelledAt: null,
  fulfillmentMethod: null, customerId: null, customerName: 'Testa', customerEmail: 'testa@example.test', shippingAddress: {}, shippingAddressOverride: null, ebayMetadata: null, shipSnoozedUntil: null, shipSnoozeKind: null, shipSnoozeReason: null, items: [], shipments: [], mcfShipments: [], returns: [], ...over,
}) as unknown as PanelOrder
const says = (over: Record<string, unknown> = {}) => { const { hold, release } = actionsOf(order(over), NOW); return [hold.held, release.held] }
const FREE = null
const NOT_WAITING = 'The parcel does not wait.'

describe('Hold and Release', () => {
  it.each([
    ['nothing stands still', {}, FREE, NOT_WAITING],
    ['the parcel waits for the buyer', { shipSnoozedUntil: inHours(5), shipSnoozeKind: 'SIZE_CHECK' }, 'The parcel waits already.', FREE],
    ['the wait is over', { shipSnoozedUntil: inHours(-1), shipSnoozeKind: 'HOLD' }, FREE, NOT_WAITING],
    ['only hidden from the queue: it may still be held', { shipSnoozedUntil: inHours(5) }, FREE, NOT_WAITING],
    ['a person holds the parcel', { shipments: [parcel('ON_HOLD', { heldReason: 'Buyer asked to wait' })] }, 'The parcel waits already.', FREE],
    ['it waits for stock', { shipments: [parcel('ON_HOLD', { heldReason: WAITING_FOR_STOCK })] }, 'The parcel waits already.', 'The parcel waits for stock.'],
    ['a paid label is not written down', { shipments: [parcel('ON_HOLD', { heldReason: 'Label bought at the carrier but not recorded: x' })] }, 'The parcel waits already.', 'A paid label is not written down. Settle it in Shipping first.'],
    ['no ship-by time', { shipByDate: null }, 'This order has no ship-by time, so Nexus does not know when the wait must end.', NOT_WAITING],
    ['it must ship in 2 hours', { shipByDate: inHours(2) }, 'It must ship within 2 hours: there is no time left to wait.', NOT_WAITING],
    // A parcel that stands here is held without an end: no clock is asked, so a late order can wait for its goods too.
    ['it is late, and its parcel is here', { shipByDate: inHours(-50), shipments: [parcel('DRAFT')] }, FREE, NOT_WAITING],
    ['it must ship in 2 hours, and its parcel is here', { shipByDate: inHours(2), shipments: [parcel('PICKED')] }, FREE, NOT_WAITING],
    // No parcel yet: the order itself is held until a person releases it (order-wait.ts UNTIL_RELEASED, 28 December 2026).
    ['it is late and has no parcel', { shipByDate: inHours(-50) }, FREE, NOT_WAITING],
    ['it is late, and its only parcel was cancelled', { shipByDate: inHours(-50), shipments: [parcel('CANCELLED')] }, FREE, NOT_WAITING],
    ['it is late, and a person holds it until Release', { shipByDate: inHours(-50), shipSnoozeKind: 'UNTIL_RELEASED', shipSnoozeReason: 'Wait for stock' }, 'The parcel waits already.', FREE],
    ['it is late, and its label is printed', { shipByDate: inHours(-50), shipments: [parcel('LABEL_PRINTED')] }, 'It is late, and its parcel can no longer be held.', NOT_WAITING],
    ['it has left', { status: 'SHIPPED' }, 'The parcel has left.', 'The parcel has left.'],
    ['Amazon ships it', { channel: 'AMAZON', fulfillmentMethod: 'FBA' }, 'Amazon ships this order: nobody can hold it.', NOT_WAITING],
  ])('%s', (_name, over, hold, release) => expect(says(over)).toEqual([hold, release]))
})

describe('the wait in the panel', () => {
  it('ends at the latest 2 hours before ship-by, whatever the column says; "hide until" stops no parcel', () => {
    expect(orderView(order({ shipSnoozedUntil: inHours(40), shipSnoozeKind: 'HOLD', shipSnoozeReason: 'Colour?' }), [], NOW).wait).toEqual({ kind: 'HOLD', reason: 'Colour?', until: inHours(28).toISOString(), stopsParcel: true })
    expect(orderView(order({ shipSnoozedUntil: inHours(40) }), [], NOW).wait).toEqual({ kind: null, reason: 'Hidden from the Ship queue.', until: inHours(40).toISOString(), stopsParcel: false })
    expect(orderView(order({ shipSnoozedUntil: inHours(40), shipSnoozeKind: 'HOLD', shipByDate: inHours(1) }), [], NOW).wait).toBeNull()
    expect(orderView(order({ shipSnoozeKind: 'UNTIL_RELEASED', shipSnoozeReason: 'Wait for stock', shipByDate: inHours(-50) }), [], NOW).wait, 'held until Release: no end').toEqual({ kind: 'UNTIL_RELEASED', reason: 'On hold: Wait for stock', until: null, stopsParcel: true })
  })
})
