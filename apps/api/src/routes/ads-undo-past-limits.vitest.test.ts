/**
 * "Take back" always goes: an old value that is past a limit of the person's own is asked about once, before anything of the press is written, and
 * with the yes exactly that old value goes back. For one change, for many of one press, for an upload and for a look of a rule. Whoever does not ask
 * (an engine, a rule) is refused as before.
 *
 * PGlite with the production schema and the real routes. The bounds are the real ones of the write gate; the gate itself is a recorder, because it
 * lets nothing through without a live account. Every id, name and number is made up.
 */
import { installAdsSavesForReader } from '../services/advertising/saves-for-reader.js'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import type { GateContext, GateDecision } from '../services/advertising/ads-write-gate.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never) as object), p) }) }
})
vi.mock('../services/outbound-destination.js', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveDestinations: async (_db: unknown, rows: unknown[]) => rows.map(() => ({ connectionId: null, reason: 'NO_ACCOUNT' })),
}))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: null,
  }
})
/** What the gate says besides the bounds; and each question it was asked. */
const gate = vi.hoisted(() => ({ cap: null as number | null, asked: [] as unknown[] }))
vi.mock('../services/advertising/ads-write-gate.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/advertising/ads-write-gate.js')>()),
  checkAdsWriteGate: async (ctx: GateContext): Promise<GateDecision> => {
    gate.asked.push(ctx)
    if (gate.cap !== null && ctx.payloadValueCents > gate.cap && ctx.manual === true && !ctx.confirmOwnLimits) { const reason = `payload value ${ctx.payloadValueCents}¢ exceeds cap ${gate.cap}¢ (TEST)`; return { allowed: false, deniedAt: 'needs_confirmation', reason, ownLimits: [{ limit: 'value_cap', reason }] } }
    return { allowed: true, mode: 'live', profileId: 'P-IT-TEST' }
  },
  logGateDeny: () => undefined, recordSuccessfulWrite: async () => undefined, recordCampaignLiveWrite: async () => undefined,
}))
vi.mock('../services/advertising/ads-api-client.js', () => {
  const update = async () => ({ ok: true, mode: 'live', rawResponse: {} })
  const listCampaignsV3 = async (_ctx: unknown, q: { campaignIds: string[] }) =>
    q.campaignIds.map((campaignId) => ({ campaignId, dynamicBidding: { strategy: 'LEGACY_FOR_SALES', placementBidding: [] } }))
  return { adsMode: () => 'live', updateCampaign: update, updateAdGroup: update, updateTarget: update, updateProductAd: update, updatePortfolio: update, listCampaignsV3 }
})

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, inside = <T>(work: () => Promise<T>) => withWorkspace(business, work), db = () => database.client as any
let app: FastifyInstance
const who = { owner: true }
const { rollbackByActionLogId } = await import('../services/advertising/rollback.service.js')
const send = async (method: 'POST' | 'PATCH', url: string, payload: object = {}) => { const r = await app.inject({ method, url: `/api${url}`, payload, headers: { 'x-test-user': 'kim' } }); return { status: r.statusCode, body: r.json() as any } }
const bid = async (id: string) => (await inside(() => db().adTarget.findUniqueOrThrow({ where: { id }, select: { bidCents: true } }))).bidCents, budget = async (id: string) => Number((await inside(() => db().campaign.findUniqueOrThrow({ where: { id }, select: { dailyBudget: true } }))).dailyBudget)
const limit = (id: string, data: object) => inside(() => db().campaign.update({ where: { id }, data })), undone = async (id: string) => (await inside(() => db().advertisingActionLog.findUniqueOrThrow({ where: { id }, select: { rolledBackAt: true } }))).rolledBackAt !== null
/** The bids go down as one press; then the limit of the person stands under the old ones. */
const lowered = async (c: string, bids: Record<string, number>) => { const r = await send('POST', '/advertising/ad-targets/bulk-bid', { entries: Object.entries(bids).map(([k, bidCents]) => ({ adTargetId: `${c}-${k}`, bidCents })), reason: 'test', applyImmediately: true }); return (r.body.outcomes as Array<{ actionLogId: string }>).map((o) => o.actionLogId) }

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: advertisingRoutes } = await import('./advertising.routes.js'), { default: keywordActionsRoutes } = await import('./keyword-actions.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { authUser: { id: 'kim' }, __rbacResolved: { isOwner: who.owner, permissions: new Set() } }); withWorkspace(business, done) })
  installAdsSavesForReader(app)
  await app.register(advertisingRoutes, { prefix: '/api' }); await app.register(keywordActionsRoutes, { prefix: '/api' }); await app.register((await import('./advertising-press.routes.js')).default, { prefix: '/api' }); await app.ready()
  await inside(async () => {
    for (const id of ['one', 'set', 'money', 'cap', 'file', 'run', 'track', 'rule']) {
      await db().campaign.create({ data: { id, name: `Test ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', externalCampaignId: `EXT-${id}`, dailyBudget: '20.00', dailyBudgetCurrency: 'EUR', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } })
      await db().adGroup.create({ data: { id: `${id}-g`, campaignId: id, name: `${id}-g`, externalAdGroupId: `EXT-${id}-g`, defaultBidCents: 40 } })
      for (const [k, bidCents] of [['a', 142], ['b', 60], ['c', 150]] as const) await db().adTarget.create({ data: { id: `${id}-${k}`, adGroupId: `${id}-g`, kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `test ${id} ${k}`, bidCents, externalTargetId: `EXT-${id}-${k}` } })
    }
  })
}, 180_000)
afterAll(async () => { await app?.close(); await database?.close() })
beforeEach(() => { gate.cap = null; gate.asked = [] })

describe('"Take back" to a value that is past a limit of the person now', () => {
  it('🔴 one bid: it is asked, nothing is written; with the yes exactly the old bid goes back, and the write says that it went past the limit', async () => {
    const [id] = await lowered('one', { a: 70 }); await limit('one', { maxBidCents: 70 })
    const first = await send('POST', `/advertising/changes/${id}/undo`); expect(first.status).toBe(409)
    expect(first.body).toMatchObject({ ok: false, reversed: 0, needsConfirmation: { changes: 1, currency: 'EUR', limits: [{ limit: 'entity_bounds', reason: expect.stringMatching(/^bid 142¢ exceeds the 70¢ ceiling/) }] } })
    expect([await bid('one-a'), await undone(id!)]).toEqual([70, false])
    const yes = await send('POST', `/advertising/changes/${id}/undo`, { confirmOwnLimits: true, bidCents: 999 }); expect(yes).toMatchObject({ status: 200, body: { ok: true, reversed: 1 } })
    expect([await bid('one-a'), await undone(id!)]).toEqual([142, true])
    const last = await inside(() => db().advertisingActionLog.findFirst({ where: { entityId: 'one-a' }, orderBy: { createdAt: 'desc' } })); expect(JSON.stringify(last.evidence)).toMatch(/sent past your bid or budget limit by user:kim/)
    const row = await inside(() => db().outboundSyncQueue.findUniqueOrThrow({ where: { id: last.outboundQueueId } })); expect(row.payload.confirmOwnLimits).toBe(true)
  })
  it('🔴 a press of three with two over the limit: one question with the count, and nothing of the press goes before the yes', async () => {
    const ids = await lowered('set', { a: 50, b: 50, c: 50 }); await inside(() => db().advertisingActionLog.updateMany({ where: { id: { in: ids } }, data: { executionId: 'press-test' } })); await limit('set', { maxBidCents: 70 })
    const first = await send('POST', `/advertising/changes/${ids[0]}/undo`); expect(first).toMatchObject({ status: 409, body: { reversed: 0, needsConfirmation: { changes: 2 } } }); expect([await bid('set-a'), await bid('set-b'), await bid('set-c')]).toEqual([50, 50, 50])
    expect((await send('POST', `/advertising/changes/${ids[0]}/undo`, { confirmOwnLimits: true })).body).toMatchObject({ ok: true, reversed: 3 }); expect([await bid('set-a'), await bid('set-b'), await bid('set-c')]).toEqual([142, 60, 150])
  })
  it('🔴 a budget, and a limit that only the gate knows (the most in one change)', async () => {
    const b = await send('PATCH', '/advertising/campaigns/money', { dailyBudget: 12, applyImmediately: true }); await limit('money', { maxBudgetCents: 1500 })
    const id = b.body.actionLogId as string, first = await send('POST', `/advertising/changes/${id}/undo`); expect(first).toMatchObject({ status: 409, body: { needsConfirmation: { changes: 1 } } }); expect(await budget('money')).toBe(12)
    await send('POST', `/advertising/changes/${id}/undo`, { confirmOwnLimits: true }); expect(await budget('money')).toBe(20)
    const [c] = await lowered('cap', { a: 40 }); gate.cap = 100; gate.asked = []
    expect(await send('POST', `/advertising/changes/${c}/undo`)).toMatchObject({ status: 409, body: { needsConfirmation: { limits: [{ limit: 'value_cap' }] } } }); expect(gate.asked[0]).toMatchObject({ manual: true, actor: 'user:kim', field: 'bid', intendedValueCents: 142, campaignId: 'cap' }); expect(await bid('cap-a')).toBe(40)
  })
  it('🔴 two budgets under one spend ceiling: each fits alone, both together do not. One question, and nothing goes back by half', async () => {
    await inside(async () => { for (const id of ['pair-1', 'pair-2']) await db().campaign.create({ data: { id, name: `Test ${id}`, type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', externalCampaignId: `EXT-${id}`, dailyBudget: '20.00', dailyBudgetCurrency: 'EUR', portfolioId: 'pf-test', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } }) })
    const cap = (dailyCapCents: number) => inside(() => db().adSpendCeiling.upsert({ where: { grain_scopeId: { workspaceId: LEGACY_WORKSPACE_ID, grain: 'PORTFOLIO', scopeId: 'pf-test' } }, create: { grain: 'PORTFOLIO', scopeId: 'pf-test', label: 'Test portfolio', dailyCapCents }, update: { dailyCapCents } }))
    const ids: string[] = []; for (const id of ['pair-1', 'pair-2']) ids.push((await send('PATCH', `/advertising/campaigns/${id}`, { dailyBudget: 12, applyImmediately: true })).body.actionLogId)
    await inside(() => db().advertisingActionLog.updateMany({ where: { id: { in: ids } }, data: { executionId: 'pair-press' } })); await cap(1000)
    const first = await send('POST', `/advertising/changes/${ids[0]}/undo`); expect(first).toMatchObject({ status: 409, body: { reversed: 0, needsConfirmation: { changes: 2, currency: 'EUR', limits: [{ limit: 'spend_ceiling', reason: 'raising this budget by €16.00 would take Test portfolio past its €10.00/day ceiling — €0.00 of increases already authorised today' }] } } })
    expect([await budget('pair-1'), await budget('pair-2')]).toEqual([12, 12]); await cap(1600); expect(await send('POST', `/advertising/changes/${ids[0]}/undo`)).toMatchObject({ status: 200, body: { reversed: 2 } }); expect([await budget('pair-1'), await budget('pair-2')]).toEqual([20, 20]); await inside(() => db().adSpendCeiling.deleteMany({}))
  })
  it('🔴 the same campaign twice in one press: its moves up count together under the ceiling, and none of them twice', async () => {
    const cap = (dailyCapCents: number) => inside(async () => { await db().adSpendCeiling.deleteMany({}); await db().adSpendCeiling.create({ data: { grain: 'PORTFOLIO', scopeId: 'pf-test', label: 'Test portfolio', dailyCapCents } }) })
    // One line has the budget and the state, so the two lines go back one by one: 12 → 15 → 20 is €8.
    const press = async (executionId: string) => { const ids: string[] = []; for (const body of [{ dailyBudget: 15, status: 'PAUSED' }, { dailyBudget: 12 }]) ids.push((await send('PATCH', '/advertising/campaigns/pair-1', { ...body, applyImmediately: true })).body.actionLogId); await inside(() => db().advertisingActionLog.updateMany({ where: { id: { in: ids } }, data: { executionId } })); return () => send('POST', `/advertising/changes/${ids[1]}/undo`) }
    // €16 of today are used by the test before: €24 fit under €25.
    const first = await press('twice-1'); await cap(2500); expect(await first()).toMatchObject({ status: 200, body: { reversed: 2 } }); expect(await budget('pair-1')).toBe(20)
    // €19 are used now (a line with a state is not counted there). Under €24 the first move fits and the second does not: one question, and nothing goes back by half.
    const second = await press('twice-2'); await cap(2400); expect(await second()).toMatchObject({ status: 409, body: { reversed: 0, needsConfirmation: { changes: 1, limits: [{ limit: 'spend_ceiling' }] } } }); expect(await budget('pair-1')).toBe(12)
    await inside(() => db().adSpendCeiling.deleteMany({})); expect(await second()).toMatchObject({ status: 200, body: { reversed: 2 } })
  })
  it('inside the limits nothing is asked', async () => { const [id] = await lowered('one', { b: 50 }); expect(await send('POST', `/advertising/changes/${id}/undo`)).toMatchObject({ status: 200, body: { reversed: 1 } }) })
  it('🔴 a change that no longer stands is refused as before: a yes puts nothing over a newer value', async () => {
    await limit('one', { maxBidCents: null }); const [id] = await lowered('one', { c: 65 }); await limit('one', { maxBidCents: 70 }); await inside(() => db().adTarget.update({ where: { id: 'one-c' }, data: { bidCents: 61 } }))
    for (const body of [{}, { confirmOwnLimits: true }]) { const r = await send('POST', `/advertising/changes/${id}/undo`, body); expect(r).toMatchObject({ status: 409, body: { changedSince: 1 } }); expect(r.body).not.toHaveProperty('needsConfirmation') }
    expect(await bid('one-c')).toBe(61)
  })
  it('🔴 a file, a look of a rule and the Keyword tracker ask the same way', async () => {
    const [f] = await lowered('file', { a: 50 }), [r] = await lowered('run', { a: 50 }), [k] = await lowered('track', { a: 50 }); await inside(async () => {
      await db().importJob.create({ data: { id: 'job-test', jobName: 'test', source: 'upload', fileKind: 'xlsx', targetEntity: 'adsBulksheet', columnMapping: {}, status: 'COMPLETED' } }); await db().advertisingActionLog.update({ where: { id: f }, data: { executionId: 'import:job-test' } })
      const rule = await db().automationRule.create({ data: { name: 'Too dear', trigger: 'SCHEDULE', domain: 'advertising' } }); await db().automationRuleExecution.create({ data: { id: 'look-test', ruleId: rule.id, status: 'SUCCESS', dryRun: false, startedAt: new Date(), finishedAt: new Date(), triggerData: {}, actionResults: [] } }); await db().advertisingActionLog.update({ where: { id: r }, data: { executionId: 'look-test' } })
      for (const id of ['file', 'run', 'track']) await db().campaign.update({ where: { id }, data: { maxBidCents: 70 } })
    })
    for (const [url, body, id] of [['/advertising/bulk/import/job-test/rollback', {}, 'file-a'], ['/advertising/actions/look-test/rollback', {}, 'run-a'], ['/advertising/keyword-actions/undo', { actionLogId: k }, 'track-a']] as const) {
      expect(await send('POST', url, body)).toMatchObject({ status: 409, body: { needsConfirmation: { changes: 1 } } }); expect(await bid(id)).toBe(50)
      expect((await send('POST', url, { ...body, confirmOwnLimits: true })).status).toBe(200); expect(await bid(id)).toBe(142)
    }
  })
  it('🔴 who does not ask is refused as before: no yes of a request makes one out of a rule', async () => {
    const [id] = await lowered('rule', { a: 50 }); await limit('rule', { maxBidCents: 70 })
    const r = await inside(() => rollbackByActionLogId({ actionLogId: id!, actor: 'automation:test' as never, reason: 'test', ownLimits: 'yes' })); expect(r).toMatchObject({ ok: false, reversed: 0, failed: 1 }); expect(r).not.toHaveProperty('needsConfirmation'); expect(await bid('rule-a')).toBe(50)
  })
})

describe('a person who may not see ad spend', () => {
  it('🔴 reads which limit it is, and no amount of it; whoever may see money reads both', async () => {
    await inside(async () => { await db().campaign.create({ data: { id: 'quiet', name: 'Test quiet', type: 'SP', adProduct: 'SPONSORED_PRODUCTS', marketplace: 'IT', externalCampaignId: 'EXT-quiet', dailyBudget: '20.00', dailyBudgetCurrency: 'EUR', startDate: new Date('2026-01-01T00:00:00Z'), liveBidWritesEnabled: true } }); await db().adGroup.create({ data: { id: 'quiet-g', campaignId: 'quiet', name: 'q', externalAdGroupId: 'EXT-quiet-g', defaultBidCents: 40 } }); for (const k of ['a', 'b']) await db().adTarget.create({ data: { id: `quiet-${k}`, adGroupId: 'quiet-g', kind: 'KEYWORD', expressionType: 'EXACT', expressionValue: `quiet ${k}`, bidCents: 142, externalTargetId: `EXT-quiet-${k}` } }) })
    const [id] = await lowered('quiet', { a: 50 }); await limit('quiet', { maxBidCents: 73, maxBudgetCents: 2100 })
    const asks = () => Promise.all([send('POST', `/advertising/changes/${id}/undo`), send('PATCH', '/advertising/ad-targets/quiet-b', { bidCents: 131, applyImmediately: true }), send('PATCH', '/advertising/campaigns/quiet', { dailyBudget: 37, applyImmediately: true }), send('POST', '/advertising/ad-targets/bulk-bid', { entries: [{ adTargetId: 'quiet-a', bidCents: 131 }, { adTargetId: 'quiet-b', bidCents: 60 }], reason: 'test' }), send('POST', '/advertising/keyword-actions/undo', { actionLogId: id })])
    const amounts = /\d+¢|€\s?\d|\b(142|131|73)\b/; for (const r of await asks()) expect(JSON.stringify(r.body)).toMatch(amounts)
    vi.stubEnv('NEXUS_RBAC_MODE', 'enforce'); who.owner = false
    try {
      const told = await asks(); for (const r of told) { expect(JSON.stringify(r.body.needsConfirmation)).toContain('It is past your bid or budget limit'); expect(JSON.stringify([r.body.needsConfirmation, r.body.error, r.body.reason, r.body.outcomes])).not.toMatch(amounts) }
      // Many changes in one press: each goes through its own route, so each answer inside is without amounts too.
      const press = await send('POST', '/advertising/press', { stopWindow: 'person', requests: [{ method: 'PATCH', path: '/api/advertising/ad-targets/quiet-b', body: { bidCents: 131 } }] })
      expect(press.body.answers[0].body.needsConfirmation.limits).toEqual([{ limit: 'entity_bounds', reason: 'It is past your bid or budget limit' }]); expect(JSON.stringify(press.body)).not.toMatch(amounts)
      expect(told.slice(0, 3).map((r) => r.body.reason ?? r.body.error)).toEqual(Array(3).fill('This goes past your bid or budget limit. It is your own limit, so you can send it anyway.'))
    } finally { vi.unstubAllEnvs(); who.owner = true }
  })
})
