/**
 * An order that a person must look at first (orders/order-facts.ts `askFirst`) is said on every list of Outbound that has a button for many:
 * the Ship queue, Shipments, the prices of labels, the pick list, the parcel on the station. Always one read for the whole page.
 * Real SQL (PGlite, production schema and policies). Invented people and things only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../sendcloud/index.js', () => ({
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  listShippingMethods: vi.fn(async (_c: unknown, { toCountry }: { toCountry: string }) => (toCountry === 'IT' ? [{ id: 3001, name: 'Standard', carrier: 'BRT', price: 5.1, minWeightKg: 0, maxWeightKg: 5 }] : [])),
}))
const reads = vi.hoisted(() => ({ asked: [] as string[][] }))
vi.mock('../orders/order-facts.js', async (original) => {
  const real = await original<typeof import('../orders/order-facts.js')>()
  return { ...real, askFirst: (ids: readonly string[], now?: Date) => { reads.asked.push([...ids]); return real.askFirst(ids, now) } }
})
import { buildPickListWithoutWaiting } from './pick-lines.js'
import { shipmentById, shipmentRatesBulk, shipmentsTab, shipQueueTab } from './shipment-read.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const NOW = Date.now()
const at = (h: number) => new Date(NOW + h * 3_600_000)
const SIZE = 'The buyer wants size 43, not 42', CANCEL = 'The buyer pressed Cancel on eBay'

async function order(number: string, over: Record<string, unknown> = {}, parcel?: Record<string, unknown>) {
  const o = await db().order.create({
    data: {
      channel: 'SHOPIFY', channelOrderId: number, marketplace: 'IT', status: 'PROCESSING', totalPrice: '100', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: `${number.toLowerCase()}@example.test`, purchaseDate: at(-24), shipByDate: at(50),
      shippingAddress: { address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT' }, items: { create: [{ sku: 'boots-42', productId: 'boots-42', quantity: 1, price: '100' }] }, ...over,
    },
    include: { items: true },
  })
  if (parcel) await db().shipment.create({ data: { id: `s-${number}`, orderId: o.id, warehouseId: 'wh', carrierCode: 'SENDCLOUD', weightGrams: 900, status: 'DRAFT', ...parcel, items: { create: [{ orderItemId: o.items[0].id, sku: 'boots-42', productId: 'boots-42', quantity: 1 }] } } })
  return o.id as string
}
/** The buyer asks for 43 in a chat that nobody answered yet. */
const wants43 = (orderId: string) => db().buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: `order:${orderId}`, orderId, state: 'TO_ANSWER', topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' }, lastInAt: at(-2) } })
const why = (rows: ReadonlyArray<any>, name: (row: any) => string) => Object.fromEntries(rows.map((row) => [name(row), row.askFirst ?? null]))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-PROVA', name: 'Magazzino', isDefault: true } })
    await db().stockLocation.create({ data: { id: 'here', code: 'HERE', name: 'Here', type: 'WAREHOUSE', isActive: true, warehouseId: 'wh' } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    await db().product.create({ data: { id: 'boots-42', sku: 'boots-42', name: 'Stivale 42', basePrice: '1', parentId: 'boots', variantAttributes: { Taglia: '42' } } })
    await db().stockLevel.create({ data: { productId: 'boots-42', locationId: 'here', quantity: 50, available: 50 } })
    // The Ship queue: no parcel yet.
    await order('GO-1'); await order('GO-2')
    await wants43(await order('SIZE-1'))
    await order('CANCEL-1', { channel: 'EBAY', ebayMetadata: { buyerCancels: true } })
    // Parcels without a label, and with one.
    await order('GO-3', {}, {})
    await wants43(await order('SIZE-3', {}, {}))
    await wants43(await order('FAR-3', { shippingAddress: { address1: 'Rue 1', city: 'Lyon', zip: '69000', country_code: 'FR' } }, {}))
    await order('GO-4', {}, { status: 'LABEL_PRINTED', labelPrintedAt: at(-1), labelUrl: 'https://labels.example.test/a.pdf', trackingNumber: 'T4' })
    await order('CANCEL-4', { channel: 'EBAY', ebayMetadata: { buyerCancels: true } }, { status: 'LABEL_PRINTED', labelPrintedAt: at(-1), labelUrl: 'https://labels.example.test/b.pdf', trackingNumber: 'T5' })
    // Its parcel is cancelled, and only the label must still be settled: no reason to look at the order.
    await order('OVER-4', { channel: 'EBAY', status: 'CANCELLED', ebayMetadata: { buyerCancels: true } }, { status: 'CANCELLED', heldReason: 'Cancelled, the label is still paid: nobody asked.', labelPrintedAt: at(-1), labelUrl: 'https://labels.example.test/c.pdf', trackingNumber: 'T7' })
    // It has left: nothing to look at any more.
    await order('LEFT-5', { channel: 'EBAY', status: 'SHIPPED', ebayMetadata: { buyerCancels: true } }, { status: 'SHIPPED', shippedAt: at(-1), trackingNumber: 'T6' })
  })
}, 240_000)
afterAll(async () => { await database?.close() })
beforeEach(() => { reads.asked = [] })

describe('Outbound says which orders wait for a person first', () => {
  it('🔴 the Ship queue: the reason stands in the row, from one read for the page', async () => {
    const page = await inside(() => shipQueueTab({}, 'ready'))
    expect(why(page.items, (o) => o.channelOrderId)).toEqual({ 'GO-1': null, 'GO-2': null, 'SIZE-1': SIZE, 'CANCEL-1': CANCEL })
    expect(reads.asked.map((ids) => ids.length)).toEqual([4])
    expect(page).not.toHaveProperty('leftOut')
  })

  it('🔴 "Select all matching" leaves them out on the server, and says how many', async () => {
    const page = await inside(() => shipQueueTab({ askFirst: 'out', pageSize: '200' }, 'ready'))
    expect(page.items.map((o: any) => o.channelOrderId).sort()).toEqual(['GO-1', 'GO-2'])
    expect([page.total, page.totalPages, (page as any).leftOut]).toEqual([2, 1, 2])
    expect(page.counts.tabs.ready, 'the tab itself still counts them').toBe(4)
    const none = await inside(() => shipQueueTab({ askFirst: 'out', search: 'GO-' }, 'ready'))
    expect([none.total, (none as any).leftOut]).toEqual([2, 0])
  })

  it('🔴 the prices of labels say it, also where no carrier has a price', async () => {
    const answer = await inside(() => shipmentRatesBulk(['s-GO-3', 's-SIZE-3', 's-FAR-3'], () => {}))
    const results = (answer.body as { results: any[] }).results
    expect(why(results, (r) => r.id)).toEqual({ 's-GO-3': null, 's-SIZE-3': SIZE, 's-FAR-3': SIZE })
    expect([results[1].priceEur, results[2].error]).toEqual([5.1, 'No carrier offers a rate for this parcel.'])
    expect(reads.asked).toHaveLength(1)
  })

  it('🔴 Shipments: parcels to label and parcels with a label; one that left asks nothing', async () => {
    const buy = await inside(() => shipmentsTab({}, 'label_to_buy'))
    expect(why(buy.items, (s) => s.id)).toEqual({ 's-GO-3': null, 's-SIZE-3': SIZE, 's-FAR-3': SIZE })
    const printed = await inside(() => shipmentsTab({}, 'label_printed'))
    expect(why(printed.items, (s) => s.id)).toEqual({ 's-GO-4': null, 's-CANCEL-4': CANCEL })
    expect(why((await inside(() => shipmentsTab({}, 'exceptions'))).items, (s) => s.id), 'a cancelled parcel goes nowhere').toEqual({ 's-OVER-4': null })
    expect(reads.asked).toHaveLength(2)
    const gone = await inside(() => shipmentsTab({}, 'in_transit'))
    expect(why(gone.items, (s) => s.id)).toEqual({ 's-LEFT-5': null })
    expect(reads.asked, 'a list of parcels that left is not asked at all').toHaveLength(2)
  })

  it('🔴 a pick batch: "Mark batch picked" leaves such an order out and says why; one press takes it along', async () => {
    const { createPickBatch, markPickBatchPicked } = await import('./pick-batch.service.js')
    const ids = ['s-GO-3', 's-SIZE-3', 's-FAR-3'], states = async () => Object.fromEntries((await db().shipment.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })).map((s: any) => [s.id, s.status]))
    const batch = () => createPickBatch({ warehouseId: 'wh', shipmentIds: ids, actor: 'test' })
    await inside(async () => {
      // A page from before sends no names: nothing goes along unseen.
      const first = await batch(), done = await markPickBatchPicked(first.id, { version: first.version, actorUserId: 'test' })
      expect(done.pickedShipmentIds).toEqual(['s-GO-3'])
      expect(done.skipped.sort((a, b) => a.shipmentId.localeCompare(b.shipmentId))).toEqual(['s-FAR-3', 's-SIZE-3'].map((shipmentId) => ({ shipmentId, status: 'DRAFT', reason: 'ASK_FIRST', why: SIZE })))
      expect(await states()).toEqual({ 's-GO-3': 'PICKED', 's-SIZE-3': 'DRAFT', 's-FAR-3': 'DRAFT' })
      expect(await db().shipment.count({ where: { pickBatchId: first.id } }), 'the others are free again').toBe(1)
      // Only such orders are left: the batch stays open, and the reason is said.
      const second = await createPickBatch({ warehouseId: 'wh', shipmentIds: ['s-SIZE-3', 's-FAR-3'], actor: 'test' })
      await expect(markPickBatchPicked(second.id, { version: second.version, actorUserId: 'test' })).rejects.toMatchObject({ code: 'ASK_FIRST', status: 409, message: expect.stringContaining('wants size 43') })
      expect(await db().pickBatch.findUnique({ where: { id: second.id }, select: { status: true, version: true } })).toEqual({ status: 'OPEN', version: second.version })
      // A person saw the reasons and takes one of them along.
      expect(await markPickBatchPicked(second.id, { version: second.version, actorUserId: 'test', along: ['s-SIZE-3'] })).toMatchObject({ pickedShipmentIds: ['s-SIZE-3'], skipped: [{ shipmentId: 's-FAR-3', reason: 'ASK_FIRST' }] })
      await db().shipment.updateMany({ where: { id: { in: ids } }, data: { status: 'DRAFT', pickBatchId: null, pickedAt: null, pickedBy: null } })
    })
    reads.asked = []
  })

  it('🔴 the pick list and the parcel on the station', async () => {
    const list = await inside(() => buildPickListWithoutWaiting({ status: 'DRAFT' }, 100))
    expect(why(list.warehouses.flatMap((w) => w.shipments), (s) => s.shipmentId)).toEqual({ 's-GO-3': null, 's-SIZE-3': SIZE, 's-FAR-3': SIZE })
    expect(reads.asked).toHaveLength(1)
    const [go, size] = await inside(() => Promise.all(['s-GO-3', 's-SIZE-3'].map((id) => shipmentById(id))))
    expect([(go as any).askFirst ?? null, (size as any).askFirst]).toEqual([null, SIZE])
  })
})
