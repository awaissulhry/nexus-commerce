/**
 * BO-AUTO (AUTO-1) — bulk automation rules are safe (P3 P2-11).
 *
 * 🔴 WHAT THIS GUARDS. A bulk rule made live price and stock jobs with no person (`createJob` → `processJob` straight
 * from the rule), a person with only `products.bulk.run` could save a price rule, and Approve did not check the
 * approver's price right. Now:
 *   - saving or turning on a rule that changes prices needs `products.price.edit`; turning one off never does;
 *   - a rule's price or stock job waits for a person (a BulkAutomationApproval with the job and its preview), no job yet;
 *   - Approve checks the approver's price right before anything changes, makes exactly the queued job, and only once;
 *   - every rule's runs read on one paged list, with the rule's name.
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
import { registerBulkOpsActions, bulkJobLiveChanges } from '../services/automation/bulk-ops-actions.js'
import { ACTION_HANDLERS } from '../services/automation-rule.service.js'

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
const priceRule = (name: string) => ({ name, trigger: 'bulk_cron_tick', actions: [priceJob] })
const jobs = () => scoped(() => prisma.bulkActionJob.count({ where: { actionType: 'PRICING_UPDATE' } }))
/** The rule's action, run as the engine runs it on a live rule (not a dry run). */
const fire = (ruleId: string, action: Record<string, unknown>) =>
  scoped(() => ACTION_HANDLERS[action.type as string](action as never, { trigger: 'bulk_cron_tick' }, { dryRun: false, ruleId }))

describe('which bulk jobs change live prices or stock', () => {
  it('price: PRICING_UPDATE and an override with a price field; stock: INVENTORY_UPDATE and an override with a quantity or buffer', () => {
    expect(bulkJobLiveChanges('PRICING_UPDATE', {})).toEqual({ prices: true, stock: false })
    expect(bulkJobLiveChanges('INVENTORY_UPDATE', {})).toEqual({ prices: false, stock: true })
    expect(bulkJobLiveChanges('MARKETPLACE_OVERRIDE_UPDATE', { priceOverride: '${target}' })).toEqual({ prices: true, stock: false })
    expect(bulkJobLiveChanges('MARKETPLACE_OVERRIDE_UPDATE', { stockBuffer: 2 })).toEqual({ prices: false, stock: true })
    expect(bulkJobLiveChanges('STATUS_UPDATE', { status: 'ACTIVE' })).toEqual({ prices: false, stock: false })
  })
})

describe('saving a price rule needs the price right', () => {
  it('🔴 without products.price.edit: save refused 403; with it: saved, and the list says it changes live prices', async () => {
    const refused = await send('POST', '/api/bulk-automation-rules', OPS, priceRule('price rule, no right'))
    expect(refused.statusCode, refused.body).toBe(403)
    expect(refused.json().code).toBe('PRICE_PERMISSION')
    const ok = await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], priceRule('price rule'))
    expect(ok.statusCode, ok.body).toBe(201)
    const list = await send('GET', '/api/bulk-automation-rules', OPS)
    const row = list.json().rules.find((r: { id: string }) => r.id === ok.json().rule.id)
    expect(row.changes).toEqual({ prices: true, stock: false })
  }, 60_000)

  it('🔴 turning a price rule on or editing it needs the right; turning it off never does', async () => {
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], priceRule('switch me'))).json().rule
    expect((await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, OPS, { enabled: true })).statusCode).toBe(403)
    expect((await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, OPS, { name: 'renamed' })).statusCode).toBe(403)
    expect((await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, [...OPS, PRICE], { enabled: true })).statusCode).toBe(200)
    const off = await send('PATCH', `/api/bulk-automation-rules/${rule.id}`, OPS, { enabled: false })
    expect(off.statusCode, off.body).toBe(200)
    expect(off.json().rule.enabled).toBe(false)
  }, 60_000)

  it('a rule that changes nothing live saves without the price right', async () => {
    const res = await send('POST', '/api/bulk-automation-rules', OPS, { name: 'log', trigger: 'bulk_cron_tick', actions: [{ type: 'log_only' }] })
    expect(res.statusCode, res.body).toBe(201)
  }, 60_000)
})

describe('a rule\'s price or stock job waits for a person', () => {
  it('🔴 a live run queues an approval with the job and its preview; no job exists until someone approves', async () => {
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], priceRule('queue me'))).json().rule
    const before = await jobs()
    const result = await fire(rule.id, priceJob)
    expect(result).toMatchObject({ ok: true, output: { waitingForApproval: true, affectedCount: 2, changes: { prices: true, stock: false } } })
    expect(await jobs()).toBe(before)
    const approval = await scoped(() => prisma.bulkAutomationApproval.findUniqueOrThrow({ where: { id: (result.output as { approvalId: string }).approvalId } }))
    expect(approval).toMatchObject({ status: 'PENDING', ruleName: 'queue me', threshold: 'manual' })
    const step = (approval.actionPlan as Array<Record<string, any>>)[0]
    expect(step.resolvedJob).toMatchObject({ actionType: 'PRICING_UPDATE', targetProductIds: ['auto-p1', 'auto-p2'] })
    expect(step.preview.affectedCount).toBe(2)
    expect(step.preview.sampleItems).toHaveLength(2)

    const preview = await send('GET', `/api/bulk-automation-approvals/${approval.id}/preview`, OPS)
    expect(preview.statusCode, preview.body).toBe(200)
    expect(preview.json().steps[0]).toMatchObject({ actionType: 'PRICING_UPDATE', affectedCount: 2 })
    expect(await jobs()).toBe(before)

    // 🔴 The approver needs the price right: refused before anything changes, the row stays PENDING.
    const refused = await send('POST', `/api/bulk-automation-approvals/${approval.id}/approve`, OPS)
    expect(refused.statusCode, refused.body).toBe(403)
    expect(await jobs()).toBe(before)
    expect((await scoped(() => prisma.bulkAutomationApproval.findUniqueOrThrow({ where: { id: approval.id } }))).status).toBe('PENDING')

    const approved = await send('POST', `/api/bulk-automation-approvals/${approval.id}/approve`, [...OPS, PRICE])
    expect(approved.statusCode, approved.body).toBe(200)
    expect(approved.json().approval).toMatchObject({ status: 'APPROVED', approvedBy: 'person-a' })
    expect(await jobs()).toBe(before + 1)
    const jobId = approved.json().approval.resolvedActionResults[0].output.jobId
    const job = await scoped(() => prisma.bulkActionJob.findUniqueOrThrow({ where: { id: jobId } }))
    expect(job.createdBy).toBe(`automation:${rule.id}`)

    // 🔴 Approved once: a second press is refused and makes no second job.
    const again = await send('POST', `/api/bulk-automation-approvals/${approval.id}/approve`, [...OPS, PRICE])
    expect(again.statusCode).toBe(409)
    expect(await jobs()).toBe(before + 1)
  }, 60_000)

  it('two Approve presses at the same time make one job', async () => {
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], priceRule('race me'))).json().rule
    const approvalId = ((await fire(rule.id, priceJob)).output as { approvalId: string }).approvalId
    const before = await jobs()
    const [a, b] = await Promise.all([
      send('POST', `/api/bulk-automation-approvals/${approvalId}/approve`, [...OPS, PRICE]),
      send('POST', `/api/bulk-automation-approvals/${approvalId}/approve`, [...OPS, PRICE]),
    ])
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409])
    expect(await jobs()).toBe(before + 1)
  }, 60_000)

  it('a dry run says it would wait; requireApproval: false makes the job at once; a job that reaches nothing queues nothing', async () => {
    const rule = (await send('POST', '/api/bulk-automation-rules', [...OPS, PRICE], priceRule('direct'))).json().rule
    const dry = await scoped(() => ACTION_HANDLERS.create_bulk_job(priceJob as never, {}, { dryRun: true, ruleId: rule.id }))
    expect(dry.output).toMatchObject({ dryRun: true, wouldWaitForApproval: true })
    const before = await jobs()
    const pending = () => scoped(() => prisma.bulkAutomationApproval.count({ where: { ruleId: rule.id } }))
    const direct = await fire(rule.id, { ...priceJob, requireApproval: false })
    expect(direct.output).toMatchObject({ jobId: expect.any(String) })
    expect(await jobs()).toBe(before + 1)
    const { targetProductIds: _ids, ...byFilter } = priceJob
    const none = await fire(rule.id, { ...byFilter, filters: { brand: 'no brand has this name' } })
    expect(none.output).toMatchObject({ nothingToChange: true })
    expect(await pending()).toBe(0)
  }, 60_000)
})

describe('every rule\'s runs on one list', () => {
  it('newest first, with the rule\'s name, paged by a cursor, filtered by status and rule', async () => {
    const rule = (await send('POST', '/api/bulk-automation-rules', OPS, { name: 'runs list', trigger: 'bulk_cron_tick', actions: [{ type: 'log_only' }] })).json().rule
    await scoped(async () => {
      for (let i = 0; i < 3; i++) {
        await prisma.automationRuleExecution.create({ data: { ruleId: rule.id, triggerData: {}, actionResults: [], dryRun: false, status: i === 0 ? 'FAILED' : 'SUCCESS', startedAt: new Date(Date.UTC(2026, 0, 1, 10, i)) } })
      }
    })
    const first = await send('GET', `/api/bulk-automation-rules/executions?ruleId=${rule.id}&limit=2`, OPS)
    expect(first.statusCode, first.body).toBe(200)
    const body = first.json()
    expect(body.executions).toHaveLength(2)
    expect(body.executions[0]).toMatchObject({ ruleName: 'runs list', status: 'SUCCESS' })
    expect(body.nextCursor).toBe(body.executions[1].id)
    const second = (await send('GET', `/api/bulk-automation-rules/executions?ruleId=${rule.id}&limit=2&cursor=${body.nextCursor}`, OPS)).json()
    expect(second.executions).toHaveLength(1)
    expect(second.executions[0].status).toBe('FAILED')
    expect(second.nextCursor).toBeNull()
    const failed = (await send('GET', `/api/bulk-automation-rules/executions?ruleId=${rule.id}&status=FAILED`, OPS)).json()
    expect(failed.executions).toHaveLength(1)
    expect((await send('GET', '/api/bulk-automation-rules/executions?status=nope', OPS)).statusCode).toBe(400)
  }, 60_000)
})
