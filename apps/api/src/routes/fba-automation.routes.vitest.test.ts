/**
 * FBA automation (visual pass B5c) — the routes under /api/fba/inbound/automation/* and /api/fba/inbound/settings.
 *
 *   routes      each route parses, calls its service with the signed-in person, answers the service's shape; a thrown
 *               FbaAutoError answers its status with { ok: false, code, error }.
 *   double      Approve, Skip, Undo, Run now and a new rule are in COMMAND_SCOPES; the level and settings PUTs in
 *               METHOD_COMMAND_SCOPES: one Idempotency-Key runs once.
 *   permission  every route maps to `inbound.manage` (permissionForRoute) and the real RBAC gate refuses `inventory.view`.
 *
 * Real SQL (PGlite: the command receipts), the real route plugin and hooks; the services are spies.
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
vi.mock('../services/fba-automation/proposals.service.js', () => ({
  approveProposal: vi.fn(), editProposal: vi.fn(), listProposals: vi.fn(), readProposal: vi.fn(), skipProposal: vi.fn(), undoProposal: vi.fn(),
}))
vi.mock('../services/fba-automation/rules.service.js', () => ({
  automationHome: vi.fn(), createRule: vi.fn(), deleteRule: vi.fn(), listRules: vi.fn(), listRuns: vi.fn(), readRun: vi.fn(), skuHistory: vi.fn(), updateRule: vi.fn(),
}))
vi.mock('../services/fba-automation/run.service.js', () => ({ runNow: vi.fn(), testRule: vi.fn() }))
vi.mock('../services/fba-automation/snooze.service.js', () => ({ listSnoozes: vi.fn(), wakeSnooze: vi.fn() }))
vi.mock('../services/fba-automation/settings.service.js', () => ({ readFbaSettings: vi.fn(), saveFbaSettings: vi.fn() }))
vi.mock('../services/automation/engine-switch.service.js', () => ({ changeEngineSwitch: vi.fn() }))
vi.mock('../services/fba-automation/auto-limits.service.js', () => ({ listDecisions: vi.fn(), readLimits: vi.fn(), replayLimits: vi.fn(), saveLimits: vi.fn() }))
vi.mock('../services/fba-automation/today.service.js', () => ({ fbaToday: vi.fn() }))
vi.mock('../services/fba-automation/exceptions.service.js', () => ({ decideException: vi.fn(), listExceptions: vi.fn(), readException: vi.fn() }))
vi.mock('../services/fba-automation/auto-chain.service.js', () => ({ bookPlan: vi.fn(), readBookPick: vi.fn() }))
vi.mock('../services/fba-automation/emergency-stop.service.js', () => ({ emergencyStop: vi.fn(), readStop: vi.fn(), startAgain: vi.fn() }))
vi.mock('../services/fba-inbound/booking.service.js', () => ({ readBooking: vi.fn(), voidPlan: vi.fn() }))
vi.mock('../services/fba-inbound/pallets.service.js', () => ({ askPalletQuotes: vi.fn(), bookPallet: vi.fn(), readPallets: vi.fn() }))

import { permissionForRoute } from '../lib/auth/permissions-manifest.js'
import { rbacHook } from '../lib/auth/rbac-hook.js'
import { COMMAND_SCOPE_ROUTES, METHOD_COMMAND_SCOPE_ROUTES, registerCommandIdempotency } from '../lib/command-idempotency.js'
import { FbaAutoError } from '../services/fba-automation/common.js'
import { approveProposal, editProposal, listProposals, readProposal, skipProposal, undoProposal } from '../services/fba-automation/proposals.service.js'
import { automationHome, createRule, deleteRule, listRules, listRuns, readRun, skuHistory, updateRule } from '../services/fba-automation/rules.service.js'
import { runNow, testRule } from '../services/fba-automation/run.service.js'
import { listSnoozes, wakeSnooze } from '../services/fba-automation/snooze.service.js'
import { readFbaSettings, saveFbaSettings } from '../services/fba-automation/settings.service.js'
import { changeEngineSwitch } from '../services/automation/engine-switch.service.js'
import { listDecisions, readLimits, replayLimits, saveLimits } from '../services/fba-automation/auto-limits.service.js'
import { fbaToday } from '../services/fba-automation/today.service.js'
import { decideException, listExceptions, readException } from '../services/fba-automation/exceptions.service.js'
import { bookPlan, readBookPick } from '../services/fba-automation/auto-chain.service.js'
import { emergencyStop, readStop, startAgain } from '../services/fba-automation/emergency-stop.service.js'
import { readBooking, voidPlan } from '../services/fba-inbound/booking.service.js'
import { askPalletQuotes, bookPallet, readPallets } from '../services/fba-inbound/pallets.service.js'
import { FbaSendError } from '../services/fba-inbound/contract.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const MANAGER = [F.inboundManage].join(',')
const VIEWER = [F.inventoryView].join(',')
const WHO = { actor: 'fba@example.test', userId: 'u-fba', isOwner: false }
let app: FastifyInstance

type Json = any
async function call(method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const response = await app.inject({ method, url, payload: payload as never, headers: { 'x-test-permissions': MANAGER, ...headers } })
  return { status: response.statusCode, body: response.body ? response.json() : null }
}

const ROUTES: Array<[string, string]> = [
  ['GET', '/api/fba/inbound/automation'],
  ['GET', '/api/fba/inbound/automation/rules'], ['POST', '/api/fba/inbound/automation/rules'],
  ['PATCH', '/api/fba/inbound/automation/rules/:id'], ['DELETE', '/api/fba/inbound/automation/rules/:id'],
  ['POST', '/api/fba/inbound/automation/rules/:id/test'], ['POST', '/api/fba/inbound/automation/rules/:id/run'],
  ['GET', '/api/fba/inbound/automation/runs'], ['GET', '/api/fba/inbound/automation/runs/:id'],
  ['GET', '/api/fba/inbound/automation/skus/:productId/history'],
  ['GET', '/api/fba/inbound/automation/proposals'], ['GET', '/api/fba/inbound/automation/proposals/:id'],
  ['PATCH', '/api/fba/inbound/automation/proposals/:id'], ['POST', '/api/fba/inbound/automation/proposals/:id/skip'],
  ['POST', '/api/fba/inbound/automation/proposals/:id/approve'], ['POST', '/api/fba/inbound/automation/proposals/:id/undo'],
  ['GET', '/api/fba/inbound/automation/snoozes'], ['POST', '/api/fba/inbound/automation/snoozes/:id/wake'],
  ['PUT', '/api/fba/inbound/automation/level'], ['GET', '/api/fba/inbound/settings'], ['PUT', '/api/fba/inbound/settings'],
  ['GET', '/api/fba/inbound/automation/limits'], ['PUT', '/api/fba/inbound/automation/limits'], ['GET', '/api/fba/inbound/automation/decisions'],
  ['POST', '/api/fba/inbound/automation/limits/replay'], ['GET', '/api/fba/inbound/automation/today'],
  ['GET', '/api/fba/inbound/automation/exceptions'], ['GET', '/api/fba/inbound/automation/exceptions/:id'],
  ['POST', '/api/fba/inbound/automation/exceptions/:id/decide'],
  ['GET', '/api/fba/inbound/automation/stop'], ['POST', '/api/fba/inbound/automation/stop'], ['POST', '/api/fba/inbound/automation/start'],
  ['GET', '/api/fba/inbound/plans/:id/book'], ['POST', '/api/fba/inbound/plans/:id/book'],
  ['GET', '/api/fba/inbound/plans/:id/void'], ['POST', '/api/fba/inbound/plans/:id/void'],
  ['GET', '/api/fba/inbound/plans/:id/pallets'], ['POST', '/api/fba/inbound/plans/:id/pallets'], ['POST', '/api/fba/inbound/plans/:id/pallets/book'],
]

beforeAll(async () => {
  database = await formulaDatabase()
  app = Fastify()
  app.addHook('onRequest', (request, _reply, done) => {
    const named = request.headers['x-test-permissions']
    request.__sessionLoaded = true
    request.authUser = { id: 'u-fba', email: 'fba@example.test', roleKeys: [] } as never
    request.__rbacResolved = { isOwner: false, permissions: new Set(typeof named === 'string' ? named.split(',') : []) } as never
    withWorkspace(business, done)
  })
  app.addHook('preHandler', rbacHook)
  registerCommandIdempotency(app)
  await app.register((await import('./fba-automation.routes.js')).default, { prefix: '/api' })
  await app.ready()
}, 180_000)

beforeEach(() => { vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); vi.clearAllMocks() })
afterAll(async () => {
  vi.unstubAllEnvs()
  await app?.close()
  await database?.close()
})

describe('permission and keys', () => {
  it('every route is inbound.manage, and an inventory viewer is refused', async () => {
    for (const [method, url] of ROUTES) expect([method, url, permissionForRoute(method, url)]).toEqual([method, url, F.inboundManage])
    expect((await call('GET', '/api/fba/inbound/automation/proposals', undefined, { 'x-test-permissions': VIEWER })).status).toBe(403)
    expect((await call('POST', '/api/fba/inbound/automation/proposals/p1/approve', undefined, { 'x-test-permissions': VIEWER })).status).toBe(403)
    expect(approveProposal).not.toHaveBeenCalled()
  })

  it('the presses that must not run twice carry an Idempotency-Key', () => {
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining([
      '/api/fba/inbound/automation/rules', '/api/fba/inbound/automation/rules/:id/run', '/api/fba/inbound/automation/proposals/:id/approve',
      '/api/fba/inbound/automation/proposals/:id/skip', '/api/fba/inbound/automation/proposals/:id/undo',
      '/api/fba/inbound/automation/snoozes/:id/wake',
    ]))
    expect(METHOD_COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['PUT /api/fba/inbound/automation/level', 'PUT /api/fba/inbound/settings', 'PUT /api/fba/inbound/automation/limits']))
  })
})

describe('proposals', () => {
  it('list and read pass the query; a missing one is 404', async () => {
    vi.mocked(listProposals).mockResolvedValueOnce({ proposals: [], counts: {}, next: null } as never)
    expect((await call('GET', '/api/fba/inbound/automation/proposals?status=APPROVED&limit=10&cursor=c1')).status).toBe(200)
    expect(listProposals).toHaveBeenCalledWith({ status: 'APPROVED', ruleId: null, cursor: 'c1', limit: 10 })
    vi.mocked(readProposal).mockRejectedValueOnce(new FbaAutoError('NOT_FOUND', 'Proposal not found'))
    expect(await call('GET', '/api/fba/inbound/automation/proposals/nope')).toEqual({ status: 404, body: { ok: false, code: 'NOT_FOUND', error: 'Proposal not found' } })
  })

  it('approve runs once per Idempotency-Key as the signed-in person; WRONG_STATE / ALREADY_IN_DRAFT / KILL_SWITCH are 409', async () => {
    vi.mocked(approveProposal).mockResolvedValue({ planId: 'draft-1' } as never)
    const first = await call('POST', '/api/fba/inbound/automation/proposals/p1/approve', {}, { 'idempotency-key': 'approve-once' })
    expect(first).toEqual({ status: 200, body: { planId: 'draft-1' } })
    expect(await call('POST', '/api/fba/inbound/automation/proposals/p1/approve', {}, { 'idempotency-key': 'approve-once' })).toEqual(first)
    expect(approveProposal).toHaveBeenCalledTimes(1)
    expect(approveProposal).toHaveBeenCalledWith('p1', WHO, {})
    for (const code of ['WRONG_STATE', 'ALREADY_IN_DRAFT', 'KILL_SWITCH'] as const) {
      vi.mocked(approveProposal).mockRejectedValueOnce(new FbaAutoError(code, code))
      expect((await call('POST', '/api/fba/inbound/automation/proposals/p2/approve', {}, { 'idempotency-key': `a-${code}` })).status).toBe(409)
    }
  })

  it('edit, skip (a refusal is 400) and undo reach their services with the body', async () => {
    vi.mocked(editProposal).mockResolvedValueOnce({ id: 'p1' } as never)
    const edit = { lines: [{ productId: 'a', units: 24, reason: 'promo ends' }] }
    expect((await call('PATCH', '/api/fba/inbound/automation/proposals/p1', edit)).status).toBe(200)
    expect(editProposal).toHaveBeenCalledWith('p1', edit, WHO)
    vi.mocked(skipProposal).mockRejectedValueOnce(new FbaAutoError('REFUSED', 'Say why'))
    expect((await call('POST', '/api/fba/inbound/automation/proposals/p1/skip', {}, { 'idempotency-key': 'skip-1' })).status).toBe(400)
    vi.mocked(undoProposal).mockResolvedValueOnce({ id: 'p1', status: 'PENDING' } as never)
    expect((await call('POST', '/api/fba/inbound/automation/proposals/p1/undo', {}, { 'idempotency-key': 'undo-1' })).body).toEqual({ id: 'p1', status: 'PENDING' })
  })
})

describe('a new draft and snoozes', () => {
  it('"Make a new draft instead" and "Skip and snooze" reach the services with their words', async () => {
    vi.mocked(approveProposal).mockResolvedValueOnce({ planId: 'draft-2' } as never)
    expect((await call('POST', '/api/fba/inbound/automation/proposals/p9/approve', { newDraft: true }, { 'idempotency-key': 'new-1' })).body).toEqual({ planId: 'draft-2' })
    expect(approveProposal).toHaveBeenCalledWith('p9', WHO, { newDraft: true })
    vi.mocked(skipProposal).mockResolvedValueOnce({ id: 'p9' } as never)
    const skip = { reason: 'Enough at Amazon', snooze: true }
    expect((await call('POST', '/api/fba/inbound/automation/proposals/p9/skip', skip, { 'idempotency-key': 'snooze-1' })).status).toBe(200)
    expect(skipProposal).toHaveBeenCalledWith('p9', skip, WHO)
  })

  it('the list, and "Wake up now" once per key; an old page is 409, a viewer is refused', async () => {
    vi.mocked(listSnoozes).mockResolvedValueOnce({ snoozes: [], soldOut: 0, timeZone: 'Europe/Rome', days: 7 })
    expect((await call('GET', '/api/fba/inbound/automation/snoozes')).body).toEqual({ snoozes: [], soldOut: 0, timeZone: 'Europe/Rome', days: 7 })
    const until = '2027-01-04T09:40:00.000Z'
    vi.mocked(wakeSnooze).mockResolvedValueOnce({ id: 's1', awake: true, endedAt: until })
    const press = () => call('POST', '/api/fba/inbound/automation/snoozes/s1/wake', { until }, { 'idempotency-key': 'wake-1' })
    expect(await press()).toEqual(await press())
    expect(wakeSnooze).toHaveBeenCalledTimes(1)
    expect(wakeSnooze).toHaveBeenCalledWith('s1', { until }, WHO)
    vi.mocked(wakeSnooze).mockRejectedValueOnce(new FbaAutoError('CHANGED', 'Somebody snoozed this SKU again'))
    expect((await call('POST', '/api/fba/inbound/automation/snoozes/s1/wake', { until }, { 'idempotency-key': 'wake-2' })).status).toBe(409)
    expect((await call('POST', '/api/fba/inbound/automation/snoozes/s1/wake', { until }, { 'x-test-permissions': VIEWER })).status).toBe(403)
  })
})

describe('rules, runs, level, settings', () => {
  it('rules CRUD, test and Run now; a name taken is 409', async () => {
    vi.mocked(listRules).mockResolvedValueOnce([])
    expect(await call('GET', '/api/fba/inbound/automation/rules')).toEqual({ status: 200, body: { rules: [] } })
    vi.mocked(createRule).mockResolvedValueOnce({ id: 'r1', level: 'OFF' } as never)
    const body = { name: 'GALE', scope: 'BRAND', brands: ['GALE'], market: 'IT', fromLocationIds: ['l1'] }
    expect(await call('POST', '/api/fba/inbound/automation/rules', body, { 'idempotency-key': 'rule-1' })).toEqual({ status: 201, body: { id: 'r1', level: 'OFF' } })
    expect(createRule).toHaveBeenCalledWith(body, WHO)
    vi.mocked(createRule).mockRejectedValueOnce(new FbaAutoError('CONFLICT', 'A rule named "GALE" exists'))
    expect((await call('POST', '/api/fba/inbound/automation/rules', body, { 'idempotency-key': 'rule-2' })).status).toBe(409)
    vi.mocked(updateRule).mockResolvedValueOnce({ id: 'r1', level: 'PROPOSE' } as never)
    expect((await call('PATCH', '/api/fba/inbound/automation/rules/r1', { level: 'PROPOSE' })).body).toEqual({ id: 'r1', level: 'PROPOSE' })
    vi.mocked(deleteRule).mockResolvedValueOnce({ id: 'r1', deleted: true })
    expect((await call('DELETE', '/api/fba/inbound/automation/rules/r1')).body).toEqual({ id: 'r1', deleted: true })
    vi.mocked(testRule).mockResolvedValueOnce({ runId: null } as never)
    expect((await call('POST', '/api/fba/inbound/automation/rules/r1/test')).body).toEqual({ runId: null })
    expect(testRule).toHaveBeenCalledWith('r1')
    vi.mocked(runNow).mockResolvedValueOnce({ runId: 'run-1' } as never)
    expect((await call('POST', '/api/fba/inbound/automation/rules/r1/run', {}, { 'idempotency-key': 'run-1' })).body).toEqual({ runId: 'run-1' })
    expect(runNow).toHaveBeenCalledWith('r1', WHO)
  })

  it('runs, a run, a SKU history and the home read pass their queries', async () => {
    vi.mocked(listRuns).mockResolvedValueOnce({ runs: [], next: null } as never)
    await call('GET', '/api/fba/inbound/automation/runs?ruleId=r1&days=30')
    expect(listRuns).toHaveBeenCalledWith({ ruleId: 'r1', cursor: null, limit: null, days: 30 })
    vi.mocked(readRun).mockResolvedValueOnce({ run: { id: 'run-1' } } as never)
    await call('GET', '/api/fba/inbound/automation/runs/run-1?decision=CAPPED')
    expect(readRun).toHaveBeenCalledWith('run-1', { cursor: null, limit: null, decision: 'CAPPED' })
    vi.mocked(skuHistory).mockResolvedValueOnce({ history: [] } as never)
    await call('GET', '/api/fba/inbound/automation/skus/p1/history?days=60')
    expect(skuHistory).toHaveBeenCalledWith('p1', 60)
    vi.mocked(automationHome).mockResolvedValueOnce({ level: 'OFF' } as never)
    expect((await call('GET', '/api/fba/inbound/automation')).body).toEqual({ level: 'OFF' })
  })

  it('level: the business switch moves through changeEngineSwitch (up needs confirm); its refusal keeps its status', async () => {
    vi.mocked(changeEngineSwitch).mockResolvedValueOnce({ ok: true, key: 'fba-send', name: 'FBA send automation', from: 'OFF', mode: 'OBSERVE', env: { ceiling: 'PROPOSE', reason: null } })
    expect((await call('PUT', '/api/fba/inbound/automation/level', { mode: 'OBSERVE', confirm: true, reason: 'try it' })).status).toBe(200)
    expect(changeEngineSwitch).toHaveBeenCalledWith('fba-send', 'OBSERVE', 'u-fba', { reason: 'try it', confirmUp: true })
    vi.mocked(changeEngineSwitch).mockResolvedValueOnce({ ok: false, status: 409, error: 'The server env lets FBA send automation go no higher than OFF' })
    expect(await call('PUT', '/api/fba/inbound/automation/level', { mode: 'PROPOSE', confirm: true })).toEqual({ status: 409, body: { ok: false, code: 'CONFLICT', error: 'The server env lets FBA send automation go no higher than OFF' } })
    vi.mocked(changeEngineSwitch).mockResolvedValueOnce({ ok: false, status: 400, error: 'needs a confirmation' })
    expect((await call('PUT', '/api/fba/inbound/automation/level', { mode: 'PROPOSE' })).status).toBe(400)
  })

  it('FB-11 level: WATCH moves the switch to OBSERVE and is answered WATCH; AUTO needs the server switch (400) and the Owner (403)', async () => {
    vi.mocked(changeEngineSwitch).mockResolvedValueOnce({ ok: true, key: 'fba-send', name: 'FBA send automation', from: 'OFF', mode: 'OBSERVE', env: { ceiling: 'PROPOSE', reason: null } })
    const watch = await call('PUT', '/api/fba/inbound/automation/level', { mode: 'WATCH', confirm: true })
    expect(watch.body).toMatchObject({ ok: true, from: 'OFF', mode: 'WATCH', env: { ceiling: 'PROPOSE' } })
    expect(changeEngineSwitch).toHaveBeenCalledWith('fba-send', 'OBSERVE', 'u-fba', { reason: null, confirmUp: true })
    vi.mocked(changeEngineSwitch).mockClear()
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '')
    expect(await call('PUT', '/api/fba/inbound/automation/level', { mode: 'AUTO', confirm: true })).toMatchObject({ status: 400, body: { code: 'REFUSED' } })
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '1')
    expect(await call('PUT', '/api/fba/inbound/automation/level', { mode: 'AUTO', confirm: true })).toMatchObject({ status: 403, body: { code: 'FORBIDDEN', error: 'Only the Owner turns on Auto within limits' } })
    expect(changeEngineSwitch).not.toHaveBeenCalled()
  })

  it('FB-11 limits read / save (the signed-in person passed on) and the decisions read', async () => {
    vi.mocked(readLimits).mockResolvedValueOnce({ limits: { sendEurCents: 25_000 } } as never)
    expect((await call('GET', '/api/fba/inbound/automation/limits')).body).toEqual({ limits: { sendEurCents: 25_000 } })
    vi.mocked(saveLimits).mockResolvedValueOnce({ limits: { sendEurCents: 20_000 } } as never)
    expect((await call('PUT', '/api/fba/inbound/automation/limits', { sendEurCents: 20_000 })).status).toBe(200)
    expect(saveLimits).toHaveBeenCalledWith({ sendEurCents: 20_000 }, WHO)
    vi.mocked(saveLimits).mockRejectedValueOnce(new FbaAutoError('FORBIDDEN', 'Only the Owner raises a € limit'))
    expect((await call('PUT', '/api/fba/inbound/automation/limits', { sendEurCents: 90_000 })).status).toBe(403)
    vi.mocked(listDecisions).mockResolvedValueOnce({ decisions: [], next: null })
    await call('GET', '/api/fba/inbound/automation/decisions?runId=run-1&verdict=STOP&limit=20')
    expect(listDecisions).toHaveBeenCalledWith({ runId: 'run-1', proposalId: null, ruleId: null, verdict: 'STOP', cursor: null, limit: 20, days: null })
  })

  it('settings read and save; the kill switch by a non-owner is 403', async () => {
    vi.mocked(readFbaSettings).mockResolvedValueOnce({ fbaAutoRunAt: '06:30' } as never)
    expect((await call('GET', '/api/fba/inbound/settings')).body).toEqual({ fbaAutoRunAt: '06:30' })
    vi.mocked(saveFbaSettings).mockResolvedValueOnce({ fbaAutoRunAt: '07:00' } as never)
    expect((await call('PUT', '/api/fba/inbound/settings', { fbaAutoRunAt: '07:00' })).body).toEqual({ fbaAutoRunAt: '07:00' })
    expect(saveFbaSettings).toHaveBeenCalledWith({ fbaAutoRunAt: '07:00' }, WHO)
    vi.mocked(saveFbaSettings).mockRejectedValueOnce(new FbaAutoError('FORBIDDEN', 'Only the Owner moves the kill switch'))
    expect((await call('PUT', '/api/fba/inbound/settings', { fbaAutoKill: true })).status).toBe(403)
  })
})

describe('FB-12 replay and today', () => {
  it('the replay is a read: no Idempotency-Key, the body reaches the service, every call runs; a refusal is 400 in words', async () => {
    expect(COMMAND_SCOPE_ROUTES).not.toContain('/api/fba/inbound/automation/limits/replay')
    expect(METHOD_COMMAND_SCOPE_ROUTES).not.toContain('POST /api/fba/inbound/automation/limits/replay')
    const answer = { from: '2026-11-15', to: '2026-12-14', nights: [], wouldGo: { sends: 0, cents: 0 }, wouldStop: { sends: 0, byCode: {} }, unknown: 0 }
    vi.mocked(replayLimits).mockResolvedValue(answer as never)
    expect(await call('POST', '/api/fba/inbound/automation/limits/replay', { sendEurCents: 30_000 })).toEqual({ status: 200, body: answer })
    expect(await call('POST', '/api/fba/inbound/automation/limits/replay', { sendEurCents: 30_000 })).toEqual({ status: 200, body: answer })
    expect(replayLimits).toHaveBeenCalledTimes(2)
    expect(replayLimits).toHaveBeenCalledWith({ sendEurCents: 30_000 })
    vi.mocked(replayLimits).mockRejectedValueOnce(new FbaAutoError('REFUSED', 'Unknown limit: feeCents'))
    expect(await call('POST', '/api/fba/inbound/automation/limits/replay', { feeCents: 1 })).toEqual({ status: 400, body: { ok: false, code: 'REFUSED', error: 'Unknown limit: feeCents' } })
    expect((await call('POST', '/api/fba/inbound/automation/limits/replay', {}, { 'x-test-permissions': VIEWER })).status).toBe(403)
  })

  it('today answers the service shape for the signed-in person; an inventory viewer is refused', async () => {
    vi.mocked(fbaToday).mockResolvedValueOnce({ needsYou: { count: 0, cards: [] }, viewer: { mayEditLimits: false, mayDecide: true, mayStop: false } } as never)
    expect(await call('GET', '/api/fba/inbound/automation/today')).toEqual({ status: 200, body: { needsYou: { count: 0, cards: [] }, viewer: { mayEditLimits: false, mayDecide: true, mayStop: false } } })
    expect(fbaToday).toHaveBeenCalledWith(WHO)
    expect((await call('GET', '/api/fba/inbound/automation/today', undefined, { 'x-test-permissions': VIEWER })).status).toBe(403)
    expect(fbaToday).toHaveBeenCalledTimes(1)
  })
})

describe('FB-13 exceptions', () => {
  const CARD = { proposalId: 'p1', version: '2026-12-14T06:00:00.000Z', code: 'EUR_PER_SEND', title: '€ per send', state: 'STOP', override: 'OWNER', fixes: [], exceptions: [] }

  it('the list passes its filters; the window answers its shape; a missing one is 404; a bad filter 400', async () => {
    vi.mocked(listExceptions).mockResolvedValueOnce({ exceptions: [CARD], byCode: { EUR_PER_SEND: 1 }, next: null } as never)
    expect(await call('GET', '/api/fba/inbound/automation/exceptions?code=EUR_PER_SEND&market=IT&ruleId=r1&status=ALL&limit=5&cursor=c1'))
      .toEqual({ status: 200, body: { exceptions: [CARD], byCode: { EUR_PER_SEND: 1 }, next: null } })
    expect(listExceptions).toHaveBeenCalledWith({ code: 'EUR_PER_SEND', market: 'IT', ruleId: 'r1', status: 'ALL', cursor: 'c1', limit: 5 })
    vi.mocked(listExceptions).mockRejectedValueOnce(new FbaAutoError('REFUSED', 'code must be one of …'))
    expect((await call('GET', '/api/fba/inbound/automation/exceptions?code=NOPE')).status).toBe(400)
    const window = { card: CARD, position: { index: 1, of: 2, prevId: null, nextId: 'p2' } }
    vi.mocked(readException).mockResolvedValueOnce(window as never)
    expect(await call('GET', '/api/fba/inbound/automation/exceptions/p1')).toEqual({ status: 200, body: window })
    expect(readException).toHaveBeenCalledWith('p1', expect.objectContaining({ isOwner: expect.any(Boolean) }))
    vi.mocked(readException).mockRejectedValueOnce(new FbaAutoError('NOT_FOUND', 'Proposal not found'))
    expect(await call('GET', '/api/fba/inbound/automation/exceptions/nope')).toEqual({ status: 404, body: { ok: false, code: 'NOT_FOUND', error: 'Proposal not found' } })
    expect((await call('GET', '/api/fba/inbound/automation/exceptions', undefined, { 'x-test-permissions': VIEWER })).status).toBe(403)
  })

  it('decide runs once per Idempotency-Key as the signed-in person; 400 / 403 / 409 (changed, comes with FB-18) keep their status', async () => {
    expect(COMMAND_SCOPE_ROUTES).toContain('/api/fba/inbound/automation/exceptions/:id/decide')
    const body = { code: 'UNITS_PER_SKU', fixId: 'SET_UNITS', version: '2026-12-14T06:00:00.000Z' }
    vi.mocked(decideException).mockResolvedValue({ decision: { fixId: 'SET_UNITS' }, card: CARD } as never)
    const first = await call('POST', '/api/fba/inbound/automation/exceptions/p1/decide', body, { 'idempotency-key': 'decide-once' })
    expect(first).toEqual({ status: 200, body: { decision: { fixId: 'SET_UNITS' }, card: CARD } })
    expect(await call('POST', '/api/fba/inbound/automation/exceptions/p1/decide', body, { 'idempotency-key': 'decide-once' })).toEqual(first)
    expect(decideException).toHaveBeenCalledTimes(1)
    expect(decideException).toHaveBeenCalledWith('p1', body, WHO)
    const cases: Array<[ConstructorParameters<typeof FbaAutoError>[0], number, string]> = [
      ['REFUSED', 400, '"Create the listing" opens a page (LISTING): nothing is decided here'],
      ['FORBIDDEN', 403, 'Only the Owner picks "Raise the limit to €350 a send"'],
      ['CONFLICT', 409, 'Decided by someone else: anna@example.test picked "Send 120 now" at 08:05. Read it again.'],
      ['COMES_LATER', 409, '"Book 1 pallet" comes with FB-18. Nothing was changed.'],
      ['NOT_FOUND', 404, 'Proposal not found'],
    ]
    for (const [code, status, error] of cases) {
      vi.mocked(decideException).mockRejectedValueOnce(new FbaAutoError(code, error))
      expect(await call('POST', '/api/fba/inbound/automation/exceptions/p2/decide', body, { 'idempotency-key': `d-${code}` })).toEqual({ status, body: { ok: false, code, error } })
    }
    expect((await call('POST', '/api/fba/inbound/automation/exceptions/p1/decide', body, { 'x-test-permissions': VIEWER, 'idempotency-key': 'v' })).status).toBe(403)
  })
})

describe('FB-17 — emergency stop, Book now, Void now', () => {
  it('the money presses and the stop carry an Idempotency-Key', () => {
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining([
      '/api/fba/inbound/automation/stop', '/api/fba/inbound/automation/start', '/api/fba/inbound/plans/:id/book', '/api/fba/inbound/plans/:id/void',
    ]))
  })

  it('stop runs once per key as the signed-in person; start answers 403 for anyone but the Owner', async () => {
    vi.mocked(readStop).mockResolvedValueOnce({ stopped: false } as never)
    expect(await call('GET', '/api/fba/inbound/automation/stop')).toEqual({ status: 200, body: { stopped: false } })
    vi.mocked(emergencyStop).mockResolvedValue({ stopped: true, heldBack: [], voided: [] } as never)
    const first = await call('POST', '/api/fba/inbound/automation/stop', { voidOpen: true }, { 'idempotency-key': 'stop-once' })
    expect(first).toEqual({ status: 200, body: { stopped: true, heldBack: [], voided: [] } })
    expect(await call('POST', '/api/fba/inbound/automation/stop', { voidOpen: true }, { 'idempotency-key': 'stop-once' })).toEqual(first)
    expect(emergencyStop).toHaveBeenCalledTimes(1)
    expect(emergencyStop).toHaveBeenCalledWith({ voidOpen: true }, WHO)
    vi.mocked(startAgain).mockRejectedValueOnce(new FbaAutoError('FORBIDDEN', 'Only the Owner starts the FBA automation again'))
    expect(await call('POST', '/api/fba/inbound/automation/start', {}, { 'idempotency-key': 'start-1' })).toEqual({ status: 403, body: { ok: false, code: 'FORBIDDEN', error: 'Only the Owner starts the FBA automation again' } })
    expect((await call('POST', '/api/fba/inbound/automation/stop', {}, { 'x-test-permissions': VIEWER, 'idempotency-key': 'v' })).status).toBe(403)
  })

  it('book reads the € first and books once per key; void answers 409 with the words once the window ended', async () => {
    vi.mocked(readBookPick).mockResolvedValueOnce({ planId: 'pl1', estimateCents: 8_640 } as never)
    expect(await call('GET', '/api/fba/inbound/plans/pl1/book')).toEqual({ status: 200, body: { planId: 'pl1', estimateCents: 8_640 } })
    vi.mocked(bookPlan).mockResolvedValue({ words: 'Booked' } as never)
    const booked = await call('POST', '/api/fba/inbound/plans/pl1/book', { expectCents: 8_640 }, { 'idempotency-key': 'book-1' })
    expect(booked).toEqual({ status: 200, body: { words: 'Booked' } })
    expect(await call('POST', '/api/fba/inbound/plans/pl1/book', { expectCents: 8_640 }, { 'idempotency-key': 'book-1' })).toEqual(booked)
    expect(bookPlan).toHaveBeenCalledTimes(1)
    expect(bookPlan).toHaveBeenCalledWith('pl1', { expectCents: 8_640 }, WHO)

    vi.mocked(readBooking).mockResolvedValueOnce({ planId: 'pl1', amountCents: 14_800 } as never)
    expect(await call('GET', '/api/fba/inbound/plans/pl1/void')).toEqual({ status: 200, body: { planId: 'pl1', amountCents: 14_800 } })
    const ended = 'The void window ended at 2026-12-15 01:00 UTC: the booking is final and Amazon keeps the €148.00.'
    vi.mocked(voidPlan).mockRejectedValueOnce(new FbaSendError('VOID_WINDOW_CLOSED', ended))
    expect(await call('POST', '/api/fba/inbound/plans/pl1/void', {}, { 'idempotency-key': 'void-1' })).toEqual({ status: 409, body: { ok: false, code: 'VOID_WINDOW_CLOSED', error: ended } })
    expect(voidPlan).toHaveBeenCalledWith('pl1', WHO)
  })
})

describe('FB-18 — pallets behind the pallet gate', () => {
  it('"Get the pallet quote" and "Book the pallet" carry an Idempotency-Key', () => {
    expect(COMMAND_SCOPE_ROUTES).toEqual(expect.arrayContaining(['/api/fba/inbound/plans/:id/pallets', '/api/fba/inbound/plans/:id/pallets/book']))
  })

  it('the read answers the service; the presses run once per key as the signed-in person; held → 409 COMES_LATER, another € → 409', async () => {
    vi.mocked(readPallets).mockResolvedValueOnce({ planId: 'pl1', held: true, words: 'held' } as never)
    expect(await call('GET', '/api/fba/inbound/plans/pl1/pallets')).toEqual({ status: 200, body: { planId: 'pl1', held: true, words: 'held' } })

    const pallets = { pallets: [{ lengthCm: 120, widthCm: 80, heightCm: 150, weightKg: 110, quantity: 2, stackable: false }], readyToShipOn: '2026-12-15' }
    vi.mocked(askPalletQuotes).mockResolvedValue({ words: 'Amazon is asked' } as never)
    const asked = await call('POST', '/api/fba/inbound/plans/pl1/pallets', pallets, { 'idempotency-key': 'pal-1' })
    expect(asked).toEqual({ status: 200, body: { words: 'Amazon is asked' } })
    expect(await call('POST', '/api/fba/inbound/plans/pl1/pallets', pallets, { 'idempotency-key': 'pal-1' })).toEqual(asked)
    expect(askPalletQuotes).toHaveBeenCalledTimes(1)
    expect(askPalletQuotes).toHaveBeenCalledWith('pl1', pallets, WHO)

    vi.mocked(bookPallet).mockResolvedValue({ words: 'Pallet booked' } as never)
    const booked = await call('POST', '/api/fba/inbound/plans/pl1/pallets/book', { expectCents: 16_400 }, { 'idempotency-key': 'palbook-1' })
    expect(booked).toEqual({ status: 200, body: { words: 'Pallet booked' } })
    expect(await call('POST', '/api/fba/inbound/plans/pl1/pallets/book', { expectCents: 16_400 }, { 'idempotency-key': 'palbook-1' })).toEqual(booked)
    expect(bookPallet).toHaveBeenCalledTimes(1)
    expect(bookPallet).toHaveBeenCalledWith('pl1', { expectCents: 16_400 }, WHO)

    const held = 'Pallets are off for this market: partnered pallet carrier not confirmed'
    vi.mocked(bookPallet).mockRejectedValueOnce(new FbaAutoError('COMES_LATER', held))
    expect(await call('POST', '/api/fba/inbound/plans/pl1/pallets/book', { expectCents: 16_400 }, { 'idempotency-key': 'palbook-2' })).toEqual({ status: 409, body: { ok: false, code: 'COMES_LATER', error: held } })
    vi.mocked(bookPallet).mockRejectedValueOnce(new FbaAutoError('CONFLICT', 'The price changed'))
    expect((await call('POST', '/api/fba/inbound/plans/pl1/pallets/book', { expectCents: 1 }, { 'idempotency-key': 'palbook-3' })).status).toBe(409)
    expect((await call('POST', '/api/fba/inbound/plans/pl1/pallets/book', { expectCents: 1 }, { 'x-test-permissions': VIEWER, 'idempotency-key': 'v' })).status).toBe(403)
  })
})
