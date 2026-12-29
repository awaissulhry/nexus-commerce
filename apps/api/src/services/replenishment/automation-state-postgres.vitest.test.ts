/**
 * The level of all replenishment rules, and "Start again" after the emergency stop, through the real doors and the real evaluator
 * on a REAL PostgreSQL, two businesses with business profiles ON.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it. Invented rows only.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

const MINE = 'nexus_legacy_workspace'
const OTHER = 'rules-level-other'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(workspaceId: string, work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const BASE = '/api/fulfillment/replenishment/automation'

describe.skipIf(!concurrentDatabaseUrl())(`one level for all replenishment rules (needs ${CONCURRENT_PG_ENV})`, () => {
  const apps = new Map<string, FastifyInstance>()
  const db = () => database.client as any
  let n = 0

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 12 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, 'Second business', 'active', 'test', $1, now())`, [OTHER])
    for (const ws of [MINE, OTHER]) {
      const app = Fastify()
      app.addHook('preHandler', (_request, _reply, done) => { withWorkspace({ workspaceId: ws, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, done) })
      await app.register((await import('../../routes/replenishment-rules.routes.js')).default, { prefix: '/api' })
      await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
      await app.ready()
      apps.set(ws, app)
    }
  }, 180_000)
  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    for (const app of apps.values()) await app.close()
    await database?.close()
  }, 60_000)
  beforeEach(async () => {
    for (const ws of [MINE, OTHER]) await inside(ws, async () => { await db().automationRule.deleteMany({}); await db().replenishmentRecommendation.deleteMany({}); await db().replenishmentAutomationState.deleteMany({}) })
    ;(await import('../../jobs/automation-rule-evaluator.job.js')).resetAutomationRuleEvaluatorStateForTests()
  })

  const rule = (ws: string, name: string, level: string, enabled = true) => inside(ws, async () => (await db().automationRule.create({ data: { domain: 'replenishment', name, trigger: 'recommendation_generated', enabled, dryRun: level !== 'AUTO', autonomyLevel: level, actions: [{ type: 'auto_approve_recommendation' }] } })).id as string)
  const suggestion = (ws: string) => inside(ws, async () => {
    n += 1
    const product = await db().product.create({ data: { sku: `TEST-LEVEL-${n}`, name: 'Test jacket', basePrice: 100 } })
    return (await db().replenishmentRecommendation.create({ data: { productId: product.id, sku: product.sku, velocity: 1, velocitySource: 'TRAILING_VELOCITY', leadTimeDays: 10, leadTimeSource: 'FALLBACK', totalAvailable: 1, inboundWithinLeadTime: 0, safetyDays: 5, reorderPoint: 10, reorderQuantity: 5, effectiveStock: 1, urgency: 'HIGH', needsReorder: true } })).id as string
  })
  const statusOf = (ws: string, id: string) => inside(ws, async () => (await db().replenishmentRecommendation.findUniqueOrThrow({ where: { id } })).status as string)
  const run = async (ws: string) => { const job = await import('../../jobs/automation-rule-evaluator.job.js'); return inside(ws, () => job.runAutomationRuleEvaluatorOnce()) }
  const ask = async (ws: string, method: 'GET' | 'PUT' | 'POST', path: string, payload?: object) => { const r = await apps.get(ws)!.inject({ method, url: BASE + path, ...(payload ? { payload } : {}) }); return { status: r.statusCode, body: r.json() } }
  const onRules = (ws: string) => inside(ws, async () => (await db().automationRule.findMany({ where: { enabled: true }, orderBy: { name: 'asc' } })).map((r: { name: string }) => r.name))

  it('🔴 born at Auto: a rule does what its own level says; at Propose it writes down and changes nothing; at Off it is not looked at', async () => {
    await rule(MINE, 'A acts', 'AUTO')
    const other = await rule(OTHER, 'Other acts', 'AUTO')
    expect((await ask(MINE, 'GET', '/state')).body).toMatchObject({ ceiling: 'AUTO', on: 1, stopped: null, actAtAuto: [{ name: 'A acts', level: 'AUTO' }] })
    const first = await suggestion(MINE)
    await run(MINE)
    expect(await statusOf(MINE, first)).toBe('ACTED')

    expect((await ask(MINE, 'PUT', '/ceiling', { from: 'AUTO', to: 'PROPOSE' })).body).toMatchObject({ ceiling: 'PROPOSE' })
    const second = await suggestion(MINE)
    expect(await run(MINE)).toContain('matches=1')
    expect(await statusOf(MINE, second)).toBe('ACTIVE')
    expect(await inside(MINE, () => db().automationRuleExecution.findFirst({ orderBy: { startedAt: 'desc' }, select: { status: true, dryRun: true } }))).toEqual({ status: 'DRY_RUN', dryRun: true })

    expect((await ask(MINE, 'PUT', '/ceiling', { from: 'PROPOSE', to: 'OFF' })).status).toBe(200)
    expect(await run(MINE)).toContain('all replenishment rules are Off')
    const engine = await import('../automation-rule.service.js')
    const ruleId = (await inside<{ id: string }>(MINE, () => db().automationRule.findFirst())).id
    expect(await inside(MINE, () => engine.evaluateRule({ ruleId, context: { recommendation: { id: second } } }))).toMatchObject({ matched: false, errorMessage: 'All replenishment rules are Off' })
    expect(await statusOf(MINE, second)).toBe('ACTIVE')

    // The other business has its own level.
    const theirs = await suggestion(OTHER)
    await run(OTHER)
    expect([await statusOf(OTHER, theirs), (await ask(OTHER, 'GET', '/state')).body.actAtAuto]).toEqual(['ACTED', [{ id: other, name: 'Other acts', level: 'AUTO' }]])
  }, 60_000)

  it('🔴 raising to Auto needs the list of rules that act then, as the person saw it; an old page changes nothing', async () => {
    const a = await rule(MINE, 'A acts', 'AUTO')
    await rule(MINE, 'B asks', 'PROPOSE')
    await rule(MINE, 'C is off', 'AUTO', false)
    await ask(MINE, 'PUT', '/ceiling', { from: 'AUTO', to: 'PROPOSE' })
    for (const acts of [undefined, [], [a, 'x']]) expect((await ask(MINE, 'PUT', '/ceiling', { from: 'PROPOSE', to: 'AUTO', acts })).body).toMatchObject({ code: 'STALE_RULES' })
    expect((await ask(MINE, 'PUT', '/ceiling', { from: 'AUTO', to: 'OFF' })).body).toMatchObject({ code: 'STALE_CEILING' })
    expect((await ask(MINE, 'PUT', '/ceiling', { from: 'PROPOSE', to: 'everything' })).status).toBe(400)
    expect((await ask(MINE, 'GET', '/state')).body.ceiling).toBe('PROPOSE')
    expect((await ask(MINE, 'PUT', '/ceiling', { from: 'PROPOSE', to: 'AUTO', acts: [a] })).body).toMatchObject({ ceiling: 'AUTO' })
  }, 60_000)

  it('🔴 the emergency stop keeps which rules it switched off; "Start again" switches on the ticked ones of exactly those, once', async () => {
    const a = await rule(MINE, 'A acts', 'AUTO')
    const b = await rule(MINE, 'B asks', 'PROPOSE')
    const c = await rule(MINE, 'C asks', 'PROPOSE')
    const off = await rule(MINE, 'D was off before', 'AUTO', false)
    const theirs = await rule(OTHER, 'Other', 'AUTO')
    const stops = await Promise.all([1, 2, 3].map(() => ask(MINE, 'POST', '/emergency-disable-all', {})))
    expect(stops.map((s) => s.body.disabledCount).sort()).toEqual([0, 0, 3])
    expect(await onRules(MINE)).toEqual([])
    let state = (await ask(MINE, 'GET', '/state')).body
    expect(state.stopped.rules).toEqual([{ id: a, name: 'A acts', level: 'AUTO' }, { id: b, name: 'B asks', level: 'PROPOSE' }, { id: c, name: 'C asks', level: 'PROPOSE' }])
    expect((await ask(OTHER, 'GET', '/state')).body.stopped).toBeNull()

    // One is switched on by hand: it leaves the list. A second stop adds to the first one's list.
    await inside(MINE, () => db().automationRule.update({ where: { id: c }, data: { enabled: true } }))
    expect((await ask(MINE, 'GET', '/state')).body.stopped.rules.map((r: { id: string }) => r.id)).toEqual([a, b])
    await ask(MINE, 'POST', '/emergency-disable-all', {})
    const old = state.stopped.at
    state = (await ask(MINE, 'GET', '/state')).body
    expect(state.stopped.rules.map((r: { id: string }) => r.id)).toEqual([a, b, c])

    const at = state.stopped.at
    expect((await ask(MINE, 'POST', '/start-again', { stoppedAt: old, on: [{ id: a, level: 'AUTO' }] })).body).toMatchObject({ code: 'STALE_STOP' })
    for (const on of [[{ id: off, level: 'AUTO' }], [{ id: theirs, level: 'AUTO' }], [{ id: a, level: 'PROPOSE' }]]) expect((await ask(MINE, 'POST', '/start-again', { stoppedAt: at, on })).body).toMatchObject({ code: 'STALE_RULES' })
    expect(await onRules(MINE)).toEqual([])

    const presses = await Promise.all([1, 2].map(() => ask(MINE, 'POST', '/start-again', { stoppedAt: at, on: [{ id: a, level: 'AUTO' }, { id: b, level: 'PROPOSE' }] })))
    expect(presses.map((p) => p.status).sort()).toEqual([200, 409])
    expect(presses.find((p) => p.status === 200)!.body).toMatchObject({ started: 2, state: { stopped: null, actAtAuto: [{ id: a }] } })
    expect(await onRules(MINE)).toEqual(['A acts', 'B asks'])
  }, 60_000)

  it('🔴 Claude\'s stop keeps the list too', async () => {
    const a = await rule(MINE, 'A acts', 'AUTO')
    const { applyStop } = await import('../automation/automation-stop.service.js')
    await inside(MINE, () => applyStop('stop', 'rules', 'replenishment', undefined, 'a test', null))
    expect((await ask(MINE, 'GET', '/state')).body.stopped.rules).toEqual([{ id: a, name: 'A acts', level: 'AUTO' }])
  }, 60_000)
})
