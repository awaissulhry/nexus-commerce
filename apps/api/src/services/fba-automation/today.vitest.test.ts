/**
 * FBA v3 FB-12 — the limits replay and the Today read.
 *
 *   replay  proposed limits over the stored decisions of the last 30 Rome nights: the body checked as a save (400 in
 *           words), the latest decision per card only, the rule's own limits kept, the month carry, and NOTHING written
 *           (no decision, no audit row, no event).
 *   today   needs you = the stopped / waiting cards still PENDING, newest first; last night's runs, verdicts and watched
 *           sends; cover per market from the supply status (FBA lane) by the rule that owns each SKU; capacity from the
 *           market readiness; next run, low stock, levels; viewer rights; data ages. What is not built is null + comingLater.
 *   low     the SKUs low at Amazon are read also with no rule and level Off, from ONE supply read; a read that failed or is
 *           switched off answers null, never 0 (easy send C1).
 *   sends   needs you also lists the sends that wait for a person (easy send slice 7), a send on a card only once.
 *
 * Real SQL (PGlite with the production schema and row-level security); supply, readiness and the business level are fakes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../../lib/queue.js', () => {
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
const audit = vi.hoisted(() => ({ write: vi.fn(async () => undefined) }))
vi.mock('../audit-log.service.js', () => ({ auditLogService: audit }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const NOW = new Date('2026-12-14T08:31:00Z') // 09:31 Rome
const ids = { main: '', it: '', es: '', gale: '', moss: '', other: '' }
let limits: typeof import('./auto-limits.service.js')
let today: typeof import('./today.service.js')

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }
const day = (d: string) => new Date(`${d}T00:00:00.000Z`)

/** The checks a stored decision holds (as checkFbaLimits writes them). */
const checks = (o: { estimate?: number | null; fee?: number | null; units?: number; boxes?: number | null } = {}) => [
  { code: 'EUR_PER_SEND', limit: 25_000, value: o.estimate ?? null, pass: o.estimate == null ? null : o.estimate <= 25_000, words: 'per send', override: 'OWNER' },
  { code: 'EUR_PER_MONTH', limit: 150_000, value: 0, pass: o.estimate == null ? null : true, words: 'per month', override: 'OWNER' },
  { code: 'UNITS_PER_SEND', limit: 400, value: o.units ?? 100, pass: true, words: 'units', override: 'ROLE' },
  { code: 'UNITS_PER_SKU', limit: 120, value: 60, pass: true, words: 'sku', override: 'ROLE' },
  { code: 'BOXES_PER_SEND', limit: 20, value: o.boxes ?? 5, pass: true, words: 'boxes', override: 'ROLE' },
  { code: 'PALLETS_PER_SEND', limit: 2, value: 0, pass: true, words: 'No pallet', override: 'ROLE' },
  { code: 'AMAZON_FEE', limit: 0, value: o.fee ?? 0, pass: (o.fee ?? 0) <= 0, words: (o.fee ?? 0) > 0 ? 'Amazon fee above €0 stops (fixed)' : 'Amazon fee €0', override: 'NEVER' },
  { code: 'CAPACITY', limit: null, value: null, pass: true, words: 'fits', override: 'ROLE' },
  { code: 'OWN_FLOOR', limit: 14, value: 30, pass: true, words: 'own', override: 'ROLE' },
  { code: 'DATA_FRESH', limit: 6, value: 2, pass: true, words: 'fresh', override: 'ROLE' },
]
const verdictOf = (c: ReturnType<typeof checks>) => (c.some((x) => x.pass === false) ? 'STOP' : c.some((x) => x.pass === null) ? 'NEEDS_PERSON' : 'PASS')

async function rule(name: string, market: string, level: string, extra: Record<string, unknown> = {}) {
  return inside(() => db().fbaAutomationRule.create({ data: { name, market, level, fromLocationIds: [ids.main], trigger: {}, createdBy: 't', ...extra } as never }))
}
async function run(ruleId: string, runDay: string, level = 'PROPOSE', extra: Record<string, unknown> = {}) {
  return inside(() => db().fbaAutomationRun.create({
    data: { ruleId, kind: 'SCHEDULED', level, runDay: day(runDay), dedupeKey: `sched:${ruleId}:${runDay}:${Math.random()}`, status: 'DONE', settings: {}, counts: { looked: 10 }, startedAt: new Date(`${runDay}T01:00:00Z`), ...extra } as never,
  }))
}
async function card(ruleId: string, runId: string | null, runDay: string, status = 'PENDING', market = 'IT') {
  return inside(() => db().fbaAutomationProposal.create({
    data: { ruleId, runId, market, fromLocationId: ids.main, runDay: day(runDay), status, units: 100, skus: 2, expiresAt: new Date(NOW.getTime() + 86_400_000) },
  }))
}
async function decision(ruleId: string, runId: string | null, proposalId: string | null, decidedAt: string, c = checks(), level = 'PROPOSE') {
  const estimate = c.find((x) => x.code === 'EUR_PER_SEND')!.value
  return inside(() => db().fbaSendDecision.create({
    data: { ruleId, runId, proposalId, level, verdict: verdictOf(c), checks: c as never, money: { estimateCents: estimate, feeCents: c.find((x) => x.code === 'AMAZON_FEE')!.value } as never, decidedAt: new Date(decidedAt), decidedBy: 'auto' },
  }))
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main' } })).id
    ids.gale = (await d.product.create({ data: { sku: 'T-GALE', name: 'gale', basePrice: '10.00', brand: 'GALE' } as never })).id
    ids.moss = (await d.product.create({ data: { sku: 'T-MOSS', name: 'moss', basePrice: '10.00', brand: 'MOSS' } as never })).id
    ids.other = (await d.product.create({ data: { sku: 'T-OTHER', name: 'other', basePrice: '10.00', brand: 'XAVIA' } as never })).id
  })
  limits = await import('./auto-limits.service.js')
  today = await import('./today.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })
beforeEach(async () => {
  audit.write.mockClear()
  vi.unstubAllEnvs()
  await inside(async () => {
    const d = db()
    await d.fbaSendDecision.deleteMany({})
    await d.fbaAutomationProposal.deleteMany({})
    await d.fbaAutomationRun.deleteMany({})
    await d.fbaAutomationRule.deleteMany({})
    await d.brandSettings.deleteMany({})
    await d.fBAShipmentItem.deleteMany({})
    await d.fBAShipment.deleteMany({})
    await d.fbaInboundPlanV2.deleteMany({})
  })
})

const counts = () => inside(async () => ({
  decisions: await db().fbaSendDecision.count(), proposals: await db().fbaAutomationProposal.count(),
  runs: await db().fbaAutomationRun.count(), settings: await db().brandSettings.count(),
}))

describe('limits replay', () => {
  it('refuses a wrong body in words (as a save) and writes nothing', async () => {
    expect(await caught(() => inside(() => limits.replayLimits({ feeCents: 1 }, NOW)))).toMatchObject({ code: 'REFUSED', message: expect.stringContaining('fixed at €0') })
    expect(await caught(() => inside(() => limits.replayLimits({ nope: 1 }, NOW)))).toMatchObject({ code: 'REFUSED', message: expect.stringContaining('Unknown limit: nope') })
    expect(await caught(() => inside(() => limits.replayLimits({ sendUnits: 0 }, NOW)))).toMatchObject({ code: 'REFUSED', message: expect.stringContaining('whole number 1–10000') })
    expect(await caught(() => inside(() => limits.replayLimits([], NOW)))).toMatchObject({ code: 'REFUSED' })
  })

  it('replays the stored sends of 30 nights with the proposed limits; the latest decision per card; rule limits kept; nothing written', async () => {
    const r1 = await rule('IT all', 'IT', 'AUTO')
    const r2 = await rule('IT gale', 'IT', 'PROPOSE', { limits: { sendEurCents: 5_000 } })
    const old = await run(r1.id, '2026-10-20') // before the window's first month: not read
    await decision(r1.id, old.id, null, '2026-10-20T01:10:00Z', checks({ estimate: 9_000 }))
    const warm = await run(r1.id, '2026-11-10') // before the window, same Rome month: warms the carry
    await decision(r1.id, warm.id, null, '2026-11-10T01:10:00Z', checks({ estimate: 20_000 }))
    const a = await run(r1.id, '2026-12-01')
    const pa = await card(r1.id, a.id, '2026-12-01')
    await decision(r1.id, a.id, pa.id, '2026-12-01T01:10:00Z', checks({ estimate: 30_000 }))
    await decision(r1.id, a.id, pa.id, '2026-12-01T09:00:00Z', checks({ estimate: 24_000 })) // low stock re-decided: this one counts
    const b = await run(r2.id, '2026-12-02')
    await decision(r2.id, b.id, (await card(r2.id, b.id, '2026-12-02')).id, '2026-12-02T01:10:00Z', checks({ estimate: 8_000 })) // over the rule's €50
    const c = await run(r1.id, '2026-12-14')
    await decision(r1.id, c.id, (await card(r1.id, c.id, '2026-12-14')).id, '2026-12-14T01:10:00Z', checks({ estimate: 7_000, fee: 38 }))
    await decision(r1.id, c.id, (await card(r1.id, c.id, '2026-12-14')).id, '2026-12-14T01:11:00Z', checks({ estimate: null }))
    const before = await counts()

    const view = await inside(() => limits.replayLimits({ sendEurCents: 30_000, monthEurCents: 40_000 }, NOW))
    expect(view).toMatchObject({ from: '2026-11-15', to: '2026-12-14', proposed: { sendEurCents: 30_000, monthEurCents: 40_000 }, limits: { sendEurCents: 30_000, monthEurCents: 40_000, sendUnits: 400 } })
    expect(view.nights).toHaveLength(30)
    const sends = view.nights.flatMap((n) => n.sends.map((s) => [n.day, s.verdict, s.estimateCents, s.stopCodes]))
    expect(sends).toEqual([
      ['2026-12-01', 'PASS', 24_000, []],
      ['2026-12-02', 'STOP', 8_000, ['EUR_PER_SEND']],
      ['2026-12-14', 'STOP', 7_000, ['AMAZON_FEE']],
      ['2026-12-14', 'NEEDS_PERSON', null, []],
    ])
    expect(view).toMatchObject({ wouldGo: { sends: 1, cents: 24_000 }, wouldStop: { sends: 2, byCode: { EUR_PER_SEND: 1, AMAZON_FEE: 1 } }, unknown: 1, largestSendCents: 24_000, monthUsedCents: 24_000 })
    expect(view.monthMaxCents).toEqual({ '2026-11': 20_000, '2026-12': 24_000 })

    expect(await counts()).toEqual(before)
    expect(audit.write).not.toHaveBeenCalled()
  })
})

describe('today', () => {
  const owner = { actor: 'owner@x.test', userId: 'u-owner', isOwner: true }
  const staff = { actor: 'staff@x.test', userId: 'u-staff', isOwner: false }
  const fbaStatus = (productId: string, level: string, coverDays: number | null, fba: Record<string, unknown> = {}, speed = 1) => ({
    productId, sku: productId, where: { which: 'FBA', own: {}, fba: { lane: 'FBA', level, coverDays, speed } },
    pipeline: { fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: 0, capReason: null, ...fba } },
  })
  const deps = (over: Partial<import('./today.service.js').TodayDeps> = {}): import('./today.service.js').TodayDeps => ({
    readSupply: vi.fn(async () => ({
      statuses: [fbaStatus(ids.gale, 'CRITICAL', 4), fbaStatus(ids.moss, 'OK', 40), fbaStatus(ids.other, 'LOW', 12), { productId: 'own-only', where: { fba: null }, pipeline: { fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null } } }],
      pooled: new Set(), parentOf: new Map(), fbaRead: null, warnings: [], generatedAt: NOW.toISOString(),
    }) as never),
    readiness: vi.fn(async (market: string) => ({
      marketplace: market, termsAccepted: false, palletConfirmed: false, boxContentMode: 'API' as const,
      capacity: market === 'IT' ? { month: '2026-12', m3ByType: { STANDARD: 25, OVERSIZE: 6 }, enteredAt: '2026-12-01T09:00:00.000Z', staleDays: 13, stale: false } : null,
    })),
    businessLevel: vi.fn(async () => 'PROPOSE' as const),
    ...over,
  })

  it('an empty business: nothing needs you, no night, defaults for the run, rights by role', async () => {
    const t = await inside(() => today.fbaToday(staff, NOW, deps()))
    expect(t).toMatchObject({
      generatedAt: NOW.toISOString(), needsYou: { count: 0, cards: [] }, lastNight: null,
      coverByMarket: { markets: [], disabled: null }, capacity: { markets: [] },
      nextRun: { runAt: '02:00', kill: false, level: { business: 'PROPOSE', autoSwitch: false, rules: { OFF: 0, WATCH: 0, PROPOSE: 0, AUTO: 0 } }, onLowStock: { on: false } },
      viewer: { mayEditLimits: false, mayDecide: true, mayStop: true, mayStart: false },
      stop: { stopped: false, at: null, by: null }, voidWindows: [],
      readAges: { fbaStockAt: null, restockAt: null, comingLater: { restockAt: expect.any(String) } },
    })
    expect(t.nextRun.nextRunAt).toBe('2026-12-15T01:00:00.000Z')
    expect((await inside(() => today.fbaToday(owner, NOW, deps()))).viewer).toEqual({ mayEditLimits: true, mayDecide: true, mayStop: true, mayStart: true, businessName: expect.any(String) })
  })

  it('needs you, last night, cover, capacity and next run in one read; nothing written', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '1')
    await inside(() => db().brandSettings.create({ data: { fbaAutoRunAt: '02:00' } as never }))
    const it1 = await rule('IT every brand', 'IT', 'PROPOSE')
    const gale = await rule('IT gale', 'IT', 'AUTO', { scope: 'BRAND', brands: ['GALE'] })
    const es = await rule('ES watch', 'ES', 'OBSERVE')
    await rule('DE off', 'DE', 'OFF')

    const yesterday = await run(it1.id, '2026-12-13', 'PROPOSE', { dataAges: { fbaStockAt: '2026-12-12T23:40:00.000Z', fbaStockHours: 1, salesDay: '2026-12-12' } })
    const old = await card(it1.id, yesterday.id, '2026-12-13')
    // Stored before 2026-12-15: capacity twice, held and not known. Every read answers it once.
    const capacityAgain = { code: 'CAPACITY', limit: null, value: null, pass: null, words: 'typed 40 d ago', override: 'ROLE' }
    await decision(it1.id, yesterday.id, old.id, '2026-12-13T01:10:00Z', [...checks({ estimate: 31_240 }), capacityAgain] as never)
    const n1 = await run(it1.id, '2026-12-14', 'PROPOSE', { dataAges: { fbaStockAt: '2026-12-14T00:40:00.000Z', fbaStockHours: 1, salesDay: '2026-12-13' } })
    const n2 = await run(gale.id, '2026-12-14', 'AUTO')
    const n3 = await run(es.id, '2026-12-14', 'OBSERVE')
    const stopped = await card(gale.id, n2.id, '2026-12-14')
    await decision(gale.id, n2.id, stopped.id, '2026-12-14T01:12:00Z', checks({ estimate: 7_120, fee: 1_368, boxes: 7 }), 'AUTO')
    // FB-13: the run stores the card's exceptions; Today answers them with the card.
    const { fbaExceptionsFor } = await import('@nexus/shared/fba-exceptions')
    const stoppedExceptions = fbaExceptionsFor({ checks: checks({ estimate: 7_120, fee: 1_368, boxes: 7 }), prep: { amazon: ['T-GALE'], unset: [] }, now: NOW.toISOString() })
    await inside(() => db().fbaAutomationProposal.update({ where: { id: stopped.id }, data: { exceptionCode: 'AMAZON_FEE_NONZERO', exceptions: stoppedExceptions as never, exceptionAt: NOW } }))
    const passed = await card(it1.id, n1.id, '2026-12-14')
    await decision(it1.id, n1.id, passed.id, '2026-12-14T01:11:00Z', checks({ estimate: 8_640 }))
    const approved = await card(it1.id, n1.id, '2026-12-14', 'APPROVED')
    await decision(it1.id, n1.id, approved.id, '2026-12-14T01:11:30Z', checks({ estimate: 50_000 }))
    await card(es.id, n3.id, '2026-12-14', 'OBSERVED', 'ES')
    // Two shipments on their way to Amazon IT: the earlier delivery window is the next landing (units still to land).
    await inside(async () => {
      const plan = await db().fbaInboundPlanV2.create({ data: { marketplaceId: 'APJ6JRA9NG5V4' } as never })
      const ship = (shipmentId: string, fc: string, start: string, sent: number, received: number) => db().fBAShipment.create({
        data: { shipmentId, destinationFC: fc, status: 'IN_TRANSIT', planRowId: plan.id, transport: { deliveryWindow: { deliveryWindowOptionId: 'w', start, end: start } } as never,
          items: { create: [{ productId: ids.gale, quantitySent: sent, quantityReceived: received }] } },
      })
      await ship('FBA-T-2', 'FCO1', '2026-12-19T08:00:00Z', 50, 0)
      await ship('FBA-T-1', 'MXP5', '2026-12-17T08:00:00Z', 204, 4)
    })
    const before = await counts()

    const t = await inside(() => today.fbaToday(staff, NOW, deps()))

    // Needs you: the PENDING cards whose latest decision stopped or waits, newest first; the approved one is not there.
    expect(t.needsYou.cards.map((c) => [c.proposalId, c.verdict])).toEqual([[stopped.id, 'STOP'], [old.id, 'STOP']])
    expect(t.needsYou.cards[0]).toMatchObject({
      ruleName: 'IT gale', market: 'IT', from: { id: ids.main, code: 'IT-MAIN' }, skus: 2, units: 100, boxes: 7, carrier: null, level: 'AUTO',
      estimateCents: 7_120, optionExpiresAt: null, planId: null, voidableUntil: null, words: 'Amazon fee above €0 stops (fixed)', held: 9, total: 10,
      failing: [{ code: 'AMAZON_FEE', limit: 0, value: 1_368, pass: false, words: 'Amazon fee above €0 stops (fixed)', override: 'NEVER' }],
    })
    expect(t.needsYou.comingLater).toEqual({ carrier: expect.any(String) })
    expect(t.needsYou.cards[0].exception).toMatchObject({ code: 'AMAZON_FEE_NONZERO', title: 'Amazon fee', state: 'STOP', override: 'NEVER', decision: null, exceptionAt: NOW.toISOString() })
    expect(t.needsYou.cards[0].exception.fixes.map((f) => [f.id, f.who])).toEqual([['PREP_BY_US', 'ROLE'], ['ACCEPT_FEE_ONCE', 'OWNER'], ['LEAVE_OUT', 'ROLE']])
    expect(t.needsYou.cards[0].exception.exceptions.map((e) => e.code)[0]).toBe('AMAZON_FEE_NONZERO')
    // A card the run found no exception on answers code null.
    expect(t.needsYou.cards[1].exception).toMatchObject({ code: null, fixes: [], exceptions: [] })

    expect(t.needsYou.cards[1]).toMatchObject({ held: 8, total: 10 })
    expect(t.needsYou.cards[1].failing.map((c) => [c.code, c.pass])).toEqual([['EUR_PER_SEND', false], ['CAPACITY', null]])
    await inside(() => db().fbaAutomationProposal.update({ where: { id: old.id }, data: { exceptionCode: 'EUR_PER_SEND' } }))
    const { readException } = await import('./exceptions.service.js')
    const opened = await inside(() => readException(old.id, {}, NOW))
    await inside(() => db().fbaAutomationProposal.update({ where: { id: old.id }, data: { exceptionCode: null } }))
    expect(opened.limits).toMatchObject({ held: 8, total: 10 })
    expect(opened.limits.checks.filter((c) => c.code === 'CAPACITY').map((c) => c.pass)).toEqual([null])

    // Last night: the 14th's three runs; nothing booked (FB-17 counts the bookings), no void window open.
    expect(t.lastNight).toMatchObject({
      night: '2026-12-14', runs: { count: 3, done: 3, skipped: 0, failed: 0 }, looked: 30,
      cards: { pending: 2, observed: 1 }, verdicts: { PASS: 1, STOP: 2, NEEDS_PERSON: 0 },
      booked: { count: 0, byAuto: 0, byPerson: 0 }, spentSinceRunCents: 0, voidWindowsOpen: 0,
      monthUsedCents: 0, monthLimitCents: 150_000,
      watchedOnly: { rules: 1, sends: [{ ruleId: es.id, ruleName: 'ES watch', market: 'ES', units: 100, skus: 2 }] },
      comingLater: {},
    })

    // Cover: markets of rules switched on (DE is OFF); each SKU counted under the rule that owns it in that market.
    expect(t.coverByMarket.markets).toEqual([
      { market: 'ES', skus: 3, levels: { OUT: 0, CRITICAL: 1, LOW: 1, OK: 1, OVER: 0 }, notKnown: 0, medianCoverDays: 12, nextLanding: null },
      { market: 'IT', skus: 3, levels: { OUT: 0, CRITICAL: 1, LOW: 1, OK: 1, OVER: 0 }, notKnown: 0, medianCoverDays: 12, nextLanding: { units: 200, fc: 'MXP5', date: '2026-12-17' } },
    ])

    // Capacity per market this Rome month; without the FB-17b read (no capacityLeft dep) the m³ stay null + comingLater.
    expect(t.capacity.markets).toEqual([
      { market: 'ES', month: '2026-12', typed: false, enteredAt: null, staleDays: null, stale: false, types: [] },
      { market: 'IT', month: '2026-12', typed: true, enteredAt: '2026-12-01T09:00:00.000Z', staleDays: 13, stale: false, types: [
        { type: 'STANDARD', limitM3: 25, atAmazonM3: null, bookedLastNightM3: null, leftM3: null, unknown: null },
        { type: 'OVERSIZE', limitM3: 6, atAmazonM3: null, bookedLastNightM3: null, leftM3: null, unknown: null },
      ] },
    ])
    expect(Object.keys(t.capacity.comingLater)).toEqual(['atAmazonM3', 'bookedLastNightM3', 'leftM3'])

    expect(t.nextRun).toMatchObject({ runAt: '02:00', kill: false, onLowStock: { on: true, why: null }, level: { business: 'PROPOSE', rules: { OFF: 1, WATCH: 1, PROPOSE: 1, AUTO: 1 } } })
    expect(t.readAges).toMatchObject({ fbaStockAt: '2026-12-14T00:40:00.000Z', fbaStockHours: 1, salesDay: '2026-12-13' })
    expect(await counts()).toEqual(before)
    expect(audit.write).not.toHaveBeenCalled()
  })

  it('kill switch: no next run, no low stock; the supply switch off leaves cover empty with its words', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '1')
    vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '1')
    await inside(() => db().brandSettings.create({ data: { fbaAutoKill: true, fbaAutoRunAt: '06:30' } as never }))
    await rule('IT every brand', 'IT', 'PROPOSE')
    const d = deps()
    const t = await inside(() => today.fbaToday(owner, NOW, d))
    expect(t.nextRun).toMatchObject({ runAt: '06:30', nextRunAt: null, kill: true, onLowStock: { on: false, why: 'Stopped by kill switch' } })
    expect(t.coverByMarket).toEqual({ markets: [], warnings: [], disabled: expect.stringContaining('NEXUS_DISABLE_SUPPLY_STATUS') })
    expect(d.readSupply).not.toHaveBeenCalled()
    expect(t.low).toBeNull() // not checked: never "0 SKUs are low"
  })

  describe('low: the SKUs low at Amazon with nothing on the way yet', () => {
    const reads = (statuses: unknown[], over: Record<string, unknown> = {}) => deps({ businessLevel: vi.fn(async () => 'OFF' as const), readSupply: vi.fn(async () => ({ statuses, fbaFailed: false, warnings: [], ...over }) as never) })

    it('no rule and level Off: still read, once, with the units to send per SKU', async () => {
      const d = reads([
        fbaStatus('out', 'OUT', 0, { sendQty: 20 }), fbaStatus('critical', 'CRITICAL', 3, { sendQty: 10 }), fbaStatus('low', 'LOW', 12, { sendQty: 6, capReason: 'OWN_STOCK' }),
        fbaStatus('fine', 'OK', 40, { sendQty: 30 }), fbaStatus('over', 'OVER', 200), { productId: 'own-only', where: { fba: null }, pipeline: { fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null } } },
      ])
      const t = await inside(() => today.fbaToday(staff, NOW, d))
      expect(t.low).toEqual({ skus: 3, units: 36, productIds: ['out', 'critical', 'low'], noOwnStock: 0, snoozed: 0, notWorkedOut: 0, notRead: 0 })
      expect(d.readSupply).toHaveBeenCalledTimes(1)
      expect(t.coverByMarket.markets).toEqual([])
    })

    it('left out: on a plan or a draft, nothing sells, enough on the way; told apart: no own stock, no quantity worked out, not read', async () => {
      const t = await inside(() => today.fbaToday(staff, NOW, reads([
        fbaStatus('planned', 'LOW', 8, { sendQty: 12, inPlans: 24 }), fbaStatus('drafted', 'LOW', 8, { sendQty: 12, inDrafts: 24 }),
        fbaStatus('no sales', 'OUT', null, {}, 0), fbaStatus('no sales, old inbound', 'OUT', null, { sendQty: null }, 0), fbaStatus('on its way', 'OUT', 60, { inTransit: 90 }),
        fbaStatus('empty shelf', 'OUT', 0, { sendQty: 0, capReason: 'OWN_STOCK' }), fbaStatus('old inbound', 'LOW', 9, { sendQty: null }), fbaStatus('no full case', 'CRITICAL', 2),
        { productId: 'two skus', where: { fba: null, fbaNotRead: 'Amazon number not read: two seller SKUs' }, pipeline: { fba: { inPlans: 0, inDrafts: 0, inTransit: 0, sendQty: null, capReason: null } } },
      ])))
      expect(t.low).toEqual({ skus: 0, units: 0, productIds: [], noOwnStock: 1, snoozed: 0, notWorkedOut: 2, notRead: 1 })
    })

    it('a low SKU whose suggested sends a person snoozed is told apart, never hidden and never in the units to send; not one whose snooze is over', async () => {
      const sleep = (productId: string, until: Date) => inside(() => db().fbaSendSnooze.create({ data: { productId, fromLocationId: ids.main, market: 'IT', until, reason: 'Enough at Amazon', snoozedBy: 'x' } }))
      await sleep('asleep', new Date(NOW.getTime() + 1000))
      await sleep('awake', NOW)
      try {
        const t = await inside(() => today.fbaToday(staff, NOW, reads([fbaStatus('asleep', 'OUT', 0, { sendQty: 20 }), fbaStatus('awake', 'LOW', 9, { sendQty: 5 })])))
        expect(t.low).toMatchObject({ skus: 1, units: 5, productIds: ['awake'], snoozed: 1 })
      } finally {
        await inside(() => db().fbaSendSnooze.deleteMany({}))
      }
    })

    it('a SKU on a card Today shows is not low twice; one skipped on that card still is. The cover comes from the same read', async () => {
      const it1 = await rule('IT all', 'IT', 'PROPOSE')
      const r = await run(it1.id, '2026-12-14')
      const c = await card(it1.id, r.id, '2026-12-14')
      const line = (productId: string, skipped = false) => ({ productId, sku: productId, units: 12, cases: [], looseUnits: 12, skipped })
      await inside(() => db().fbaAutomationProposal.update({ where: { id: c.id }, data: { lines: [line(ids.gale), line(ids.moss, true)] as never } }))
      await decision(it1.id, r.id, c.id, '2026-12-14T01:12:00Z', checks({ estimate: 31_240 }))
      const d = reads([fbaStatus(ids.gale, 'LOW', 9, { sendQty: 12 }), fbaStatus(ids.moss, 'LOW', 9, { sendQty: 12 }), fbaStatus(ids.other, 'LOW', 9, { sendQty: 5 })])
      const t = await inside(() => today.fbaToday(staff, NOW, d))
      expect(t.needsYou.cards).toHaveLength(1)
      expect(t.low).toMatchObject({ skus: 2, units: 17, productIds: [ids.moss, ids.other] })
      expect(t.coverByMarket.markets).toMatchObject([{ market: 'IT', skus: 3 }])
      expect(d.readSupply).toHaveBeenCalledTimes(1)
    })

    it('the read failed, or Amazon\'s numbers in it did: null, and the rest of Today still answers', async () => {
      await rule('IT all', 'IT', 'PROPOSE')
      const broken = await inside(() => today.fbaToday(staff, NOW, deps({ readSupply: vi.fn(async () => { throw new Error('database gone') }) })))
      expect(broken).toMatchObject({ low: null, needsYou: { count: 0 }, coverByMarket: { markets: [], disabled: 'The days of cover could not be read.' } })
      expect((await inside(() => today.fbaToday(staff, NOW, reads([], { fbaFailed: true })))).low).toBeNull()
    })
  })

  describe('needs you: the sends that wait for a person', () => {
    const plan = (status: string, over: Record<string, unknown> = {}, units = 36) => inside(async () => {
      const { id } = await db().fbaInboundPlanV2.create({ data: { source: 'matrix', status, marketplaceId: 'APJ6JRA9NG5V4', sourceLocationId: ids.main, createdBy: 'owner@x.test', createdAt: new Date('2026-12-14T07:00:00Z'), ...over } as never })
      if (units) await db().fbaInboundPlanLine.create({ data: { planRowId: id, productId: ids.gale, msku: 'T-GALE', quantity: units, looseUnits: units } })
      return id
    })
    beforeAll(() => inside(() => db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'APJ6JRA9NG5V4' } as never })))

    it('a price to choose, labels to print, a stop and a draft are listed with what stopped them; Amazon\'s own work and an empty draft are not', async () => {
      const at = (n: number) => ({ createdAt: new Date(`2026-12-14T07:0${n}:00Z`) })
      const choose = await plan('WAITING_FOR_CHOICE', { ...at(4), options: { placements: [], expiresAt: '2026-12-16T00:00:00Z' } })
      const ended = await plan('WAITING_FOR_CHOICE', { ...at(3), options: { placements: [], expiresAt: '2026-12-14T01:00:00Z' } })
      const labels = await plan('READY_TO_SHIP', at(2))
      const failed = await plan('FAILED', { ...at(1), lastError: 'Box weight exceeds the limit.' })
      const draft = await plan('DRAFT', at(0))
      await plan('DRAFT', {}, 0)
      for (const status of ['QUEUED', 'QUOTING', 'HELD', 'SHIPPED', 'CLOSED', 'CANCELLED']) await plan(status)
      await plan('FAILED', { source: null })

      const t = await inside(() => today.fbaToday(staff, NOW, deps()))
      expect(t.needsYou.sends.map((x) => [x.planId, x.status, x.pricesEnded, x.words])).toEqual([
        [choose, 'WAITING_FOR_CHOICE', false, null], [ended, 'WAITING_FOR_CHOICE', true, null], [labels, 'READY_TO_SHIP', false, null],
        [failed, 'FAILED', false, 'Box weight exceeds the limit.'], [draft, 'DRAFT', false, null],
      ])
      expect(t.needsYou.sends[0]).toMatchObject({ market: 'IT', from: 'IT-MAIN', skus: 1, units: 36, amazonShowsShipped: false, since: expect.any(String) })
      expect(t.needsYou.cards).toEqual([])
      expect(t.needsYou.count).toBe(5)
    })

    it('boxes gone at Amazon and not marked in Nexus: the send says so', async () => {
      const id = await plan('READY_TO_SHIP')
      await inside(() => db().fBAShipment.create({ data: { shipmentId: 'FBA15TODAY1', destinationFC: 'MXP5', status: 'SHIPPED', amazonStatus: 'SHIPPED', amazonShippedSeenAt: NOW, planRowId: id, items: { create: [{ productId: ids.gale, quantitySent: 36 }] } } as never }))
      expect((await inside(() => today.fbaToday(staff, NOW, deps()))).needsYou.sends).toMatchObject([{ planId: id, amazonShowsShipped: true }])
    })

    it('a send Auto started is on its card, not listed twice; once a person must print its labels it is listed', async () => {
      const it1 = await rule('IT all', 'IT', 'AUTO')
      const r = await run(it1.id, '2026-12-14', 'AUTO')
      const c = await card(it1.id, r.id, '2026-12-14', 'APPROVED')
      const id = await plan('WAITING_FOR_CHOICE', { source: 'automation', options: { placements: [] } })
      await inside(() => db().fbaAutomationProposal.update({ where: { id: c.id }, data: { decidedBy: 'auto', planId: id } }))
      await decision(it1.id, r.id, c.id, '2026-12-14T01:12:00Z', checks({ estimate: 31_240 }), 'AUTO')
      const waiting = await inside(() => today.fbaToday(staff, NOW, deps()))
      expect(waiting.needsYou).toMatchObject({ count: 1, cards: [{ planId: id }], sends: [] })
      await inside(() => db().fbaInboundPlanV2.update({ where: { id }, data: { status: 'READY_TO_SHIP' } }))
      expect((await inside(() => today.fbaToday(staff, NOW, deps()))).needsYou).toMatchObject({ count: 1, cards: [], sends: [{ planId: id, status: 'READY_TO_SHIP' }] })
    })
  })
})
