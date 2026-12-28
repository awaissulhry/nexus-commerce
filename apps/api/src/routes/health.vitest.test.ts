import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), syncHealthLog: { count: vi.fn() }, outboundSyncQueue: { count: vi.fn() }, workspace: { findMany: vi.fn() } }))
const integrity = vi.hoisted(() => vi.fn())
const uploadMarker = vi.hoisted(() => vi.fn())
vi.mock('node:fs', async importOriginal => ({ ...await importOriginal<typeof import('node:fs')>(), readFileSync: uploadMarker }))
vi.mock('../db.js', () => ({ default: db }))
vi.mock('../lib/queue.js', () => ({ getRedisRuntimeStatus: vi.fn(() => ({ status: 'ready', configured: true })) }))
vi.mock('../services/advertising/ads-sync-integrity.service.js', () => ({ runSyncIntegrityCheck: integrity }))
import healthRoutes from './health.js'
import { PUBLIC, permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { WorkspaceError, withWorkspace, workspaceContext } from '../lib/workspace-context.js'

describe('deployment readiness', () => {
  const apps: ReturnType<typeof Fastify>[] = []
  beforeEach(() => {
    vi.clearAllMocks()
    uploadMarker.mockImplementation(() => { throw new Error('No upload marker') })
    db.$queryRaw.mockResolvedValue([{ '?column?': 1 }])
  })
  afterEach(async () => { await Promise.all(apps.splice(0).map(app => app.close())); vi.unstubAllEnvs() })

  async function request() {
    const app = Fastify(); apps.push(app)
    await app.register(healthRoutes, { prefix: '/api' })
    return app.inject({ method: 'GET', url: '/api/health/ready' })
  }

  it('reports the serving build once the database responds, without scanning diagnostics', async () => {
    vi.stubEnv('RAILWAY_GIT_COMMIT_SHA', '1234567890abcdef')
    const response = await request()
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.json()).toEqual({ status: 'healthy', build: '12345678', services: { database: 'connected', api: 'operational' } })
    expect(db.$queryRaw).toHaveBeenCalledOnce()
    expect(db.syncHealthLog.count).not.toHaveBeenCalled()
  })

  it('refuses cutover when the database is unavailable and keeps connection details private', async () => {
    db.$queryRaw.mockRejectedValue(new Error('connection failed: postgresql://private-credential@database'))
    const response = await request()
    expect(response.statusCode).toBe(503)
    expect(response.json()).toEqual({ status: 'unhealthy', error: 'Database is unavailable' })
    expect(response.body).not.toContain('private-credential')
  })

  it('identifies the uploaded source even when no GitHub-trigger SHA exists', async () => {
    vi.stubEnv('RAILWAY_GIT_COMMIT_SHA', '')
    uploadMarker.mockReturnValue('abcdef0123456789abcdef0123456789abcdef01\n')
    expect((await request()).json().build).toBe('abcdef01')
    expect(uploadMarker.mock.calls[0][0].pathname).toMatch(/\/apps\/api\/\.release-sha$/)
  })

  it('does not report a malformed upload marker as a release', async () => {
    vi.stubEnv('RAILWAY_GIT_COMMIT_SHA', '1234567890abcdef')
    uploadMarker.mockReturnValue('invalid')
    expect((await request()).json().build).toBe('12345678')
  })
})

/**
 * GET /api/health is open without a sign-in: the whole internet can ask it.
 *
 * 🔴 WHAT THIS GUARDS (27 December 2026). It told how many things went wrong in all businesses, what is wrong with their ads in words, and
 * a fingerprint of the Amazon token. It says whether Nexus works, which build answers and how this server sends. The alarms stand in
 * GET /api/admin/health, for a person with the right `admin.view`, and count only the business this person stands in.
 */
describe('health', () => {
  const apps: ReturnType<typeof Fastify>[] = []
  afterEach(async () => { await Promise.all(apps.splice(0).map(app => app.close())); vi.unstubAllEnvs() })
  const inBusiness = (values: Record<string, number>) => async () => {
    const scope = workspaceContext()
    if (!scope) throw new WorkspaceError('workspace_required', 'Select a business profile.', 400)
    return values[scope.workspaceId] ?? 0
  }
  /** `business`: where the signed-in person stands; without it, somebody from the street. */
  async function ask(url: string, business?: string) {
    const app = Fastify(); apps.push(app)
    if (business) app.addHook('preHandler', (_request, _reply, done) => { withWorkspace({ workspaceId: business, actorUserId: null, membershipId: null, roleKeys: [] }, done) })
    await app.register(healthRoutes, { prefix: '/api' })
    return app.inject({ method: 'GET', url })
  }
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
    vi.stubEnv('AMAZON_REFRESH_TOKEN', 'test-token')
    vi.stubEnv('RAILWAY_GIT_COMMIT_SHA', '1234567890abcdef')
    vi.stubEnv('ENABLE_QUEUE_WORKERS', '1')
    uploadMarker.mockImplementation(() => { throw new Error('No upload marker') })
    db.$queryRaw.mockResolvedValue([{ '?column?': 1 }])
    db.workspace.findMany.mockResolvedValue([{ id: 'profile-a' }, { id: 'profile-b' }])
    db.syncHealthLog.count.mockImplementation(inBusiness({ 'profile-a': 1, 'profile-b': 2 }))
    db.outboundSyncQueue.count.mockImplementation(inBusiness({ 'profile-a': 3, 'profile-b': 4 }))
    integrity.mockImplementation(async () => (workspaceContext()?.workspaceId === 'profile-b'
      ? { severity: 'WARN', findings: [{ code: 'STALE', severity: 'WARN', message: 'stale', action: 'check' }], snapshot: {} }
      : { severity: 'OK', findings: [], snapshot: {} }))
  })

  it('🔴 the open answer: works, which build, how it sends. No alarm, no word about ads, nothing of the token, and no question to the tables', async () => {
    expect(permissionForRoute('GET', '/api/health')).toBe(PUBLIC)
    const answer = await ask('/api/health')
    expect(answer.statusCode).toBe(200)
    expect(answer.json()).toEqual({
      status: 'healthy', build: '12345678', marker: expect.any(String), amazonPublish: 'gated', queueWorkers: 'enabled', dispatchPath: 'immediate-bullmq', timestamp: expect.any(String),
      services: { database: 'connected', redis: 'connected', api: 'operational' },
    })
    expect(db.syncHealthLog.count).not.toHaveBeenCalled()
    expect(integrity).not.toHaveBeenCalled()
  })

  it('🔴 a database that does not answer: 503, without its address', async () => {
    db.$queryRaw.mockRejectedValue(new Error('connection failed: postgresql://private-credential@database'))
    const answer = await ask('/api/health')
    expect([answer.statusCode, answer.json()]).toEqual([503, { status: 'unhealthy', timestamp: expect.any(String), error: 'Database is unavailable' }])
  })

  it('the alarms, for a person with the right: of the business they stand in, never of another one', async () => {
    expect(permissionForRoute('GET', '/api/admin/health')).toBe('admin.view')
    expect((await ask('/api/admin/health', 'profile-b')).json()).toEqual({
      amazonTokenFp: expect.stringMatching(/^[0-9a-f]{8}$/), alerts: { authFailures: 2, publishFailureRate: 2, qtyMismatches: 2, deadLetters24h: 4, adsDeadLetters24h: 4 },
      adsIntegrity: { severity: 'WARN', findings: [{ code: 'STALE', severity: 'WARN', message: 'stale', action: 'check' }] },
    })
    expect((await ask('/api/admin/health', 'profile-a')).json()).toMatchObject({ alerts: { authFailures: 1, deadLetters24h: 3 }, adsIntegrity: { severity: 'OK', findings: [] } })
  })

  it('says so when the alarms cannot be read, instead of dropping them', async () => {
    db.syncHealthLog.count.mockRejectedValue(new Error('database busy'))
    integrity.mockRejectedValue(new Error('database busy'))
    const body = (await ask('/api/admin/health', 'profile-a')).json()
    expect(body).toMatchObject({ alertsError: 'Alarm counts could not be read', adsIntegrityError: 'Ads sync integrity could not be checked' })
    expect(body).not.toHaveProperty('alerts')
  })
})
