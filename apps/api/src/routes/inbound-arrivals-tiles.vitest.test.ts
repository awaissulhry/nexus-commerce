/**
 * Arrivals N12 — the second line under each tile (GET /fulfillment/inbound/kpis → `second`) and the row flags on the list.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - dueToday counts SUBMITTED / IN_TRANSIT due in today's Europe/Rome day; oldestLateDays is the oldest late one.
 *   - atStake sums |costImpactCents| of OPEN problems per currency (a foreign one with a shipment rate in €); a problem with no amount is counted apart; resolved
 *     problems and problems on binned shipments count nowhere.
 *   - heldUnits = held + failed units on open shipments; heldOver7d = those whose oldest HOLD / FAIL receipt is > 7 days.
 *   - List flags: open problems only (not _count's all-time total) and held + failed units per shipment.
 *   - dayStart follows Rome's summer and winter time.
 *
 * Real PostgreSQL in-process (PGlite), the real fulfilment routes through Fastify inject. Every id is invented.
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

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { dayStart } from '../services/supply/inbound-arrivals-tiles.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance
const DAY = 86_400_000
const ago = (ms: number) => new Date(Date.now() - ms)

beforeAll(async () => {
  database = await formulaDatabase()
  const now = Date.now()
  const tomorrow = dayStart(new Date(dayStart(new Date(now)).getTime() + 36 * 3_600_000)).getTime()
  const ship = (id: string, data: Record<string, unknown>) =>
    db().inboundShipment.create({ data: { id, type: 'SUPPLIER', warehouseId: 'at-wh', reference: `TEST-AT-${id}`, ...data } as never })
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'at-wh', code: 'AT-MAIN', name: 'Test main', isDefault: true } as never })
    await ship('due', { status: 'SUBMITTED', expectedAt: new Date(Math.min(now + 60_000, tomorrow - 1_000)) })
    await ship('late9', { status: 'IN_TRANSIT', expectedAt: ago(9 * DAY + 3_600_000) })
    await ship('late2', { status: 'SUBMITTED', expectedAt: ago(2 * DAY) })
    await ship('eur', {
      status: 'ARRIVED', currencyCode: 'EUR',
      items: { create: [
        { id: 'at-held', sku: 'AT-HELD', quantityExpected: 5, quantityReceived: 3, quantityHeld: 3, qcStatus: 'HOLD' },
        { id: 'at-fail', sku: 'AT-FAIL', quantityExpected: 2, quantityReceived: 1, quantityFailed: 1, qcStatus: 'FAIL' },
      ] },
    })
    await db().inboundReceipt.create({ data: { inboundShipmentItemId: 'at-held', quantity: 3, qcStatus: 'HOLD', receivedAt: ago(10 * DAY) } as never })
    await db().inboundReceipt.create({ data: { inboundShipmentItemId: 'at-fail', quantity: 1, qcStatus: 'FAIL', receivedAt: ago(2 * DAY) } as never })
    await ship('usd', { status: 'ARRIVED', currencyCode: 'USD' })
    await ship('usdfx', { status: 'ARRIVED', currencyCode: 'USD', exchangeRate: 0.9 })
    await ship('binned', { status: 'ARRIVED', currencyCode: 'EUR', deletedAt: ago(DAY) })
    const problem = (inboundShipmentId: string, status: string, costImpactCents: number | null) =>
      db().inboundDiscrepancy.create({ data: { inboundShipmentId, reasonCode: 'SHORT', status, costImpactCents } as never })
    await problem('eur', 'REPORTED', 1000)
    await problem('eur', 'ACKNOWLEDGED', -240)
    await problem('eur', 'REPORTED', null)
    await problem('eur', 'RESOLVED', 5000)
    await problem('usd', 'REPORTED', 700)
    await problem('usdfx', 'REPORTED', 1000)
    await problem('binned', 'REPORTED', 9999)
  })
  app = Fastify()
  app.addHook('onRequest', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

const get = async (url: string) => {
  const res = await app.inject({ method: 'GET', url })
  expect(res.statusCode, res.body).toBe(200)
  return res.json()
}

describe('Arrivals N12 — tile second lines and row flags', () => {
  it('dayStart follows Rome summer and winter time', () => {
    expect(dayStart(new Date('2026-07-01T10:00:00Z')).toISOString()).toBe('2026-06-30T22:00:00.000Z')
    expect(dayStart(new Date('2026-01-15T23:30:00Z')).toISOString()).toBe('2026-01-15T23:00:00.000Z')
  })

  it('🔴 kpis.second: due today, oldest late, money at stake, unpriced, held and held > 7 days', async () => {
    const body = await get('/api/fulfillment/inbound/kpis')
    expect(body.second).toEqual({
      dueToday: 1,
      oldestLateDays: 9,
      openProblems: 5,
      // A USD shipment with a rate counts in € (1000 × 0.9); without a rate it stays $ (LEAD ANSWER 396).
      atStake: [{ currencyCode: 'EUR', cents: 2140 }, { currencyCode: 'USD', cents: 700 }],
      unpricedProblems: 1,
      heldUnits: 4,
      heldOver7d: 3,
    })
    // The existing fields stay.
    expect(body.openDiscrepancies).toBe(5)
    expect(body.qcQueueCount).toBe(2)
  })

  it('🔴 list flags: open problems only, held + failed units; zeros elsewhere', async () => {
    const body = await get('/api/fulfillment/inbound?search=TEST-AT-')
    const byId = Object.fromEntries(body.items.map((s: { id: string }) => [s.id, s]))
    expect(byId.eur.flags).toEqual({ openProblems: 3, qcUnits: 4 })
    expect(byId.eur._count.discrepancies).toBe(4)
    expect(byId.usd.flags).toEqual({ openProblems: 1, qcUnits: 0 })
    expect(byId.due.flags).toEqual({ openProblems: 0, qcUnits: 0 })
  })
})
