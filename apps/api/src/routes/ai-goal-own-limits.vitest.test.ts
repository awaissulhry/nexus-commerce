/**
 * The first bids of a new AI goal and the person's own limits, through the real route and the real database (PGlite): a limit holds
 * the campaigns of its own product and no other. Budgets separate = own campaigns for each product, each inside of its own limits; one
 * budget for all = shared campaigns, inside of the strictest of all. What is built is what the look showed. Made-up names and
 * numbers; Amazon is the sandbox, nothing leaves Nexus.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', async () => {
  const { contextualDatabase } = await import('../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_t, p) => Reflect.get((wrapped ??= contextualDatabase(database.client as never) as object), p) }) }
})
vi.mock('../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []), getJob: vi.fn(async () => null), getJobCounts: vi.fn(async () => ({})) }
  return {
    addJobSafely: vi.fn(async () => ({ enqueued: false, skipped: true })),
    outboundSyncQueue: queue, channelSyncQueue: queue, readCacheQueue: queue, searchIndexQueue: queue, bulkJobQueue: queue, adsSyncQueue: queue,
    queueEvents: { on: vi.fn() }, channelSyncQueueEvents: { on: vi.fn() },
    getQueueStats: vi.fn(async () => ({})), initializeQueue: vi.fn(async () => true), closeQueue: vi.fn(async () => {}),
    getRedisRuntimeStatus: () => ({ configured: false, status: 'not-initialized' }), resolveRedisTarget: vi.fn(), resetEnqueueCircuitForTests: vi.fn(),
    redis: { connection: null },
  }
})
vi.mock('../services/advertising/ads-cache.js', () => ({ cached: async (_key: string, _ttl: number, work: () => Promise<unknown>) => work(), peekCached: async () => undefined, putCached: () => undefined, flushAdsCache: async () => undefined }))
vi.mock('../services/advertising/ads-write-gate.js', async (importOriginal) => ({
  ...(await importOriginal<object>()), checkAdsWriteGate: async () => ({ allowed: true, mode: 'sandbox', profileId: 'P-TEST' }), logGateDeny: () => undefined,
}))
/** Where a start breaks off with an error of the program, as when the database does not answer: '' nowhere. `ends`: where its server ends, so it never comes back. */
const broken = vi.hoisted(() => ({ at: '', ends: '', ended: false }))
const maybeEnds = vi.hoisted(() => async (b: { ends: string; ended: boolean }, at: string) => { if (b.ends === at) { b.ended = true; await new Promise(() => undefined) } })
const RAW = "Invalid `prisma.adBidPolicy.findMany()` invocation: can't reach database server"
vi.mock('../services/advertising/ai-goal-start-band.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/advertising/ai-goal-start-band.js')>()
  return { ...real, goalStartBands: async (...a: Parameters<typeof real.goalStartBands>) => { if (broken.at === 'limits') throw new Error(RAW); return real.goalStartBands(...a) } }
})
vi.mock('../services/advertising/ads-launch-checks.service.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/advertising/ads-launch-checks.service.js')>()
  return { ...real, launchChecks: async (...a: Parameters<typeof real.launchChecks>) => { await maybeEnds(broken, 'checks'); if (broken.at === 'checks') throw new Error(RAW); return real.launchChecks(...a) } }
})
vi.mock('../services/advertising/makers/goes-on.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/advertising/makers/goes-on.js')>()
  return {
    ...real,
    whatStands: async (...a: Parameters<typeof real.whatStands>) => { await maybeEnds(broken, 'look'); return real.whatStands(...a) },
    launchWrites: async (...a: Parameters<typeof real.launchWrites>) => { const w = await real.launchWrites(...a); let n = 0; return { ...w, createCampaignLocal: async (...c: Parameters<typeof w.createCampaignLocal>) => { if (++n === 3) await maybeEnds(broken, 'third campaign'); return w.createCampaignLocal(...c) } } },
    ruleOf: async (...a: Parameters<typeof real.ruleOf>) => { await maybeEnds(broken, 'rules'); return real.ruleOf(...a) },
  }
})
// Every word is planned at €0.40, and so is the start of the automatic groups.
vi.mock('../services/advertising/ads-bid-suggest.service.js', () => ({ suggestBids: async (q: { keywords: string[] }) => ({ suggestions: q.keywords.map((keyword) => ({ keyword, suggestedBidCents: 40 })), accountMedianCpcCents: 40 }) }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
interface Camp { setLabel: string; role: string; name: string; startBidCents: number; seeds: Array<{ bidCents: number }>; autoGroups: Array<{ bidEur: number }>; held: Array<{ side: string }> }
interface Plan { campaigns: Camp[]; startHeld: Array<{ side: string; fromCents: number; toCents: number; place: string; label: string; of: string | null }>; crossed: object[] }
let app: FastifyInstance

const PRODUCTS = [{ productId: 'gl-red', asin: 'B0TESTRED1', sku: 'LAMP-RED', name: 'Red lamp', budgetCents: 1000 }, { productId: 'gl-blue', asin: 'B0TESTBLU1', sku: 'LAMP-BLUE', name: 'Blue lamp', budgetCents: 1000 }]
const goal = (over: object = {}) => ({ name: 'Lamps', aiTarget: 'SALES', budgetMode: 'STRICT', totalBudgetCents: 2000, products: PRODUCTS, seedKeywords: ['reading lamp'], excludeKeywords: [], productTargets: ['B0RIVAL001'], excludeAsins: [], marketplace: 'DE', portfolioId: null, ...over })
const look = async (over: object = {}): Promise<{ scaffold: Plan; checks: { warnings: string[] } }> => {
  const r = await app.inject({ method: 'POST', url: '/api/advertising/ai-goals/preview', payload: goal(over) })
  expect(r.statusCode, r.body.slice(0, 300)).toBe(200)
  return r.json()
}
/** The first bids of the campaigns of one product (or of all together): the word, the four automatic groups, the page of another product. */
const bidsOf = (p: Plan, label: string) => {
  const of = (role: string) => p.campaigns.find((c) => c.setLabel === label && c.role === role)!
  return { word: of('PERF').seeds[0]!.bidCents, groups: of('AUTO').autoGroups.map((g) => Math.round(g.bidEur * 100)), page: of('PAT').startBidCents }
}
const PLANNED = { word: 40, groups: [40, 44, 26, 24], page: 75 }

/** A limit of the ads settings: of a product, or of the whole market (scope '*'). */
const setting = (market: string, scopeId: string, label: string, limit: { minBidCents?: number; maxBidCents?: number }) =>
  inside(() => database.client.adsStrategy.create({ data: { market, level: scopeId === '*' ? 'MARKET' : 'PRODUCT', scopeId, label, updatedBy: 'test', ...limit } }))
/** An older limit: of a market, or of a whole line of products. */
const policy = (grain: 'MARKET' | 'LINE', scopeId: string, label: string, limit: { minBidCents?: number; maxBidCents?: number }) =>
  inside(() => database.client.adBidPolicy.create({ data: { grain, scopeId, label, ...limit } }))

beforeAll(async () => {
  database = await formulaDatabase()
  const { default: routes } = await import('./advertising-ai.routes.js')
  app = Fastify()
  app.addHook('preHandler', (request, _reply, done) => { Object.assign(request, { __rbacResolved: { isOwner: true, permissions: new Set() } }); withWorkspace(business, done) })
  await app.register(routes, { prefix: '/api' })
  await app.ready()
  await inside(async () => {
    const product = (id: string, sku: string, over: object = {}) => database.client.product.create({ data: { id, sku, name: sku, basePrice: '30.00', ...over } as never })
    await database.client.amazonAdsConnection.create({ data: { profileId: 'P-TEST', marketplace: 'DE', region: 'EU', accountLabel: 'Test DE', mode: 'sandbox', isActive: true } as never })
    await product('gl-red-line', 'LAMP-RED-LINE', { isParent: true }); await product('gl-blue-line', 'LAMP-BLUE-LINE', { isParent: true })
    await product('gl-red', 'LAMP-RED', { parentId: 'gl-red-line', amazonAsin: 'B0TESTRED1' }); await product('gl-blue', 'LAMP-BLUE', { parentId: 'gl-blue-line', amazonAsin: 'B0TESTBLU1' }); await product('gl-one', 'LAMP-ONE', { amazonAsin: 'B0TESTONE1' })
  })
}, 240_000)
afterEach(() => inside(async () => { await database.client.adsStrategy.deleteMany({}); await database.client.adBidPolicy.deleteMany({}) }))
afterAll(async () => { await app?.close(); await database?.close() }, 30_000)

describe('each product its own budget: its own campaigns, its own limits', () => {
  it('without any limit every bid stands as it was planned, and nothing is said', async () => {
    const { scaffold: p } = await look()
    expect([bidsOf(p, 'B0TESTRED1'), bidsOf(p, 'B0TESTBLU1'), p.startHeld]).toEqual([PLANNED, PLANNED, []])
  })
  it('🔴 a lowest bid of one product lifts that product only', async () => {
    await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 60 })
    const { scaffold: p } = await look()
    expect(bidsOf(p, 'B0TESTRED1')).toEqual({ word: 60, groups: [60, 60, 60, 60], page: 75 })
    expect(bidsOf(p, 'B0TESTBLU1')).toEqual(PLANNED)
    expect(p.startHeld).toEqual([{ side: 'min', fromCents: 24, toCents: 60, place: 'product', label: 'Red lamp', of: 'B0TESTRED1' }])
    expect(p.campaigns.map((c) => [c.setLabel, c.role, c.held.map((h) => h.side)])).toEqual([
      ['B0TESTRED1', 'AUTO', ['min']], ['B0TESTRED1', 'RESEARCH', ['min']], ['B0TESTRED1', 'PERF', ['min']], ['B0TESTRED1', 'PAT', []],
      ['B0TESTBLU1', 'AUTO', []], ['B0TESTBLU1', 'RESEARCH', []], ['B0TESTBLU1', 'PERF', []], ['B0TESTBLU1', 'PAT', []],
    ])
  })
  it('🔴 a highest bid of one product holds that product only: the other is not pushed under its own lowest bid', async () => {
    await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 60 }); await setting('DE', 'gl-blue', 'Blue lamp', { maxBidCents: 30 })
    const { scaffold: p } = await look()
    expect(bidsOf(p, 'B0TESTRED1')).toEqual({ word: 60, groups: [60, 60, 60, 60], page: 75 })
    expect(bidsOf(p, 'B0TESTBLU1')).toEqual({ word: 30, groups: [30, 30, 26, 24], page: 30 })
    expect(p.startHeld.map((h) => [h.side, h.toCents, h.label, h.of])).toEqual([['min', 60, 'Red lamp', 'B0TESTRED1'], ['max', 30, 'Blue lamp', 'B0TESTBLU1']])
  })
  it('🔴 a market with a limit, and a line with one of its own: the line holds its own product, the market the other', async () => {
    await policy('MARKET', 'IT', 'Italy', { minBidCents: 25, maxBidCents: 70 }); await policy('LINE', 'gl-red-line', 'Red lamps', { minBidCents: 50, maxBidCents: 90 })
    const { scaffold: p, checks } = await look({ marketplace: 'IT' })
    expect(bidsOf(p, 'B0TESTRED1')).toEqual({ word: 50, groups: [50, 50, 50, 50], page: 75 })
    expect(bidsOf(p, 'B0TESTBLU1')).toEqual({ word: 40, groups: [40, 44, 26, 25], page: 70 })
    // The line takes the place of the market, for later changes too: no warning about the market's limit.
    expect(checks.warnings.filter((w) => /bid policy/.test(w))).toEqual([])
    // The same goal in a market without a limit: only the line holds.
    const de = (await look()).scaffold
    expect([bidsOf(de, 'B0TESTRED1').word, bidsOf(de, 'B0TESTBLU1')]).toEqual([50, PLANNED])
  })
  it('🔴 a limit of the line and one of the product at once: the stricter one on each side, for this product only', async () => {
    await policy('LINE', 'gl-red-line', 'Red lamps', { minBidCents: 50, maxBidCents: 90 }); await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 45, maxBidCents: 65 })
    const { scaffold: p } = await look()
    expect(bidsOf(p, 'B0TESTRED1')).toEqual({ word: 50, groups: [50, 50, 50, 50], page: 65 })
    expect(bidsOf(p, 'B0TESTBLU1')).toEqual(PLANNED)
    expect(p.startHeld.map((h) => [h.side, h.place, h.label, h.of])).toEqual([['max', 'product', 'Red lamp', 'B0TESTRED1'], ['min', 'line', 'Red lamps', 'B0TESTRED1']])
  })
  it('🔴 what is built has the bids that the look showed, each product its own', async () => {
    await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 60 }); await setting('DE', 'gl-blue', 'Blue lamp', { maxBidCents: 30 })
    const { scaffold: p } = await look({ name: 'Lamps built' }), { name, aiTarget, budgetMode, products, seedKeywords, productTargets, marketplace } = goal({ name: 'Lamps built' })
    const { materializeProductGoal } = await import('../services/advertising/ai-goal-materialize.service.js')
    await inside(async () => { const g = await database.client.adProductGoal.create({ data: { name, aiTarget, budgetMode, products: products as never, seedKeywords, productTargets, marketplace } }); await materializeProductGoal(g.id) })
    const built = await inside(() => database.client.campaign.findMany({ where: { name: { startsWith: '[AI] Lamps built' } }, select: { name: true, adGroups: { select: { defaultBidCents: true, targets: { where: { isNegative: false }, select: { bidCents: true, expressionValue: true } } } } } }))
    expect(built).toHaveLength(8)
    for (const c of p.campaigns) {
      const g = built.find((b) => b.name === c.name)!.adGroups[0]!
      expect([c.name, g.defaultBidCents]).toEqual([c.name, c.startBidCents])
      const shown = c.role === 'PAT' ? [c.startBidCents] : c.seeds.map((s) => s.bidCents)
      if (c.role !== 'AUTO') expect([c.name, g.targets.map((t) => t.bidCents)]).toEqual([c.name, shown])
    }
  })
})

describe('🔴 a start that breaks off: nothing made = the goal is let go; something made = the next press goes on with it, and nothing is made twice', () => {
  const free = () => database.db.exec('ALTER TABLE "AutopilotPlan" DROP CONSTRAINT IF EXISTS "test_plan"; ALTER TABLE "AdProductGoal" DROP CONSTRAINT IF EXISTS "test_goal"')
  afterEach(async () => { broken.at = ''; await free() })
  const WORDS = 'Nexus could not read your own bid limits, so it builds nothing yet. Try again in a minute.'
  const kept = async (name: string) => { const { aiTarget, budgetMode, products, seedKeywords, marketplace } = goal(); return (await inside(() => database.client.adProductGoal.create({ data: { name, aiTarget, budgetMode, products: products as never, seedKeywords, marketplace } }))).id }
  const press = async (id: string) => { const r = await app.inject({ method: 'POST', url: `/api/advertising/ai-goals/${id}/materialize`, payload: { startAt: 'low' } }); return { status: r.statusCode, body: r.json() as { ok: boolean; error?: string; sure?: boolean } } }
  const stands = (name: string) => inside(async () => ({
    campaigns: await database.client.campaign.count({ where: { name: { startsWith: `[AI] ${name}` } } }), plans: await database.client.autopilotPlan.count({ where: { name } }),
    rules: await database.client.automationRule.count({ where: { name: { startsWith: `[AI] ${name}` } } }), started: (await database.client.adProductGoal.findFirst({ where: { name } }))!.materializedAt !== null,
  }))
  const NOTHING = { campaigns: 0, plans: 0, rules: 0, started: false }, ALL = { campaigns: 6, plans: 1, rules: 4, started: true }
  it('the look says in words for a person that the limits cannot be read, and shows no plan without them', async () => {
    broken.at = 'limits'; const r = await app.inject({ method: 'POST', url: '/api/advertising/ai-goals/preview', payload: goal() })
    expect([r.statusCode, r.json()]).toEqual([500, { ok: false, error: WORDS }])
  })
  it.each([['limits', WORDS], ['checks', 'Nexus could not read all that this start needs, so nothing was built. Try again in a minute.']])('it breaks off at the %s, before anything is made: it says so, and the next press builds all of it once', async (at, words) => {
    const name = `Lamps ${at}`, id = await kept(name)
    broken.at = at; expect(await press(id)).toEqual({ status: 500, body: { ok: false, error: words } }); expect(await stands(name)).toEqual(NOTHING)
    broken.at = ''; expect(await press(id)).toMatchObject({ status: 200 }); expect(await stands(name)).toEqual(ALL)
  })
  it.each([['plan', 'ALTER TABLE "AutopilotPlan" ADD CONSTRAINT "test_plan" CHECK ("name" <> \'Lamps plan\')'], ['goal', 'ALTER TABLE "AdProductGoal" ADD CONSTRAINT "test_goal" CHECK ("planId" IS NULL OR "name" <> \'Lamps goal\')']])('its campaigns are made, and its %s cannot be written: the next press goes on at once, and nothing is there twice', async (what, no) => {
    const name = `Lamps ${what}`, id = await kept(name); await database.db.exec(no)
    const out = await press(id); expect(out).toMatchObject({ status: 500, body: { ok: false, sure: false } }); expect(out.body.error).toMatch(/goes on from there/); expect(out.body.error).not.toMatch(/prisma|constraint|invocation/i)
    expect(await stands(name)).toEqual({ ...ALL, plans: 0 })
    await free()
    // Two tabs at once: one goes on, the other hears that it runs.
    const both = await Promise.all([press(id), press(id)]); expect(both.map((x) => x.status).sort()).toEqual([200, 409]); expect(await stands(name)).toEqual(ALL)
    expect((await press(id)).status).toBe(409); expect(await stands(name)).toEqual(ALL)
  })
  it.each(['limits', 'checks'])('a press that goes on and breaks off at the %s keeps what stands, and the press after it goes on too', async (at) => {
    const name = `Lamps on ${at}`, id = await kept(name); await database.db.exec(`ALTER TABLE "AutopilotPlan" ADD CONSTRAINT "test_plan" CHECK ("name" <> '${name}')`); await press(id); await free()
    const before = await stands(name); expect(before).toMatchObject({ campaigns: 6, plans: 0, started: true })
    broken.at = at; expect(await press(id)).toMatchObject({ status: 500, body: { ok: false, error: expect.stringMatching(/builds nothing yet|this press built nothing/) } }); expect(await stands(name)).toEqual(before)
    broken.at = ''; expect((await press(id)).status).toBe(200); expect(await stands(name)).toEqual(ALL)
  })
  // Two troubles, one after the other: the plan could not be written, and the server of the press that goes on ends in the middle of it.
  const halfMade = async (name: string) => { const id = await kept(name); await database.db.exec(`ALTER TABLE "AutopilotPlan" ADD CONSTRAINT "test_plan" CHECK ("name" <> '${name}')`); await press(id); await free(); expect(await stands(name)).toEqual({ ...ALL, plans: 0 }); return id }
  const endsAt = async (id: string, at: string) => { Object.assign(broken, { ends: at, ended: false }); void press(id); for (let i = 0; i < 1000 && !broken.ended; i++) await new Promise((d) => setTimeout(d, 10)); expect(broken.ended).toBe(true); broken.ends = '' }
  const open = (name: string) => inside(() => database.client.adBlueprintApplication.findFirst({ where: { productToken: name, status: 'STARTING' }, select: { id: true } }))
  const later = () => database.db.exec(`UPDATE "AdBlueprintApplication" SET "progress" = jsonb_set("progress", '{at}', '"2020-01-01T00:00:00Z"') WHERE "status" = 'STARTING'`)
  it.each(['checks', 'third campaign', 'rules'].flatMap((at) => [[at, 'the next press'], [at, '“Finish it”']]))('🔴 the server ends at the %s of a press that goes on: %s finds what the first press made, and nothing is there twice', async (at, way) => {
    const name = `Lamps end ${at} ${way === 'the next press' ? 'press' : 'finish'}`, id = await halfMade(name)
    await endsAt(id, at); expect((await press(id)).status).toBe(409); await later()
    if (way === 'the next press') expect(await press(id)).toMatchObject({ status: 200, body: { ok: true } })
    else { const { finishStart } = await import('../services/advertising/makers/launch.js'); const { id: record } = (await open(name))!; expect(await inside(() => finishStart(record, 'user:u-1'))).toMatchObject({ status: 200, body: { ok: true } }) }
    expect(await stands(name)).toEqual(ALL); expect(await open(name)).toBeNull(); expect((await press(id)).status).toBe(409)
  })
  it('🔴 the server ends before the press that goes on is written down: after half an hour the goal is finished, with the rules of the first press', async () => {
    const name = 'Lamps end look', id = await halfMade(name); await endsAt(id, 'look'); expect((await press(id)).status).toBe(409)
    const back = (table: string, column: string, minutes: number, where: string) => `UPDATE "${table}" SET "${column}" = "${column}" - interval '${minutes} minutes' WHERE ${where};`
    await database.db.exec([back('Campaign', 'createdAt', 50, `"name" LIKE '[AI] ${name}%'`), back('AutomationRule', 'createdAt', 50, `"name" LIKE '[AI] ${name}%'`), back('AdBlueprintApplication', 'createdAt', 50, `"productToken" = '${name}'`), back('AdBlueprintApplication', 'startedAt', 50, `"productToken" = '${name}'`), back('AdBlueprintApplication', 'appliedAt', 50, `"productToken" = '${name}'`), back('AdProductGoal', 'materializedAt', 40, `"name" = '${name}'`)].join(' '))
    expect((await press(id)).status).toBe(200); expect(await stands(name)).toEqual(ALL)
  })
})

describe('one budget for all: the campaigns are shared, so the strictest of all limits holds them', () => {
  const together = (over: object = {}) => look({ budgetMode: 'SHARED', ...over })
  it('the lowest bid of one product lifts the shared campaigns, and the plan names that product', async () => {
    await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 60 })
    const { scaffold: p } = await together()
    expect(bidsOf(p, 'Shared')).toEqual({ word: 60, groups: [60, 60, 60, 60], page: 75 })
    expect(p.startHeld).toEqual([{ side: 'min', fromCents: 24, toCents: 60, place: 'product', label: 'Red lamp', of: null }])
  })
  it('a lowest bid of one and a highest bid of the other that cross: the highest bid wins', async () => {
    await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 60 }); await setting('DE', 'gl-blue', 'Blue lamp', { maxBidCents: 30 })
    const { scaffold: p } = await together()
    expect(bidsOf(p, 'Shared')).toEqual({ word: 30, groups: [30, 30, 26, 24], page: 30 })
    expect(p.startHeld.map((h) => [h.side, h.toCents, h.label])).toEqual([['max', 30, 'Blue lamp']])
    // Said, because these bids stand under a lowest bid of the person.
    expect(p.crossed).toEqual([{ of: null, max: { toCents: 30, place: 'product', label: 'Blue lamp' }, min: { toCents: 60, place: 'product', label: 'Red lamp' } }])
    expect((await look()).scaffold.crossed).toEqual([])
  })
  it('🔴 a line with a higher limit of its own does not free a product without a line from the market', async () => {
    await policy('MARKET', 'IT', 'Italy', { maxBidCents: 50 }); await policy('LINE', 'gl-red-line', 'Red lamps', { maxBidCents: 90 })
    const { scaffold: p } = await together({ marketplace: 'IT', products: [PRODUCTS[0], { productId: 'gl-one', asin: 'B0TESTONE1', sku: 'LAMP-ONE', name: 'One lamp', budgetCents: 1000 }] })
    expect([bidsOf(p, 'Shared').page, p.startHeld.map((h) => [h.place, h.label])]).toEqual([50, [['market', 'Italy']]])
  })
  it('🔴 a product that Nexus does not know has the limits of the market, and they hold the shared campaigns too', async () => {
    await setting('DE', '*', 'Germany', { maxBidCents: 50 }); await setting('DE', 'gl-red', 'Red lamp', { minBidCents: 45, maxBidCents: 90 })
    const strange = [{ asin: 'B0TESTNEW1', sku: 'LAMP-NEW', name: 'New lamp', budgetCents: 1000 }, { productId: 'gl-gone', asin: 'B0TESTGON1', sku: 'LAMP-GONE', name: 'Lamp that is gone', budgetCents: 1000 }]
    for (const other of strange) {
      const { scaffold: p } = await together({ products: [PRODUCTS[0], other] })
      expect([other.name, bidsOf(p, 'Shared')]).toEqual([other.name, { word: 45, groups: [45, 45, 45, 45], page: 50 }])
      expect(p.startHeld.map((h) => [h.side, h.place, h.label])).toEqual([['max', 'market', 'Germany'], ['min', 'product', 'Red lamp']])
      // Alone each has its own: the known one its own highest bid, the other one that of the market.
      const own = (await look({ products: [PRODUCTS[0], other] })).scaffold
      expect([bidsOf(own, 'B0TESTRED1').page, bidsOf(own, other.asin).page, bidsOf(own, other.asin).word]).toEqual([75, 50, 40])
    }
    expect(bidsOf((await together()).scaffold, 'Shared').page).toBe(50) // two known products, one without a limit of its own: the same
  })
})
