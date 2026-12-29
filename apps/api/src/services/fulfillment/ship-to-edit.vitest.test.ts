/**
 * Edit ship-to address (PR B) — PUT / DELETE /api/orders/:id/ship-to through its service, and what the label then
 * uses. Real SQL (PGlite with the production schema); Sendcloud is mocked — nothing leaves the machine. Fake data only.
 * Covered: the override is saved and the channel address kept; Amazon refused with the Owner's sentence; 409 once a
 * label exists or a purchase runs; the format check; the audit row carries no street; print-label sends the override
 * (and reads Shopify's keys); an edit between print-label's read and its claim refuses the purchase (version check);
 * a country change re-runs the rules and clears the old service; DELETE goes back to the channel address.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'disabled' }),
    resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})

const carrier = vi.hoisted(() => ({
  parcels: [] as Array<Record<string, unknown>>,
  /** Runs once inside print-label, after it read the shipment and the address and before it claims the shipment. */
  beforeClaim: null as null | (() => Promise<void>),
  next: 7000,
}))

vi.mock('../sendcloud/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sendcloud/index.js')>()
  return {
    ...actual,
    resolveCredentials: vi.fn(async () => {
      const hook = carrier.beforeClaim
      carrier.beforeClaim = null
      if (hook) await hook()
      return { publicKey: 'test', privateKey: 'test' }
    }),
    resolveServiceMap: vi.fn(async () => null),
    listShippingMethods: vi.fn(async () => []),
    getSendcloudMode: vi.fn(() => ({ dryRun: true, env: 'test' })),
    createParcel: vi.fn(async (_creds: unknown, input: Record<string, unknown>) => {
      carrier.parcels.push(input)
      const n = ++carrier.next
      return {
        id: n, tracking_number: `TEST-SC-${n}`, tracking_url: `https://track.example.test/${n}`,
        label: { normal_printer: [`https://label.example.test/${n}.pdf`] }, shipment: { name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' },
      }
    }),
  }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const log = { warn: () => {}, error: () => {}, info: () => {} } as any
const EBAY_ADDRESS = { fullName: 'Test Person', addressLine1: 'Via Canale 1', city: 'Testville', postalCode: '00100', countryCode: 'IT' }
const NEW_ADDRESS = { name: 'Test Receiver', addressLine1: 'Via Nuova 22', city: 'Newtown', postalCode: '47838', countryCode: 'it', phone: '+39 000 111 2222' }

describe('edit ship-to address', () => {
  let n = 0
  const order = async (channel = 'EBAY', shippingAddress: Record<string, unknown> = EBAY_ADDRESS, extra: Record<string, unknown> = {}) => inside(async () => {
    const key = `shipto-${++n}`
    return (await database.client.order.create({
      data: {
        id: `test-order-${key}`, channel, channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
        totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress, purchaseDate: new Date('2026-04-01T10:00:00Z'),
        ...(channel === 'AMAZON' ? { fulfillmentMethod: 'FBM' } : {}),
        items: { create: [{ id: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 1, price: '20.00' }] },
        ...extra,
      } as never,
    })).id
  })
  const shipment = (orderId: string, data: Record<string, unknown> = {}) =>
    inside(() => database.client.shipment.create({ data: { orderId, warehouseId: 'test-wh', carrierCode: 'SENDCLOUD', status: 'PACKED', weightGrams: 900, ...data } as never })) as Promise<any>
  const readOrder = (id: string) => inside(() => database.client.order.findUnique({ where: { id } })) as Promise<any>
  const readShipment = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id } })) as Promise<any>
  const edit = async (orderId: string, body: unknown | null) => {
    const { setShipToOverride } = await import('../orders/ship-to-edit.service.js')
    return inside(() => setShipToOverride(orderId, body, 'test-user'))
  }
  const print = async (id: string) => {
    const { printShipmentLabel } = await import('./shipment.service.js')
    return inside(() => printShipmentLabel(id, log))
  }

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(() => database.client.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never }))
  }, 180_000)
  afterAll(async () => { await database?.close() })
  beforeEach(() => { Object.assign(carrier, { parcels: [], beforeClaim: null }) })

  it('saves the override, keeps the channel address, bumps the shipment version, audits without the street', async () => {
    const orderId = await order()
    const s = await shipment(orderId)
    const answer = await edit(orderId, NEW_ADDRESS)
    expect(answer.status).toBe(200)
    expect(answer.body.shipTo).toMatchObject({ name: 'Test Receiver', line1: 'Via Nuova 22', countryCode: 'IT', edited: true })
    const row = await readOrder(orderId)
    expect(row.shippingAddress).toEqual(EBAY_ADDRESS)
    expect(row.shippingAddressOverride).toMatchObject({ addressLine1: 'Via Nuova 22', countryCode: 'IT' })
    expect((await readShipment(s.id)).version).toBe(s.version + 1)
    const audit = await inside(() => database.client.auditLog.findMany({ where: { entityType: 'Order', entityId: orderId } })) as any[]
    expect(audit.map((a) => a.action)).toEqual(['ship-to-edit'])
    const stored = JSON.stringify(audit[0])
    for (const secret of ['Via Nuova', 'Via Canale', '47838', '00100', 'Test Receiver', '111 2222']) expect(stored).not.toContain(secret)
    expect(audit[0].metadata).toMatchObject({ changedFields: expect.arrayContaining(['line1', 'city', 'postalCode', 'name', 'phone']), countryBefore: 'IT', countryAfter: 'IT' })
    expect(audit[0].userId).toBe('test-user')
  })

  it('a re-sync that rewrites the channel address keeps the override', async () => {
    const orderId = await order()
    expect((await edit(orderId, NEW_ADDRESS)).status).toBe(200)
    // What every channel writer does on a re-read: overwrite shippingAddress (and nothing it does not know).
    await inside(() => database.client.order.update({ where: { id: orderId }, data: { shippingAddress: { ...EBAY_ADDRESS, city: 'Resynced' } } as never }))
    const row = await readOrder(orderId)
    expect(row.shippingAddressOverride).toMatchObject({ addressLine1: 'Via Nuova 22' })
    const { shipToOf } = await import('../orders/ship-to.js')
    expect(shipToOf(row)).toMatchObject({ city: 'Newtown', edited: true })
  })

  // The window writes the whole address. `seen`: the address it was opened with (the page: _shipto/ShipToModal.tsx).
  const OPENED = { name: 'Test Person', company: '', addressLine1: 'Via Canale 1', addressLine2: '', city: 'Testville', stateOrProvince: '', postalCode: '00100', countryCode: 'IT', phone: '' }
  it('🔴 a window from before: a colleague corrected the street since, and the parcel still goes there', async () => {
    const orderId = await order()
    expect((await edit(orderId, { ...OPENED, addressLine1: 'Via Canale 100', seen: OPENED })).status).toBe(200)
    const old = await edit(orderId, { ...OPENED, phone: '+39 000 111 2222', seen: OPENED })
    expect(old).toMatchObject({ status: 409, body: { code: 'ADDRESS_CHANGED', error: expect.stringContaining('Somebody changed this address') } })
    expect((await readOrder(orderId)).shippingAddressOverride).toMatchObject({ addressLine1: 'Via Canale 100' })
  })
  it('🔴 a window from before: the buyer gave the shop another address since, and an old one does not hide it', async () => {
    const orderId = await order()
    await inside(() => database.client.order.update({ where: { id: orderId }, data: { shippingAddress: { ...EBAY_ADDRESS, addressLine1: 'Via del Compratore 7' } } as never }))
    expect((await edit(orderId, { ...OPENED, phone: '+39 000 111 2222', seen: OPENED })).body).toMatchObject({ code: 'ADDRESS_CHANGED' })
    expect((await readOrder(orderId)).shippingAddressOverride).toBeNull()
  })
  it('🔴 a save that changes nothing keeps no copy: a later correction of the buyer still reaches the label', async () => {
    const orderId = await order()
    for (const body of [{ ...OPENED, seen: OPENED }, { ...OPENED, city: ' Testville ', countryCode: 'it' }]) expect(await edit(orderId, body)).toMatchObject({ status: 200, body: { shipTo: { line1: 'Via Canale 1', edited: false } } })
    expect((await readOrder(orderId)).shippingAddressOverride).toBeNull()
    expect(await inside(() => database.client.auditLog.count({ where: { entityId: orderId } } as never))).toBe(0)
  })
  it('the same press once more after no answer is no fight with oneself', async () => {
    const orderId = await order()
    const body = { ...OPENED, addressLine1: 'Via Canale 100', countryCode: 'it', seen: OPENED }
    expect((await edit(orderId, body)).status).toBe(200)
    expect((await edit(orderId, body)).status).toBe(200)
    expect((await readOrder(orderId)).shippingAddressOverride).toEqual({ name: 'Test Person', addressLine1: 'Via Canale 100', city: 'Testville', postalCode: '00100', countryCode: 'IT' })
  })

  it('Amazon orders are refused with the plain sentence; nothing is written', async () => {
    const orderId = await order('AMAZON', { City: 'Testville', PostalCode: '00100', CountryCode: 'IT' })
    const answer = await edit(orderId, NEW_ADDRESS)
    expect(answer.status).toBe(409)
    expect(answer.body).toEqual({ code: 'AMAZON_ORDER', error: 'Amazon orders ship to the address on the Amazon order. The buyer changes it on Amazon.' })
    expect((await readOrder(orderId)).shippingAddressOverride).toBeNull()
  })

  it.each([
    ['a bought label', { status: 'LABEL_PRINTED', labelUrl: 'https://label.example.test/x.pdf' }],
    ['a Sendcloud parcel', { sendcloudParcelId: '123' }],
    ['a purchase in flight', { labelAttemptId: 'test-attempt', labelAttemptAt: new Date() }],
    ['a shipped parcel', { status: 'SHIPPED' }],
  ])('409 "Void the label first" with %s', async (_what, data) => {
    const orderId = await order()
    await shipment(orderId, data)
    const answer = await edit(orderId, NEW_ADDRESS)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'LABEL_EXISTS', error: expect.stringMatching(/^Void the label first/) })
    expect((await readOrder(orderId)).shippingAddressOverride).toBeNull()
  })

  it('a cancelled shipment does not block; a closed order does', async () => {
    const open = await order()
    await shipment(open, { status: 'CANCELLED', labelUrl: 'https://label.example.test/old.pdf' })
    expect((await edit(open, NEW_ADDRESS)).status).toBe(200)
    const closed = await order('EBAY', EBAY_ADDRESS, { status: 'SHIPPED' })
    expect((await edit(closed, NEW_ADDRESS)).body).toMatchObject({ code: 'ORDER_CLOSED' })
  })

  it('the format check refuses a missing street or a bad country (400), and returns warnings', async () => {
    const orderId = await order()
    const missing = await edit(orderId, { ...NEW_ADDRESS, addressLine1: '  ' })
    expect(missing.status).toBe(400)
    expect(missing.body.issues).toEqual(expect.arrayContaining([expect.objectContaining({ field: 'address', code: 'MISSING_REQUIRED' })]))
    expect((await edit(orderId, { ...NEW_ADDRESS, countryCode: 'ITA' })).body).toMatchObject({ code: 'ADDRESS_INVALID' })
    const warned = await edit(orderId, { ...NEW_ADDRESS, postalCode: '4783' })
    expect(warned.status).toBe(200)
    expect(warned.body.warnings).toEqual([expect.objectContaining({ code: 'POSTAL_FORMAT_MISMATCH' })])
  })

  it('print-label sends the override to Sendcloud', async () => {
    const orderId = await order()
    const s = await shipment(orderId)
    await edit(orderId, NEW_ADDRESS)
    const answer = await print(s.id)
    expect(answer.status).toBe(200)
    expect(carrier.parcels[0]).toMatchObject({ name: 'Test Receiver', address: 'Via Nuova 22', city: 'Newtown', postal_code: '47838', country: 'IT', telephone: '+39 000 111 2222' })
  })

  it('print-label reads Shopify\'s address keys (address1, zip, country_code)', async () => {
    const orderId = await order('SHOPIFY', { name: 'Test Person', address1: 'Via Shop 3', city: 'Shoptown', zip: '20100', country: 'Italy', country_code: 'IT' })
    const s = await shipment(orderId)
    const answer = await print(s.id)
    expect(answer.status).toBe(200)
    expect(carrier.parcels[0]).toMatchObject({ address: 'Via Shop 3', postal_code: '20100', country: 'IT', city: 'Shoptown' })
  })

  it('an edit between print-label\'s read and its claim refuses the purchase: no label on the old address', async () => {
    const orderId = await order()
    const s = await shipment(orderId)
    carrier.beforeClaim = async () => { expect((await edit(orderId, NEW_ADDRESS)).status).toBe(200) }
    const answer = await print(s.id)
    expect(answer.status).toBe(409)
    expect(carrier.parcels).toHaveLength(0)
    expect(await readShipment(s.id)).toMatchObject({ status: 'PACKED', labelAttemptId: null, labelUrl: null })
    // Reloaded, the next click buys on the new address.
    expect((await print(s.id)).status).toBe(200)
    expect(carrier.parcels[0]).toMatchObject({ address: 'Via Nuova 22' })
  })

  it('a country change re-runs the shipping rules and clears the old country\'s service', async () => {
    await inside(() => database.client.shippingRule.create({ data: { name: 'Test FR rule', priority: 1, conditions: { destinationCountry: ['FR'] }, actions: { preferCarrierCode: 'SENDCLOUD', preferServiceCode: 'TEST-FR-SVC' } } as never }))
    const orderId = await order()
    const s = await shipment(orderId, { status: 'DRAFT', serviceCode: 'TEST-IT-SVC', serviceName: 'Test IT' })
    const answer = await edit(orderId, { ...NEW_ADDRESS, countryCode: 'FR', postalCode: '75001' })
    expect(answer.body.rerouted).toBe(true)
    expect(await readShipment(s.id)).toMatchObject({ serviceCode: 'TEST-FR-SVC', serviceName: null })
    await inside(() => database.client.shippingRule.deleteMany({ where: { name: 'Test FR rule' } }))
  })

  it('DELETE goes back to the channel address; the label then uses it', async () => {
    const orderId = await order()
    const s = await shipment(orderId)
    await edit(orderId, NEW_ADDRESS)
    const back = await edit(orderId, null)
    expect(back.status).toBe(200)
    expect(back.body.shipTo).toMatchObject({ line1: 'Via Canale 1', edited: false })
    expect((await readOrder(orderId)).shippingAddressOverride).toBeNull()
    const actions = (await inside(() => database.client.auditLog.findMany({ where: { entityType: 'Order', entityId: orderId }, orderBy: { createdAt: 'asc' } })) as any[]).map((a) => a.action)
    expect(actions).toEqual(['ship-to-edit', 'ship-to-revert'])
    expect((await print(s.id)).status).toBe(200)
    expect(carrier.parcels[0]).toMatchObject({ address: 'Via Canale 1', city: 'Testville' })
  })
})
