/**
 * Claude tools for fulfilment, PR 4 — the own-order reads on real SQL (PGlite, production schema), through the one door.
 *
 *   the same numbers   each answer is compared with the service behind the page
 *   buyers             outbound-today, pick-batches and mcf-shipments return NO buyer field; shipping-queue's tabs return the
 *                      masked buyer it always gave (first name, city, country, masked e-mail) and nothing more
 *   reads only         every table holds the same rows after every call, and no carrier is asked
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
const sendcloud = vi.hoisted(() => ({ asked: 0 }))
vi.mock('../../sendcloud/index.js', async (original) => ({
  ...(await original<object>()),
  resolveCredentials: vi.fn(async () => { sendcloud.asked++; throw new Error('no carrier in this test') }),
  listContracts: vi.fn(async () => { sendcloud.asked++; return [] }),
}))

import { callTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] as string[] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const who = (permissions: string[]): UserPrincipal => ({ kind: 'user', userId: 'u-out', label: 'Outbound test', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: business, via: 'claude' })
const all: string[] = [...Object.values(FEATURES), ...Object.values(FIELDS)]
const cleared = who(all)
const without = (right: string) => who(all.filter((p) => p !== right))
type Any = Record<string, any>
const ask = async (tool: string, args: Any = {}, principal = cleared): Promise<Any> => {
  const out = (await callTool(principal, tool, args)).visible!
  expect(out.ok, out.error).toBe(true)
  return out.data as Any
}
const refusal = async (tool: string, args: Any, principal = cleared) => {
  const out = (await callTool(principal, tool, args)).visible!
  expect(out.ok).toBe(false)
  return out.error!
}

/** Everything a buyer could be known by. */
const BUYER = { name: 'Zelda Buyerson', mail: 'zelda.buyerson@example.test', street: 'Hidden Street 7', postal: '98765', city: 'Buyertown', phone: '+39 333 0000000' }
const CONTACT = { contactName: 'Dock Person', contactPhone: '+39 0541 000000' }
const hours = (n: number) => new Date(Date.now() + n * 3_600_000)
const ids: Record<string, string> = {}

async function everything(): Promise<Record<string, string>> {
  const tables = (await database.db.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`)).rows
  const out: Record<string, string> = {}
  for (const { t } of tables) out[t] = (await database.db.query<{ h: string }>(`SELECT count(*)::text || ':' || coalesce(md5(string_agg(x::text, '|' ORDER BY x::text)), '') AS h FROM "${t}" x`)).rows[0].h
  return out
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    ids.anna = (await db.userProfile.create({ data: { email: 'anna.login@example.test', displayName: 'Anna Rossi' } as never })).id
    await db.workspaceMembership.create({ data: { workspaceId: LEGACY_WORKSPACE_ID, userId: ids.anna, status: 'active' } as never })
    const warehouse = await db.warehouse.create({ data: { code: 'TEST-WH', name: 'Test warehouse', isDefault: true } as never })
    const location = await db.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-WH', name: 'Test', warehouseId: warehouse.id } })
    const product = await db.product.create({ data: { sku: 'TEST-JACKET', name: 'Test jacket', basePrice: '100.00', totalStock: 5 } as never })
    await db.stockLevel.create({ data: { productId: product.id, locationId: location.id, quantity: 5, reserved: 0, available: 5 } })
    const address = { name: BUYER.name, line1: BUYER.street, postalCode: BUYER.postal, city: BUYER.city, countryCode: 'IT', phone: BUYER.phone }
    const order = async (key: string, quantity: number, data: object = {}) => {
      ids[key] = (await db.order.create({ data: {
        channel: 'EBAY', channelOrderId: `T-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '10.00', customerName: BUYER.name, customerEmail: BUYER.mail, shippingAddress: address,
        purchaseDate: hours(-48), shipByDate: hours(60), items: { create: [{ sku: product.sku, productId: product.id, quantity, price: '10.00' }] }, ...data,
      } as never })).id
    }
    const shipment = async (key: string, status: string, data: object = {}) => {
      ids[`s-${key}`] = (await db.shipment.create({ data: { orderId: ids[key], warehouseId: warehouse.id, carrierCode: 'SENDCLOUD', status, items: { create: [{ sku: product.sku, productId: product.id, quantity: 1 }] }, ...data } as never })).id
    }
    await order('ready', 2)
    await order('ready2', 1, { shipByDate: hours(61) })
    await order('waiting', 50, { shipByDate: hours(70) })
    await order('snoozed', 1, { shipSnoozedUntil: hours(48), shipSnoozedBy: ids.anna })
    await order('held', 1)
    await shipment('held', 'ON_HOLD', { heldAt: hours(-2), heldReason: `Wait for ${BUYER.mail}` })
    const batch = await db.pickBatch.create({ data: { code: 'PB-000001', warehouseId: warehouse.id, status: 'PICKING', assignedToUserId: ids.anna, assignedToName: 'Anna Rossi', createdById: ids.anna, notes: 'Morning' } })
    ids.batch = batch.id
    await db.pickBatch.create({ data: { code: 'PB-000002', warehouseId: warehouse.id, status: 'CANCELLED' } })
    await order('pick', 1)
    await shipment('pick', 'DRAFT', { pickBatchId: batch.id })
    await order('pick2', 1)
    await shipment('pick2', 'READY_TO_PICK', { pickBatchId: batch.id })
    await order('failed', 1, { status: 'SHIPPED' })
    await shipment('failed', 'SHIPPED', { trackingNumber: 'TRACK-1', shippedAt: hours(-3), trackingPushError: 'refused', costCents: 590 })
    await db.trackingMessageLog.create({ data: { shipmentId: ids['s-failed'], channel: 'EBAY', marketplace: 'IT', status: 'FAILED', attemptCount: 2, lastError: `refused for ${BUYER.mail}`, requestPayload: {} } as never })
    await order('missing', 1, { status: 'SHIPPED' })
    await shipment('missing', 'IN_TRANSIT', { trackingNumber: 'TRACK-2', shippedAt: hours(-3) })
    await order('mcf', 1)
    await db.mCFShipment.create({ data: { orderId: ids.mcf, amazonFulfillmentOrderId: 'TEST-MCF-1', status: 'PROCESSING', trackingNumber: 'MCF-TRACK' } })
    await order('mcfBad', 1, { status: 'CANCELLED' })
    await db.mCFShipment.create({ data: { orderId: ids.mcfBad, amazonFulfillmentOrderId: 'TEST-MCF-2', status: 'INVALID', requestedAt: hours(-5), lastError: `Address not valid: ${BUYER.street}` } })
    const carrier = await db.carrier.create({ data: { code: 'SENDCLOUD', name: 'Sendcloud' } as never })
    await db.pickupSchedule.create({ data: { carrierId: carrier.id, warehouseId: warehouse.id, isRecurring: true, daysOfWeek: 1 | 16, windowStart: '15:00', windowEnd: '17:00', carrierCode: 'brt', notes: `Call ${CONTACT.contactPhone}`, ...CONTACT } })
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('outbound-today', () => {
  it('today and the stages are the page\'s own counts', async () => {
    const { outboundPipeline, outboundToday } = await import('../../fulfillment/outbound-overview.service.js')
    const [today, pipeline] = await inside(() => Promise.all([outboundToday(), outboundPipeline()]))
    const out = await ask('outbound-today')
    const still = ({ generatedAt: _at, ...rest }: Any) => JSON.parse(JSON.stringify(rest))
    expect(still(out.today)).toEqual(still(today))
    expect(still(out.stages)).toEqual(still(pipeline))
    expect(out.stages.queue).toMatchObject({ ready: 2, waiting: 1, held: 1, snoozed: 1 })
  })

  it('shipments: exceptions with the reason first; another tab; a stage; pages', async () => {
    const bad = await ask('outbound-today', { view: 'shipments' })
    expect(bad).toMatchObject({ tab: 'exceptions', total: 1, tabs: { labelToBuy: 2, inTransit: 1, exceptions: 1 }, shipments: [{ shipmentId: ids['s-failed'], why: 'UPLOAD_FAILED', order: { channelOrderId: 'T-failed' }, trackingUpload: { status: 'FAILED', attempts: 2 } }] })
    const numbers = async (args: Any) => (await ask('outbound-today', { view: 'shipments', ...args })).shipments.map((s: Any) => s.order.channelOrderId)
    expect(await numbers({ tab: 'label-to-buy', stages: ['draft'] })).toEqual(['T-pick'])
    expect(await numbers({ tab: 'in_transit', channel: 'ebay', search: 'track-2' })).toEqual(['T-missing'])
    expect(await numbers({ tab: 'in_transit', search: 'track_2' })).toEqual([])
    const first = await ask('outbound-today', { view: 'shipments', tab: 'label_to_buy', limit: 1 })
    const second = await ask('outbound-today', { view: 'shipments', tab: 'label_to_buy', limit: 1, cursor: first.nextCursor })
    expect([...first.shipments, ...second.shipments].map((s: Any) => s.shipmentId).sort()).toEqual([ids['s-pick'], ids['s-pick2']].sort())
    expect(second.nextCursor).toBeNull()
  })

  it('tracking: failed uploads by default; missing ones; a day is whole, Rome time', async () => {
    expect(await ask('outbound-today', { view: 'tracking' })).toMatchObject({ total: 1, counts: { failed: 1, missing: 1 }, uploads: [{ channelOrderId: 'T-failed', status: 'FAILED', lastError: 'refused for a person in Nexus' }] })
    expect((await ask('outbound-today', { view: 'tracking', statuses: ['success'] })).uploads).toEqual([])
    const { romeDayKey } = await import('../../fulfillment/ship-by-urgency.js')
    const left = romeDayKey(hours(-3))
    expect(await ask('outbound-today', { view: 'tracking_missing', dateFrom: left, dateTo: left })).toMatchObject({ total: 1, shipments: [{ channelOrderId: 'T-missing', trackingNumber: 'TRACK-2' }] })
    expect((await ask('outbound-today', { view: 'tracking_missing', dateFrom: '2020-01-01', dateTo: '2020-01-01' })).total).toBe(0)
  })

  it('pickups: the stored ones, with their days; no carrier asked; only with carriers.manage', async () => {
    const out = await ask('outbound-today', { view: 'pickups' })
    expect(out.pickups.shown).toMatchObject([{ carrier: 'SENDCLOUD', carrierCode: 'brt', warehouse: 'TEST-WH', everyWeekOn: ['Mon', 'Fri'], windowStart: '15:00' }])
    expect(sendcloud.asked).toBe(0)
    expect(await refusal('outbound-today', { view: 'pickups' }, without(FEATURES.carriersManage))).toContain('carriers.manage')
  })

  it('a filter that would do nothing is refused', async () => {
    expect(await refusal('outbound-today', { tab: 'delivered' })).toBe('tab works only with view shipments.')
    expect(await refusal('outbound-today', { view: 'shipments', tab: 'delivered', reasons: ['RETURNED'] })).toContain('only with tab exceptions')
    expect(await refusal('outbound-today', { view: 'tracking', channel: 'MANUAL' })).toContain('only to AMAZON')
    expect(await refusal('outbound-today', { view: 'shipments', dateFrom: '2026-12-02', dateTo: '2026-12-01' })).toBe('dateFrom is after dateTo.')
  })
})

describe('pick-batches', () => {
  it('the list, one batch with its pile, the pickers', async () => {
    const { getPickBatch } = await import('../../fulfillment/pick-batch.service.js')
    const page = await inside(() => getPickBatch(ids.batch))
    expect(await ask('pick-batches', { statuses: ['picking'] })).toMatchObject({ batches: [{ batchId: ids.batch, code: 'PB-000001', picker: 'Anna Rossi', shipments: 2, units: 2, version: 1 }], counts: { PICKING: 1, CANCELLED: 1 }, nextCursor: null })
    const one = await ask('pick-batches', { batchId: ids.batch })
    expect(one.pile.shown).toMatchObject([{ sku: 'TEST-JACKET', units: page.pile[0].quantity, shipments: 2, location: { locationCode: 'TEST-WH', onHand: 5 } }])
    expect(one.shipments.shown.map((s: Any) => s.channelOrderId)).toEqual(['T-pick', 'T-pick2'])
    expect((await ask('pick-batches', { pickers: true })).pickers).toContainEqual({ userId: ids.anna, name: 'Anna Rossi' })
    expect(await refusal('pick-batches', { batchId: 'nope' })).toBe('This pick batch does not exist.')
  })
})

describe('mcf-shipments', () => {
  it('by status, with the page\'s counts; what Amazon answered only with orders.view', async () => {
    const out = await ask('mcf-shipments')
    expect(out).toMatchObject({ total: 2, counts: { active: 1, problem: 1 }, shipments: [{ channelOrderId: 'T-mcf', hasError: false }, { channelOrderId: 'T-mcfBad', hasError: true, lastError: expect.stringContaining('Address not valid') }] })
    expect((await ask('mcf-shipments', { status: 'active' })).shipments.map((s: Any) => s.trackingNumber)).toEqual(['MCF-TRACK'])
    expect(await ask('mcf-shipments', { status: 'invalid' })).toMatchObject({ total: 1 })
    expect(await ask('mcf-shipments', { limit: 1 })).toMatchObject({ moreNotShown: 1 })
    const bare = await ask('mcf-shipments', { status: 'invalid' }, without(FEATURES.ordersView))
    expect(bare.shipments[0].hasError).toBe(true)
    expect(JSON.stringify(bare)).not.toContain(BUYER.street)
  })
})

describe('shipping-queue — one tab with the reason', () => {
  const tab = (name: string, more: Any = {}) => ask('shipping-queue', { tab: name, ...more })

  it('ready, waiting, held, snoozed: the page\'s rows', async () => {
    const { shipQueueTab } = await import('../../fulfillment/shipment-read.service.js')
    for (const name of ['ready', 'waiting', 'held', 'snoozed'] as const) {
      const page = await inside(() => shipQueueTab({}, name))
      const out = await tab(name)
      expect(out.orders.map((o: Any) => o.id)).toEqual((page.items as Any[]).map((o) => o.id))
      expect(out.tabs).toEqual({ ready: 2, waiting: 1, unpaid: 0, held: 1, snoozed: 1 })
    }
    expect((await tab('waiting')).orders[0].waitsFor.lines).toMatchObject([{ sku: 'TEST-JACKET', need: 50, reason: 'SHORT' }])
    expect((await tab('held')).orders[0].hold).toMatchObject({ shipmentId: ids['s-held'], reason: 'Wait for a person in Nexus', warehouseCode: 'TEST-WH' })
    expect((await tab('snoozed')).orders[0]).toMatchObject({ snoozedBy: 'Anna Rossi', snoozedUntil: expect.any(String) })
    const first = await tab('ready', { limit: 1 })
    const second = await tab('ready', { limit: 1, cursor: first.nextCursor })
    expect([...first.orders, ...second.orders].map((o: Any) => o.channelOrderId)).toEqual(['T-ready', 'T-ready2'])
  })

  it('🔴 held: an order without a parcel that a person holds says why and until when; the buyer is masked in the reason too', async () => {
    const put = (data: object) => inside(() => database.client.order.update({ where: { id: ids.ready2 }, data }))
    await put({ shipSnoozeKind: 'HOLD', shipSnoozedUntil: hours(24), shipSnoozeReason: `Check ${BUYER.mail}` })
    try {
      const held = await tab('held')
      expect(held.orders.map((o: Any) => [o.channelOrderId, o.hold === null, o.wait?.kind ?? null])).toEqual([['T-held', false, null], ['T-ready2', true, 'HOLD']])
      expect(held.orders[1].heldUntil).toEqual(expect.any(String))
      expect(JSON.stringify(held)).not.toContain(BUYER.mail)
      expect((await tab('snoozed')).orders.map((o: Any) => o.channelOrderId)).toEqual(['T-snoozed'])
    } finally { await put({ shipSnoozeKind: null, shipSnoozedUntil: null, shipSnoozeReason: null }) }
  })

  it('the buyer: the same masked buyer as the whole queue gives, nothing more', async () => {
    const masked = { firstName: 'Zelda', city: BUYER.city, country: 'IT', email: 'z***@example.test' }
    expect((await ask('shipping-queue')).orders[0].buyer).toEqual(masked)
    for (const name of ['ready', 'waiting', 'held', 'snoozed']) {
      const out = await tab(name)
      expect(out.orders[0].buyer).toEqual(masked)
      for (const secret of ['Buyerson', BUYER.mail, BUYER.street, BUYER.postal, BUYER.phone]) expect(JSON.stringify(out), name).not.toContain(secret)
    }
  })
})

describe('what Claude never gets', () => {
  const CALLS: Array<[string, () => Any]> = [
    ['outbound-today', () => ({})],
    ...['label_to_buy', 'label_printed', 'in_transit', 'delivered', 'exceptions'].map((t): [string, () => Any] => ['outbound-today', () => ({ view: 'shipments', tab: t })]),
    ['outbound-today', () => ({ view: 'tracking' })], ['outbound-today', () => ({ view: 'tracking_missing' })], ['outbound-today', () => ({ view: 'pickups' })],
    ['pick-batches', () => ({})], ['pick-batches', () => ({ batchId: ids.batch })], ['pick-batches', () => ({ pickers: true })], ['mcf-shipments', () => ({})],
  ]
  const keysOf = (node: unknown): string[] => (Array.isArray(node) ? node.flatMap(keysOf) : node && typeof node === 'object' ? Object.entries(node).flatMap(([k, v]) => [k, ...keysOf(v)]) : [])

  it('no buyer field and no buyer value; no contact person; no link, e-mail or label cost', async () => {
    for (const [tool, args] of CALLS) {
      const out = await ask(tool, args(), without(FEATURES.ordersView))
      const text = JSON.stringify(out)
      for (const secret of ['Zelda', 'Buyerson', BUYER.street, BUYER.postal, BUYER.city, BUYER.phone, CONTACT.contactName, CONTACT.contactPhone]) expect(text, `${tool} ${JSON.stringify(args())}`).not.toContain(secret)
      expect(text, tool).not.toMatch(/@example\.test|https?:\/\//)
      expect(keysOf(out).filter((k) => /customer|buyer|address|phone|email|contact|city|postal|cost|workspace/i.test(k)), tool).toEqual([])
    }
  })

  it('a change: every table is the same after every call', async () => {
    const before = await everything()
    for (const [tool, args] of CALLS) await ask(tool, args())
    for (const name of ['ready', 'waiting', 'held', 'snoozed']) await ask('shipping-queue', { tab: name })
    expect(await everything()).toEqual(before)
    expect(sendcloud.asked).toBe(0)
  })

  it('read only, and refused without the page\'s right', async () => {
    for (const [name, right] of [['outbound-today', FEATURES.outboundManage], ['pick-batches', FEATURES.inventoryView], ['mcf-shipments', FEATURES.inventoryView]] as const) {
      expect(getTool(name)).toMatchObject({ readOnly: true, riskTier: 'low', openWorld: false })
      expect(getTool(name)!.execute).toBeUndefined()
      await expect(callTool(without(right), name, {})).rejects.toMatchObject({ code: 'forbidden' })
    }
  })
})
