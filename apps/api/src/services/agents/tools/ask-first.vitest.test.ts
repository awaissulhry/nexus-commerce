/**
 * An order that a person must look at first (orders/order-facts.ts `askFirst`), in every tool of Claude that works on orders and parcels:
 * the reason stands in the preview, a tool for many leaves the order out until the request names it in `takeAlong`, and what only stops the
 * parcel says the reason and does its work. Real SQL (PGlite, production schema and policies); invented people and things only.
 * That such a request always waits for a person: claude-trust.vitest.test.ts. A new tool with an order in its preview: add it here.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))
vi.mock('../../sendcloud/index.js', async (original) => ({
  ...(await original<object>()),
  resolveCredentials: vi.fn(async () => ({ publicKey: 'test', secretKey: 'test' })),
  resolveServiceMap: vi.fn(async () => null),
  listShippingMethods: vi.fn(async () => [{ id: 2001, name: 'Test Standard', carrier: 'BRT', price: 4.2, minWeightKg: 0, maxWeightKg: 5 }]),
}))
import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { resolveRequest } from '../../agent-fleet/approval-target.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const everybody = { kind: 'user', userId: 'u-ask', label: 'Ask test', permissions: { isOwner: false, permissions: new Set([...Object.values(FEATURES), ...Object.values(FIELDS)]) }, workspace: business, via: 'claude' } as UserPrincipal
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
type Out = { ok: boolean; error?: string; preview?: any; data?: any }
const ask = async (tool: string, args: Record<string, unknown>) => (await callTool(everybody, tool, args)).raw as Out
const run = async (tool: string, args: Record<string, unknown>, approvedPreview: unknown) => (await executeTool(everybody, tool, args, { approvedPreview })).raw as Out
const WHY = 'The buyer wants size 43, not 42'

interface Made { orderId: string; order: string; shipmentId: string }
/** An order with a parcel; `wants`: the buyer asks for 43 in a chat that nobody answered. */
async function make(order: string, { wants = false, parcel = {}, ...data }: { wants?: boolean; parcel?: Record<string, unknown> | null } & Record<string, unknown> = {}): Promise<Made> {
  return inside(async () => {
    const { id, items } = await db().order.create({
      data: {
        channel: 'SHOPIFY', channelOrderId: order, marketplace: 'IT', status: 'PROCESSING', totalPrice: '100', currencyCode: 'EUR', customerName: 'Marco Prova', customerEmail: `${order.toLowerCase()}@example.test`,
        shippingAddress: { address1: 'Via Prova 1', city: 'Torino', zip: '10100', country_code: 'IT' }, items: { create: [{ sku: 'boots-42', productId: 'boots-42', quantity: 1, price: '100' }] }, ...data,
      },
      include: { items: true },
    })
    if (parcel) await db().shipment.create({ data: { id: `s-${order}`, orderId: id, warehouseId: 'wh', carrierCode: 'SENDCLOUD', weightGrams: 900, status: 'DRAFT', ...parcel, items: { create: [{ orderItemId: items[0].id, sku: 'boots-42', productId: 'boots-42', quantity: 1 }] } } })
    if (wants) await writes({ orderId: id })
    return { orderId: id, order, shipmentId: `s-${order}` }
  })
}
const writes = ({ orderId }: { orderId: string }) => inside(() => db().buyerThread.create({ data: { channel: 'SHOPIFY', threadKey: `order:${orderId}`, orderId, state: 'TO_ANSWER', topic: 'SIZE', sizeAnswer: { kind: 'OTHER', size: '43', by: 'RULE' }, lastInAt: new Date() } }))
const reason = (one: Made) => ({ orderId: one.orderId, order: one.order, why: WHY })

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().brandSettings.create({ data: { contactEmail: 'shop@example.test' } })
    await db().userProfile.create({ data: { id: 'u-ask', email: 'ask@example.test', status: 'active', displayName: 'Prova' } })
    await db().warehouse.create({ data: { id: 'wh', code: 'IT-PROVA', name: 'Magazzino', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Torino', postalCode: '10100', country: 'IT' } })
    await db().stockLocation.create({ data: { id: 'here', code: 'HERE', name: 'Here', type: 'WAREHOUSE', isActive: true, warehouseId: 'wh' } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    await db().product.create({ data: { id: 'boots-42', sku: 'boots-42', name: 'Stivale 42', basePrice: '1', parentId: 'boots', variantAttributes: { Taglia: '42' } } })
    await db().stockLevel.create({ data: { productId: 'boots-42', locationId: 'here', quantity: 50, available: 50 } })
  })
}, 180_000)
afterAll(() => database?.close(), 30_000)

/** The tools for many: their request, and the rows of the preview that the change works on. */
const FOR_MANY: Array<{ tool: string; name: string; parcel?: Record<string, unknown> | null; args: (list: Made[]) => Record<string, unknown>; id: (one: Made) => string; rows: (preview: any) => string[] }> = [
  { tool: 'create-shipments', name: 'create', parcel: null, args: (l) => ({ orderIds: l.map((o) => o.orderId) }), id: (o) => o.orderId, rows: (p) => p.create.map((c: any) => c.orderId) },
  { tool: 'buy-shipping-label', name: 'buy', args: (l) => ({ shipmentIds: l.map((o) => o.shipmentId) }), id: (o) => o.shipmentId, rows: (p) => p.labels.map((c: any) => c.shipmentId) },
  { tool: 'confirm-shipment', name: 'confirm', parcel: { status: 'PACKED', carrierCode: 'MANUAL' }, args: (l) => ({ shipments: l.map((o) => ({ shipmentId: o.shipmentId, trackingNumber: `T-${o.order}` })) }), id: (o) => o.shipmentId, rows: (p) => p.shipments.map((c: any) => c.shipmentId) },
  { tool: 'update-shipment', name: 'release', parcel: { status: 'ON_HOLD', heldReason: 'Wait' }, args: (l) => ({ shipments: l.map((o) => ({ shipmentId: o.shipmentId, action: 'release' })) }), id: (o) => o.shipmentId, rows: (p) => p.shipments.map((c: any) => c.from.shipmentId) },
  { tool: 'update-shipment', name: 'packed', args: (l) => ({ shipments: l.map((o) => ({ shipmentId: o.shipmentId, action: 'packed', weightKg: 1 })) }), id: (o) => o.shipmentId, rows: (p) => p.shipments.map((c: any) => c.from.shipmentId) },
  { tool: 'hold-orders', name: 'release-orders', parcel: { status: 'ON_HOLD', heldReason: 'Wait' }, args: (l) => ({ action: 'release', orderIds: l.map((o) => o.orderId) }), id: (o) => o.orderId, rows: (p) => p.shipments.map((c: any) => c.orderId) },
  { tool: 'update-pick-batch', name: 'batch', args: (l) => ({ action: 'create', warehouseId: 'wh', shipmentIds: l.map((o) => o.shipmentId) }), id: (o) => o.shipmentId, rows: (p) => p.shipments.map((c: any) => c.shipmentId) },
]

describe.each(FOR_MANY)('🔴 $tool ($name): many orders, one of them with a reason', ({ tool, name, parcel, args, id, rows }) => {
  it('the order stays out with its reason; it goes along only when it is named, and then the reason stands in the request', async () => {
    const [free, wants] = [await make(`${name}-GO`, { parcel }), await make(`${name}-ASK`, { parcel, wants: true })]
    const all = args([free, wants])
    const asked = await ask(tool, all)
    expect(asked.ok, asked.error).toBe(true)
    expect(rows(asked.preview)).toEqual([id(free)])
    expect(asked.preview).toMatchObject({ leftOut: [reason(wants)] })
    expect(asked.preview).not.toHaveProperty('askFirst')

    const alone = await ask(tool, args([wants]))
    expect(alone).toMatchObject({ ok: false, error: expect.stringContaining(`A person must look first: ${wants.order}: ${WHY}.`) })
    expect(alone.error).toContain('takeAlong')

    const named = await ask(tool, { ...all, takeAlong: [id(wants)] })
    expect(rows(named.preview)).toEqual([id(free), id(wants)])
    expect(named.preview).toMatchObject({ askFirst: [reason(wants)] })
    expect(named.preview).not.toHaveProperty('leftOut')
    // The person who approves reads it before anything else.
    expect(resolveRequest(tool, all, named.preview, { masterCurrency: 'EUR' }).changes[0]).toEqual({ label: `Look first · ${wants.order}`, from: null, to: WHY })
    expect(resolveRequest(tool, all, asked.preview, { masterCurrency: 'EUR' }).changes[0]).toEqual({ label: `Left out · ${wants.order}`, from: null, to: WHY })

    expect(await ask(tool, { ...all, takeAlong: ['somebody-else'] })).toMatchObject({ ok: false, error: expect.stringContaining('takeAlong names only ids of') })
  })
  it('without a reason nothing is said, and nothing more is asked', async () => {
    const asked = await ask(tool, args([await make(`${name}-GO-2`, { parcel })]))
    expect(asked.ok, asked.error).toBe(true)
    for (const field of ['askFirst', 'leftOut', 'aboutOrders']) expect(asked.preview).not.toHaveProperty(field)
  })
})

it('🔴 what was left out is left alone by the run: the batch holds one parcel, the other parcel is not marked shipped', async () => {
  const [free, wants] = [await make('RUN-GO'), await make('RUN-ASK', { wants: true })]
  const batch = { action: 'create', warehouseId: 'wh', shipmentIds: [free.shipmentId, wants.shipmentId] }
  const made = await run('update-pick-batch', batch, (await ask('update-pick-batch', batch)).preview)
  expect(made, made.error).toMatchObject({ ok: true, data: { shipments: 1 } })
  // The batch is started: its parcels are in it already, so the reason is said and nobody is left out.
  await writes(free)
  expect((await ask('update-pick-batch', { action: 'start', batchId: made.data.batchId })).preview).toMatchObject({ askFirst: [reason(free)] })

  const parcel = { status: 'PACKED', carrierCode: 'MANUAL' }
  const [left, stays] = [await make('LEFT-GO', { parcel, channel: 'MANUAL' }), await make('LEFT-ASK', { parcel, channel: 'MANUAL', wants: true })]
  const both = { shipments: [left, stays].map((o) => ({ shipmentId: o.shipmentId, trackingNumber: `T-${o.order}` })) }
  const done = await run('confirm-shipment', both, (await ask('confirm-shipment', both)).preview)
  expect(done, done.error).toMatchObject({ ok: true, data: { confirmed: [{ shipmentId: left.shipmentId }], failed: [] } })
  expect(await inside(() => db().shipment.findMany({ where: { id: { in: [left.shipmentId, stays.shipmentId] } }, orderBy: { id: 'asc' }, select: { id: true, status: true, trackingNumber: true } }))).toEqual([
    { id: stays.shipmentId, status: 'PACKED', trackingNumber: null }, { id: left.shipmentId, status: 'SHIPPED', trackingNumber: 'T-LEFT-GO' },
  ])
})

describe('one order', () => {
  it.each([
    ['cancel-order', { reason: 'out of stock' }, 'askFirst'],
    ['update-order', { markDelivered: true }, 'askFirst'],
    ['send-customer-message', { message: 'Thank you for your message.' }, 'askFirst'],
    ['update-order', { note: 'Called the buyer' }, 'aboutOrders'],
  ])('🔴 %s %j says the reason (%s)', async (tool, more, field) => {
    const wants = await make(`ONE-${tool}-${Object.keys(more)[0]}`, { wants: true })
    const asked = await ask(tool, { orderId: wants.orderId, ...more })
    expect(asked.ok, asked.error).toBe(true)
    expect(asked.preview[field]).toEqual([reason(wants)])
  })
  it('🔴 a reason that comes after the approval refuses the run; one that a person has read does not, and one that is gone does not', async () => {
    const one = await make('LATER-1')
    const args = { orderId: one.orderId, markDelivered: true }
    const before = await ask('update-order', args)
    await writes(one)
    expect(await run('update-order', args, before.preview)).toEqual({ ok: false, error: `Not changed: since you approved it, a person must look first: ${one.order}: ${WHY}. Ask again to see it as it is now.` })
    const read = await ask('update-order', args)
    await inside(() => db().buyerThread.updateMany({ where: { orderId: one.orderId }, data: { state: 'WAITING' } }))
    expect(await run('update-order', args, read.preview)).toMatchObject({ ok: true })
  })
})

describe('a hold and a snooze stop the parcel: they say the reason and never wait because of it', () => {
  it.each([
    ['hold-orders', (o: Made) => ({ action: 'hold', orderIds: [o.orderId], reason: 'The buyer wrote' })],
    ['hold-orders', (o: Made) => ({ action: 'snooze', orderIds: [o.orderId], until: new Date(Date.now() + 86_400_000).toISOString() })],
    ['update-shipment', (o: Made) => ({ shipments: [{ shipmentId: o.shipmentId, action: 'hold', reason: 'The buyer wrote' }] })],
    ['update-shipment', (o: Made) => ({ shipments: [{ shipmentId: o.shipmentId, action: 'cancel' }] })],
  ])('%s', async (tool, args) => {
    const wants = await make(`STOP-${tool}-${JSON.stringify(args({ orderId: '', order: '', shipmentId: '' })).length}`, { wants: true })
    const asked = await ask(tool, args(wants))
    expect(asked.preview, asked.error).toMatchObject({ aboutOrders: [reason(wants)] })
    expect(asked.preview).not.toHaveProperty('askFirst')
  })
})

it('🔴 the reads say it before anything is asked: the Ship queue, one tab of it, and the parcels that need a label', async () => {
  const [free, wants] = [await make('READ-GO', { parcel: null }), await make('READ-ASK', { parcel: null, wants: true })]
  const box = await make('READ-BOX', { wants: true })
  const reasons = (rows: any[], number: (row: any) => string) => Object.fromEntries(rows.filter((row) => number(row)?.startsWith('READ-')).map((row) => [number(row), row.askFirst]))
  for (const tab of [{}, { tab: 'ready' }]) expect(reasons((await ask('shipping-queue', { search: 'READ-', ...tab })).data.orders, (o) => o.channelOrderId)).toEqual({ [free.order]: undefined, [wants.order]: WHY })
  const parcels = await ask('outbound-today', { view: 'shipments', tab: 'label_to_buy', search: 'READ-' })
  expect(reasons(parcels.data.shipments, (s) => s.order.channelOrderId)).toEqual({ [box.order]: WHY })
})

it('🔴 the read of one order and of one parcel says the same, and what stops it now', async () => {
  const wants = await make('ONE-READ', { wants: true, channel: 'AMAZON', fulfillmentMethod: 'FBM' })
  expect((await ask('order-detail', { orderId: wants.orderId })).data).toMatchObject({ askFirst: WHY })
  expect((await ask('shipment-detail', { shipmentId: wants.shipmentId })).data.order).toMatchObject({ askFirst: WHY })
  const held = await make('ONE-HELD', { parcel: null, shipByDate: new Date(Date.now() - 50 * 3_600_000) })
  await inside(async () => (await import('../../fulfillment/ship-queue-actions.service.js')).holdOrders({ orderIds: [held.orderId], reason: 'Wait for stock' }, 'u-ask'))
  expect((await ask('order-detail', { orderId: held.orderId })).data).toMatchObject({ waits: { kind: 'UNTIL_RELEASED', until: null, reason: 'Wait for stock' } })
  const free = (await ask('order-detail', { orderId: (await make('ONE-FREE')).orderId })).data
  for (const field of ['waits', 'askFirst']) expect(free).not.toHaveProperty(field)
})
it('🔴 a late order that a person holds until Release: no tool of Claude makes a parcel for it, holds it again, or lets it go', async () => {
  const held = await make('HELD-LATE', { parcel: null, shipByDate: new Date(Date.now() - 50 * 3_600_000) })
  // Not held yet: Claude cannot hold it, a person can.
  expect((await ask('hold-orders', { action: 'hold', orderIds: [held.orderId], reason: 'x' })).error).toContain('it is late and has no shipment yet: a person can hold it in Nexus')
  await inside(async () => (await import('../../fulfillment/ship-queue-actions.service.js')).holdOrders({ orderIds: [held.orderId], reason: 'Wait for stock' }, 'u-ask'))
  expect((await ask('create-shipments', { orderIds: [held.orderId] })).error).toContain('Somebody holds this order until it is released')
  for (const args of [{ action: 'release' }, { action: 'wake' }, { action: 'hold', reason: 'x' }, { action: 'snooze', until: new Date(Date.now() + 86_400_000).toISOString() }]) expect((await ask('hold-orders', { ...args, orderIds: [held.orderId] })).error).toContain('a person releases it in Nexus')
})
it('🔴 the buyer pressed Cancel on Amazon: the order stays out of the parcels Claude plans, until it is named', async () => {
  const [free, wish] = [await make('AMZ-GO', { parcel: null }), await make('AMZ-WISH', { parcel: null, channel: 'AMAZON', fulfillmentMethod: 'FBM' })]
  await inside(() => db().orderItem.updateMany({ where: { orderId: wish.orderId }, data: { amazonMetadata: { BuyerRequestedCancel: { IsBuyerRequestedCancel: 'true', BuyerCancelReason: 'Found cheaper somewhere else' } } } }))
  const orderIds = [free.orderId, wish.orderId], said = { orderId: wish.orderId, order: wish.order, why: 'The buyer pressed Cancel on Amazon' }
  expect((await ask('create-shipments', { orderIds })).preview).toMatchObject({ create: [{ orderId: free.orderId }], leftOut: [said] })
  expect((await ask('create-shipments', { orderIds, takeAlong: [wish.orderId] })).preview).toMatchObject({ create: [{ orderId: free.orderId }, { orderId: wish.orderId }], askFirst: [said] })
})

describe('a return whose buyer wants another size', () => {
  const back = async (order: string, comment: string | null) => {
    const sold = await make(order, { status: 'DELIVERED', parcel: { status: 'DELIVERED' }, channel: 'EBAY' })
    return inside(async () => {
      const { items } = await db().order.findUniqueOrThrow({ where: { id: sold.orderId }, select: { items: { select: { id: true } } } })
      const { id } = await db().return.create({ data: { orderId: sold.orderId, channel: 'EBAY', rmaNumber: `R-${order}`, status: 'REQUESTED', reason: 'Too small', buyerComment: comment, currencyCode: 'EUR', items: { create: [{ orderItemId: items[0].id, sku: 'boots-42', productId: 'boots-42', quantity: 1 }] } } })
      return { ...sold, id: id as string }
    })
  }
  it('🔴 a yes to many leaves it out, and the money of it says so', async () => {
    await inside(() => db().product.create({ data: { id: 'boots-43', sku: 'boots-43', name: 'Stivale 43', basePrice: '1', parentId: 'boots', variantAttributes: { Taglia: '43' } } }))
    const [free, wants] = [await back('BACK-GO', null), await back('BACK-ASK', 'Too small, please send me size 43')]
    const said = { orderId: wants.orderId, order: wants.order, why: 'The buyer wants size 43, and this sends them no 43' }
    const args = { returns: [free, wants].map((one) => ({ returnId: one.id, action: 'authorize' })) }
    const asked = await ask('update-return', args)
    expect(asked.preview, asked.error).toMatchObject({ returns: [{ from: { returnId: free.id } }], leftOut: [said] })
    const named = await ask('update-return', { ...args, takeAlong: [wants.id] })
    expect(named.preview).toMatchObject({ returns: [{ from: { returnId: free.id } }, { from: { returnId: wants.id } }], askFirst: [said] })
    expect((await ask('update-return', { returns: [{ returnId: wants.id, action: 'authorize' }] })).error).toContain('A person must look first: BACK-ASK')
    // A no sends nothing back and pays nothing.
    expect((await ask('update-return', { returns: [{ returnId: wants.id, action: 'reject' }] })).preview).not.toHaveProperty('askFirst')
    const money = await ask('issue-refund', { returnId: wants.id, amount: 10 })
    expect(money.preview, money.error).toMatchObject({ askFirst: [said] })
  })
})
