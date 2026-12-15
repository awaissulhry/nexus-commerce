/**
 * ISR v2 SK-4a1 — who opened, closed or released a recall is the signed-in person, read from the session. A name in the
 * request body (`openedBy`, `closedBy`, `actor`) is ignored: before, anyone could write any name into the recall record.
 *
 * The real route plugin; the recall service and the one lot read are mocks, so the test sees exactly what the route
 * passes on.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'

const { lotFindUnique } = vi.hoisted(() => ({ lotFindUnique: vi.fn(async () => ({ id: 'lot-1' })) }))
vi.mock('../db.js', () => ({ default: { lot: { findUnique: lotFindUnique } } }))
vi.mock('../lib/queue.js', () => {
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
vi.mock('../services/lot.service.js', async (original) => {
  const real = await original<typeof import('../services/lot.service.js')>()
  return {
    ...real,
    openRecall: vi.fn(async () => ({ recall: { id: 'rc-1' }, alreadyOpen: false })),
    closeRecall: vi.fn(async () => ({ recall: { id: 'rc-1' }, alreadyClosed: false })),
    releaseReservationsForRecall: vi.fn(async () => ({ released: 0, productId: 'p-1' })),
  }
})

import { closeRecall, openRecall, releaseReservationsForRecall } from '../services/lot.service.js'
import stockRoutes, { recallActor } from './stock.routes.js'

let app: FastifyInstance
let session: { id: string; email: string; displayName: string } | null = null

beforeAll(async () => {
  app = Fastify()
  app.addHook('onRequest', async (request) => { (request as { authUser?: unknown }).authUser = session ?? undefined })
  await app.register(stockRoutes, { prefix: '/api' })
  await app.ready()
})
afterAll(async () => { await app.close() })
beforeEach(() => { vi.clearAllMocks(); session = { id: 'u-1', email: 'marco@example.test', displayName: 'Marco Rossi' } })

const FORGED = 'Someone Else'

describe('recall actor comes from the session (SK-4a1)', () => {
  it('open: a forged openedBy in the body is ignored; the signed-in name is recorded', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/stock/recalls', payload: { lotId: 'lot-1', reason: 'visor clip can crack', openedBy: FORGED } })
    expect(res.statusCode).toBe(200)
    expect(openRecall).toHaveBeenCalledWith(expect.objectContaining({ lotId: 'lot-1', openedBy: 'Marco Rossi' }))
    expect(JSON.stringify(vi.mocked(openRecall).mock.calls)).not.toContain(FORGED)
  })

  it('close: a forged closedBy is ignored', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/stock/recalls/rc-1/close', payload: { closedBy: FORGED, notes: 'supplier replaced the clips' } })
    expect(res.statusCode).toBe(200)
    expect(closeRecall).toHaveBeenCalledWith({ recallId: 'rc-1', closedBy: 'Marco Rossi', notes: 'supplier replaced the clips' })
  })

  it('release reservations: a forged actor is ignored', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/stock/recalls/rc-1/release-reservations', payload: { actor: FORGED } })
    expect(res.statusCode).toBe(200)
    expect(releaseReservationsForRecall).toHaveBeenCalledWith({ recallId: 'rc-1', actor: 'Marco Rossi' })
  })

  it('no session (a coarse API key): no name at all, never the body’s', async () => {
    session = null
    await app.inject({ method: 'POST', url: '/api/stock/recalls', payload: { lotId: 'lot-1', reason: 'r', openedBy: FORGED } })
    expect(openRecall).toHaveBeenCalledWith(expect.objectContaining({ openedBy: null }))
  })

  it('the name: display name, else e-mail, else none', () => {
    expect(recallActor({ authUser: { displayName: '  Luca  ', email: 'l@example.test' } })).toBe('Luca')
    expect(recallActor({ authUser: { displayName: ' ', email: 'l@example.test' } })).toBe('l@example.test')
    expect(recallActor({ authUser: null })).toBeNull()
  })
})
