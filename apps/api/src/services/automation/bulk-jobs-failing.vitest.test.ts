/**
 * "Many bulk jobs fail" as the start of a rule, on real SQL with the real engine: it counts the last hour, runs a rule once for it, keeps
 * dry run, and never wakes a rule that was made before Nexus could count. Two businesses.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import bulkAutomationRulesRoutes from '../../routes/bulk-automation-rules.routes.js'
import { BULK_OPS_TRIGGERS, registerBulkOpsActions } from './bulk-ops-actions.js'
import { bulkJobsFailingContext, fireBulkJobsFailing } from './bulk-ops-triggers.js'

const SECOND = 'test_failing_second_business'
const inside = <T>(work: () => Promise<T>, workspaceId = LEGACY_WORKSPACE_ID) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000)
let app: FastifyInstance, n = 0
const job = (status: string, ago: number, workspaceId?: string) => inside(() => prisma.bulkActionJob.create({ data: { jobName: `Job ${++n}`, actionType: 'STATUS_UPDATE', actionPayload: {}, status, totalItems: 1, completedAt: minutesAgo(ago) } as never }), workspaceId)
const rule = (over: Record<string, unknown> = {}, workspaceId?: string) => inside(() => prisma.automationRule.create({ data: { name: `Rule ${++n}`, domain: 'bulk-operations', trigger: 'bulk_jobs_failing', conditions: [], actions: [{ type: 'pause_schedules_matching', confirmAll: true }], enabled: true, dryRun: false, autonomyLevel: 'AUTO', maxExecutionsPerDay: 10, ...over } as never }), workspaceId)
const runs = (ruleId: string) => inside(() => prisma.automationRuleExecution.findMany({ where: { ruleId } }))
const plan = (workspaceId?: string) => inside(() => prisma.scheduledBulkAction.create({ data: { name: `Plan ${++n}`, actionType: 'STATUS_UPDATE', actionPayload: {}, enabled: true } as never }), workspaceId)
const planOn = (id: string, workspaceId?: string) => inside(async () => (await prisma.scheduledBulkAction.findUniqueOrThrow({ where: { id } })).enabled, workspaceId)
const patch = (id: string, payload: object) => app.inject({ method: 'PATCH', url: `/api/bulk-automation-rules/${id}`, payload })

beforeAll(async () => {
  registerBulkOpsActions()
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, done) })
  await app.register(bulkAutomationRulesRoutes, { prefix: '/api' }); await app.ready()
  await prisma.workspace.create({ data: { id: SECOND, name: 'Second test business', createdByUserId: 'test', creationKey: 'test-failing-second' } })
}, 240_000)
afterAll(async () => { await app?.close(); await state.db?.close() }, 30_000)
beforeEach(async () => { for (const id of [LEGACY_WORKSPACE_ID, SECOND]) await inside(async () => { await prisma.automationRule.deleteMany({}); await prisma.bulkActionJob.deleteMany({}) }, id) })

describe('many bulk jobs fail', () => {
  it('🔴 fires at five failed jobs in the last hour, once, and does what the rule says', async () => {
    const stops = await rule(), schedule = await plan()
    for (const ago of [1, 5, 20, 40]) await job('FAILED', ago)
    // An hour ago is over; a job that is half done did not fail.
    await job('FAILED', 61); await job('PARTIALLY_COMPLETED', 2); await job('COMPLETED', 3)
    expect(await inside(() => fireBulkJobsFailing())).toEqual({ failed: 4, rules: 0 })
    expect([await runs(stops.id), await planOn(schedule.id)]).toEqual([[], true])
    await job('FAILED', 0)
    expect(await inside(() => bulkJobsFailingContext())).toMatchObject({ jobs: { failed: 5, finished: 7, failureRate: 5 / 7, lastFailedKind: 'STATUS_UPDATE' } })
    expect(await inside(() => fireBulkJobsFailing())).toEqual({ failed: 5, rules: 1 })
    expect((await runs(stops.id)).map((run) => run.status)).toEqual(['SUCCESS'])
    expect(await planOn(schedule.id)).toBe(false)
    // The next clocks of the same hour leave it alone; an hour later it may run again.
    expect(await inside(() => fireBulkJobsFailing())).toEqual({ failed: 5, rules: 0 })
    await inside(() => prisma.automationRuleExecution.updateMany({ data: { startedAt: minutesAgo(61) } }))
    expect((await inside(() => fireBulkJobsFailing())).rules).toBe(1)
  })
  it('🔴 dry run only writes down; a condition that does not match does not use up the hour', async () => {
    const dry = await rule({ dryRun: true, autonomyLevel: 'PROPOSE' }), more = await rule({ conditions: [{ field: 'jobs.failed', op: 'gte', value: 6 }] }), schedule = await plan()
    for (let i = 0; i < 5; i++) await job('FAILED', i)
    await inside(() => fireBulkJobsFailing())
    expect((await runs(dry.id)).map((run) => run.status)).toEqual(['DRY_RUN'])
    expect(await planOn(schedule.id)).toBe(true)
    expect((await runs(more.id)).every((run) => run.status === 'NO_MATCH')).toBe(true)
    await job('FAILED', 0)
    await inside(() => fireBulkJobsFailing())
    expect((await runs(more.id)).some((run) => run.status === 'SUCCESS')).toBe(true)
  })
  it('🔴 the jobs of one business never start the rule of another', async () => {
    await rule({}, SECOND)
    for (let i = 0; i < 6; i++) await job('FAILED', i)
    expect(await inside(() => fireBulkJobsFailing(), SECOND)).toEqual({ failed: 0, rules: 0 })
  })
  it('🔴 a rule from before stays asleep until a person chooses the start again AND switches it on', async () => {
    const old = await rule({ trigger: 'bulk_job_failed_burst' })
    for (let i = 0; i < 9; i++) await job('FAILED', i)
    expect(await inside(() => fireBulkJobsFailing())).toEqual({ failed: 0, rules: 0 })
    expect(BULK_OPS_TRIGGERS).not.toContain('bulk_job_failed_burst')
    // The page shows it as off, whatever its switch says, and it cannot be switched on as it is.
    expect((await app.inject({ method: 'GET', url: '/api/bulk-automation-rules' })).json().rules).toMatchObject([{ id: old.id, enabled: false }])
    expect((await patch(old.id, { enabled: true })).statusCode).toBe(409)
    expect((await patch(old.id, { trigger: 'bulk_job_failed_burst', name: 'Another name' })).statusCode).toBe(200)
    // Choosing the start alone does not switch it on.
    expect((await patch(old.id, { trigger: 'bulk_jobs_failing' })).json().rule).toMatchObject({ trigger: 'bulk_jobs_failing', enabled: false })
    expect((await inside(() => fireBulkJobsFailing())).rules).toBe(0)
    expect((await patch(old.id, { enabled: true })).statusCode).toBe(200)
    expect((await inside(() => fireBulkJobsFailing())).rules).toBe(1)
    // And no new rule can take the old name.
    expect((await app.inject({ method: 'POST', url: '/api/bulk-automation-rules', payload: { name: 'x', trigger: 'bulk_job_failed_burst', actions: [] } })).statusCode).toBe(400)
  })
})
