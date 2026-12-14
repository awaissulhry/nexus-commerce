/**
 * FBA v3 FB-10 — the routes under /api/fba/inbound/settings/markets*.
 *
 *   permission  both routes map to `inbound.manage` (permissionForRoute) and the real RBAC gate refuses `inventory.view`.
 *   owner       `isOwner` comes from the session's roles (OWNER), never from the body; who = the session user.
 *   double      the PUT is in METHOD_COMMAND_SCOPES: one Idempotency-Key saves once, a resend replays the answer.
 *   errors      a thrown FbaAutoError answers its status with { ok: false, code, error }.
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
vi.mock('../services/fba-automation/market-settings.service.js', () => ({ listMarketSettings: vi.fn(), saveMarketSetting: vi.fn() }))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { METHOD_COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import { FbaAutoError } from '../services/fba-automation/common.js'
import { listMarketSettings, saveMarketSetting } from '../services/fba-automation/market-settings.service.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MANAGER = [F.inboundManage].join(',')
const VIEWER = [F.inventoryView].join(',')
let app: FastifyInstance

type Json = any
async function call(method: 'GET' | 'PUT', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, payload: payload as never, headers: { 'x-test-permissions': MANAGER, ...headers } })
  return { status: response.statusCode, body: response.body ? response.json() : null }
}

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    const roles = request.headers['x-test-roles']
    request.__sessionLoaded = true
    request.authUser = { id: 'u-fba', email: 'fba@example.test', roleKeys: typeof roles === 'string' ? roles.split(',') : [] } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business, done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  await app.register((await import('./fba-market-settings.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

describe('fba market settings routes', () => {
  it('both routes are inbound.manage, and an inventory viewer is refused', async () => {
    expect(permissionForRoute('GET', '/api/fba/inbound/settings/markets')).toBe(F.inboundManage)
    expect(permissionForRoute('PUT', '/api/fba/inbound/settings/markets/:marketplace')).toBe(F.inboundManage)
    expect((await call('GET', '/api/fba/inbound/settings/markets', undefined, { 'x-test-permissions': VIEWER })).status).toBe(403)
    expect((await call('PUT', '/api/fba/inbound/settings/markets/IT', { boxContentMode: 'API' }, { 'x-test-permissions': VIEWER })).status).toBe(403)
    expect(saveMarketSetting).not.toHaveBeenCalled()
    expect(METHOD_COMMAND_SCOPE_ROUTES).toContain('PUT /api/fba/inbound/settings/markets/:marketplace')
  })

  it('GET answers the service', async () => {
    vi.mocked(listMarketSettings).mockResolvedValueOnce({ markets: [], storageTypes: [], boxContentModes: [], capacityStaleDays: 35 } as never)
    expect(await call('GET', '/api/fba/inbound/settings/markets')).toEqual({ status: 200, body: { markets: [], storageTypes: [], boxContentModes: [], capacityStaleDays: 35 } })
  })

  it('PUT: the Owner is read from the session roles, never the body; one Idempotency-Key saves once', async () => {
    vi.mocked(saveMarketSetting).mockResolvedValue({ marketplace: 'IT', termsAccepted: true } as never)
    const body = { termsAccepted: true, isOwner: true }
    const staff = await call('PUT', '/api/fba/inbound/settings/markets/IT', body, { 'idempotency-key': 'tick-staff' })
    expect(staff.status).toBe(200)
    expect(saveMarketSetting).toHaveBeenLastCalledWith('IT', body, { actor: 'fba@example.test', userId: 'u-fba', isOwner: false })

    const first = await call('PUT', '/api/fba/inbound/settings/markets/IT', { termsAccepted: true }, { 'idempotency-key': 'tick-owner', 'x-test-roles': 'OWNER' })
    expect(first).toEqual({ status: 200, body: { marketplace: 'IT', termsAccepted: true } })
    expect(saveMarketSetting).toHaveBeenLastCalledWith('IT', { termsAccepted: true }, { actor: 'fba@example.test', userId: 'u-fba', isOwner: true })
    expect(await call('PUT', '/api/fba/inbound/settings/markets/IT', { termsAccepted: true }, { 'idempotency-key': 'tick-owner', 'x-test-roles': 'OWNER' })).toEqual(first)
    expect(saveMarketSetting).toHaveBeenCalledTimes(2)
  })

  it('a refusal keeps its status: REFUSED 400, FORBIDDEN 403', async () => {
    vi.mocked(saveMarketSetting).mockRejectedValueOnce(new FbaAutoError('FORBIDDEN', 'Only the Owner confirms pallets for a market'))
    expect(await call('PUT', '/api/fba/inbound/settings/markets/ES', { palletPcpConfirmed: true })).toEqual({
      status: 403, body: { ok: false, code: 'FORBIDDEN', error: 'Only the Owner confirms pallets for a market' },
    })
    vi.mocked(saveMarketSetting).mockRejectedValueOnce(new FbaAutoError('REFUSED', 'capacity month: YYYY-MM'))
    expect((await call('PUT', '/api/fba/inbound/settings/markets/ES', { capacity: [{ month: 'x' }] })).status).toBe(400)
  })
})
