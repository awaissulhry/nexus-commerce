/**
 * Claude tools for fulfilment, PR 6 — own orders, through the one door (call-tool.ts) on real SQL (PGlite, production
 * schema): update-pick-batch, hold-orders, the new steps of update-shipment (packed, split, join) and create-shipments'
 * part. Each: the preview, the run a person's yes starts, its undo, and what is refused. No carrier is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))

import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import type { ToolChange } from '../tool-types.js'

const USER = 'test-user-pr6'
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const principal = (permissions: string[]): UserPrincipal => ({ kind: 'user', userId: USER, label: 'PR 6 test', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: business, via: 'claude' })
const everything = principal([...Object.values(FEATURES), ...Object.values(FIELDS)])
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
type Args = Record<string, unknown>
type Out = { ok: boolean; error?: string; preview?: any; data?: any; change?: ToolChange }
const ask = async (tool: string, args: Args, who = everything) => (await callTool(who, tool, args)).raw as Out
const execute = async (tool: string, args: Args, approvedPreview: unknown) => (await executeTool(everything, tool, args, { approvedPreview })).raw as Out
async function run(tool: string, args: Args) {
  const asked = await ask(tool, args)
  expect(asked.ok, asked.error).toBe(true)
  const done = await execute(tool, args, asked.preview)
  expect(done.ok, done.error).toBe(true)
  return { asked, done, change: done.change! }
}
async function refused(tool: string, args: Args, who = everything) {
  const asked = await ask(tool, args, who)
  expect(asked.ok, JSON.stringify(asked.preview)).toBe(false)
  return asked.error!
}
/** The undo a person may ask for: only while the world is still what the change left. */
async function undoOf(tool: string, change: ToolChange) {
  const definition = getTool(tool)!
  expect(await inside(async () => definition.undo!.current(change))).toEqual(change.after)
  return definition.undo!.request(change)
}
async function undo(tool: string, change: ToolChange) {
  const request = await undoOf(tool, change)
  if ('refusal' in request) throw new Error(request.refusal)
  return run(request.tool, request.args)
}

let seq = 0
const ids: Record<string, string> = {}
const anOrder = (lines: Array<[string, number]> = [['SKU-A', 2]], data: Args = {}) => inside(async () => {
  seq += 1
  return (await database.client.order.create({
    data: {
      channel: 'EBAY', channelOrderId: `TEST-PR6-${seq}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test',
      shippingAddress: { City: 'Testville', CountryCode: 'IT' }, fulfillmentMethod: 'MFN', items: { create: lines.map(([sku, quantity]) => ({ sku, quantity, price: '5.00' })) }, ...data,
    } as never,
    include: { items: true },
  })) as unknown as { id: string; channelOrderId: string; items: Array<{ id: string; sku: string; quantity: number }> }
})
async function aShipment(lines: Array<[string, number]> = [['SKU-A', 2]], data: Args = {}) {
  const order = await anOrder(lines)
  const id = await inside(async () => (await database.client.shipment.create({
    data: { orderId: order.id, warehouseId: ids.warehouse, carrierCode: 'SENDCLOUD', status: 'DRAFT', items: { create: order.items.map((it) => ({ orderItemId: it.id, sku: it.sku, quantity: it.quantity })) }, ...data } as never,
  })).id)
  return { id, order }
}
const read = (id: string) => inside(() => database.client.shipment.findUniqueOrThrow({ where: { id }, include: { items: { orderBy: { sku: 'asc' } } } }))
const write = (id: string, data: Args) => inside(() => database.client.shipment.update({ where: { id }, data: data as never }))
const units = async (id: string) => Object.fromEntries((await read(id)).items.map((it) => [it.sku, it.quantity]))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    const warehouse = (code: string, isDefault = false) => db.warehouse.create({ data: { code, name: code, isDefault, addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never })
    ids.warehouse = (await warehouse('TEST-PR6-WH', true)).id
    ids.other = (await warehouse('TEST-PR6-WH2')).id
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('update-pick-batch', () => {
  it('create, change, start, take out, picked: each written down; a person\'s name on the pick; only create has an undo', async () => {
    const list = [await aShipment(), await aShipment(), await aShipment()]
    const shipmentIds = list.map((s) => s.id)
    const made = await run('update-pick-batch', { action: 'create', warehouseId: ids.warehouse, shipmentIds, notes: 'Morning' })
    expect(made.asked.preview).toMatchObject({ summary: expect.stringContaining('3 shipments (6 units) in TEST-PR6-WH'), batch: { mode: 'PILE', notes: 'Morning' } })
    const batchId = made.done.data.batchId as string
    expect((await read(shipmentIds[0])).pickBatchId).toBe(batchId)
    expect(await undoOf('update-pick-batch', made.change)).toEqual({ tool: 'update-pick-batch', args: { action: 'cancel', batchId } })

    const changed = await run('update-pick-batch', { action: 'change', batchId, mode: 'order', notes: null })
    expect(changed.asked.preview.changes).toEqual({ mode: { from: 'PILE', to: 'ORDER' }, notes: { from: 'Morning', to: null } })
    expect(await undoOf('update-pick-batch', changed.change)).toEqual({ refusal: expect.stringContaining('not put back') })
    expect(await refused('update-pick-batch', { action: 'change', batchId, mode: 'ORDER' })).toContain('Nothing to change')
    await run('update-pick-batch', { action: 'start', batchId })
    expect(await refused('update-pick-batch', { action: 'start', batchId })).toContain('started already')
    await run('update-pick-batch', { action: 'remove', batchId, shipmentIds: [shipmentIds[2]] })
    expect((await read(shipmentIds[2])).pickBatchId).toBeNull()

    const picked = await run('update-pick-batch', { action: 'picked', batchId })
    expect(picked.done.data).toMatchObject({ status: 'PICKED', picked: 2, leftOut: [] })
    expect(await read(shipmentIds[0])).toMatchObject({ status: 'PICKED', pickedBy: USER })
    expect((await read(shipmentIds[2])).status).toBe('DRAFT')
    expect(await refused('update-pick-batch', { action: 'cancel', batchId })).toContain('only an open one can change')
  })

  it('the undo of create cancels the batch and frees its shipments', async () => {
    const { id } = await aShipment()
    const made = await run('update-pick-batch', { action: 'create', warehouseId: ids.warehouse, shipmentIds: [id] })
    const back = await undo('update-pick-batch', made.change)
    expect(back.done.data).toMatchObject({ status: 'CANCELLED', backInQueue: 1 })
    expect((await read(id)).pickBatchId).toBeNull()
  })

  it('refused in plain words: held, labelled, another warehouse, not there, a stray field, an unknown picker; nothing is made', async () => {
    const held = await aShipment([['SKU-A', 1]], { status: 'ON_HOLD', heldAt: new Date() })
    const other = await aShipment([['SKU-A', 1]], { warehouseId: ids.other })
    const free = await aShipment()
    const create = { action: 'create', warehouseId: ids.warehouse }
    const before = await inside(() => database.client.pickBatch.count())
    const words = await refused('update-pick-batch', { ...create, shipmentIds: [held.id, other.id, 'no-such', free.id] })
    for (const part of ['on hold', 'another warehouse', 'does not exist']) expect(words).toContain(part)
    expect(words).not.toContain(free.id)
    expect(await refused('update-pick-batch', { ...create, shipmentIds: [free.id], pickerId: 'nobody' })).toContain('Picker not found')
    expect(await refused('update-pick-batch', { ...create, shipmentIds: [free.id], batchId: 'x' })).toContain('batchId: not for create')
    expect(await refused('update-pick-batch', { action: 'cancel', batchId: 'no-such' })).toContain('not found')
    expect(await inside(() => database.client.pickBatch.count())).toBe(before)
  })

  it('a shipment held after the yes: the batch is not made', async () => {
    const { id } = await aShipment()
    const args = { action: 'create', warehouseId: ids.warehouse, shipmentIds: [id] }
    const asked = await ask('update-pick-batch', args)
    await write(id, { status: 'ON_HOLD', heldAt: new Date() })
    expect(await execute('update-pick-batch', args, asked.preview)).toMatchObject({ ok: false, error: expect.stringContaining('on hold') })
  })

  it('a batch that changed after the yes is not touched', async () => {
    const { id } = await aShipment()
    const { done } = await run('update-pick-batch', { action: 'create', warehouseId: ids.warehouse, shipmentIds: [id] })
    const args = { action: 'picked', batchId: done.data.batchId }
    const asked = await ask('update-pick-batch', args)
    await run('update-pick-batch', { action: 'start', batchId: done.data.batchId })
    expect(await execute('update-pick-batch', args, asked.preview)).toMatchObject({ ok: false, error: expect.stringContaining('changed since you approved it') })
    expect((await read(id)).status).toBe('DRAFT')
  })
})

describe('hold-orders', () => {
  it('hold, its undo, release, its undo with the old reason', async () => {
    const { id, order } = await aShipment()
    const held = await run('hold-orders', { action: 'hold', orderIds: [order.id], reason: 'Check the address' })
    expect(await read(id)).toMatchObject({ status: 'ON_HOLD', heldReason: 'Check the address' })
    await undo('hold-orders', held.change)
    expect(await read(id)).toMatchObject({ status: 'DRAFT', heldReason: null })

    await write(id, { status: 'ON_HOLD', heldAt: new Date(), heldReason: 'Waiting for stock' })
    const released = await run('hold-orders', { action: 'release', orderIds: [order.id] })
    expect((await read(id)).status).toBe('DRAFT')
    await undo('hold-orders', released.change)
    expect(await read(id)).toMatchObject({ status: 'ON_HOLD', heldReason: 'Waiting for stock' })
  })

  it('a shipment in work: hold is refused, hold-started takes it and cannot be put back', async () => {
    const { id, order } = await aShipment([['SKU-A', 1]], { status: 'PICKED' })
    expect(await refused('hold-orders', { action: 'hold', orderIds: [order.id], reason: 'Wait' })).toContain('Ask for hold-started')
    const batched = await aShipment()
    const made = await run('update-pick-batch', { action: 'create', warehouseId: ids.warehouse, shipmentIds: [batched.id] })
    expect(await refused('hold-orders', { action: 'hold', orderIds: [batched.order.id], reason: 'Wait' })).toContain('it is in a pick batch')
    const held = await run('hold-orders', { action: 'hold-started', orderIds: [order.id, batched.order.id], reason: 'Wait' })
    expect(held.done.data.shipments).toBe(2)
    expect((await read(batched.id)).pickBatchId).toBeNull()
    expect(await undoOf('hold-orders', held.change)).toEqual({ refusal: expect.stringContaining('not put back') })
    expect((await read(id)).status).toBe('ON_HOLD')
    expect(made.done.ok).toBe(true)
  })

  it('a shipment picked after the yes is not held', async () => {
    const { id, order } = await aShipment()
    const args = { action: 'hold', orderIds: [order.id], reason: 'Wait' }
    const asked = await ask('hold-orders', args)
    await write(id, { status: 'PICKED' })
    expect((await execute('hold-orders', args, asked.preview)).ok).toBe(false)
    expect((await read(id)).status).toBe('PICKED')
  })

  it('the service moves only the shipments it was given, each as it was read', async () => {
    const { holdOrders } = await import('../../fulfillment/ship-queue-actions.service.js')
    const { id, order } = await aShipment([['SKU-A', 1]], { status: 'PICKED' })
    const hold = (entries: Array<[string, { status: string; pickBatchId: string | null }]>) => inside(() => holdOrders({ orderIds: [order.id], reason: 'Wait' }, USER, { expect: new Map(entries) }))
    for (const entries of [[[id, { status: 'DRAFT', pickBatchId: null }]], [], [[id, { status: 'PICKED', pickBatchId: 'another' }]]] as const) expect(await hold(entries as never)).toMatchObject({ body: { shipments: 0 } })
    expect((await read(id)).status).toBe('PICKED')
    expect(await hold([[id, { status: 'PICKED', pickBatchId: null }]])).toMatchObject({ body: { shipments: 1 } })
  })

  it('a paid label that is not in Nexus is never released by Claude', async () => {
    const { id, order } = await aShipment([['SKU-A', 1]], { status: 'ON_HOLD', heldReason: 'Label bought at the carrier but not recorded: Sendcloud. Void it at the carrier or record it before buying again.' })
    expect(await refused('hold-orders', { action: 'release', orderIds: [order.id] })).toContain('a second label could be bought')
    expect((await read(id)).status).toBe('ON_HOLD')
  })

  it('snooze and wake, and their undo: back to no snooze, or to each order\'s own old time', async () => {
    const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()
    const [a, b] = [await anOrder(), await anOrder()]
    const until = async (id: string) => (await inside(() => database.client.order.findUniqueOrThrow({ where: { id } }))).shipSnoozedUntil?.toISOString() ?? null
    const one = at(2)
    const first = await run('hold-orders', { action: 'snooze', orderIds: [a.id], until: one })
    expect(await until(a.id)).toBe(one)
    expect(await undoOf('hold-orders', first.change)).toEqual({ tool: 'hold-orders', args: { action: 'wake', orderIds: [a.id] } })
    const both = await run('hold-orders', { action: 'snooze', orderIds: [a.id, b.id], until: at(5) })
    await undo('hold-orders', both.change)
    expect([await until(a.id), await until(b.id)]).toEqual([one, null])
    const woken = await run('hold-orders', { action: 'wake', orderIds: [a.id, b.id] })
    expect(woken.asked.preview.skipped).toEqual([{ orderId: b.id, reason: 'it is not snoozed' }])
    await undo('hold-orders', woken.change)
    expect(await until(a.id)).toBe(one)
    for (const [bad, words] of [[at(-1), 'in the future'], [at(31), 'at most 30 days']] as const) expect(await refused('hold-orders', { action: 'snooze', orderIds: [a.id], until: bad })).toContain(words)
    expect(await refused('hold-orders', { action: 'snooze', orderIds: [a.id, b.id], untils: [{ orderId: a.id, until: at(1) }] })).toContain('untils needs each order')
  })

  it('refused: no shipment, not there, no reason, a stray field', async () => {
    const order = await anOrder()
    expect(await refused('hold-orders', { action: 'hold', orderIds: [order.id], reason: 'Wait' })).toContain('it has no shipment yet')
    expect(await refused('hold-orders', { action: 'hold', orderIds: ['no-such'], reason: 'Wait' })).toContain('Order not found')
    expect(await refused('hold-orders', { action: 'hold', orderIds: [order.id] })).toContain('reason is required')
    expect(await refused('hold-orders', { action: 'release', orderIds: [order.id], reason: 'x' })).toContain('not for release')
  })
})

describe('update-shipment: packed, split, join', () => {
  const step = (shipment: Args) => ({ shipments: [shipment] })
  it('hold refuses a shipment in work and names hold-started; release refuses a paid label that is not in Nexus', async () => {
    const hold = (shipmentId: string) => refused('update-shipment', step({ shipmentId, action: 'hold', reason: 'Wait' }))
    for (const status of ['PICKED', 'PACKED']) expect(await hold((await aShipment([['SKU-A', 1]], { status })).id)).toContain('hold-started')
    const batched = await aShipment()
    await run('update-pick-batch', { action: 'create', warehouseId: ids.warehouse, shipmentIds: [batched.id] })
    expect(await hold(batched.id)).toContain('it is in a pick batch')
    const { unrecordedLabelReason } = await import('../../fulfillment/shipment.service.js')
    const paid = await aShipment([['SKU-A', 1]], { status: 'ON_HOLD', heldReason: unrecordedLabelReason({ carrierCode: 'SENDCLOUD' } as never) })
    expect(await refused('update-shipment', step({ shipmentId: paid.id, action: 'release' }))).toContain('a second label could be bought')
    expect((await read(paid.id)).status).toBe('ON_HOLD')
  })

  it('packed: weight and size, by the person who asked; a second one keeps what it does not name; no undo', async () => {
    const { id } = await aShipment()
    const packed = await run('update-shipment', step({ shipmentId: id, action: 'packed', weightKg: 1.25, lengthCm: 30 }))
    expect(await read(id)).toMatchObject({ status: 'PACKED', weightGrams: 1250, packedBy: USER })
    expect(await undoOf('update-shipment', packed.change)).toEqual({ refusal: expect.stringContaining('not made unpacked') })
    await run('update-shipment', step({ shipmentId: id, action: 'packed', weightKg: 2 }))
    const now = await read(id)
    expect([now.weightGrams, Number(now.lengthCm)]).toEqual([2000, 30])
    expect(await refused('update-shipment', step({ shipmentId: id, action: 'packed' }))).toContain('packed already')
    for (const weightKg of [0, null, '', -1]) await expect(ask('update-shipment', step({ shipmentId: id, action: 'packed', weightKg })), String(weightKg)).rejects.toThrow(/weightKg/)
  })

  it('split, its undo (join), and the undo of that (split again): no unit is lost', async () => {
    const { id, order } = await aShipment([['SKU-A', 3], ['SKU-B', 1]])
    const split = await run('update-shipment', step({ shipmentId: id, action: 'split', items: [{ sku: 'SKU-A', quantity: 1 }, { sku: 'SKU-B', quantity: 1 }] }))
    const child = split.done.data.newParcels[0].shipmentId as string
    expect([await units(id), await units(child)]).toEqual([{ 'SKU-A': 2 }, { 'SKU-A': 1, 'SKU-B': 1 }])
    expect(await read(child)).toMatchObject({ status: 'DRAFT', splitFromShipmentId: id, orderId: order.id })

    const joined = await undo('update-shipment', split.change)
    expect(await units(id)).toEqual({ 'SKU-A': 3, 'SKU-B': 1 })
    expect((await read(child)).status).toBe('CANCELLED')
    expect((await read(id)).items.map((it) => it.orderItemId).sort()).toEqual(order.items.map((it) => it.id).sort())

    const again = await undo('update-shipment', joined.change)
    expect([await units(id), await units(again.done.data.newParcels[0].shipmentId)]).toEqual([{ 'SKU-A': 2 }, { 'SKU-A': 1, 'SKU-B': 1 }])
  })

  it('a split is refused: every unit, too many, not in it, named twice, on hold, with a label, while a label is bought', async () => {
    const { id } = await aShipment([['SKU-A', 2]])
    const split = (items: Args[], shipmentId = id) => refused('update-shipment', step({ shipmentId, action: 'split', items }))
    expect(await split([{ sku: 'SKU-A', quantity: 2 }])).toContain('leave at least one unit')
    expect(await split([{ sku: 'SKU-A', quantity: 3 }])).toContain('it has 2 of SKU-A')
    expect(await split([{ sku: 'SKU-X', quantity: 1 }])).toContain('SKU-X is not in it')
    expect(await split([{ sku: 'SKU-A', quantity: 1 }, { sku: 'SKU-A', quantity: 1 }])).toContain('named twice')
    const one = [{ sku: 'SKU-A', quantity: 1 }]
    for (const [data, words] of [[{ status: 'ON_HOLD' }, 'on hold'], [{ labelUrl: 'https://label.example.test/1' }, 'void its label first'], [{ labelAttemptId: 'x', labelAttemptAt: new Date() }, 'a label is being bought']] as const) {
      expect(await split(one, (await aShipment([['SKU-A', 2]], data)).id)).toContain(words)
    }
    expect(await refused('update-shipment', step({ shipmentId: id, action: 'hold', items: one }))).toContain('items: not for hold')
    expect(await units(id)).toEqual({ 'SKU-A': 2 })
  })

  it('the same SKU on two order lines: the line must be named', async () => {
    const { id, order } = await aShipment([['SKU-A', 2], ['SKU-A', 5]])
    expect(await refused('update-shipment', step({ shipmentId: id, action: 'split', items: [{ sku: 'SKU-A', quantity: 1 }] }))).toContain('name the orderItemId')
    const line = order.items.find((it) => it.quantity === 5)!
    const split = await run('update-shipment', step({ shipmentId: id, action: 'split', items: [{ sku: 'SKU-A', quantity: 5, orderItemId: line.id }] }))
    expect((await read(id)).items).toHaveLength(1)
    await undo('update-shipment', split.change)
    expect((await read(id)).items.find((it) => it.orderItemId === line.id)?.quantity).toBe(5)
  })

  it('a join is refused once work on the parcel started, for a first parcel, and across orders', async () => {
    const { id } = await aShipment([['SKU-A', 3]])
    const split = await run('update-shipment', step({ shipmentId: id, action: 'split', items: [{ sku: 'SKU-A', quantity: 1 }] }))
    const child = split.done.data.newParcels[0].shipmentId as string
    const stranger = await aShipment()
    expect(await refused('update-shipment', step({ shipmentId: child, action: 'join', intoShipmentId: 'no-such' }))).toContain('not found: no-such')
    expect(await refused('update-shipment', step({ shipmentId: id, action: 'join', intoShipmentId: child }))).toContain('first parcel')
    expect(await refused('update-shipment', step({ shipmentId: child, action: 'join', intoShipmentId: stranger.id }))).toContain('do not come from one split')
    await write(child, { status: 'PICKED' })
    expect(await refused('update-shipment', step({ shipmentId: child, action: 'join', intoShipmentId: id }))).toContain('has started')
    expect(await inside(async () => getTool('update-shipment')!.undo!.current(split.change))).not.toEqual(split.change.after)
  })

  it('a label that starts after the preview: nothing is packed, split or joined', async () => {
    const { packShipment, splitShipment, joinShipment, joinRefusal } = await import('../../fulfillment/parcel-change.service.js')
    const { BEFORE_LABEL_WHERE } = await import('../../fulfillment/shipment-state.js')
    const { id } = await aShipment([['SKU-A', 2]], { labelAttemptId: 'running', labelAttemptAt: new Date() })
    const noLabel = { where: { ...BEFORE_LABEL_WHERE } }
    const item = (await read(id)).items[0].id
    const before = await inside(() => database.client.shipment.count())
    expect((await inside(() => packShipment(id, { weightGrams: 5 }, USER, noLabel))).status).toBe(409)
    expect((await inside(() => splitShipment(id, { items: [{ shipmentItemId: item, quantity: 1 }] }, noLabel))).status).toBe(409)
    const child = await inside(async () => (await database.client.shipment.create({ data: { orderId: (await read(id)).orderId, warehouseId: ids.warehouse, carrierCode: 'SENDCLOUD', status: 'DRAFT', splitFromShipmentId: id, items: { create: [{ sku: 'SKU-A', quantity: 1 }] } } as never })).id)
    expect((await inside(() => joinShipment(child, id, USER))).status).toBe(409)
    expect(joinRefusal(await read(child), await read(id))).toContain('a label is being bought')
    expect([await units(id), (await read(id)).status, (await read(child)).status, await inside(() => database.client.shipment.count())]).toEqual([{ 'SKU-A': 2 }, 'DRAFT', 'DRAFT', before + 1])
  })
})

describe('create-shipments: ship the part that is here', () => {
  let order: Awaited<ReturnType<typeof anOrder>>
  beforeAll(async () => {
    await inside(async () => {
      const db = database.client
      const location = (await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-PR6-LOC', name: 'Own warehouse', warehouseId: ids.warehouse } as never })).id
      for (const p of ['test-pr6-p1', 'test-pr6-p2']) await db.product.create({ data: { id: p, sku: p.toUpperCase(), name: p, basePrice: '10.00', totalStock: 0 } as never })
      await db.stockLevel.create({ data: { id: 'test-pr6-sl', locationId: location, productId: 'test-pr6-p1', quantity: 1, reserved: 0, available: 1 } })
    })
    order = await anOrder([], { items: { create: [{ sku: 'TEST-PR6-P1', quantity: 1, price: '5.00', productId: 'test-pr6-p1' }, { sku: 'TEST-PR6-P2', quantity: 2, price: '5.00', productId: 'test-pr6-p2' }] } })
  })
  const part = () => ({ action: 'part', orderIds: [order.id] })

  it('refused without the right to fulfil, with a warehouse, and when the stock moved after the yes', async () => {
    expect(await refused('create-shipments', part(), principal([FEATURES.outboundManage, FEATURES.aiRun]))).toContain('permission to fulfil')
    expect(await refused('create-shipments', { ...part(), warehouseId: ids.warehouse })).toContain('not for action part')
    const asked = await ask('create-shipments', part())
    expect(asked.ok, asked.error).toBe(true)
    await inside(() => database.client.stockLevel.update({ where: { id: 'test-pr6-sl' }, data: { quantity: 0, available: 0 } }))
    expect((await execute('create-shipments', part(), asked.preview)).ok).toBe(false)
    await inside(() => database.client.stockLevel.update({ where: { id: 'test-pr6-sl' }, data: { quantity: 1, available: 1 } }))
    expect(await inside(() => database.client.shipment.count({ where: { orderId: order.id } }))).toBe(0)
  })

  it('the service makes the split a person approved, or none', async () => {
    const { shipWhatWeHave } = await import('../../fulfillment/part-shipment.service.js')
    const line = { orderItemId: order.items[0].id, productId: null, sku: 'x', quantity: 9 }
    expect(await inside(() => shipWhatWeHave(order.id, USER, { now: [line], rest: [] }))).toMatchObject({ status: 409, body: { code: 'PLAN_CHANGED' } })
  })

  it('one shipment now, one on hold with the rest; not put back by Claude; a second one is refused', async () => {
    const made = await run('create-shipments', part())
    expect(made.asked.preview.create).toMatchObject([{ now: [{ sku: 'TEST-PR6-P1', quantity: 1 }], later: [{ sku: 'TEST-PR6-P2', quantity: 2 }] }])
    const [parcel] = made.done.data.shipments
    expect([(await read(parcel.shipmentId)).status, await units(parcel.shipmentId)]).toEqual(['DRAFT', { 'TEST-PR6-P1': 1 }])
    expect(await read(parcel.heldShipmentId)).toMatchObject({ status: 'ON_HOLD', heldReason: 'Waiting for stock' })
    expect(await undoOf('create-shipments', made.change)).toEqual({ refusal: expect.stringContaining('not put back by Claude') })
    expect(await refused('create-shipments', part())).toContain('it already has a shipment')
  })
})

describe('the page\'s own doors answer as before', () => {
  let app: FastifyInstance
  beforeAll(async () => {
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as any).authUser = { id: USER }; withWorkspace(business, done) })
    await app.register((await import('../../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => { await app?.close() })
  const post = async (url: string, payload: Args) => { const r = await app.inject({ method: 'POST', url: `/api/fulfillment/shipments/${url}`, payload }); return { status: r.statusCode, body: JSON.parse(r.body) } }

  it('split and pack: 200 with the row, 400 and 404 in the same words', async () => {
    const { id } = await aShipment([['SKU-A', 2]])
    const item = (await read(id)).items[0].id
    expect(await post(`${id}/split`, {})).toEqual({ status: 400, body: { error: 'items[] required' } })
    expect((await post(`${id}/split`, { items: [{ shipmentItemId: item, quantity: 3 }] })).body.error).toBe('Cannot move 3 of SKU-A; shipment only has 2')
    const split = await post(`${id}/split`, { items: [{ shipmentItemId: item, quantity: 1 }] })
    expect(split).toMatchObject({ status: 200, body: { ok: true, source: { id }, created: { status: 'DRAFT', items: [{ sku: 'SKU-A', quantity: 1 }] } } })
    expect(await post(`${id}/pack`, { weightGrams: 900, packedBy: 'someone else' })).toMatchObject({ status: 200, body: { id, status: 'PACKED', weightGrams: 900, packedBy: USER } })
    expect(await post('no-such/pack', {})).toEqual({ status: 404, body: { error: 'Shipment not found' } })
    await write(id, { status: 'LABEL_PRINTED' })
    expect((await post(`${id}/pack`, {})).body.error).toContain('Cannot pack a shipment in status LABEL_PRINTED')
    expect((await post(`${id}/split`, { items: [{ shipmentItemId: item, quantity: 1 }] })).body.error).toContain('Cannot split a shipment after the label is printed')
  })
})
