/**
 * IB-9 — a problem report has one key (ISR v2).
 *
 * 🔴 WHAT THIS GUARDS.
 *   POST /fulfillment/inbound/:id/discrepancies (the window's Add a problem, the desk's over-shipment report, the wrong
 *   item) takes idempotencyKey. A retry with the same key (its first answer lost) returns the first problem (200, same
 *   id); two reports with one key at the same moment meet the partial unique index and both answer with one problem.
 *   A new key makes a new problem; no key keeps today's behaviour. A key over 200 characters → 400, nothing written.
 *
 * Real PostgreSQL in-process (PGlite), the real routes through Fastify inject. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, redis: { connection: null },
  }
})

import { readFileSync } from 'node:fs'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance
const id = { warehouse: 'dk-wh', product: 'dk-product', shipment: 'dk-ship', item: 'dk-item' }

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: id.warehouse, code: 'DK-MAIN', name: 'Test main', isDefault: true } as never })
    await db().product.create({ data: { id: id.product, sku: 'SKU-DK', name: 'Test jacket', basePrice: 20 } as never })
    await db().inboundShipment.create({
      data: {
        id: id.shipment, type: 'SUPPLIER', status: 'RECEIVING', warehouseId: id.warehouse, reference: 'TEST-DK',
        items: { create: [{ id: id.item, productId: id.product, sku: 'SKU-DK', quantityExpected: 5 }] },
      } as never,
    })
  })
  // The test database is built from schema.prisma, which cannot hold a partial unique index: apply the migration's own.
  const sql = readFileSync(new URL('../../../../packages/database/prisma/migrations/20261214n_inbound_discrepancy_key/migration.sql', import.meta.url), 'utf8')
  const index = sql.slice(sql.indexOf('CREATE UNIQUE INDEX'))
  expect(index).toContain('WHERE "idempotencyKey" IS NOT NULL')
  await database.db.exec(index)

  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const URL_ = `/api/fulfillment/inbound/${id.shipment}/discrepancies`
const report = (description: string, idempotencyKey?: string) =>
  app.inject({ method: 'POST', url: URL_, payload: { itemId: id.item, reasonCode: 'OVER_SHIP', quantityImpact: -2, description, ...(idempotencyKey !== undefined ? { idempotencyKey } : {}) } })
const made = (description: string) => scoped(() => db().inboundDiscrepancy.count({ where: { description } }))

describe('IB-9 — a problem report has one key: a retry never records a second problem', () => {
  it('🔴 the same key again (first answer lost) returns the first problem (200, same id); one row', async () => {
    const first = await report('TEST-DK-A', 'tap-ib9-a')
    expect(first.statusCode, first.body).toBe(200)
    const retry = await report('TEST-DK-A', '  tap-ib9-a  ')
    expect(retry.statusCode, retry.body).toBe(200)
    expect(retry.json().id).toBe(first.json().id)
    expect(await made('TEST-DK-A')).toBe(1)
  })

  it('🔴 two reports with one key at the same moment: one problem, both answers name it', async () => {
    const [a, b] = await Promise.all([report('TEST-DK-B', 'tap-ib9-b'), report('TEST-DK-B', 'tap-ib9-b')])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    expect(a.json().id).toBe(b.json().id)
    expect(await made('TEST-DK-B')).toBe(1)
  })

  it('🔴 a new key makes a new problem; no key (or a blank one) keeps the old behaviour', async () => {
    await report('TEST-DK-C', 'tap-ib9-c1')
    await report('TEST-DK-C', 'tap-ib9-c2')
    await report('TEST-DK-C')
    await report('TEST-DK-C')
    await report('TEST-DK-C', '   ')
    expect(await made('TEST-DK-C')).toBe(5)
  })

  it('🔴 a key over 200 characters → 400, nothing written', async () => {
    const res = await report('TEST-DK-D', 'k'.repeat(201))
    expect(res.statusCode, res.body).toBe(400)
    expect(await made('TEST-DK-D')).toBe(0)
  })
})
