/**
 * The parcels that are ready and still here (Outbound › End of day, and one line of Today): a label, or the own courier's typed
 * number. The count is the sum of the lists that End of day reads, and each own-courier parcel in it is one that "Mark shipped"
 * takes. Real SQL (PGlite, production schema and policies). Invented rows only.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())
import { parcelsStillHere, shipmentsTab } from './shipment-read.service.js'
import { shipShipment } from './ship-shipment.service.js'

const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client as any
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000)
/** id → the order it hangs on (none: a parcel alone) and the parcel. */
const OWN = { carrierCode: 'MANUAL', status: 'PACKED', trackingNumber: 'TEST-1' }
const PARCELS: Record<string, { order?: Record<string, unknown>; parcel: Record<string, unknown> }> = {
  'label-today': { parcel: { status: 'LABEL_PRINTED', labelPrintedAt: ago(3) } },
  'label-friday': { parcel: { status: 'LABEL_PRINTED', labelPrintedAt: ago(70) } },
  'own-ready': { order: {}, parcel: OWN },
  'own-not-packed': { parcel: { ...OWN, status: 'DRAFT' } },
  'own-label-printed': { parcel: { ...OWN, status: 'LABEL_PRINTED', labelPrintedAt: ago(1) } },
  // Not ready, or gone:
  'own-no-number': { parcel: { ...OWN, trackingNumber: null } },
  'own-empty-number': { parcel: { ...OWN, trackingNumber: '' } },
  'own-waits': { order: { shipSnoozeKind: 'HOLD', shipSnoozeReason: 'Test', shipSnoozedUntil: ago(-24) }, parcel: OWN },
  'own-cancel-open': { order: { cancelOpen: 'ASKED' }, parcel: OWN },
  'own-order-cancelled': { order: { status: 'CANCELLED' }, parcel: OWN },
  'own-on-hold': { parcel: { ...OWN, status: 'ON_HOLD' } },
  'own-left': { parcel: { ...OWN, status: 'SHIPPED', shippedAt: ago(1) } },
  'own-trash': { parcel: { ...OWN, deletedAt: ago(1) } },
  'packed-no-label': { parcel: { status: 'PACKED' } },
}
const READY_OWN = ['own-not-packed', 'own-ready']

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    for (const [id, { order, parcel }] of Object.entries(PARCELS)) {
      if (order) await db().order.create({ data: { id: `o-${id}`, channel: 'EBAY', channelOrderId: `T-${id}`, marketplace: 'IT', status: 'PROCESSING', totalPrice: '10', currencyCode: 'EUR', customerName: 'Anna Prova', customerEmail: 'x@example.test', purchaseDate: ago(100), shippingAddress: {}, ...order } })
      await db().shipment.create({ data: { id, carrierCode: 'SENDCLOUD', ...(order ? { orderId: `o-${id}` } : {}), items: { create: [{ sku: 'TEST', quantity: 1 }] }, ...parcel } })
    }
  })
}, 240_000)
afterAll(async () => { await database?.close() })

/** The three reads of End of day (web: end-of-day/_eod/endOfDayModel.ts). */
const lists = () => inside(() => Promise.all([shipmentsTab({ pageSize: 200 }, 'label_printed'), shipmentsTab({ reason: 'NO_PICKUP_48H', pageSize: 200 }, 'exceptions'), shipmentsTab({ carrierCode: 'MANUAL', ownCourier: 'ready', pageSize: 200 }, 'label_to_buy')]))
const ids = (answer: { items: Array<{ id: string }> }) => answer.items.map((row) => row.id).sort()

describe('parcels that are ready and still here', () => {
  it('🔴 Today counts exactly what End of day lists, the own courier too, and nothing twice', async () => {
    const [fresh, old, own] = await lists()
    expect([ids(fresh), ids(old), ids(own)]).toEqual([['label-today', 'own-label-printed'], ['label-friday'], READY_OWN])
    expect([fresh.total, old.total, own.total]).toEqual([2, 1, 2])
    expect(await inside(() => parcelsStillHere())).toEqual({ count: 5, old: 1, own: 3 })
    // The filter narrows the rows only: the count on the tab of Shipments stays the tab's own.
    expect(own.counts.tabs.labelToBuy).toBeGreaterThan(own.total)
  })
  it('another business sees none of them', async () => {
    expect(await inside(() => parcelsStillHere(), 'another-business')).toEqual({ count: 0, old: 0, own: 0 })
  })
  it('🔴 each own-courier parcel of the list is one that Mark shipped takes; the ones left out are refused there, or have no number', async () => {
    for (const id of READY_OWN) expect([id, (await inside(() => shipShipment({ id, source: 'outbound-bulk' }))).outcome]).toEqual([id, 'shipped'])
    for (const id of ['own-waits', 'own-cancel-open', 'own-order-cancelled', 'own-on-hold']) expect([id, (await inside(() => shipShipment({ id, source: 'outbound-bulk' }))).outcome]).toEqual([id, 'refused'])
    expect(await inside(() => parcelsStillHere())).toEqual({ count: 3, old: 1, own: 1 })
  })
})
