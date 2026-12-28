/**
 * What the answer to a SAVE of the ads tells a person who may change them and not see their money: the bid of now, a limit, a cost. Real requests
 * on PostgreSQL (PGlite, production schema), business profiles ON, with the hooks of the server. One request shows both sides: what the server
 * wanted to say (`raw`, taken before every filter) and what this person got.
 *
 *   every save   each write of the route files that the ads pages use, with an answer, a refusal and an error made of amounts
 *   the main ones   with a real body: past a limit, changed since, a look before the save, and what is written stays whole
 *   the way of a press   the question about a limit, the yes, the 20 seconds, "Stop" and "Take back", all by a person who sees no amount
 *   a fault in the guard   the save counts, and the answer has no amount
 *
 * How it works: services/advertising/saves-for-reader.ts. Values are made up.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { financialFilterHook } from '../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../lib/auth/rbac.js'
import { withWorkspace } from '../lib/workspace-context.js'
import { installAdsSavesForReader, OWN, savedFor } from '../services/advertising/saves-for-reader.js'
import { fillMoneyWorld, isMoney, LEFT, NOBODY, NOW, ofMargin, OWNER, SPENT, walk } from '../test-support/ads-money-rights.js'
import { fillMorePages } from '../test-support/ads-money-rights-more.js'
import { formulaDatabase } from '../test-support/formula-database.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return { addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })), outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue, readinessQueue: queue, agentPlanQueue: queue, queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() }, getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}), getRedisRuntimeStatus: () => ({ configured: true, status: 'ready' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(), redis: null }
})
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_k: string, _t: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))

const A = 'ads_money_saves', all = (...more: string[]): ResolvedPermissions => ({ isOwner: false, permissions: new Set<string>([...NOBODY.permissions, FEATURES.adsAutomationManage, FEATURES.adsBudgetsEdit, FEATURES.adsBidsEdit, ...more]) })
/** They may change campaigns, bids, budgets and rules, and see no money. The same with the money of the ads, and with all of it. */
const BLIND = all(), SPEND = all(FIELDS.financialsAdspendView), BOTH = all(FIELDS.financialsAdspendView, FIELDS.financialsMarginsView)
type Method = 'POST' | 'PUT' | 'PATCH' | 'DELETE'
let who = OWNER, raw: unknown
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: A, actorUserId: null, membershipId: null, roleKeys: [] }, work), db = () => database.client as any
/** The server of the tests: the person of the request, what the server wants to say, then the two filters that index.ts puts in front of every route. */
function server(before?: (app: FastifyInstance) => void, guard: (app: FastifyInstance) => void = installAdsSavesForReader): FastifyInstance {
  const app = Fastify({ exposeHeadRoutes: false })
  app.addHook('onRequest', (request, _reply, done) => { (request as any).__rbacResolved = who; (request as any).authUser = { id: 'u1', roleKeys: [], permissionsVersion: 1 }; if (database) void inside(async () => done()); else done() })
  app.addHook('preSerialization', async (_request, _reply, payload) => { raw = JSON.parse(JSON.stringify(payload ?? null)); return payload })
  app.addHook('preSerialization', financialFilterHook); guard(app); before?.(app)
  return app
}
beforeAll(() => { vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1') })
afterAll(() => { vi.unstubAllEnvs() })

describe('every save of the ads', () => {
  /** The route files whose addresses the ads pages save to. */
  const FILES = readdirSync(__dirname).filter((f) => /^(advertising|ebay-ads|keyword-actions|marketing-os).*\.routes\.ts$/.test(f)), SECRET = /7129|4273|713[.,]17|427[.,]31|8[.,]37|\b(71|42)\b/
  const SAYS = {
    answer: { ok: true, count: 3, id: 'c1', name: 'Budget 71', bidCents: 7129, wouldBeCents: 4273, dailyBudget: '713.17', budgets: 2, rate: { ratePct: 8.37 }, limits: [{ field: 'highest_bid', from: 7129, to: 4273 }], bidsCents: [7129, 4273], note: '3 of 71¢ bids went from €713.17 to €427.31', change: { field: 'dailyBudget', from: '713.17', to: '427.31', by: 'u1' }, changed: { unit: 'bid', now: 7129, next: 4273, stamp: 'n.abc' } },
    refusal: { ok: false, error: 'This goes past your bid or budget limit: bid 7129¢ exceeds the 4273¢ ceiling', needsConfirmation: { limits: [{ limit: 'entity_bounds', reason: 'bid 7129¢ exceeds the 4273¢ ceiling' }] } },
  }
  let app: FastifyInstance, open: FastifyInstance, say: keyof typeof SAYS | 'thrown' = 'answer'
  const found: Array<[Method, string]> = [], asked = (on: FastifyInstance, method: Method, url: string, as: ResolvedPermissions) => { who = as; return on.inject({ method, url: url.replace(/:\w+/g, 'x'), ...(method === 'DELETE' ? {} : { payload: {} }) }) }
  const send = async (method: Method, url: string, as: ResolvedPermissions) => { const r = await asked(app, method, url, as); return { status: r.statusCode, text: r.body } }
  beforeAll(async () => {
    const stub = (list?: typeof found) => (a: FastifyInstance) => a.addHook('onRoute', (route) => {
      for (const m of [route.method].flat()) if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') list?.push([m as Method, route.url])
      // Only the way of the answer is looked at here: no route does its work, and none asks for a body.
      if ([route.method].flat().some((m) => m !== 'GET')) { route.preHandler = undefined; route.schema = undefined; route.handler = async (_request, reply) => { if (say === 'thrown') throw Object.assign(new Error('a bid of 7129¢ is above your CPC ceiling of 4273¢'), { statusCode: 422 }); if (say === 'refusal') void reply.code(409); return structuredClone(SAYS[say]) } }
    })
    // The same server twice: as it is, and without the guard.
    app = server(stub(found)); open = server(stub(), () => {})
    for (const on of [app, open]) { for (const f of FILES) await on.register((await import(/* @vite-ignore */ `./${f.replace(/\.ts$/, '.js')}`)).default, { prefix: '/api' }); await on.ready() }
  }, 300_000)
  afterAll(async () => { await app?.close(); await open?.close() })

  it('🔴 no answer, no refusal and no error of any of them has an amount; counts, names and ids stay', async () => {
    expect(found.length).toBeGreaterThan(350); const leaks: string[] = []
    // The bidding engine tells what it did: a program with a key of its own, and no page.
    const people = found.filter(([, url]) => !url.startsWith('/api/internal/'))
    for (const [method, url] of people) for (const x of ['answer', 'refusal', 'thrown'] as const) {
      if (x === 'answer' && OWN.test(url)) continue // what a person keeps for themselves: the next test
      say = x; const { status, text } = await send(method, url, BLIND), told = text.replace(/"name":"[^"]*"/, '')
      if (status === 403) continue // closed from top to bottom without the right: a file of bids and budgets
      if (SECRET.test(told)) leaks.push(`${method} ${url} (${x}): ${text.slice(0, 200)}`)
      if (x === 'answer') expect([url, JSON.parse(text)]).toEqual([url, expect.objectContaining({ ok: true, count: 3, id: 'c1', name: 'Budget 71', budgets: 2 })])
    }
    expect(leaks).toEqual([])
  }, 120_000)
  it('what a person keeps for themselves comes back whole, as its read gives it: the page goes on with it', async () => {
    const own = found.filter(([m, url]) => m !== 'DELETE' && OWN.test(url)); say = 'answer'
    expect([...new Set(own.map(([, url]) => url.replace(/^\/api\/advertising\//, '').replace(/\/:id.*$/, '')))].sort()).toEqual(['makers/drafts', 'places/picks', 'product-sets', 'rank-templates', 'reporting/custom-metrics', 'reporting/saved', 'reporting/schedules', 'reporting/shares', 'reporting/views', 'rule-templates'])
    for (const [method, url] of own) expect([url, JSON.parse((await send(method, url, BLIND)).text)]).toEqual([url, expect.objectContaining({ wouldBeCents: 4273, note: SAYS.answer.note })])
  })
  it('it says which limit it is, and what a yes would do now is read again', async () => {
    say = 'refusal'; expect(JSON.parse((await send('PATCH', '/api/advertising/campaigns/x', BLIND)).text)).toEqual({ ok: false, error: 'This goes past your bid or budget limit. It is your own limit, so you can send it anyway.', needsConfirmation: { limits: [{ limit: 'entity_bounds', reason: 'It is past your bid or budget limit' }] } })
    say = 'answer'; expect(JSON.parse((await send('POST', '/api/advertising/suggestions/bulk', BLIND)).text).changed).toEqual({ unit: 'bid', stamp: 'n.abc' })
    say = 'thrown'; expect(JSON.parse((await send('PATCH', '/api/advertising/campaigns/x', BLIND)).text)).toMatchObject({ statusCode: 422, message: 'a bid of … is above your CPC ceiling of …' })
  })
  it('🔴 who may see the money gets every answer letter for letter as without the guard: status, body and headers', async () => {
    for (const as of [OWNER, BOTH]) for (const x of ['answer', 'refusal', 'thrown'] as const) for (const [method, url] of found) {
      say = x; const now = await asked(app, method, url, as), was = await asked(open, method, url, as), whole = (r: typeof now) => { const { date: _date, ...headers } = r.headers; return [method, url, r.statusCode, r.body, headers] }
      expect(whole(now)).toEqual(whole(was))
    }
    say = 'answer'; expect(JSON.parse((await send('PATCH', '/api/advertising/campaigns/x', BOTH)).text)).toEqual(SAYS.answer)
  }, 240_000)
  it('the server has the guard in front of its routes, behind the filter of all answers', () => {
    const lines = readFileSync(join(__dirname, '../index.ts'), 'utf8'), at = (text: string) => { expect([text, lines.split(text).length]).toEqual([text, 2]); return lines.indexOf(text) }
    expect(at("app.addHook('preSerialization', financialFilterHook);")).toBeLessThan(at('installAdsSavesForReader(app);')); expect(at('installAdsSavesForReader(app);')).toBeLessThan(at('registerCommandIdempotency(app);'))
  })
})

/** What a person typed has no place here either: `money`: the server wanted to say an amount, so the line proves something. */
type Save = [says: 'money' | 'none', what: string, method: Method, url: string, body: object]
const at = (id: string) => `/advertising/${id}`
const SAVES: Save[] = [
  ['money', 'a budget past the highest one', 'PATCH', at('campaigns/words'), { dailyBudget: 999.99, applyImmediately: true }],
  ['money', 'a budget that somebody changed meanwhile', 'PATCH', at('campaigns/words'), { dailyBudget: 700, expectedDailyBudget: 555.55 }],
  ['money', 'limits of a campaign that cross', 'PATCH', at('campaigns/words/guardrails'), { minBudgetCents: 95_000 }],
  ['money', 'one limit of a campaign', 'PATCH', at('campaigns/words/guardrails'), { maxWritesPerDay: 5 }],
  ['money', 'a bid past the highest one', 'PATCH', at('ad-targets/t-words'), { bidCents: 9_000, applyImmediately: true }],
  ['money', 'many bids past it', 'POST', at('ad-targets/bulk-bid'), { entries: [{ adTargetId: 't-words', bidCents: 9_000 }] }],
  ['money', 'the start bid of an ad group', 'PATCH', at('ad-groups/g-words'), { defaultBidCents: 9_000, applyImmediately: true }],
  ['money', 'money from one campaign to another, more than it has', 'POST', at('budget-transfer'), { fromId: 'cups', toId: 'words', cents: 42_700 }],
  ['money', 'money from one campaign to another, past the highest budget', 'POST', at('budget-transfer'), { fromId: 'cups', toId: 'words', cents: 30_000 }],
  ['money', 'budgets of the page Budgets', 'POST', at('money-pages/set-budgets'), { changes: [{ id: 'words', budget: 999, saw: 713.17 }, { id: 'cups', budget: 400, saw: 399 }] }],
  ['money', 'pay less for the places', 'POST', at('money-pages/pay-less'), { campaigns: [{ id: 'words', best: 'top', saw: { middleBidCents: 1, pct: 0 } }], lessPct: 20 }],
  ['none', 'the places', 'POST', at('money-pages/set-places'), { changes: [{ id: 'words', top: 30 }] }],
  ['money', 'budgets of the month, many at once', 'POST', at('budget-manager/scenario/commit'), { changes: [{ entityId: 'words', kind: 'budget', budgetCents: 99_900 }] }],
  ['money', 'a limit of a market', 'PUT', at('spend-ceilings'), { grain: 'MARKET', scopeId: 'IT', label: 'Italy', enabled: true }],
  ['money', 'back to what it was, and it moved', 'POST', at('changes/log-bid/undo'), {}],
  ['none', 'a yes to a question of a rule that is another one now', 'POST', at('suggestions/bulk'), { ops: [{ id: 's1', kind: 'apply', shown: { now: 1, next: 2, stamp: 'n.other' } }] }],
  ['none', 'a yes to a question about a budget', 'POST', at('suggestions/bulk'), { ops: [{ id: 's3', kind: 'apply', shown: { stamp: 'n.other' } }] }],
  ['none', 'the plan of page one', 'PATCH', at('coverage-sets/page-one'), { enabled: false }],
  ['none', 'one search of page one', 'PATCH', at('coverage-terms/term-1'), { enabled: false }],
  ['money', 'a budget schedule', 'PATCH', at('budget-schedules/plan'), { enabled: false }],
  ['money', 'an hourly plan', 'PATCH', at('rank-schedule-groups/hours'), { name: 'Test hours 2' }],
  ['money', 'a rule', 'PATCH', at('automation-rules/r-bid'), { name: 'Test bids 2' }],
  ['money', 'a plan of the month', 'POST', at('budget-manager/plans'), { marketplace: 'IT', month: '2026-03', stopOverSpend: true }],
  ['none', 'the numbers of a search', 'POST', at('harvest/numbers'), { items: [{ id: 'one~two', term: 'tea cup blue', adGroupIds: ['g-cups'] }] }],
  ['money', 'the shared money', 'POST', at('budget-pools/pool/rebalance'), {}],
  ['money', 'the month limit of eBay', 'POST', '/ebay-ads/automation/ceilings', { marketplace: 'EBAY_IT', monthlyCapCents: 60_037 }],
  ['money', 'how far Nexus may go on eBay', 'PUT', '/ebay-ads/campaigns/keys/automation-policy', { bidCapCents: 5_009 }],
  ['none', 'a budget at eBay', 'POST', '/ebay-ads/campaigns/keys/budget', { dailyBudgetCents: 45_007 }],
]
describe('the main ones, with a real body', () => {
  let app: FastifyInstance
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW }); database = await formulaDatabase(); await database.db.query(`SET TIME ZONE 'UTC'`)
    await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [A])
    await inside(async () => {
      await fillMoneyWorld(db()); await fillMorePages(db())
      await db().campaign.updateMany({ where: { id: { in: ['words', 'cups'] } }, data: { liveBidWritesEnabled: true } }); await db().campaign.update({ where: { id: 'words' }, data: { minBidCents: 1_013, maxBidCents: 6_737 } })
      await db().adSpendCeiling.create({ data: { grain: 'MARKET', scopeId: 'IT', label: 'Italy', dailyCapCents: 71_317, enabled: true } })
    })
    app = server(); for (const f of ['advertising', 'advertising-intel', 'advertising-ai', 'advertising-harvest', 'advertising-money-pages', 'keyword-actions', 'ebay-ads']) await app.register((await import(/* @vite-ignore */ `./${f}.routes.js`)).default, { prefix: '/api' })
    await app.ready()
  }, 300_000)
  afterAll(async () => { vi.useRealTimers(); await app?.close(); await database?.close() }, 60_000)

  it.each(SAVES)('%s: %s', async (says, _what, method, url, payload) => {
    who = BLIND; raw = undefined; const r = await app.inject({ method, url: `/api${url}`, payload }), told = r.json() as unknown, amounts = new Set<number>([...SPENT, ...LEFT]), seen: string[] = []
    if (process.env.SHOW) console.log(`${method} ${url} ${r.statusCode}\n  raw  ${JSON.stringify(raw)?.slice(0, 900)}\n  told ${r.body.slice(0, 900)}`)
    expect(r.statusCode, r.body).not.toBe(500)
    let wanted = false
    walk(raw, (k, v, path) => { if (typeof v === 'number' && (isMoney(k) || ofMargin(k, path))) { wanted = true; if (v >= 1_000) amounts.add(Math.round(v)) } if (typeof v === 'string' && /[€£$]\s?\d|\d\s?¢/.test(v)) wanted = true })
    expect(wanted, `the server wanted to say no amount: ${JSON.stringify(raw)?.slice(0, 300)}`).toBe(says === 'money')
    walk(told, (k, v, path) => {
      if (v == null || typeof v === 'boolean' || path === 'rule.maxValueCentsEur' /* a limit that a person typed into the rule, as its read gives it */) return
      if ((isMoney(k) || ofMargin(k, path)) && /^\s*-?\d/.test(String(v))) seen.push(`${path} = ${String(v)}`)
      if (typeof v === 'number' && amounts.has(Math.abs(Math.round(v)))) seen.push(`${path} is an amount: ${v}`)
      if (typeof v === 'string' && /[€£$]\s?\d|\d\s?¢/.test(v)) seen.push(`${path} says: ${v}`)
    })
    expect(seen).toEqual([])
  }, 60_000)
  it('🔴 only the answer: what was stored has its amounts', async () => {
    const [words, cap, set] = await inside(() => Promise.all([db().campaign.findUnique({ where: { id: 'words' } }), db().adSpendCeiling.findFirst({ where: { scopeId: 'IT' } }), db().keywordCoverageSet.findUnique({ where: { id: 'page-one' } })]))
    expect(words).toMatchObject({ minBudgetCents: 31_337, maxBudgetCents: 91_373, minBidCents: 1_013, maxBidCents: 6_737 }); expect(cap).toMatchObject({ dailyCapCents: 71_317, enabled: true }); expect(set).toMatchObject({ dailySpendCapCents: 28_019, enabled: false })
  })
  it('who sees the money of the ads reads what the server says', async () => {
    who = SPEND; const r = await app.inject({ method: 'PATCH', url: `/api${at('ad-targets/t-words')}`, payload: { bidCents: 9_000, applyImmediately: true } }); expect(r.json()).toEqual(raw); expect(r.body).toMatch(/9000¢/)
  })

  describe('the way of a press, by a person who sees no amount', () => {
    const put = async (method: Method, url: string, payload: object) => { who = BLIND; const r = await app.inject({ method, url: `/api${url}`, payload }); return { status: r.statusCode, body: r.json() as any, text: r.body } }
    const bid = async (id: string) => (await inside(() => db().adTarget.findUniqueOrThrow({ where: { id } }))).bidCents as number, AMOUNT = /[€£$]\s?\d|\d\s?¢|\b(9000|6737|4100|3719)\b/
    /** A new press has a new id, also "Send anyway". */
    const press = (n: number) => `7a1f5f0e-6d3a-4c7e-9a51-3f2f6d8f1a0${n}`
    it('🔴 past a limit: they read which one it is, say yes, and it waits 20 seconds with all that "Stop" needs', async () => {
      const body = { bidCents: 9_000, stopWindow: 'person', pressId: press(1) }, first = await put('PATCH', at('ad-targets/t-words'), body)
      expect(first).toMatchObject({ status: 409, body: { ok: false, error: 'This goes past your bid or budget limit. It is your own limit, so you can send it anyway.', needsConfirmation: { limits: [{ limit: 'entity_bounds', reason: 'It is past your bid or budget limit' }] } } }); expect(await bid('t-words')).toBe(3_719)
      const yes = await put('PATCH', at('ad-targets/t-words'), { ...body, pressId: press(2), confirmOwnLimits: true }), said = raw as Record<string, unknown>
      expect([yes.status, yes.body.ok, await bid('t-words')]).toEqual([200, true, 9_000]); expect(yes.text).not.toMatch(AMOUNT)
      for (const k of ['outboundQueueId', 'actionLogId', 'bidHistoryIds']) expect([k, yes.body[k]]).toEqual([k, said[k]])
      expect(yes.body, yes.text).toMatchObject({ pressId: press(2), outboundQueueId: expect.any(String), stopUntil: expect.any(String) }); expect(Date.parse(yes.body.stopUntil) - NOW.getTime()).toBeGreaterThan(15_000)
      const stop = await put('POST', at('mutations/stop'), { pressId: press(2) }); expect([stop.status, stop.body, await bid('t-words')]).toEqual([200, raw, 3_719])
    })
    it('🔴 "Take back" past a limit: one question that names it, the yes, and the old bid stands there again', async () => {
      const down = await put('POST', at('ad-targets/bulk-bid'), { entries: [{ adTargetId: 't-words', bidCents: 1_500 }], applyImmediately: true }); expect([down.status, await bid('t-words')]).toEqual([200, 1_500])
      const id = down.body.outcomes[0].actionLogId as string; await inside(() => db().campaign.update({ where: { id: 'words' }, data: { maxBidCents: 2_000 } }))
      const ask = await put('POST', at(`changes/${id}/undo`), {}); expect(ask).toMatchObject({ status: 409, body: { reversed: 0, needsConfirmation: { changes: 1, limits: [{ limit: 'entity_bounds', reason: 'It is past your bid or budget limit' }] } } }); expect(ask.text).not.toMatch(AMOUNT); expect(await bid('t-words')).toBe(1_500)
      const back = await put('POST', at(`changes/${id}/undo`), { confirmOwnLimits: true }); expect(back).toMatchObject({ status: 200, body: { ok: true, reversed: 1 } }); expect(back.text).not.toMatch(AMOUNT); expect(await bid('t-words')).toBe(3_719)
    })
  })
  it('🔴 a fault in the guard: the save counts, its answer says so, and has no amount; the person with the right notices nothing', async () => {
    for (const shape of [() => { throw new Error('made up') }, (a: unknown) => { (a as any).self = a; throw new Error('made up') }] as Array<typeof savedFor>) {
      const broken = server(undefined, (a) => installAdsSavesForReader(a, shape)); await broken.register((await import('./advertising.routes.js')).default, { prefix: '/api' }); await broken.ready()
      try {
        const n = Math.floor(NOW.getTime() / 1000) % 7 + (shape.length ? 20 : 40), url = `/api${at('campaigns/words/guardrails')}`; who = BLIND
        const r = await broken.inject({ method: 'PATCH', url, payload: { maxWritesPerDay: n } }); expect([r.statusCode, r.json().ok]).toEqual([200, true]); expect(r.body).not.toMatch(/\d{2}/)
        const no = await broken.inject({ method: 'PATCH', url: `/api${at('ad-targets/t-words')}`, payload: { bidCents: 9_000, applyImmediately: true } }); expect([no.statusCode, no.json().ok]).toEqual([409, false]); expect(no.body).not.toMatch(/9000|2000|¢\d|\d¢/); expect(no.json().error).toEqual(expect.any(String))
        who = OWNER; const all = await broken.inject({ method: 'PATCH', url, payload: { maxWritesPerDay: n } }); expect(all.json()).toMatchObject({ ok: true, maxWritesPerDay: n, minBudgetCents: 31_337 })
      } finally { await broken.close() }
    }
  }, 120_000)
})
