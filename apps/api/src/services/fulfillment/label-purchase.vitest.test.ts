/**
 * Outbound T11 (G12, N5) — one paid label per shipment: the claim, the audit row before the charge, what each carrier
 * outcome leaves, and the reconcile. Real SQL (PGlite with the production schema); the carriers are mocked — nothing
 * leaves the machine. PGlite has one connection, so the real race (two connections) is in
 * label-purchase.race.vitest.test.ts on the real-PostgreSQL runner; here the second call arrives while the first one
 * waits on the carrier.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }),
}))
// lib/queue.ts builds its BullMQ queues at import time and dials Redis; the same stub the other fulfillment tests use
// keeps this file off Redis entirely.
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
  /** When set, createParcel waits for this before answering (a purchase in flight). */
  gate: null as null | Promise<void>,
  /** What createParcel does: 'ok', 'refuse' (422), 'timeout' (no answer). */
  mode: 'ok' as 'ok' | 'refuse' | 'timeout',
  found: [] as unknown[],
  searched: [] as string[],
  buys: [] as unknown[],
  buyMode: 'ok' as 'ok' | 'refuse' | 'timeout',
  notices: [] as unknown[],
  auditBeforeCharge: [] as boolean[],
  next: 9000,
}))

vi.mock('../sendcloud/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../sendcloud/index.js')>()
  return {
    ...actual,
    resolveCredentials: vi.fn(async () => ({ publicKey: 'test', privateKey: 'test' })),
    resolveServiceMap: vi.fn(async () => null),
    getSendcloudMode: vi.fn(() => ({ dryRun: true, env: 'test' })),
    createParcel: vi.fn(async (_creds: unknown, input: Record<string, unknown>) => {
      // The awaited audit row must already be there when the carrier is called.
      const started = await database.client.auditLog.findFirst({ where: { action: 'label-purchase-started', metadata: { path: ['attemptId'], equals: input.external_reference as string } } })
      carrier.auditBeforeCharge.push(!!started)
      carrier.parcels.push(input)
      if (carrier.gate) await carrier.gate
      if (carrier.mode === 'refuse') throw new actual.SendcloudError('Invalid address', 422, 'invalid', null)
      if (carrier.mode === 'timeout') throw new TypeError('fetch failed: ETIMEDOUT')
      const n = ++carrier.next
      return {
        id: n, tracking_number: `TEST-SC-${n}`, tracking_url: `https://track.example.test/${n}`,
        label: { normal_printer: [`https://label.example.test/${n}.pdf`] }, shipment: { name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' },
      }
    }),
    findParcelsByReference: vi.fn(async (_creds: unknown, reference: string) => {
      carrier.searched.push(reference)
      return carrier.found
    }),
  }
})
vi.mock('../amazon-pushback/buy-shipping.js', () => ({
  getEligibleShippingServices: vi.fn(async () => [
    { shippingServiceName: 'TEST GROUND', carrierName: 'DPD', shippingServiceId: 'TEST-SVC', shippingServiceOfferId: 'TEST-OFFER-1', rate: { currencyCode: 'EUR', amount: 5.5 } },
  ]),
  createShipment: vi.fn(async (details: unknown) => {
    carrier.buys.push(details)
    if (carrier.buyMode === 'refuse') throw Object.assign(new Error('Invalid ship-from'), { code: 'InvalidInput' })
    if (carrier.buyMode === 'timeout') throw Object.assign(new Error('Amazon did not answer'), { code: 'ETIMEDOUT' })
    return {
      amazonShipmentId: 'TEST-AMZ-SHIP-7', shippingServiceId: 'TEST-SVC', carrierName: 'DPD', trackingId: 'TEST-BS-TRACK-7',
      labelData: 'JVBERi0xLjQ=', labelFormat: 'PDF', rate: { currencyCode: 'EUR', amount: 5.5 }, status: 'Purchased', dryRun: true,
    }
  }),
}))
vi.mock('../advertising/ads-automation-notify.service.js', () => ({
  notifyAutomationDetailed: vi.fn(async (n: unknown) => { carrier.notices.push(n); return { created: 1, deduped: false, wouldHaveReached: 1 } }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const ADDRESS = { AddressLine1: 'Via Test 1', City: 'Testville', PostalCode: '00100', CountryCode: 'IT' }
const log = { warn: () => {}, error: () => {}, info: () => {} } as any

describe('T11 — one paid label per shipment', () => {
  let n = 0
  const order = async (channel = 'EBAY', shippingAddress: Record<string, unknown> = ADDRESS) => inside(async () => {
    const key = `t11-${++n}`
    return (await database.client.order.create({
      data: {
        id: `test-order-${key}`, channel, channelOrderId: `TEST-${key}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR',
        totalPrice: '20.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress, purchaseDate: new Date('2026-04-01T10:00:00Z'),
        ...(channel === 'AMAZON' ? { fulfillmentMethod: 'FBM' } : {}),
        items: { create: [{ id: `test-item-${key}`, sku: `TEST-SKU-${key}`, quantity: 1, price: '20.00' }] },
      } as never,
    })).id
  })
  const shipment = async (carrierCode = 'SENDCLOUD', data: Record<string, unknown> = {}, on: { channel?: string; address?: Record<string, unknown> } = {}) => {
    const orderId = await order(on.channel ?? (carrierCode === 'AMAZON_BUY_SHIPPING' ? 'AMAZON' : 'EBAY'), on.address)
    return inside(() => database.client.shipment.create({ data: { orderId, warehouseId: 'test-wh', carrierCode, status: 'PACKED', weightGrams: 900, ...data } as never }))
  }
  const read = (id: string) => inside(() => database.client.shipment.findUnique({ where: { id } })) as Promise<any>
  const print = async (id: string) => {
    const { printShipmentLabel } = await import('./shipment.service.js')
    return inside(() => printShipmentLabel(id, log))
  }

  beforeAll(async () => {
    database = await formulaDatabase()
    await inside(() => database.client.warehouse.create({ data: { id: 'test-wh', code: 'TEST-WH', name: 'Test warehouse', isDefault: true, addressLine1: 'Via Magazzino 1', city: 'Testville', postalCode: '00100', country: 'IT' } as never }))
  }, 180_000)
  afterAll(async () => { await database?.close() })
  beforeEach(() => {
    Object.assign(carrier, { parcels: [], gate: null, mode: 'ok', found: [], searched: [], buys: [], buyMode: 'ok', notices: [], auditBeforeCharge: [] })
  })

  it('a second click while the first purchase runs is refused (LABEL_IN_PROGRESS); one carrier call', async () => {
    const s = await shipment()
    let open!: () => void
    carrier.gate = new Promise<void>((resolve) => { open = resolve })
    const first = print(s.id)
    await vi.waitFor(() => expect(carrier.parcels).toHaveLength(1), { timeout: 20_000 }) // the first click also loads the module
    const second = await print(s.id)
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({ code: 'LABEL_IN_PROGRESS' })
    open()
    const done = await first
    expect(done.status).toBe(200)
    expect(carrier.parcels).toHaveLength(1)
    const third = await print(s.id)
    expect(third.status).toBe(409)
    expect(third.body).toMatchObject({ code: 'SHIPMENT_STATE' })
    expect(carrier.parcels).toHaveLength(1)
  })

  it('the audit row is written before the charge; success records the label, carrierShipmentId, and clears the claim', async () => {
    const s = await shipment()
    const answer = await print(s.id)
    expect(answer.status).toBe(200)
    expect(carrier.auditBeforeCharge).toEqual([true])
    const row = await read(s.id)
    expect(row).toMatchObject({ status: 'LABEL_PRINTED', labelAttemptId: null, labelAttemptAt: null, trackingCarrier: 'BRT' })
    expect(row.sendcloudParcelId).toBe(row.carrierShipmentId)
    expect(row.labelUrl).toMatch(/^https:\/\/label\.example\.test\//)
    // The parcel carries the attempt id (not the shipment id) as its idempotency handle.
    const started = await inside(() => database.client.auditLog.findFirst({ where: { entityId: s.id, action: 'label-purchase-started' } })) as any
    expect(started.metadata).toMatchObject({ carrier: 'SENDCLOUD' })
    expect(carrier.parcels[0].external_reference).toBe(started.metadata.attemptId)
  })

  it('a definite carrier refusal clears the claim: the next click can buy', async () => {
    const s = await shipment()
    carrier.mode = 'refuse'
    const refused = await print(s.id)
    expect(refused.status).toBe(502)
    expect(await read(s.id)).toMatchObject({ status: 'PACKED', labelAttemptId: null, labelAttemptAt: null })
    carrier.mode = 'ok'
    expect((await print(s.id)).status).toBe(200)
    expect(carrier.parcels).toHaveLength(2)
  })

  it('a timeout keeps the claim: a retry inside 15 minutes is refused without a carrier call', async () => {
    const s = await shipment()
    carrier.mode = 'timeout'
    const lost = await print(s.id)
    expect(lost.status).toBe(502)
    expect(lost.body).toMatchObject({ code: 'LABEL_STATE_UNKNOWN' })
    const row = await read(s.id)
    expect(row.labelAttemptId).toEqual(expect.any(String))
    expect(row.status).toBe('PACKED')
    carrier.mode = 'ok'
    const retry = await print(s.id)
    expect(retry.status).toBe(409)
    expect(retry.body).toMatchObject({ code: 'LABEL_IN_PROGRESS' })
    expect(carrier.parcels).toHaveLength(1)
  })

  it('reconcile: a stale Sendcloud attempt whose parcel exists is recorded (never bought again)', async () => {
    const s = await shipment('SENDCLOUD', { labelAttemptId: 'test-attempt-found', labelAttemptAt: new Date(Date.now() - 20 * 60_000) })
    carrier.found = [{ id: 4242, tracking_number: 'TEST-SC-4242', tracking_url: null, label: { normal_printer: ['https://label.example.test/4242.pdf'] }, shipment: { name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' } }]
    const { runLabelPurchaseReconcile } = await import('./label-attempt.js')
    const stats = await inside(() => runLabelPurchaseReconcile())
    expect(stats.recorded).toBeGreaterThanOrEqual(1)
    expect(carrier.searched).toContain('test-attempt-found')
    expect(await read(s.id)).toMatchObject({ status: 'LABEL_PRINTED', sendcloudParcelId: '4242', carrierShipmentId: '4242', labelAttemptId: null })
    expect(carrier.parcels).toHaveLength(0)
  })

  it('reconcile: none found → the claim is cleared; a fresh attempt is left alone', async () => {
    const stale = await shipment('SENDCLOUD', { labelAttemptId: 'test-attempt-gone', labelAttemptAt: new Date(Date.now() - 20 * 60_000) })
    const fresh = await shipment('SENDCLOUD', { labelAttemptId: 'test-attempt-fresh', labelAttemptAt: new Date() })
    const { runLabelPurchaseReconcile } = await import('./label-attempt.js')
    await inside(() => runLabelPurchaseReconcile())
    expect(await read(stale.id)).toMatchObject({ status: 'PACKED', labelAttemptId: null, labelAttemptAt: null })
    expect((await read(fresh.id)).labelAttemptId).toBe('test-attempt-fresh')
    expect(carrier.searched).not.toContain('test-attempt-fresh')
  })

  it('a print-label retry after 15 minutes checks the carrier first: a found label is recorded and the click refused', async () => {
    const s = await shipment('SENDCLOUD', { labelAttemptId: 'test-attempt-retry', labelAttemptAt: new Date(Date.now() - 16 * 60_000) })
    carrier.found = [{ id: 5151, tracking_number: 'TEST-SC-5151', tracking_url: null, label: { normal_printer: ['https://label.example.test/5151.pdf'] }, shipment: { name: 'Test Standard' }, status: { id: 1000 }, carrier: { code: 'brt' } }]
    const answer = await print(s.id)
    expect(answer.status).toBe(409)
    expect(answer.body).toMatchObject({ code: 'SHIPMENT_STATE' })
    expect(carrier.parcels).toHaveLength(0)
    expect(await read(s.id)).toMatchObject({ status: 'LABEL_PRINTED', sendcloudParcelId: '5151' })
  })

  it('Buy Shipping: success stores Amazon ShipmentId in carrierShipmentId; a timeout keeps the claim; reconcile clears it with a notice', async () => {
    const ok = await shipment('AMAZON_BUY_SHIPPING')
    expect((await print(ok.id)).status).toBe(200)
    expect(await read(ok.id)).toMatchObject({ status: 'LABEL_PRINTED', carrierShipmentId: 'TEST-AMZ-SHIP-7', labelAttemptId: null })

    const refused = await shipment('AMAZON_BUY_SHIPPING')
    carrier.buyMode = 'refuse'
    expect((await print(refused.id)).status).toBe(502)
    expect((await read(refused.id)).labelAttemptId).toBeNull()

    const lost = await shipment('AMAZON_BUY_SHIPPING')
    carrier.buyMode = 'timeout'
    const answer = await print(lost.id)
    expect(answer.body).toMatchObject({ code: 'LABEL_STATE_UNKNOWN' })
    expect((await read(lost.id)).labelAttemptId).toEqual(expect.any(String))
    await inside(() => database.client.shipment.update({ where: { id: lost.id }, data: { labelAttemptAt: new Date(Date.now() - 20 * 60_000) } }))
    const { runLabelPurchaseReconcile } = await import('./label-attempt.js')
    const stats = await inside(() => runLabelPurchaseReconcile())
    expect(stats.unverified).toBe(1)
    expect((await read(lost.id)).labelAttemptId).toBeNull()
    expect(carrier.notices).toHaveLength(1)
    expect(carrier.notices[0]).toMatchObject({ type: 'label-purchase-unverified', severity: 'warn' })
  })

  describe('an Amazon order has no street in Nexus (no buyer PII is fetched)', () => {
    // What Amazon Orders v0 sends without a Restricted Data Token: no street, no name.
    const AMAZON_NO_PII = { City: 'Testville', PostalCode: '00100', StateOrRegion: 'RM', CountryCode: 'IT' }
    const amazon = { channel: 'AMAZON', address: AMAZON_NO_PII }

    it('Buy Shipping is not refused for the missing street: Amazon fills the ship-to itself', async () => {
      const s = await shipment('AMAZON_BUY_SHIPPING', {}, amazon)
      const answer = await print(s.id)
      expect(answer.status).toBe(200)
      expect(carrier.buys).toHaveLength(1)
      expect(await read(s.id)).toMatchObject({ status: 'LABEL_PRINTED', carrierShipmentId: 'TEST-AMZ-SHIP-7' })
    })

    it('MANUAL is not refused for the missing street (no label is bought)', async () => {
      const s = await shipment('MANUAL', {}, amazon)
      const answer = await print(s.id)
      expect(answer.status).toBe(200)
      expect(await read(s.id)).toMatchObject({ status: 'LABEL_PRINTED' })
    })

    it('Sendcloud is refused in plain words; no carrier call', async () => {
      const s = await shipment('SENDCLOUD', {}, amazon)
      const answer = await print(s.id)
      expect(answer.status).toBe(400)
      expect(answer.body).toMatchObject({
        code: 'AMAZON_NO_STREET',
        error: 'This Amazon order has no street in Nexus yet. Use Amazon Buy Shipping, or wait until Amazon approves the address access.',
      })
      expect(carrier.parcels).toHaveLength(0)
      expect(await read(s.id)).toMatchObject({ status: 'PACKED', labelAttemptId: null })
    })

    it('the country still counts on Buy Shipping: none at all is refused (ADDRESS_INVALID)', async () => {
      const s = await shipment('AMAZON_BUY_SHIPPING', {}, { channel: 'AMAZON', address: { City: 'Testville', PostalCode: '00100' } })
      const answer = await print(s.id)
      expect(answer.status).toBe(400)
      expect(answer.body).toMatchObject({ code: 'ADDRESS_INVALID' })
      expect(carrier.buys).toHaveLength(0)
    })

    it('another channel keeps the full check on MANUAL: no street is refused (ADDRESS_INVALID)', async () => {
      const s = await shipment('MANUAL', {}, { channel: 'EBAY', address: { city: 'Testville', postalCode: '00100', countryCode: 'IT' } })
      const answer = await print(s.id)
      expect(answer.status).toBe(400)
      expect(answer.body).toMatchObject({ code: 'ADDRESS_INVALID' })
    })
  })
})
