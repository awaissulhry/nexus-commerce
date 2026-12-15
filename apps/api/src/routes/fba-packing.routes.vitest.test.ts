/**
 * FBA v3 FB-15 — the routes under /api/fba/inbound/plans/:planId/boxes and …/packing/{send,preview}.
 *
 *   permission  every route maps to `inbound.manage`; an inventory viewer is refused (403) and the service never runs.
 *   shapes      open → 201, the rest 200; a thrown FbaPackingError answers its status (400 / 404 / 409 / 502) with
 *               { ok: false, code, error, ...details } (the version, the must-fix list, the exceptions).
 *   double      POST box, PATCH box and POST send are keyed: one Idempotency-Key runs once, a resend replays the answer.
 *   who         the session user, never a body field.
 *
 * Real SQL (PGlite: the command receipts), the real route plugin and hooks; the service is a spy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { FEATURES as F } from '@nexus/shared/permissions'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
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
vi.mock('../lib/auth/audit.js', () => ({ writeAuthAudit: vi.fn(async () => undefined) }))
vi.mock('../services/fba-inbound/packing.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/fba-inbound/packing.service.js')>()
  return { FbaPackingError: real.FbaPackingError, listBoxes: vi.fn(), openBox: vi.fn(), changeBox: vi.fn(), sendPacking: vi.fn(), packingPreview: vi.fn(), acceptDifference: vi.fn() }
})

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import { FbaPackingError, acceptDifference, changeBox, listBoxes, openBox, packingPreview, sendPacking } from '../services/fba-inbound/packing.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MANAGER = [F.inboundManage].join(',')
const VIEWER = [F.inventoryView].join(',')
const WHO = { actor: 'marco@example.test', userId: 'u-marco' }
let app: FastifyInstance

type Json = any
async function call(method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, payload: payload as never, headers: { 'x-test-permissions': MANAGER, ...headers } })
  return { status: response.statusCode, body: response.body ? response.json() : null }
}

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: 'u-marco', email: 'marco@example.test', roleKeys: [] } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business, done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  await app.register((await import('./fba-packing.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

const BASE = '/api/fba/inbound/plans/p-1'

describe('fba packing routes', () => {
  it('every route is inbound.manage; an inventory viewer is refused and the service never runs; the writes are keyed', async () => {
    for (const [method, url] of [['GET', '/boxes'], ['POST', '/boxes'], ['PATCH', '/boxes/:boxId'], ['POST', '/boxes/:boxId/accept'], ['POST', '/packing/send'], ['GET', '/packing/preview']] as const) {
      expect(permissionForRoute(method, `/api/fba/inbound/plans/:planId${url}`)).toBe(F.inboundManage)
    }
    const viewer = { 'x-test-permissions': VIEWER }
    expect((await call('GET', `${BASE}/boxes`, undefined, viewer)).status).toBe(403)
    expect((await call('POST', `${BASE}/boxes`, {}, viewer)).status).toBe(403)
    expect((await call('PATCH', `${BASE}/boxes/b-1`, { version: 1 }, viewer)).status).toBe(403)
    expect((await call('POST', `${BASE}/packing/send`, {}, viewer)).status).toBe(403)
    expect((await call('GET', `${BASE}/packing/preview`, undefined, viewer)).status).toBe(403)
    expect((await call('POST', `${BASE}/boxes/b-1/accept`, {}, viewer)).status).toBe(403)
    for (const fn of [acceptDifference, listBoxes, openBox, changeBox, sendPacking, packingPreview]) expect(fn).not.toHaveBeenCalled()
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['/api/fba/inbound/plans/:planId/boxes', '/api/fba/inbound/plans/:planId/packing/send']))
    expect(METHOD_COMMAND_SCOPE_ROUTES).toContain('PATCH /api/fba/inbound/plans/:planId/boxes/:boxId')
  })

  it('reads answer the service; open answers 201; the body reaches the service and who is the session user', async () => {
    vi.mocked(listBoxes).mockResolvedValueOnce({ planId: 'p-1', boxes: [] } as never)
    expect(await call('GET', `${BASE}/boxes`)).toEqual({ status: 200, body: { planId: 'p-1', boxes: [] } })
    expect(listBoxes).toHaveBeenCalledWith('p-1')
    vi.mocked(packingPreview).mockResolvedValueOnce({ planId: 'p-1', against: 'NONE', rows: [] } as never)
    expect((await call('GET', `${BASE}/packing/preview`)).body).toEqual({ planId: 'p-1', against: 'NONE', rows: [] })
    vi.mocked(openBox).mockResolvedValueOnce({ id: 'b-1', boxNumber: 1 } as never)
    expect(await call('POST', `${BASE}/boxes`, { boxNumber: 1, packedBy: 'someone-else' })).toEqual({ status: 201, body: { id: 'b-1', boxNumber: 1 } })
    expect(openBox).toHaveBeenCalledWith('p-1', { boxNumber: 1, packedBy: 'someone-else' }, WHO)
    vi.mocked(changeBox).mockResolvedValueOnce({ id: 'b-1', version: 2 } as never)
    expect((await call('PATCH', `${BASE}/boxes/b-1`, { version: 1, scan: { code: 'GRY' } })).status).toBe(200)
    expect(changeBox).toHaveBeenCalledWith('p-1', 'b-1', { version: 1, scan: { code: 'GRY' } }, WHO)
  })

  it('one Idempotency-Key runs a send and a box change once: a resend replays the answer', async () => {
    vi.mocked(sendPacking).mockResolvedValue({ status: 'HELD', sent: false, operationId: null } as never)
    const first = await call('POST', `${BASE}/packing/send`, {}, { 'idempotency-key': 'pack-send-1' })
    expect(first).toEqual({ status: 200, body: { status: 'HELD', sent: false, operationId: null } })
    expect(await call('POST', `${BASE}/packing/send`, {}, { 'idempotency-key': 'pack-send-1' })).toEqual(first)
    expect(sendPacking).toHaveBeenCalledTimes(1)
    vi.mocked(changeBox).mockResolvedValue({ id: 'b-1', version: 3 } as never)
    const scan = await call('PATCH', `${BASE}/boxes/b-1`, { version: 2, scan: { code: 'GRY' } }, { 'idempotency-key': 'pack-scan-1' })
    expect(await call('PATCH', `${BASE}/boxes/b-1`, { version: 2, scan: { code: 'GRY' } }, { 'idempotency-key': 'pack-scan-1' })).toEqual(scan)
    expect(changeBox).toHaveBeenCalledTimes(1)
    vi.mocked(acceptDifference).mockResolvedValue({ boxId: 'b-1', kind: 'WEIGHT', open: false } as never)
    const body = { version: 2, kind: 'WEIGHT', words: 'Box 1 weighed 11.4 kg' }
    const accepted = await call('POST', `${BASE}/boxes/b-1/accept`, body, { 'idempotency-key': 'pack-accept-1' })
    expect(accepted.status).toBe(200)
    expect(await call('POST', `${BASE}/boxes/b-1/accept`, body, { 'idempotency-key': 'pack-accept-1' })).toEqual(accepted)
    expect(acceptDifference).toHaveBeenCalledTimes(1)
    expect(acceptDifference).toHaveBeenCalledWith('p-1', 'b-1', body, WHO)
  })

  it('a refusal keeps its status and details: 400, 404, 409 (version, not ready, exception), 502', async () => {
    const cases: Array<[FbaPackingError, number]> = [
      [new FbaPackingError('WRONG_BOX', 'Not in box 9: GALE-JKT-GRY-M belongs in boxes 1–4', { sku: 'GALE-JKT-GRY-M' }), 400],
      [new FbaPackingError('REFUSED', 'Box 14: size 64 × 42 × 42 cm is over 63.5 cm a side: repack it into a smaller box'), 400],
      [new FbaPackingError('NOT_FOUND', 'No box b-9 in this plan'), 404],
      [new FbaPackingError('CONFLICT', 'Changed by someone else: box 9 is now at version 4. Read it again.', { version: 4 }), 409],
      [new FbaPackingError('LOCKED', 'Box 9 is being packed by anna', { packedBy: 'anna' }), 409],
    ]
    for (const [error, status] of cases) {
      vi.mocked(changeBox).mockRejectedValueOnce(error)
      expect(await call('PATCH', `${BASE}/boxes/b-9`, { version: 1 })).toEqual({ status, body: { ok: false, code: error.code, error: error.message, ...error.details } })
    }
    vi.mocked(sendPacking).mockRejectedValueOnce(new FbaPackingError('NOT_READY', '1 to fix before Amazon gets the real boxes: Box 9 is still open: close it first', { mustFix: [{ code: 'OPEN', boxNumber: 9, words: 'Box 9 is still open: close it first' }] }))
    expect(await call('POST', `${BASE}/packing/send`, {})).toEqual({ status: 409, body: { ok: false, code: 'NOT_READY', error: '1 to fix before Amazon gets the real boxes: Box 9 is still open: close it first', mustFix: [{ code: 'OPEN', boxNumber: 9, words: 'Box 9 is still open: close it first' }] } })
    vi.mocked(sendPacking).mockRejectedValueOnce(new FbaPackingError('EXCEPTION', 'Box contents would be counted by hand at Amazon (a fee per unit).', { exceptions: [{ code: 'MANUAL_BOX_COUNT' }] }))
    expect((await call('POST', `${BASE}/packing/send`, { manual: true })).body).toMatchObject({ code: 'EXCEPTION', exceptions: [{ code: 'MANUAL_BOX_COUNT' }] })
    vi.mocked(sendPacking).mockRejectedValueOnce(new FbaPackingError('AMAZON_REFUSED', 'setPackingInformation: Amazon answered 400 — bad box', { status: 400, errors: [] }))
    expect((await call('POST', `${BASE}/packing/send`, {})).status).toBe(502)
    vi.mocked(listBoxes).mockRejectedValueOnce(new FbaPackingError('NOT_FOUND', 'No FBA plan p-9'))
    expect(await call('GET', '/api/fba/inbound/plans/p-9/boxes')).toEqual({ status: 404, body: { ok: false, code: 'NOT_FOUND', error: 'No FBA plan p-9' } })
  })
})
