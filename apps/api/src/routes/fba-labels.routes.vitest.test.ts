/**
 * FBA v3 FB-16 — the routes under /api/fba/inbound/plans/:planId/labels (read, build, pdf).
 *
 *   permission  every route maps to `inbound.manage`; an inventory viewer is refused (403) and the service never runs.
 *   shapes      read / build 200; pdf → 302 to the kept file; a thrown FbaLabelsError answers its status (400 / 404 /
 *               409 / 502 / 503) with { ok: false, code, error, ...details }.
 *   double      POST build is keyed: one Idempotency-Key runs once, a resend replays the answer (never a second ask of
 *               Amazon for item labels); the same key with other `kinds` → 422, never the other print's answer.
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
vi.mock('../services/fba-inbound/labels.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/fba-inbound/labels.service.js')>()
  return { FbaLabelsError: real.FbaLabelsError, readLabels: vi.fn(), buildLabels: vi.fn(), labelsPdfLink: vi.fn() }
})

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import { FbaLabelsError, buildLabels, labelsPdfLink, readLabels } from '../services/fba-inbound/labels.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MANAGER = [F.inboundManage].join(',')
const VIEWER = [F.inventoryView].join(',')
const WHO = { actor: 'marco@example.test', userId: 'u-marco' }
let app: FastifyInstance

type Json = any
async function call(method: 'GET' | 'POST', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json; location?: string }> {
  const response = await app.inject({ method, url, payload: payload as never, headers: { 'x-test-permissions': MANAGER, ...headers } })
  const location = typeof response.headers.location === 'string' ? response.headers.location : undefined
  return { status: response.statusCode, body: response.body ? response.json() : null, ...(location ? { location } : {}) }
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
  await app.register((await import('./fba-labels.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

const BASE = '/api/fba/inbound/plans/p-1'

describe('fba labels routes', () => {
  it('every route is inbound.manage; an inventory viewer is refused and the service never runs; the build is keyed', async () => {
    for (const [method, url] of [['GET', '/labels'], ['POST', '/labels'], ['GET', '/labels/pdf']] as const) {
      expect(permissionForRoute(method, `/api/fba/inbound/plans/:planId${url}`)).toBe(F.inboundManage)
    }
    const viewer = { 'x-test-permissions': VIEWER }
    expect((await call('GET', `${BASE}/labels`, undefined, viewer)).status).toBe(403)
    expect((await call('POST', `${BASE}/labels`, {}, viewer)).status).toBe(403)
    expect((await call('GET', `${BASE}/labels/pdf`, undefined, viewer)).status).toBe(403)
    for (const fn of [readLabels, buildLabels, labelsPdfLink]) expect(fn).not.toHaveBeenCalled()
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fba/inbound/plans/:planId/labels')
    expect(METHOD_COMMAND_SCOPE_ROUTES.some((r) => r.includes('/labels'))).toBe(false)
  })

  it('read answers the service; build gets the body and the session user; pdf redirects to the kept file', async () => {
    vi.mocked(readLabels).mockResolvedValueOnce({ planId: 'p-1', rows: [] } as never)
    expect(await call('GET', `${BASE}/labels`)).toEqual({ status: 200, body: { planId: 'p-1', rows: [] } })
    expect(readLabels).toHaveBeenCalledWith('p-1')
    vi.mocked(buildLabels).mockResolvedValueOnce({ planId: 'p-1', built: { totalPages: 9 } } as never)
    expect(await call('POST', `${BASE}/labels`, { boxIds: ['FBA15AU000001'], by: 'someone-else' })).toEqual({ status: 200, body: { planId: 'p-1', built: { totalPages: 9 } } })
    expect(buildLabels).toHaveBeenCalledWith('p-1', { boxIds: ['FBA15AU000001'], by: 'someone-else' }, WHO)
    vi.mocked(labelsPdfLink).mockResolvedValueOnce({ proofId: 'pf-1', url: 'https://files.example.test/l.pdf' })
    const pdf = await app.inject({ method: 'GET', url: `${BASE}/labels/pdf`, headers: { 'x-test-permissions': MANAGER } })
    expect(pdf.statusCode).toBe(302)
    expect(pdf.headers.location).toBe('https://files.example.test/l.pdf')
  })

  it('one Idempotency-Key runs a build once: a resend replays the answer', async () => {
    vi.mocked(buildLabels).mockResolvedValue({ planId: 'p-1', built: { totalPages: 3, duplicate: false } } as never)
    const first = await call('POST', `${BASE}/labels`, {}, { 'idempotency-key': 'labels-1' })
    expect(first.status).toBe(200)
    expect(await call('POST', `${BASE}/labels`, {}, { 'idempotency-key': 'labels-1' })).toEqual(first)
    expect(buildLabels).toHaveBeenCalledTimes(1)
  })

  it('kinds reach the service; the same key with other kinds (or none) → 422, the first answer is never replayed for it', async () => {
    vi.mocked(buildLabels).mockResolvedValue({ planId: 'p-1', built: { totalPages: 5 } } as never)
    const key = { 'idempotency-key': 'labels-kinds-1' }
    const first = await call('POST', `${BASE}/labels`, { kinds: ['BOX'] }, key)
    expect(first.status).toBe(200)
    expect(buildLabels).toHaveBeenCalledWith('p-1', { kinds: ['BOX'] }, WHO)
    expect((await call('POST', `${BASE}/labels`, { kinds: ['ITEM'] }, key)).status).toBe(422)
    expect((await call('POST', `${BASE}/labels`, {}, key)).status).toBe(422)
    expect(await call('POST', `${BASE}/labels`, { kinds: ['BOX'] }, key)).toEqual(first)
    expect(buildLabels).toHaveBeenCalledTimes(1)
  })

  it('a refusal keeps its status and details: 400, 404, 409, 502, 503', async () => {
    const cases: Array<[FbaLabelsError, number]> = [
      [new FbaLabelsError('REFUSED', 'Not a box of this plan: FBA15NOPEU000001'), 400],
      [new FbaLabelsError('NOT_FOUND', 'No FBA plan p-9'), 404],
      [new FbaLabelsError('WRONG_STATE', 'The plan is CANCELLED: nothing prints'), 409],
      [new FbaLabelsError('NOTHING_TO_PRINT', 'Nothing to print yet.'), 409],
      [new FbaLabelsError('AMAZON_REFUSED', 'Amazon gave no item labels: bad SKU', { status: 400, errors: [] }), 502],
      [new FbaLabelsError('STORAGE_OFF', 'The file store is not set up'), 503],
    ]
    for (const [error, status] of cases) {
      vi.mocked(buildLabels).mockRejectedValueOnce(error)
      expect(await call('POST', `${BASE}/labels`, {})).toEqual({ status, body: { ok: false, code: error.code, error: error.message, ...error.details } })
    }
    vi.mocked(labelsPdfLink).mockRejectedValueOnce(new FbaLabelsError('NOT_BUILT', 'No labels kept for this plan yet: print them first'))
    expect(await call('GET', `${BASE}/labels/pdf`)).toEqual({ status: 404, body: { ok: false, code: 'NOT_BUILT', error: 'No labels kept for this plan yet: print them first' } })
  })
})
