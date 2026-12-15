/**
 * FBA v3 FW-29 — `/api/fba/box-sizes`: the business's own box sizes (board F51, the Box select). Real SQL (PGlite with the
 * production schema), the real route plugin, the real RBAC gate and the real command receipts.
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
vi.mock('../services/audit-log.service.js', () => ({ auditLogService: { write: vi.fn(async () => undefined) } }))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { registerCommandIdempotency } from '../lib/command-idempotency.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MANAGER = [F.inventoryView, F.inventoryAdjust].join(',')
let app: FastifyInstance

type Json = any
async function call(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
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
  await app.register((await import('./fba-box-sizes.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

const URL_ = '/api/fba/box-sizes'
const M = { name: 'Our box M', lengthCm: 55, widthCm: 40, heightCm: 40, emptyKg: 0.9, maxKg: 23 }

describe('box sizes', () => {
  it('inventory.view reads, inventory.adjust writes', async () => {
    expect(permissionForRoute('GET', URL_)).toBe(F.inventoryView)
    for (const [method, url] of [['POST', URL_], ['PUT', `${URL_}/:id`], ['DELETE', `${URL_}/:id`]] as const) expect(permissionForRoute(method, url)).toBe(F.inventoryAdjust)
    const viewer = { 'x-test-permissions': F.inventoryView }
    expect((await call('GET', URL_, undefined, viewer)).status).toBe(200)
    expect((await call('POST', URL_, M, viewer)).status).toBe(403)
    expect((await call('GET', URL_)).body).toEqual({ sizes: [] })
  })

  it('add, change, delete; a resend of one press replays its answer', async () => {
    const made = await call('POST', URL_, { ...M, name: '  Our box M ' }, { 'idempotency-key': 'box-new-1' })
    expect(made).toMatchObject({ status: 201, body: { ...M, version: 1 } })
    expect(await call('POST', URL_, { ...M, name: '  Our box M ' }, { 'idempotency-key': 'box-new-1' })).toEqual(made)
    const id = made.body.id
    expect((await call('PUT', `${URL_}/${id}`, { ...M, heightCm: 45.5, version: 1 })).body).toMatchObject({ heightCm: 45.5, version: 2 })
    expect(await call('PUT', `${URL_}/${id}`, { ...M, version: 1 })).toMatchObject({ status: 409, body: { code: 'CONFLICT' } })
    expect((await call('GET', URL_)).body.sizes).toEqual([{ ...M, id, heightCm: 45.5, version: 2 }])
    const gone = await call('DELETE', `${URL_}/${id}`, undefined, { 'idempotency-key': 'box-del-1' })
    expect(gone).toEqual({ status: 200, body: { ok: true, id } })
    expect(await call('DELETE', `${URL_}/${id}`, undefined, { 'idempotency-key': 'box-del-1' })).toEqual(gone)
    expect((await call('DELETE', `${URL_}/${id}`)).status).toBe(404)
    expect((await call('PUT', `${URL_}/${id}`, { ...M, version: 2 })).status).toBe(404)
  })

  it('refuses a name twice (any case), no name, over 63.5 cm or 23 kg, empty heavier than full, no version', async () => {
    const id = (await call('POST', URL_, M)).body.id
    const small = (await call('POST', URL_, { ...M, name: 'Our box S', lengthCm: 35 })).body
    expect(await call('POST', URL_, { ...M, name: 'our BOX m' })).toMatchObject({ status: 409, body: { code: 'NAME_TAKEN', error: 'There is a box named Our box M already' } })
    expect(await call('PUT', `${URL_}/${small.id}`, { ...M, version: 1 })).toMatchObject({ status: 409, body: { code: 'NAME_TAKEN' } })
    for (const bad of [{ name: ' ' }, { lengthCm: 63.6 }, { lengthCm: 0 }, { widthCm: 'wide' }, { maxKg: 23.5 }, { emptyKg: 5, maxKg: 4 }]) {
      expect(await call('POST', URL_, { ...M, name: 'Other', ...bad })).toMatchObject({ status: 400, body: { code: 'REFUSED' } })
    }
    expect((await call('PUT', `${URL_}/${id}`, M)).status).toBe(400)
    expect((await call('GET', URL_)).body.sizes.map((x: { name: string }) => x.name)).toEqual(['Our box M', 'Our box S'])
  })
})
