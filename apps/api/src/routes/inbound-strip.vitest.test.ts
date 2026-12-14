/**
 * ISR v2 IN-1 — the Inbound flow strip on GET /fulfillment/inbound/kpis (`strip`, boards I00, I00P).
 *
 * 🔴 WHAT THIS GUARDS.
 *   - Each node counts its own stages: Expected = Draft + Expected, In transit, Receiving = Arrived + Receiving + Partly.
 *   - Sub-lines: due today (Rome day), late in transit + units still to come, receiving not started, done in 30 days
 *     with closed short, Late = on the way with ETA before today (= the list's eta=late on those stages) + oldest days.
 *   - QC units and Problems are the same numbers as kpis.second (one number everywhere).
 *   - A shipment in the bin counts nowhere; done older than 30 days drops out.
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

import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { dayStart } from '../services/supply/inbound-arrivals-tiles.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const db = () => database.client
let app: FastifyInstance
const DAY = 86_400_000
const noon = (days: number) => new Date(dayStart(new Date()).getTime() + days * DAY + 12 * 3_600_000)

beforeAll(async () => {
  database = await formulaDatabase()
  await scoped(async () => {
    await db().warehouse.create({ data: { id: 'is-wh', code: 'IS-A', name: 'Test A', isDefault: true } as never })
    const ship = (id: string, data: Record<string, unknown>, items: Array<{ e: number; r?: number }> = [{ e: 10 }]) => db().inboundShipment.create({
      data: {
        id, type: 'SUPPLIER', status: 'SUBMITTED', warehouseId: 'is-wh', reference: `TEST-${id}`,
        items: { create: items.map((it, n) => ({ sku: `SKU-IS-${n}`, quantityExpected: it.e, quantityReceived: it.r ?? 0 })) },
        ...data,
      } as never,
    })
    // Expected: 3 (one draft), one due today, one 5 days late.
    await ship('is-exp-today', { expectedAt: noon(0) })
    await ship('is-exp-late', { expectedAt: noon(-5) })
    await ship('is-draft', { status: 'DRAFT', expectedAt: noon(4) })
    // In transit: 2, one late (2 days); units still to come 30 + 15.
    await ship('is-tr-late', { status: 'IN_TRANSIT', expectedAt: noon(-2) }, [{ e: 30 }])
    await ship('is-tr', { status: 'IN_TRANSIT', expectedAt: noon(2) }, [{ e: 20, r: 5 }])
    // Receiving: 3, one not started.
    await ship('is-arrived', { status: 'ARRIVED', expectedAt: noon(-1) })
    await ship('is-rcv', { status: 'RECEIVING' }, [{ e: 10, r: 4 }])
    await ship('is-part', { status: 'PARTIALLY_RECEIVED' }, [{ e: 10, r: 9 }])
    // Done in 30 days: 5 (received, reconciled, 2 closed, cancelled), one closed short; one done 40 days ago drops out.
    await ship('is-rcvd', { status: 'RECEIVED', closedAt: noon(-1) }, [{ e: 10, r: 10 }])
    await ship('is-closed-full', { status: 'CLOSED', closedAt: noon(-3) }, [{ e: 10, r: 10 }])
    await ship('is-closed-short', { status: 'CLOSED', closedAt: noon(-3) }, [{ e: 10, r: 6 }])
    await ship('is-reconciled', { status: 'RECONCILED', closedAt: noon(-2) }, [{ e: 10, r: 10 }])
    await ship('is-cancelled', { status: 'CANCELLED', closedAt: noon(-4) })
    await ship('is-closed-old', { status: 'CLOSED', closedAt: noon(-40) }, [{ e: 10, r: 6 }])
    // In the bin: counts nowhere.
    await ship('is-binned', { status: 'IN_TRANSIT', expectedAt: noon(-9), deletedAt: new Date() }, [{ e: 99 }])
  })
  app = Fastify()
  app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) })
  await app.register((await import('./fulfillment.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() }, 60_000)

describe('IN-1 — the Inbound flow strip on /kpis', () => {
  it('🔴 each node counts its stages and its sub-line', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/kpis' })
    expect(res.statusCode, res.body).toBe(200)
    const { strip, second } = res.json()
    expect(strip.expected).toEqual({ count: 3, dueToday: 1 })
    expect(strip.inTransit).toEqual({ count: 2, late: 1, units: 45 })
    expect(strip.receiving).toEqual({ count: 3, notStarted: 1 })
    expect(strip.done).toEqual({ count: 5, closedShort: 1, days: 30 })
    expect(strip.late).toEqual({ count: 2, oldestDays: 5 })
    // One number everywhere: QC + Problems = the tiles' second lines.
    expect(strip.qc).toEqual({ units: second.heldUnits, over7d: second.heldOver7d })
    expect(strip.problems).toEqual({ open: second.openProblems, atStake: second.atStake, unpriced: second.unpricedProblems })
  })

  it('🔴 Done · 30 d = the list at stage done with doneDays=30; open shipments are not touched by doneDays', async () => {
    const list = async (query: string) => {
      const res = await app.inject({ method: 'GET', url: `/api/fulfillment/inbound?pageSize=200${query}` })
      expect(res.statusCode, res.body).toBe(200)
      return (res.json().items as Array<{ id: string }>).map((s) => s.id).sort()
    }
    const kpis = (await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/kpis' })).json()
    const done = await list('&status=RECEIVED,RECONCILED,CLOSED,CANCELLED&doneDays=30')
    expect(done).toEqual(['is-cancelled', 'is-closed-full', 'is-closed-short', 'is-rcvd', 'is-reconciled'])
    expect(done.length).toBe(kpis.strip.done.count)
    expect(await list('&status=IN_TRANSIT&doneDays=30')).toEqual(['is-tr', 'is-tr-late'])
    expect(await list('&status=CLOSED')).toContain('is-closed-old') // CONTROL: no doneDays = every closed one
  })

  it('🔴 Late = the list filtered eta=late on the on-the-way stages', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/fulfillment/inbound?pageSize=200&eta=late&status=DRAFT,SUBMITTED,IN_TRANSIT' })
    expect(res.statusCode, res.body).toBe(200)
    const kpis = (await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/kpis' })).json()
    expect(res.json().items.length).toBe(kpis.strip.late.count)
  })
})
