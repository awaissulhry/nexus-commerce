/**
 * Outbound K4 (G5) — one way to create a shipment, at most one active parcel set per order, on a REAL multi-connection
 * PostgreSQL, through the fulfillment routes.
 *
 * Before: the single create had no "already has a shipment" check and no order-status check, and bulk create checked
 * outside any transaction, so a double click or two operators made two parcels. Now every create runs
 * createOrderShipmentInTx under a per-order lock, and the partial unique index "Shipment_one_root_per_order"
 * (migration 20261209k_shipment_one_root) holds the rule in the database.
 *
 * The first test rehearses that migration on seeded duplicates: the column is dropped, duplicates are written the
 * old way, and the migration file runs as one transaction, as `prisma migrate deploy` runs it.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Fastify, { type FastifyInstance } from 'fastify'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return {
    default: new Proxy({} as Record<string, unknown>, {
      get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string],
    }),
  }
})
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
vi.mock('../advertising/ads-cache.js', () => ({
  cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(),
  peekCached: async () => undefined,
  putCached: () => undefined,
  flushAdsCache: async () => undefined,
}))

const WS = 'nexus_legacy_workspace'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const business = { workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MIGRATION = new URL('../../../../../packages/database/prisma/migrations/20261209k_shipment_one_root/migration.sql', import.meta.url)

describe.skipIf(!serverUrl)(`Outbound K4 — one shipment create, one root per order (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  const id: Record<string, string> = {}
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const post = (url: string, payload: object) => app.inject({ method: 'POST', url: `/api${url}`, payload })
  const shipments = (orderId: string) => q<{ id: string; status: string; split: string | null; warehouseId: string | null }>(
    `SELECT id, status::text AS status, "splitFromShipmentId" AS split, "warehouseId" FROM "Shipment" WHERE "orderId" = $1 ORDER BY "createdAt", id`, [orderId])
  const decisions = (orderId: string) => q<{ method: string; warehouseId: string | null }>(
    `SELECT method, "warehouseId" FROM "RoutingDecision" WHERE "orderId" = $1 ORDER BY "createdAt", id`, [orderId])
  /** An eBay order of one line (2 units of the test product), PROCESSING unless told otherwise. */
  const anOrder = async (key: string, status = 'PROCESSING') => {
    const oid = randomUUID()
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt")
      VALUES ($1,$2,'EBAY',$3,'IT',$4::"OrderStatus",20,'Test Buyer','buyer@example.test','{"CountryCode":"IT"}'::jsonb,now())`, [oid, WS, `TEST-K4-${key}-${oid.slice(0, 8)}`, status])
    await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", "productId", sku, quantity, price, "updatedAt") VALUES ($1,$2,$3,$4,'TEST-SKU-K4',2,10,now())`, [randomUUID(), WS, oid, id.product])
    return oid
  }
  const aShipment = async (orderId: string, status: string, createdAt: string, extra: { deletedAt?: string; labelUrl?: string } = {}) => {
    const sid = randomUUID()
    await q(`INSERT INTO "Shipment" (id, "workspaceId", "orderId", status, "labelUrl", "deletedAt", "createdAt", "updatedAt") VALUES ($1,$2,$3,$4::"ShipmentStatusFBM",$5,$6,$7,now())`,
      [sid, WS, orderId, status, extra.labelUrl ?? null, extra.deletedAt ?? null, createdAt])
    return sid
  }

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    id.warehouse = randomUUID()
    id.other = randomUUID()
    id.otherLocation = randomUUID()
    id.product = randomUUID()
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, country, "isDefault", "updatedAt") VALUES ($1,$2,'IT-MAIN','Test main','IT',true,now())`, [id.warehouse, WS])
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, country, "isDefault", "updatedAt") VALUES ($1,$2,'IT-SECOND','Test second','DE',false,now())`, [id.other, WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ($1,$2,'WAREHOUSE','IT-SECOND','Test second',$3,now())`, [id.otherLocation, WS, id.other])
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "updatedAt") VALUES ($1,$2,'TEST-SKU-K4','Test jacket',100,now())`, [id.product, WS])
    app = Fastify()
    app.addHook('preHandler', (request, _reply, done) => { (request as { authUser?: { id: string } }).authUser = { id: 'u-k4-race' }; withWorkspace(business, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)

  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 the migration on seeded duplicates: the oldest live shipment stays the root, later ones become its children, nothing else changes; then the index holds', async () => {
    // The database as before the migration: no column, no index; duplicates written the old way.
    await q(`ALTER TABLE "Shipment" DROP COLUMN "splitFromShipmentId" CASCADE`)
    const dup = await anOrder('dup')
    const labelled = await aShipment(dup, 'LABEL_PRINTED', '2026-11-01T10:00:00Z', { labelUrl: 'https://label.example.test/1.pdf' })
    const draft = await aShipment(dup, 'DRAFT', '2026-11-02T10:00:00Z')
    const shipped = await aShipment(dup, 'SHIPPED', '2026-11-03T10:00:00Z')
    const cancelled = await aShipment(dup, 'CANCELLED', '2026-10-30T10:00:00Z')
    const deleted = await aShipment(dup, 'DRAFT', '2026-10-31T10:00:00Z', { deletedAt: '2026-11-05T10:00:00Z' })
    const lone = await anOrder('lone')
    const loneShipment = await aShipment(lone, 'DRAFT', '2026-11-01T10:00:00Z')
    const before = await q(`SELECT id, status::text AS status, "labelUrl", "deletedAt", "updatedAt" FROM "Shipment" ORDER BY id`)

    await database.pool.query(readFileSync(MIGRATION, 'utf8'))

    const rows = Object.fromEntries((await q<{ id: string; split: string | null }>(`SELECT id, "splitFromShipmentId" AS split FROM "Shipment"`)).map((r) => [r.id, r.split]))
    expect(rows).toMatchObject({ [labelled]: null, [draft]: labelled, [shipped]: labelled, [cancelled]: null, [deleted]: null, [loneShipment]: null })
    expect(await q(`SELECT id, status::text AS status, "labelUrl", "deletedAt", "updatedAt" FROM "Shipment" ORDER BY id`)).toEqual(before)
    expect((await q(`SELECT tgenabled FROM pg_trigger WHERE tgrelid = '"Shipment"'::regclass AND tgname = 'nexus_workspace_references'`))[0]).toEqual({ tgenabled: 'O' })
    // A second live root for the order is refused by the database itself.
    await expect(aShipment(dup, 'DRAFT', '2026-11-06T10:00:00Z')).rejects.toMatchObject({ code: '23505', constraint: 'Shipment_one_root_per_order' })
    // A cancelled or deleted extra is still allowed.
    await aShipment(dup, 'CANCELLED', '2026-11-06T10:00:00Z')
  })

  it('🔴 five bulk creates of one order at once: one shipment, four "shipment already exists"', async () => {
    const oid = await anOrder('bulk5')
    const answers = await Promise.all(Array.from({ length: 5 }, () => post('/fulfillment/shipments/bulk-create', { orderIds: [oid], carrierCode: 'MANUAL' })))
    for (const a of answers) expect(a.statusCode, a.body).toBe(200)
    const bodies = answers.map((a) => a.json() as { created: number; errors: Array<{ reason: string }> })
    expect(bodies.reduce((n, b) => n + b.created, 0)).toBe(1)
    expect(bodies.flatMap((b) => b.errors.map((e) => e.reason)).sort()).toEqual(Array(4).fill('shipment already exists'))
    expect((await shipments(oid)).map((s) => [s.status, s.split])).toEqual([['DRAFT', null]])
    // Plain bugs PR2 — one routing decision: the losers of the race write none.
    expect(await decisions(oid)).toHaveLength(1)
  })

  it('🔴 a single create racing a bulk create: one shipment; the single create answers 409 SHIPMENT_EXISTS when it loses', async () => {
    const oid = await anOrder('versus')
    const [single, bulk] = await Promise.all([
      post('/fulfillment/shipments', { orderId: oid, carrierCode: 'MANUAL' }),
      post('/fulfillment/shipments/bulk-create', { orderIds: [oid], carrierCode: 'MANUAL' }),
    ])
    expect(await shipments(oid)).toHaveLength(1)
    const bulkCreated = (bulk.json() as { created: number }).created
    if (single.statusCode === 200) expect(bulkCreated).toBe(0)
    else {
      expect(single.statusCode, single.body).toBe(409)
      expect(single.json()).toMatchObject({ code: 'SHIPMENT_EXISTS' })
      expect(bulkCreated).toBe(1)
    }
  })

  it('a split still works: the child points at the root, and the order still gets no second root', async () => {
    const oid = await anOrder('split')
    const made = await post('/fulfillment/shipments', { orderId: oid, carrierCode: 'MANUAL' })
    expect(made.statusCode, made.body).toBe(200)
    const root = made.json() as { id: string; items: Array<{ id: string }> }
    const split = await post(`/fulfillment/shipments/${root.id}/split`, { items: [{ shipmentItemId: root.items[0].id, quantity: 1 }] })
    expect(split.statusCode, split.body).toBe(200)
    const child = (split.json() as { created: { id: string } }).created
    const second = await post(`/fulfillment/shipments/${child.id}/split`, { items: [{ shipmentItemId: (split.json() as { created: { items: Array<{ id: string }> } }).created.items[0].id, quantity: 1 }] })
    expect(second.statusCode, second.body).toBe(200)
    const rows = await shipments(oid)
    expect(rows).toHaveLength(3)
    expect(rows.map((r) => r.split)).toEqual([null, root.id, root.id])
    const again = await post('/fulfillment/shipments', { orderId: oid })
    expect(again.statusCode).toBe(409)
    expect(again.json()).toMatchObject({ code: 'SHIPMENT_EXISTS', shipmentId: root.id })
  })

  it('🔴 a split while the order row is deleted and written again (an order purge, or the local stack\'s reseed) is refused, never a 500 FK error', async () => {
    // Seen on the local stack (ov2_shipment_5, 2026-12-10): the split read the order inside its transaction, then the
    // insert's foreign-key check waited on the row another transaction was deleting and failed with P2003
    // Shipment_orderId_fkey once that transaction committed. The creator now reads the order under a row lock, so a
    // delete either waits for the create or wins and the create is refused as ORDER_NOT_FOUND.
    const oid = await anOrder('purge')
    const made = await post('/fulfillment/shipments', { orderId: oid, carrierCode: 'MANUAL' })
    expect(made.statusCode, made.body).toBe(200)
    const root = made.json() as { id: string; items: Array<{ id: string }> }

    const purger = await database.pool.connect()
    try {
      await purger.query('BEGIN')
      await purger.query(`DELETE FROM "Order" WHERE id = $1`, [oid])
      await purger.query(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "totalPrice", "customerName", "customerEmail", "shippingAddress", "updatedAt")
        VALUES ($1,$2,'EBAY',$3,'IT','PROCESSING',20,'Test Buyer','buyer@example.test','{"CountryCode":"IT"}'::jsonb,now())`, [oid, WS, `TEST-K4-purge-again-${oid.slice(0, 8)}`])
      const split = post(`/fulfillment/shipments/${root.id}/split`, { items: [{ shipmentItemId: root.items[0].id, quantity: 1 }] })
      // The split must be waiting on the deleted order row before the delete commits.
      let waiting = 0
      for (let i = 0; i < 200 && waiting === 0; i++) {
        await new Promise((r) => setTimeout(r, 25))
        waiting = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'`, [database.name]))[0].n
      }
      expect(waiting).toBeGreaterThan(0)
      await purger.query('COMMIT')
      const answer = await split
      expect(answer.statusCode, answer.body).toBe(409)
      expect(answer.body).toMatch(/Order not found/)
    } finally {
      await purger.query('ROLLBACK').catch(() => undefined)
      purger.release()
    }
    // Nothing was written for the order that came back.
    expect(await shipments(oid)).toEqual([])
  })

  it('a cancelled order is refused (409 ORDER_CLOSED) by single and bulk create; after the shipment is cancelled a new one may be made', async () => {
    const closed = await anOrder('cancelled', 'CANCELLED')
    const single = await post('/fulfillment/shipments', { orderId: closed })
    expect(single.statusCode).toBe(409)
    expect(single.json()).toMatchObject({ code: 'ORDER_CLOSED', orderStatus: 'CANCELLED' })
    const bulk = (await post('/fulfillment/shipments/bulk-create', { orderIds: [closed], carrierCode: 'MANUAL' })).json() as { created: number; errors: Array<{ reason: string }> }
    expect(bulk.created).toBe(0)
    expect(bulk.errors[0].reason).toMatch(/CANCELLED/)
    expect(await shipments(closed)).toEqual([])

    const open = await anOrder('recreate')
    const first = (await post('/fulfillment/shipments', { orderId: open, carrierCode: 'MANUAL' })).json() as { id: string }
    await q(`UPDATE "Shipment" SET status = 'CANCELLED' WHERE id = $1`, [first.id])
    expect((await post('/fulfillment/shipments', { orderId: open, carrierCode: 'MANUAL' })).statusCode).toBe(200)
  })

  it('D2 — with no warehouse chosen, the shipment ships from the warehouse where the order\'s hold sits', async () => {
    const oid = await anOrder('held')
    const level = randomUUID()
    await q(`INSERT INTO "StockLevel" (id, "workspaceId", "locationId", "productId", quantity, reserved, available, "lastUpdatedAt") VALUES ($1,$2,$3,$4,5,2,3,now())`, [level, WS, id.otherLocation, id.product])
    await q(`INSERT INTO "StockReservation" (id,"workspaceId","stockLevelId",quantity,"orderId",reason,kind,"expiresAt") VALUES ($1,$2,$3,2,$4,'OPEN_ORDER','HARD',now() + interval '1 year')`, [randomUUID(), WS, level, oid])
    const made = await post('/fulfillment/shipments', { orderId: oid, carrierCode: 'MANUAL' })
    expect(made.statusCode, made.body).toBe(200)
    expect((await shipments(oid))[0].warehouseId).toBe(id.other)
    // Plain bugs PR2 — the decision says why: the hold.
    expect(await decisions(oid)).toEqual([{ method: 'hold', warehouseId: id.other }])
  })
})
