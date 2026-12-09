/**
 * BO-AUTO AUTO-2 — the rule editor's server side.
 *
 * 🔴 WHAT THIS GUARDS.
 *   - A save that turns "Wait for approval" OFF on a price or stock step writes an AuditLog row naming who did it, in the
 *     same transaction as the save; a save that keeps it on, or a step that changes nothing live, writes none.
 *   - "Try it" tests the rule as edited against a finished job: matched or not, and each step's preview (count, now → new,
 *     waits for approval or not). It writes nothing: no job, no approval, no run row.
 * Real routes over a real PostgreSQL in-process (PGlite).
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../services/outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
vi.mock('../services/product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../services/product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import bulkAutomationRulesRoutes from './bulk-automation-rules.routes.js'
import bulkAutomationApprovalsRoutes from './bulk-automation-approvals.routes.js'
import { registerBulkOpsActions } from '../services/automation/bulk-ops-actions.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const PRICE = 'products.price.edit'
const OPS = ['products.view', 'products.edit', 'products.bulk.run']

let app: FastifyInstance
beforeAll(async () => {
  registerBulkOpsActions()
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => {
    const perms = String(request.headers['x-test-perms'] ?? '').split(',').filter(Boolean)
    Object.assign(request, {
      __rbacResolved: { isOwner: false, permissions: new Set(perms) },
      authUser: { id: 'person-a', email: 'person-a@example.test', displayName: 'person-a', status: 'active', mfaRequired: false, twoFactorEnabledAt: null, permissionsVersion: 1, roleKeys: [] },
    })
    withWorkspace(BUSINESS, done)
  })
  await app.register(bulkAutomationRulesRoutes, { prefix: '/api' })
  await app.register(bulkAutomationApprovalsRoutes, { prefix: '/api' })
  await app.ready()
  await scoped(async () => {
    await prisma.userProfile.create({ data: { id: 'person-a', email: 'person-a@example.test', displayName: 'Person A' } })
    for (const id of ['auto-p1', 'auto-p2']) await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10 } })
  })
}, 120_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 60_000)

const as = (perms: string[]) => ({ 'x-test-perms': perms.join(',') })
const send = (method: 'POST' | 'PATCH' | 'GET', url: string, perms: string[], payload?: unknown) =>
  app.inject({ method, url, headers: as(perms), ...(payload !== undefined ? { payload: payload as never } : {}) })

const priceJob = { type: 'create_bulk_job', actionType: 'PRICING_UPDATE', actionPayload: { adjustmentType: 'PERCENT', value: 5 }, targetProductIds: ['auto-p1', 'auto-p2'] }

const audits = (ruleId: string) => scoped(() => prisma.auditLog.findMany({ where: { entityType: 'AutomationRule', entityId: ruleId, action: 'approval-off' } }))
const counts = () => scoped(async () => ({
  jobs: await prisma.bulkActionJob.count(), approvals: await prisma.bulkAutomationApproval.count(), runs: await prisma.automationRuleExecution.count(),
}))

describe('turning "Wait for approval" off is recorded', () => {
  it('🔴 a new price rule with approval off: saved with one audit row naming the person and the step', async () => {
    const res = await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], { name: 'off from the start', trigger: 'bulk_cron_tick', actions: [{ type: 'log_only' }, { ...priceJob, requireApproval: false }] })
    expect(res.statusCode, res.body).toBe(201)
    const rows = await audits(res.json().rule.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ userId: 'person-a', after: { requireApproval: false } })
    expect((rows[0].metadata as { steps: number[] }).steps).toEqual([2])
  }, 60_000)

  it('🔴 an edit that turns it off writes one row; keeping it off or on writes none', async () => {
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], { name: 'turned off later', trigger: 'bulk_cron_tick', actions: [priceJob] })).json().rule
    expect(await audits(rule.id)).toHaveLength(0)
    const off = await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { actions: [{ ...priceJob, requireApproval: false }] })
    expect(off.statusCode, off.body).toBe(200)
    expect(await audits(rule.id)).toHaveLength(1)
    await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { name: 'still off', actions: [{ ...priceJob, requireApproval: false }] })
    await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { actions: [priceJob] })
    expect(await audits(rule.id)).toHaveLength(1)
  }, 60_000)

  it('🔴 deleting one off step and adding a new off step writes one row (compared by content, not place)', async () => {
    const a = { ...priceJob, actionPayload: { adjustmentType: 'PERCENT', value: 5 }, requireApproval: false }
    const b = { ...priceJob, actionPayload: { adjustmentType: 'PERCENT', value: 7 }, requireApproval: false }
    const c = { ...priceJob, actionPayload: { adjustmentType: 'PERCENT', value: 9 }, requireApproval: false }
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], { name: 'swap a step', trigger: 'bulk_cron_tick', actions: [a, b] })).json().rule
    expect(await audits(rule.id)).toHaveLength(1)
    const res = await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { actions: [b, c] })
    expect(res.statusCode, res.body).toBe(200)
    const rows = await audits(rule.id)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => (r.metadata as { steps: number[] }).steps)).toContainEqual([2])
  }, 60_000)

  it('🔴 moving an off step only writes no row; a second equal off step writes one', async () => {
    const off = { ...priceJob, requireApproval: false }
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], { name: 'reorder', trigger: 'bulk_cron_tick', actions: [{ type: 'log_only' }, off] })).json().rule
    expect(await audits(rule.id)).toHaveLength(1)
    const moved = await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { actions: [off, { type: 'log_only' }] })
    expect(moved.statusCode, moved.body).toBe(200)
    expect(await audits(rule.id)).toHaveLength(1)
    await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { actions: [off, { type: 'log_only' }, off] })
    const rows = await audits(rule.id)
    expect(rows).toHaveLength(2)
    expect(rows.map((r) => (r.metadata as { steps: number[] }).steps)).toContainEqual([3])
  }, 60_000)

  it('a step that changes nothing live writes no row, whatever its switch says', async () => {
    const res = await send('POST', '/api/bulk-automation-rules', OPS, { name: 'status only', trigger: 'bulk_cron_tick', actions: [{ type: 'create_bulk_job', actionType: 'STATUS_UPDATE', actionPayload: { status: 'ACTIVE' }, targetProductIds: ['auto-p1'], requireApproval: false }] })
    expect(res.statusCode, res.body).toBe(201)
    expect(await audits(res.json().rule.id)).toHaveLength(0)
  }, 60_000)
})

describe('Try it', () => {
  let jobId = ''
  beforeAll(async () => {
    jobId = (await scoped(() => prisma.bulkActionJob.create({ data: { jobName: 'Raise helmets 5 %', actionType: 'PRICING_UPDATE', actionPayload: {}, status: 'COMPLETED', totalItems: 10, processedItems: 8, failedItems: 2, completedAt: new Date() } as never }))).id
  }, 60_000)

  it('lists the finished jobs to test against', async () => {
    const res = await send('GET', '/api/bulk-automation-rules/try-sources?trigger=bulk_job_completed', OPS)
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json().sources[0]).toMatchObject({ id: jobId, kind: 'job', name: 'Raise helmets 5 %', status: 'COMPLETED' })
  }, 60_000)

  it('🔴 a matching rule previews each step against the job and writes nothing', async () => {
    const before = await counts()
    const res = await send('POST', '/api/bulk-automation-rules/try', OPS, {
      trigger: 'bulk_job_completed', sourceId: jobId,
      conditions: { kind: 'and', children: [{ kind: 'leaf', field: 'job.actionType', op: 'eq', value: 'PRICING_UPDATE' }, { kind: 'leaf', field: 'job.failureRate', op: 'gte', value: 0.2 }] },
      actions: [priceJob, { ...priceJob, requireApproval: false }, { type: 'log_only' }],
    })
    expect(res.statusCode, res.body).toBe(200)
    const out = res.json()
    expect(out.matched).toBe(true)
    expect(out.steps[0]).toMatchObject({ type: 'create_bulk_job', actionType: 'PRICING_UPDATE', changes: { prices: true }, wouldWaitForApproval: true, affectedCount: 2 })
    expect(out.steps[0].sampleItems).toHaveLength(2)
    expect(out.steps[1].wouldWaitForApproval).toBe(false)
    expect(out.steps[2]).toEqual({ type: 'log_only' })
    expect(await counts()).toEqual(before)
  }, 60_000)

  it('a rule that does not match the job says so, with no steps', async () => {
    const res = await send('POST', '/api/bulk-automation-rules/try', OPS, { trigger: 'bulk_job_completed', sourceId: jobId, conditions: [{ field: 'job.status', op: 'eq', value: 'FAILED' }], actions: [priceJob] })
    expect(res.json()).toMatchObject({ matched: false, steps: [] })
  }, 60_000)

  it('without something to test against, it asks for it', async () => {
    const res = await send('POST', '/api/bulk-automation-rules/try', OPS, { trigger: 'bulk_job_completed', actions: [] })
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toBe('Pick what to test against')
  }, 60_000)
})
