/**
 * FBA v3 FB-19 — the routes of receiving reconcile + the claim draft.
 *
 *   permission  every route maps to `inbound.manage`; an inventory viewer is refused (403) and the service never runs.
 *   shapes      reads 200; a first draft 201, a refresh 200; a thrown FbaClaimError answers its status (400 / 403 / 404 /
 *               409) with { ok: false, code, error }.
 *   double      the draft, the change (PATCH), the file and the resolve are keyed: one Idempotency-Key runs once, a resend
 *               replays the answer.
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
vi.mock('../services/fba-inbound/claims.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/fba-inbound/claims.service.js')>()
  return {
    FbaClaimError: real.FbaClaimError, reconcileShipment: vi.fn(), readShipmentClaim: vi.fn(), draftClaim: vi.fn(), readClaim: vi.fn(),
    changeClaim: vi.fn(), fileClaim: vi.fn(), resolveClaim: vi.fn(),
  }
})

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import {
  FbaClaimError, changeClaim, draftClaim, fileClaim, readClaim, readShipmentClaim, reconcileShipment, resolveClaim,
} from '../services/fba-inbound/claims.service.js'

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
  await app.register((await import('./fba-claims.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

const ROUTES = [
  ['GET', '/api/fba/inbound/shipments/:id/reconcile', '/api/fba/inbound/shipments/s-1/reconcile'],
  ['GET', '/api/fba/inbound/shipments/:id/claim', '/api/fba/inbound/shipments/s-1/claim'],
  ['POST', '/api/fba/inbound/shipments/:id/claim', '/api/fba/inbound/shipments/s-1/claim'],
  ['GET', '/api/fba/inbound/claims/:id', '/api/fba/inbound/claims/c-1'],
  ['PATCH', '/api/fba/inbound/claims/:id', '/api/fba/inbound/claims/c-1'],
  ['POST', '/api/fba/inbound/claims/:id/file', '/api/fba/inbound/claims/c-1/file'],
  ['POST', '/api/fba/inbound/claims/:id/resolve', '/api/fba/inbound/claims/c-1/resolve'],
] as const

describe('fba claims routes', () => {
  it('every route is inbound.manage; an inventory viewer is refused and the service never runs; the writes are keyed', async () => {
    for (const [method, route, url] of ROUTES) {
      expect(permissionForRoute(method, route)).toBe(F.inboundManage)
      expect((await call(method, url, method === 'GET' ? undefined : {}, { 'x-test-permissions': VIEWER })).status).toBe(403)
    }
    for (const fn of [reconcileShipment, readShipmentClaim, draftClaim, readClaim, changeClaim, fileClaim, resolveClaim]) expect(fn).not.toHaveBeenCalled()
    for (const route of ['/api/fba/inbound/shipments/:id/claim', '/api/fba/inbound/claims/:id/file', '/api/fba/inbound/claims/:id/resolve']) expect(COMMAND_SCOPE_ROUTES).toContain(route)
    expect(METHOD_COMMAND_SCOPE_ROUTES).toContain('PATCH /api/fba/inbound/claims/:id')
  })

  it('reads answer the service; a first draft 201, a refresh 200; writes get the body and the session user', async () => {
    vi.mocked(reconcileShipment).mockResolvedValueOnce({ left: true, missing: 4 } as never)
    expect(await call('GET', '/api/fba/inbound/shipments/s-1/reconcile')).toEqual({ status: 200, body: { left: true, missing: 4 } })
    expect(reconcileShipment).toHaveBeenCalledWith('s-1')
    vi.mocked(readShipmentClaim).mockResolvedValueOnce({ id: 'c-1' } as never)
    expect(await call('GET', '/api/fba/inbound/shipments/s-1/claim')).toEqual({ status: 200, body: { id: 'c-1' } })
    vi.mocked(readClaim).mockResolvedValueOnce({ id: 'c-1' } as never)
    expect(await call('GET', '/api/fba/inbound/claims/c-1')).toEqual({ status: 200, body: { id: 'c-1' } })

    vi.mocked(draftClaim).mockResolvedValueOnce({ claim: { id: 'c-1' }, created: true } as never)
    expect((await call('POST', '/api/fba/inbound/shipments/s-1/claim', { by: 'someone-else' })).status).toBe(201)
    expect(draftClaim).toHaveBeenCalledWith('s-1', { by: 'someone-else' }, WHO)
    vi.mocked(draftClaim).mockResolvedValueOnce({ claim: { id: 'c-1' }, created: false } as never)
    expect((await call('POST', '/api/fba/inbound/shipments/s-1/claim', { version: 1 })).status).toBe(200)

    vi.mocked(changeClaim).mockResolvedValueOnce({ id: 'c-1', version: 2 } as never)
    expect(await call('PATCH', '/api/fba/inbound/claims/c-1', { version: 1, note: 'x' })).toEqual({ status: 200, body: { id: 'c-1', version: 2 } })
    expect(changeClaim).toHaveBeenCalledWith('c-1', { version: 1, note: 'x' }, WHO)
    vi.mocked(fileClaim).mockResolvedValueOnce({ claim: { id: 'c-1' }, warnings: [] } as never)
    expect((await call('POST', '/api/fba/inbound/claims/c-1/file', { version: 2, caseId: '17234567890' })).status).toBe(200)
    expect(fileClaim).toHaveBeenCalledWith('c-1', { version: 2, caseId: '17234567890' }, WHO)
    vi.mocked(resolveClaim).mockResolvedValueOnce({ id: 'c-1', status: 'RESOLVED' } as never)
    expect((await call('POST', '/api/fba/inbound/claims/c-1/resolve', { version: 3, outcome: 'RESOLVED' })).status).toBe(200)
    expect(resolveClaim).toHaveBeenCalledWith('c-1', { version: 3, outcome: 'RESOLVED' }, WHO)
  })

  it('one Idempotency-Key runs a draft, a change, a file once: a resend replays the answer', async () => {
    vi.mocked(draftClaim).mockResolvedValue({ claim: { id: 'c-1' }, created: true } as never)
    const first = await call('POST', '/api/fba/inbound/shipments/s-1/claim', {}, { 'idempotency-key': 'claim-1' })
    expect(first.status).toBe(201)
    expect(await call('POST', '/api/fba/inbound/shipments/s-1/claim', {}, { 'idempotency-key': 'claim-1' })).toEqual(first)
    expect(draftClaim).toHaveBeenCalledTimes(1)
    vi.mocked(changeClaim).mockResolvedValue({ id: 'c-1', version: 2 } as never)
    await call('PATCH', '/api/fba/inbound/claims/c-1', { version: 1, note: 'x' }, { 'idempotency-key': 'change-1' })
    await call('PATCH', '/api/fba/inbound/claims/c-1', { version: 1, note: 'x' }, { 'idempotency-key': 'change-1' })
    expect(changeClaim).toHaveBeenCalledTimes(1)
    vi.mocked(fileClaim).mockResolvedValue({ claim: { id: 'c-1' }, warnings: [] } as never)
    await call('POST', '/api/fba/inbound/claims/c-1/file', { version: 2, caseId: '17234567890' }, { 'idempotency-key': 'file-1' })
    await call('POST', '/api/fba/inbound/claims/c-1/file', { version: 2, caseId: '17234567890' }, { 'idempotency-key': 'file-1' })
    expect(fileClaim).toHaveBeenCalledTimes(1)
  })

  it('a refusal keeps its status: 400, 403, 404, 409', async () => {
    const cases: Array<[FbaClaimError, number]> = [
      [new FbaClaimError('REFUSED', 'Type the Seller Central case id'), 400],
      [new FbaClaimError('FORBIDDEN', 'A signed-in person files a claim'), 403],
      [new FbaClaimError('NOT_FOUND', 'No claim c-9'), 404],
      [new FbaClaimError('CONFLICT', 'Changed by someone else: the claim is now at version 3'), 409],
      [new FbaClaimError('WRONG_STATE', 'The claim is Filed in Seller Central: its lines are frozen'), 409],
      [new FbaClaimError('NO_GAP', 'Every unit arrived: there is nothing to claim'), 409],
      [new FbaClaimError('NOT_SHIPPED', 'Shipment FBA15X has not left yet'), 409],
    ]
    for (const [error, status] of cases) {
      vi.mocked(fileClaim).mockRejectedValueOnce(error)
      expect(await call('POST', '/api/fba/inbound/claims/c-1/file', { version: 1 })).toEqual({ status, body: { ok: false, code: error.code, error: error.message } })
    }
  })
})
