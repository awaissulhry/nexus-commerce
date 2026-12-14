/**
 * Outbound visual pass B3b — the receiving sync (Amazon's v0 getShipmentItemsByShipmentId → FBAShipmentItem) and the
 * poll's "Amazon shows it shipped, Nexus did not mark it" flag.
 *
 *   - partial → full receipts land as absolute numbers (msku, fnsku, Amazon's shipped, receivedAt); a rerun changes
 *     nothing and publishes nothing; a plan shipment that changed publishes `fba.plan_changed`;
 *   - an unknown SKU is counted and never recorded; an older backfilled shipment with no items gets its rows;
 *   - a CLOSED shipment gets one final read; a throttled Amazon stops the tick; the 41st shipment waits a tick;
 *   - the poll flags a plan shipment Amazon shows shipped (`amazonShippedSeenAt`, once) and moves no stock, marks
 *     nothing shipped;
 *   - the plan read returns Amazon's status, received per line, the receiving block and the flag.
 *
 * Real SQL (PGlite with the production schema and row-level security); Amazon is the fake (`FakeAmazon`), the v0
 * getShipments of the status poll a stub.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
const amazon = vi.hoisted(() => ({ statuses: {} as Record<string, string> }))
vi.mock('../services/fba-inbound.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/fba-inbound.service.js')>()),
  isFbaInboundConfigured: vi.fn(async () => true),
  getInboundShipmentsBatch: vi.fn(async ({ shipmentIdList }: { shipmentIdList: string[] }) => ({
    shipments: shipmentIdList.filter(id => amazon.statuses[id]).map(id => ({ ShipmentId: id, ShipmentStatus: amazon.statuses[id] })),
  })),
}))
vi.mock('../services/listings/reported-sku.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/listings/reported-sku.js')>()),
  // No connected account in this database: the fake answers for its own.
  amazonAccountIdFor: vi.fn(async () => null),
}))

import { FBA_RECEIVING_MAX_SHIPMENTS, syncFbaReceiving } from './fba-receiving-sync.js'
import { runFbaStatusPoll } from './fba-status-poll.job.js'
import { FakeAmazon } from '../services/fba-inbound/fake-amazon.js'
import { setInboundTransportForTests } from '../clients/amazon-fba-inbound-v2.client.js'
import { planViewIn } from '../services/fba-inbound/read.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const MARKET = 'A1PA6795UKMFR9'
const ids = { a: '', b: '', c: '', plan: '', s1: '', ready: '', r1: '', old: '' }
let fake: FakeAmazon

const items = (shipmentId: string) => inside(() => db().fBAShipmentItem.findMany({ where: { shipmentId }, orderBy: { productId: 'asc' } }))
const itemOf = async (shipmentId: string, productId: string) => (await items(shipmentId)).find(i => i.productId === productId)!
const shipmentRow = (id: string) => inside(() => db().fBAShipment.findUniqueOrThrow({ where: { id } }))
const eventCount = (planId: string) => inside(() => db().eventOutbox.count({ where: { type: 'fba.plan_changed', subject: planId } }))
const sync = (options?: Parameters<typeof syncFbaReceiving>[0]) => inside(() => syncFbaReceiving(options))

beforeAll(async () => {
  process.env.AMAZON_MARKETPLACE_ID = MARKET
  database = await formulaDatabase()
  await inside(async () => {
    ids.a = (await db().product.create({ data: { sku: 'TEST-RCV-A', name: 'Test A', basePrice: '10.00', totalStock: 0 } })).id
    ids.b = (await db().product.create({ data: { sku: 'TEST-RCV-B', name: 'Test B', basePrice: '10.00', totalStock: 0 } })).id
    ids.c = (await db().product.create({ data: { sku: 'TEST-RCV-C', name: 'Test C', basePrice: '10.00', totalStock: 0 } })).id
    ids.plan = (await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status: 'SHIPPED', currentStep: 'TRACKING', planId: 'wf-test-rcv', channelConnectionId: 'acct-rcv', marketplaceId: MARKET } as never })).id
    for (const [product, msku] of [[ids.a, 'MSKU-A'], [ids.b, 'MSKU-B']]) {
      await db().fbaInboundPlanLine.create({ data: { planRowId: ids.plan, productId: product, msku, quantity: 10, looseUnits: 10, prepOwner: 'SELLER', labelOwner: 'SELLER', shippedQuantity: 10 } })
    }
    ids.s1 = (await db().fBAShipment.create({ data: { shipmentId: 'FBA15RCV001', destinationFC: 'MXP5', status: 'IN_TRANSIT', amazonStatus: 'IN_TRANSIT', planRowId: ids.plan, shippedAt: new Date('2026-12-01T10:00:00Z') } as never })).id
    await db().fBAShipmentItem.create({ data: { shipmentId: ids.s1, productId: ids.a, quantitySent: 10 } })
    await db().fBAShipmentItem.create({ data: { shipmentId: ids.s1, productId: ids.b, quantitySent: 10 } })
  })
})
afterAll(async () => {
  setInboundTransportForTests(null)
  await database?.close()
})
beforeEach(() => {
  fake = new FakeAmazon({ script: { v0Shipments: {} } })
  setInboundTransportForTests(fake.transport)
})

describe('syncFbaReceiving — a plan shipment', () => {
  it('partial receipts: absolute numbers, ids, receivedAt only where received moved; one event; the plan account and market', async () => {
    fake.script.v0Shipments!.FBA15RCV001 = [{ msku: 'MSKU-A', shipped: 10, received: 4, fnsku: 'X00AAA' }, { msku: 'MSKU-B', shipped: 10, received: 0, fnsku: 'X00BBB' }]
    const before = await eventCount(ids.plan)
    const result = await sync()
    expect(result).toMatchObject({ scanned: 1, changed: 1, unknownSkus: 0, errors: 0 })
    const call = fake.calls('getShipmentItemsByShipmentId')[0]
    expect(call).toMatchObject({ accountId: 'acct-rcv', query: { MarketplaceId: MARKET } })
    const a = await itemOf(ids.s1, ids.a)
    expect(a).toMatchObject({ quantitySent: 10, quantityReceived: 4, quantityShippedAmazon: 10, msku: 'MSKU-A', fnsku: 'X00AAA' })
    expect(a.receivedAt).toBeInstanceOf(Date)
    const b = await itemOf(ids.s1, ids.b)
    expect(b).toMatchObject({ quantityReceived: 0, msku: 'MSKU-B', receivedAt: null })
    expect((await shipmentRow(ids.s1)).receivedSyncedAt).toBeInstanceOf(Date)
    expect(await eventCount(ids.plan)).toBe(before + 1)
    const product = await inside(() => db().product.findUniqueOrThrow({ where: { id: ids.a } }))
    expect(product.fnsku).toBe('X00AAA')
  })

  it('full receipts, then a rerun changes nothing and publishes nothing', async () => {
    fake.script.v0Shipments!.FBA15RCV001 = [{ msku: 'MSKU-A', shipped: 10, received: 10, fnsku: 'X00AAA' }, { msku: 'MSKU-B', shipped: 10, received: 9, fnsku: 'X00BBB' }]
    expect(await sync()).toMatchObject({ scanned: 1, changed: 1 })
    expect((await itemOf(ids.s1, ids.a)).quantityReceived).toBe(10)
    expect((await itemOf(ids.s1, ids.b)).quantityReceived).toBe(9)
    const events = await eventCount(ids.plan)
    const rows = await items(ids.s1)
    expect(await sync()).toMatchObject({ scanned: 1, changed: 0, unchanged: 1 })
    expect(await eventCount(ids.plan)).toBe(events)
    expect((await items(ids.s1)).map(i => [i.quantityReceived, i.receivedAt?.getTime()])).toEqual(rows.map(i => [i.quantityReceived, i.receivedAt?.getTime()]))
  })

  it('an unknown SKU is counted, logged and never recorded', async () => {
    fake.script.v0Shipments!.FBA15RCV001 = [{ msku: 'MSKU-A', shipped: 10, received: 10, fnsku: 'X00AAA' }, { msku: 'MSKU-B', shipped: 10, received: 9, fnsku: 'X00BBB' }, { msku: 'NOBODY-HAS-THIS', shipped: 3, received: 3 }]
    expect(await sync()).toMatchObject({ unknownSkus: 1, changed: 0 })
    expect(await items(ids.s1)).toHaveLength(2)
  })

  it('a throttled Amazon stops the tick: nothing written, read again next tick', async () => {
    fake.script.throttle = { getShipmentItemsByShipmentId: 1 }
    const synced = (await shipmentRow(ids.s1)).receivedSyncedAt
    expect(await sync()).toMatchObject({ scanned: 0, errors: 1 })
    expect((await shipmentRow(ids.s1)).receivedSyncedAt).toEqual(synced)
  })

  it('a shipment that turned CLOSED gets one final read, then no more', async () => {
    fake.script.v0Shipments!.FBA15RCV001 = [{ msku: 'MSKU-A', shipped: 10, received: 10 }, { msku: 'MSKU-B', shipped: 10, received: 8 }]
    await inside(() => db().fBAShipment.update({ where: { id: ids.s1 }, data: { status: 'CLOSED', amazonStatus: 'CLOSED', amazonStatusAt: new Date(Date.now() + 1000) } }))
    expect(await sync({ now: new Date(Date.now() + 2000) })).toMatchObject({ scanned: 1, changed: 1 })
    expect((await itemOf(ids.s1, ids.b)).quantityReceived).toBe(8)
    expect(await sync({ now: new Date(Date.now() + 3000) })).toMatchObject({ scanned: 0 })
  })

  it('the plan read: Amazon status, received per shipment, the receiving block per SKU', async () => {
    const view = await inside(() => planViewIn(db() as never, ids.plan))
    expect(view!.shipments[0]).toMatchObject({ amazonStatus: 'CLOSED', received: 18, units: 20 })
    expect(view!.receiving).toMatchObject({ sent: 20, received: 18, missing: 2, extra: 0, final: true, closedShort: true })
    expect(view!.receiving!.lines.map(l => [l.sku, l.msku, l.sent, l.received, l.diff])).toEqual([
      ['TEST-RCV-A', 'MSKU-A', 10, 10, 0], ['TEST-RCV-B', 'MSKU-B', 10, 8, -2],
    ])
    expect(view!.amazonAhead).toBeNull()
  })
})

describe('syncFbaReceiving — an older backfilled shipment', () => {
  it('gets its item rows from Amazon (quantitySent = QuantityShipped), matched by the product SKU', async () => {
    ids.old = (await inside(() => db().fBAShipment.create({ data: { shipmentId: 'FBA15OLD0001', destinationFC: 'FCO1', status: 'RECEIVING' } as never }))).id
    fake.script.v0Shipments!.FBA15OLD0001 = [{ msku: 'TEST-RCV-C', shipped: 12, received: 5, fnsku: 'X00CCC' }, { msku: 'UNKNOWN-OLD', shipped: 1 }]
    const result = await sync()
    expect(result).toMatchObject({ scanned: 1, changed: 1, unknownSkus: 1 })
    expect(fake.calls('getShipmentItemsByShipmentId')[0].accountId).toBe('fake-amazon-account')
    const rows = await items(ids.old)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ productId: ids.c, quantitySent: 12, quantityShippedAmazon: 12, quantityReceived: 5, msku: 'TEST-RCV-C', fnsku: 'X00CCC' })
  })
})

describe('runFbaStatusPoll — Amazon shows shipped, Nexus did not mark it (plan §6.1)', () => {
  it('flags it once with amazonShippedSeenAt; never marks shipped, never moves stock, the plan keeps READY_TO_SHIP', async () => {
    await inside(async () => {
      ids.ready = (await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status: 'READY_TO_SHIP', currentStep: 'TRACKING', planId: 'wf-test-ready-rcv', channelConnectionId: 'acct-rcv', marketplaceId: MARKET } as never })).id
      await db().fbaInboundPlanLine.create({ data: { planRowId: ids.ready, productId: ids.a, msku: 'MSKU-A', quantity: 4, looseUnits: 4, prepOwner: 'SELLER', labelOwner: 'SELLER' } })
      ids.r1 = (await db().fBAShipment.create({ data: { shipmentId: 'FBA15READY02', destinationFC: 'MXP5', status: 'WORKING', planRowId: ids.ready } as never })).id
      await db().fBAShipmentItem.create({ data: { shipmentId: ids.r1, productId: ids.a, quantitySent: 4 } })
    })
    fake.script.v0Shipments!.FBA15READY02 = [{ msku: 'MSKU-A', shipped: 4, received: 0 }]
    fake.script.v0Shipments!.FBA15OLD0001 = [{ msku: 'TEST-RCV-C', shipped: 12, received: 5 }]
    amazon.statuses = { FBA15READY02: 'IN_TRANSIT', FBA15OLD0001: 'RECEIVING' }
    const movements = await inside(() => db().stockMovement.count())
    const result = await inside(() => runFbaStatusPoll())
    expect(result.errors).toBe(0)
    expect(result.receiving).toMatchObject({ errors: 0 })
    const row = await shipmentRow(ids.r1)
    expect(row.amazonShippedSeenAt).toBeInstanceOf(Date)
    expect(row.shippedAt).toBeNull()
    expect(row.status).toBe('IN_TRANSIT')
    expect(await inside(() => db().stockMovement.count())).toBe(movements)
    expect((await inside(() => db().fbaInboundPlanV2.findFirstOrThrow({ where: { id: ids.ready } }))).status).toBe('READY_TO_SHIP')

    // First seen stays the first time.
    const first = row.amazonShippedSeenAt!.getTime()
    await inside(() => runFbaStatusPoll())
    expect((await shipmentRow(ids.r1)).amazonShippedSeenAt!.getTime()).toBe(first)

    const view = await inside(() => planViewIn(db() as never, ids.ready))
    expect(view!.amazonAhead).toEqual({ shipmentId: ids.r1, shipmentConfirmationId: 'FBA15READY02', amazonStatus: 'IN_TRANSIT', since: new Date(first).toISOString() })
    expect(view!.receiving).toMatchObject({ sent: 4, received: 0, missing: 4, final: false })
    expect(view!.shipments[0].amazonShippedSeenAt).toBe(new Date(first).toISOString())
  })

  it('a shipment a person marked shipped, or one of no plan, is never flagged', async () => {
    expect((await shipmentRow(ids.s1)).amazonShippedSeenAt).toBeNull()
    expect((await shipmentRow(ids.old)).amazonShippedSeenAt).toBeNull()
  })
})

describe('syncFbaReceiving — at most 40 a tick', () => {
  it('the 41st shipment waits a tick; the next tick reads it first', async () => {
    await inside(() => db().fBAShipment.updateMany({ data: { status: 'CLOSED', amazonStatusAt: null } }))
    const made: string[] = []
    await inside(async () => {
      for (let n = 0; n < FBA_RECEIVING_MAX_SHIPMENTS + 1; n++) {
        const id = `FBA15MANY${String(n).padStart(3, '0')}`
        made.push(id)
        await db().fBAShipment.create({ data: { shipmentId: id, destinationFC: 'MXP5', status: 'IN_TRANSIT' } as never })
      }
    })
    for (const id of made) fake.script.v0Shipments![id] = []
    expect(await sync()).toMatchObject({ scanned: FBA_RECEIVING_MAX_SHIPMENTS, errors: 0 })
    const firstTick = new Set(fake.calls('getShipmentItemsByShipmentId').map(c => c.path.split('/')[5]))
    expect(firstTick.size).toBe(FBA_RECEIVING_MAX_SHIPMENTS)
    const waiting = made.filter(id => !firstTick.has(id))
    expect(waiting).toHaveLength(1)
    fake.requests.length = 0
    await sync({ maxShipments: 1 })
    expect(fake.calls('getShipmentItemsByShipmentId').map(c => c.path.split('/')[5])).toEqual(waiting)
  })

  it('NEXUS_FBA_RECEIVING_SYNC=0 turns it off', async () => {
    process.env.NEXUS_FBA_RECEIVING_SYNC = '0'
    try {
      expect(await sync()).toMatchObject({ scanned: 0 })
      expect(fake.requests).toHaveLength(0)
    } finally {
      delete process.env.NEXUS_FBA_RECEIVING_SYNC
    }
  })
})
