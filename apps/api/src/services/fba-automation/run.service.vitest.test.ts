/**
 * FBA automation (visual pass B5b) — the daily run of a rule.
 *
 *   levels   OBSERVE stores every SKU's snapshot and an OBSERVED card (no PENDING); PROPOSE leaves a PENDING card; OFF
 *            (rule or business) runs nothing; the kill switch stops the cron and Run now.
 *   bands    a due SKU (CRITICAL / HIGH / REORDER) is proposed, an OK one is logged "Not due", every SKU has a snapshot
 *            with its inputs, result and steps.
 *   skips    stale FBA stock read / missing sales / Amazon account not ok → the whole run SKIPPED with the reason; a SKU
 *            with an inbound stuck too long, or Amazon's inbound stale, is skipped alone; a narrower OFF rule keeps its SKU.
 *   caps     per SKU (rule ∧ business) cuts and says why; the business's daily cap cuts the worst band last; a card under
 *            the smallest card waits; the second From takes only what the first left short.
 *   snoozes  a SKU a person snoozed for the From → To is never proposed: logged as skipped with who, until when, why, and that
 *            Amazon has none; counted in the run and in the tick's line; proposed again when the snooze is over or woken; a snooze
 *            set while the run works counts too.
 *   dedupe   a second scheduled run the same Rome day makes no second run; the tick runs each rule once after the run time (default 02:00 Rome, FB-10).
 *   edits    a rerun expires the open card and carries the lines a person edited or skipped, unchanged.
 *   dry run  the Test answers the same and writes nothing.
 *   limits   FB-11: one FbaSendDecision per PENDING card at PROPOSE / AUTO (none at OBSERVE); missing facts → NEEDS_PERSON;
 *            with the facts every limit PASSes or STOPs; AUTO without NEXUS_ENABLE_FBA_AUTO_LEVEL runs as PROPOSE; at AUTO
 *            the card is still PENDING (nothing booked); the Amazon client is never called.
 *
 * Real SQL (PGlite with the production schema and row-level security). The maths reader is a fake built on the ONE
 * calculator (`fbaSendQty`); nothing calls Amazon.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FBA_SEND_DEFAULTS, fbaSendQty, fbaSendSettingsOf, type FbaSendQtyInput,
} from '@nexus/shared/fba-send-qty'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { fbaCapacityLeft } from '@nexus/shared/fba-capacity'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import type { FbaSendQtyAnswer, FbaSendQtyQuery, FbaSendQtyRow } from '../replenishment/fba-send-qty.service.js'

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

// FB-11: nothing here may reach Amazon — the gateway's fetch and the inbound transport are spies that must stay unused.
const amazon = vi.hoisted(() => ({ fetch: vi.fn(async () => { throw new Error('Amazon must never be called by the run') }) }))
vi.mock('../gateway/amazon-sdk.js', () => ({ amazonSellerFetch: amazon.fetch }))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const ids = { main: '', spare: '', a: '', b: '', c: '', d: '', e: '' }
const person = { actor: 'owner@example.test', userId: 'u-owner' }
type Run = typeof import('./run.service.js')
type Proposals = typeof import('./proposals.service.js')
let run: Run
let proposals: Proposals
let rules: typeof import('./rules.service.js')

/* ── the fake reader: per From, per product, the inputs; the result is the ONE calculator's ─────────────────────────── */

type Fixture = Partial<Omit<FbaSendQtyInput, 'settings'>>
const fixture: Record<string, Record<string, Fixture>> = {}
const BASE: Omit<FbaSendQtyInput, 'settings'> = {
  fbaAvailable: 0, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 0,
  ownChannelsPerDay: 0, fromAvailable: 0, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false,
}
const skuOf: Record<string, string> = {}
const computed: FbaSendQtyQuery[] = []
async function fakeCompute(q: FbaSendQtyQuery): Promise<FbaSendQtyAnswer> {
  computed.push(q)
  const settings = fbaSendSettingsOf({ ...FBA_SEND_DEFAULTS, ...(q.settings ?? {}) })
  const fromId = q.from === 'TEST-MAIN' ? ids.main : ids.spare
  const mine = fixture[q.from!] ?? {}
  const productIds = q.productIds ? q.productIds.filter((id) => mine[id]) : Object.keys(mine)
  const rows: FbaSendQtyRow[] = productIds.sort((x, y) => skuOf[x].localeCompare(skuOf[y])).map((productId) => {
    const input = { ...BASE, ...mine[productId], settings }
    const result = fbaSendQty(input)
    return {
      ...result, productId, sku: skuOf[productId], name: skuOf[productId], thumbnailUrl: null, amazonInTransit: input.amazonInTransit,
      markedShipped: input.markedShipped, amazonSays: null, sendQty: result.ours?.units ?? null, fromAvailable: input.fromAvailable,
      fromFreeSealed: [...input.freeSealed], inOpenDraftsFromHere: input.inOpenDraftsFromHere, ownChannelsPerDay: input.ownChannelsPerDay,
    } as FbaSendQtyRow
  })
  return {
    from: { id: fromId, code: q.from! }, market: q.market ?? 'IT', pool: { locationId: 'pool', code: 'AMAZON-EU-FBA', markets: ['IT'] },
    settings, settingsSource: 'BUSINESS', speedWindowDays: 30, generatedAt: new Date().toISOString(),
    fbaSync: { lastRunAt: null, finishedAt: null, status: null, failed: false, errorCount: null, fetched: null, notWritten: 0, unknownErrors: 0, notRead: {}, errorMessage: null },
    truncated: false, rows,
  }
}

const NOW = new Date('2026-12-14T06:00:00.000Z') // 07:00 Rome
const state = { level: 'PROPOSE' as 'OFF' | 'OBSERVE' | 'PROPOSE' | 'AUTO', syncAt: new Date(NOW.getTime() - 2 * 3_600_000) as Date | null, syncFailed: false, unknownErrors: 0, sales: true, account: true }
const deps = () => ({
  compute: fakeCompute,
  readFbaSync: async () => ({ lastRunAt: state.syncAt?.toISOString() ?? null, finishedAt: null, status: 'SUCCESS' as const, failed: state.syncFailed, errorCount: 0, fetched: 1, notWritten: state.unknownErrors, unknownErrors: state.unknownErrors, notRead: {}, errorMessage: null }),
  salesReady: async () => ({ ok: state.sales, salesDay: '2026-12-13', reason: state.sales ? null : 'Sales for 2026-12-13 are not in yet' }),
  amazonAccount: async () => ({ ok: state.account, reason: state.account ? null : 'The Amazon account needs to be reconnected (needs_reauth)' }),
  businessLevel: async () => state.level,
  ...(sendFacts ? { sendFacts: async () => sendFacts! } : {}),
  ...(cardFacts ? { cardFacts: async () => cardFacts! } : {}),
  ...(capacityM3 !== null ? { capacity: async (market: string, _now: Date, productIds: readonly string[]) => capacityStateOf(market, capacityM3!, productIds) } : {}),
})
/** FB-17b: the STANDARD m³ typed for the run's capacity read (every SKU 10 × 10 × 10 cm, 1 kg; nothing at Amazon); null = no read. */
let capacityM3: number | null = null
const capacityStateOf = (market: string, standard: number, productIds: readonly string[]) => {
  const input = {
    market, month: { month: '2026-12', m3ByType: { STANDARD: standard }, staleDays: 1, stale: false },
    products: [...new Set(productIds)].map((productId) => ({ productId, sku: productId, unitCm: { lengthCm: 10, widthCm: 10, heightCm: 10 }, unitKg: 1 })),
    atAmazon: [], booked: [],
  }
  return { left: fbaCapacityLeft(input), products: input.products, input }
}
/** FB-11: what other parts know of a send (quote, fee, boxes, pallets, capacity); null = nobody knows yet. */
let sendFacts: Record<string, unknown> | null = null
/** FB-13: the card facts (FNSKU, hazmat, prep, case packs, market, FB-17's carrier / placement / working day); null = read from the database. */
let cardFacts: Record<string, unknown> | null = null
/** FB-13: every card fact known and fine — no exception; with KNOWN send facts the FB-11 verdicts stay as they were. */
const KNOWN_CARD = {
  noFnsku: [], noCasePack: [], weightUnverified: [], hazmat: [], prep: { amazon: [], unset: [] },
  market: { termsAccepted: true, palletConfirmed: true, boxContentMode: 'API', capacity: { month: '2026-12', stale: false, staleDays: 1 } },
  carrier: { partnered: true, expiresAt: '2026-12-15T05:40:00.000Z' }, placement: { shipments: 1, max: 2 }, workingDay: { ok: true },
}

const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }
const rule = (data: Record<string, unknown>) => inside(() => db().fbaAutomationRule.create({
  data: { name: `rule-${Math.random().toString(36).slice(2, 8)}`, level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', fromLocationIds: [ids.main], trigger: { reorderPoint: true }, createdBy: 'test', ...data } as never,
  select: { id: true },
})).then((r) => r.id)
const runOf = (ruleId: string, opts: Partial<Parameters<Run['runRule']>[1]> = {}) => inside(() => run.runRule(ruleId, { kind: 'MANUAL', now: NOW, ...opts }, deps()))
const snapshotsOf = (runId: string) => inside(() => db().fbaAutomationSkuSnapshot.findMany({ where: { runId }, orderBy: [{ sku: 'asc' }, { createdAt: 'asc' }] }))
const cardsOf = (ruleId: string) => inside(() => db().fbaAutomationProposal.findMany({ where: { ruleId }, orderBy: { createdAt: 'asc' } }))
const linesOf = (card: { lines: unknown }) => card.lines as Array<{ productId: string; units: number; skipped: boolean; editedBy?: string; editReason?: string; proposedUnits: number }>

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main' } })).id
    ids.spare = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SPARE', name: 'Spare' } })).id
    await d.brandSettings.create({ data: { companyName: 'Test' } })
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
    const product = async (key: keyof typeof ids, sku: string, brand: string) => {
      ids[key] = (await d.product.create({ data: { sku, name: sku, basePrice: '10.00', brand } as never })).id
      skuOf[ids[key]] = sku
    }
    await product('a', 'AUTO-A', 'GALE')
    await product('b', 'AUTO-B', 'GALE')
    await product('c', 'AUTO-C', 'GALE')
    await product('d', 'AUTO-D', 'AIREON')
    await product('e', 'AUTO-E', 'AIREON')
  })
  run = await import('./run.service.js')
  proposals = await import('./proposals.service.js')
  rules = await import('./rules.service.js')
}, 180_000)

afterAll(async () => { await database?.close() })

beforeEach(async () => {
  Object.assign(state, { level: 'PROPOSE', syncAt: new Date(NOW.getTime() - 2 * 3_600_000), syncFailed: false, unknownErrors: 0, sales: true, account: true })
  computed.length = 0
  sendFacts = null
  cardFacts = null
  capacityM3 = null
  for (const key of Object.keys(fixture)) delete fixture[key]
  // Speed 2/d, L 9 SD 7 C 35 → target 102. A: 4 d cover (CRITICAL), B: 8 d (HIGH), C: 40 d (OK), D: 12 d (REORDER), E: no sales.
  fixture['TEST-MAIN'] = {
    [ids.a]: { speed: 2, fbaAvailable: 8, fromAvailable: 500 },
    [ids.b]: { speed: 2, fbaAvailable: 16, fromAvailable: 500 },
    [ids.c]: { speed: 2, fbaAvailable: 80, fromAvailable: 500 },
    [ids.d]: { speed: 2, fbaAvailable: 24, fromAvailable: 500 },
    [ids.e]: { speed: 0, fbaAvailable: 5, fromAvailable: 500 },
  }
  await inside(async () => {
    const d = db()
    await d.fbaSendDecision.deleteMany({})
    await d.fbaSendSnooze.deleteMany({})
    await d.fbaAutomationSkuSnapshot.deleteMany({})
    await d.fbaAutomationProposal.deleteMany({})
    await d.fbaAutomationRun.deleteMany({})
    await d.fbaAutomationRule.deleteMany({})
    await d.fBAShipmentItem.deleteMany({})
    await d.fBAShipment.deleteMany({})
    await d.brandSettings.updateMany({ data: { fbaAutoKill: false, fbaAutoMaxUnitsPerRun: null, fbaAutoMaxUnitsPerSku: null, fbaAutoMinUnits: null, fbaAutoFeedLocationIds: [] } })
  })
})

describe('levels and bands', () => {
  it('PROPOSE: every SKU has a snapshot; due ones are on one PENDING card, the worst first; OK ones are logged "Not due"', async () => {
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    expect(outcome.status).toBe('DONE')
    expect(outcome.level).toBe('PROPOSE')
    const snaps = await snapshotsOf(outcome.runId!)
    expect(snaps.map((s) => [s.sku, s.band, s.decision])).toEqual([
      ['AUTO-A', 'CRITICAL', 'PROPOSE'], ['AUTO-B', 'HIGH', 'PROPOSE'], ['AUTO-C', 'OK', 'OK'], ['AUTO-D', 'REORDER', 'PROPOSE'], ['AUTO-E', null, 'OK'],
    ])
    const a = snaps.find((s) => s.sku === 'AUTO-A')!
    expect(a.need).toBe(94) // 2 × 51 = 102 − 8
    expect(a.ours).toBe(94)
    expect((a.inputs as { speed: number; from: string }).speed).toBe(2)
    expect((a.inputs as { from: string }).from).toBe('TEST-MAIN')
    expect(a.steps.some((step) => step.startsWith('Need ='))).toBe(true)
    expect(snaps.find((s) => s.sku === 'AUTO-C')!.reason).toMatch(/^Not due/)
    const cards = await cardsOf(ruleId)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ status: 'PENDING', fromLocationId: ids.main, market: 'IT', skus: 3, units: 94 + 86 + 78 })
    expect(linesOf(cards[0]).map((l) => l.productId)).toEqual([ids.a, ids.b, ids.d])
    const run = await inside(() => db().fbaAutomationRun.findUniqueOrThrow({ where: { id: outcome.runId! } }))
    expect(run).toMatchObject({ status: 'DONE', level: 'PROPOSE', kind: 'MANUAL' })
    expect(run.counts).toMatchObject({ looked: 5, due: 3, proposed: 3, proposals: 1, units: 258 })
    const events = await inside(() => db().eventOutbox.findMany({ where: { type: { in: ['fba.automation_run', 'fba.proposal_changed'] } } }))
    expect(events.map((e) => e.type).sort()).toEqual(['fba.automation_run', 'fba.proposal_changed'])
  })

  it('OBSERVE (business level): snapshots and an OBSERVED card, never a PENDING one', async () => {
    state.level = 'OBSERVE'
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    expect(outcome.level).toBe('OBSERVE')
    expect((await snapshotsOf(outcome.runId!)).filter((s) => s.decision === 'OBSERVE')).toHaveLength(3)
    const cards = await cardsOf(ruleId)
    expect(cards.map((c) => c.status)).toEqual(['OBSERVED'])
  })

  it('Run now is watch only even when the rule and the business propose', async () => {
    const ruleId = await rule({})
    const answer = await inside(() => run.runNow(ruleId, person, deps(), NOW))
    expect(answer.level).toBe('WATCH') // FB-11: stored OBSERVE, answered in the new word
    expect((await cardsOf(ruleId)).map((c) => c.status)).toEqual(['OBSERVED'])
  })

  it('OFF: a rule or business at OFF runs nothing (the cron returns, Run now refuses); the kill switch stops both', async () => {
    const off = await rule({ level: 'OFF' })
    expect((await runOf(off, { kind: 'SCHEDULED' })).status).toBe('OFF')
    expect((await caught(() => runOf(off)))?.code).toBe('WRONG_STATE')
    state.level = 'OFF'
    const on = await rule({})
    expect((await runOf(on, { kind: 'SCHEDULED' })).status).toBe('OFF')
    state.level = 'PROPOSE'
    await inside(() => db().brandSettings.updateMany({ data: { fbaAutoKill: true } }))
    expect((await runOf(on, { kind: 'SCHEDULED' })).skipReason).toBe('Stopped by kill switch')
    expect((await caught(() => runOf(on)))?.code).toBe('KILL_SWITCH')
    expect(await inside(() => run.fbaAutomationTick(NOW, deps()))).toMatch(/^stopped by kill switch/)
    expect(await inside(() => db().fbaAutomationRun.count())).toBe(0)
  })
})

describe('whole-run skips', () => {
  it.each([
    ['the FBA stock read is older than 26 h', () => { state.syncAt = new Date(NOW.getTime() - 27 * 3_600_000) }, /FBA stock read is 27 h old \(limit 26 h\)/],
    ['the FBA stock read never ran', () => { state.syncAt = null }, /never run/],
    ['the FBA stock read failed', () => { state.syncFailed = true }, /failed/],
    ['the read has errors, and for which SKU is not known', () => { state.unknownErrors = 18 }, /^The last Amazon FBA stock read has 18 errors, and Nexus does not know for which SKU$/],
    ['yesterday\'s sales are missing', () => { state.sales = false }, /not in yet/],
    ['the Amazon account is not ok', () => { state.account = false }, /reconnected/],
  ])('%s → SKIPPED with the reason, no snapshot, no card', async (_name, set, words) => {
    set()
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    expect(outcome.status).toBe('SKIPPED')
    expect(outcome.skipReason).toMatch(words)
    const row = await inside(() => db().fbaAutomationRun.findUniqueOrThrow({ where: { id: outcome.runId! } }))
    expect(row).toMatchObject({ status: 'SKIPPED' })
    expect(row.skipReason).toMatch(words)
    expect(await snapshotsOf(outcome.runId!)).toHaveLength(0)
    expect(await cardsOf(ruleId)).toHaveLength(0)
  })
})

describe('per-SKU skips', () => {
  it('an inbound stuck longer than the limit, Amazon\'s stale inbound and a narrower OFF rule skip that SKU alone', async () => {
    const shipment = await inside(() => db().fBAShipment.create({ data: { shipmentId: 'FBA-STUCK', destinationFC: 'MXP5', status: 'IN_TRANSIT', shippedAt: new Date(NOW.getTime() - 40 * 86_400_000) } }))
    await inside(() => db().fBAShipmentItem.create({ data: { shipmentId: shipment.id, productId: ids.a, quantitySent: 10 } }))
    fixture['TEST-MAIN'][ids.b] = { ...fixture['TEST-MAIN'][ids.b], amazonInTransitStale: true }
    const ruleId = await rule({})
    await rule({ level: 'OFF', scope: 'SKU', productIds: [ids.d], note: 'product ending' })
    const outcome = await runOf(ruleId)
    const snaps = await snapshotsOf(outcome.runId!)
    const by = (sku: string) => snaps.find((s) => s.sku === sku)!
    expect(by('AUTO-A')).toMatchObject({ decision: 'SKIP' })
    expect(by('AUTO-A').reason).toMatch(/^Inbound stuck since/)
    expect(by('AUTO-B')).toMatchObject({ decision: 'SKIP' })
    expect(by('AUTO-B').reason).toMatch(/older than 48 h/)
    expect(by('AUTO-D')).toMatchObject({ decision: 'SKIP' })
    expect(by('AUTO-D').reason).toMatch(/^Rule off/)
    expect(await cardsOf(ruleId)).toHaveLength(0)
    expect(outcome.counts.skipped).toBe(3)
  })

  it('a SKU whose Amazon number was not read is skipped alone, with its words; the others are proposed', async () => {
    fixture['TEST-MAIN'][ids.a] = { ...fixture['TEST-MAIN'][ids.a], amazonNotRead: 'TWO_SKUS' }
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    expect(outcome.status).not.toBe('SKIPPED')
    const snaps = await snapshotsOf(outcome.runId!)
    expect(snaps.find((s) => s.sku === 'AUTO-A')).toMatchObject({ decision: 'SKIP', reason: 'Amazon number not read: two seller SKUs' })
    expect(outcome.counts.skipped).toBe(1)
    expect(snaps.some((s) => s.decision === 'PROPOSE')).toBe(true)
  })

  it('a SKU a narrower rule switched on owns is that rule\'s, not looked at here; a brand rule sees only its brand', async () => {
    const business = await rule({})
    const brand = await rule({ scope: 'BRAND', brands: ['aireon'] })
    const one = await runOf(business)
    expect((await snapshotsOf(one.runId!)).map((s) => s.sku)).toEqual(['AUTO-A', 'AUTO-B', 'AUTO-C'])
    const two = await runOf(brand)
    expect((await snapshotsOf(two.runId!)).map((s) => s.sku)).toEqual(['AUTO-D', 'AUTO-E'])
    expect(computed.at(-1)?.productIds?.slice().sort()).toEqual([ids.d, ids.e].sort())
  })

  it('a SKU already in an open draft is IN_DRAFT, not proposed again', async () => {
    fixture['TEST-MAIN'][ids.a] = { ...fixture['TEST-MAIN'][ids.a], inDrafts: 24 }
    const outcome = await runOf(await rule({}))
    expect((await snapshotsOf(outcome.runId!)).find((s) => s.sku === 'AUTO-A')).toMatchObject({ decision: 'IN_DRAFT' })
  })
})

describe('caps', () => {
  it('per SKU: the lower of the rule and the business cap cuts, with the step and the reason', async () => {
    await inside(() => db().brandSettings.updateMany({ data: { fbaAutoMaxUnitsPerSku: 80 } }))
    const outcome = await runOf(await rule({ maxUnitsPerSku: 60 }))
    const a = (await snapshotsOf(outcome.runId!)).find((s) => s.sku === 'AUTO-A')!
    expect(a).toMatchObject({ decision: 'CAPPED', need: 94, ours: 60, reason: 'Capped at 60 units per SKU' })
    expect(a.steps.at(-1)).toBe('Capped: at most 60 units per SKU → 60')
  })

  it('per run: the business daily cap keeps the worst band whole and cuts the rest', async () => {
    await inside(() => db().brandSettings.updateMany({ data: { fbaAutoMaxUnitsPerRun: 120 } }))
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    const snaps = await snapshotsOf(outcome.runId!)
    expect(snaps.find((s) => s.sku === 'AUTO-A')).toMatchObject({ decision: 'PROPOSE', ours: 94 })
    expect(snaps.find((s) => s.sku === 'AUTO-B')).toMatchObject({ decision: 'CAPPED', ours: 26 })
    expect(snaps.find((s) => s.sku === 'AUTO-D')).toMatchObject({ decision: 'CAPPED', ours: 0 })
    const [card] = await cardsOf(ruleId)
    expect(card.units).toBe(120)
    expect(linesOf(card).map((l) => l.productId)).toEqual([ids.a, ids.b])
  })

  it('smallest line waits unless the band is CRITICAL or HIGH; a card under the smallest card waits whole', async () => {
    const first = await rule({ minLineUnits: 90 })
    const outcome = await runOf(first)
    const snaps = await snapshotsOf(outcome.runId!)
    expect(snaps.find((s) => s.sku === 'AUTO-B')).toMatchObject({ decision: 'PROPOSE', ours: 86 })
    expect(snaps.find((s) => s.sku === 'AUTO-D')).toMatchObject({ decision: 'BELOW_MIN', ours: 78 })
    // Two business rules on one market: the older owns the SKUs; delete the first (its open card expires with it).
    await inside(() => rules.deleteRule(first, person))
    expect((await cardsOf(first)).map((c) => c.status)).toEqual(['EXPIRED'])
    const small = await rule({ minDraftUnits: 1000 })
    const two = await runOf(small)
    expect(await cardsOf(small)).toHaveLength(0)
    expect((await snapshotsOf(two.runId!)).filter((s) => s.decision === 'BELOW_MIN')).toHaveLength(3)
  })

  it('the second From takes only what the first left short', async () => {
    fixture['TEST-MAIN'][ids.a] = { ...fixture['TEST-MAIN'][ids.a], fromAvailable: 30 }
    fixture['TEST-SPARE'] = { [ids.a]: { speed: 2, fbaAvailable: 8, fromAvailable: 500 } }
    const ruleId = await rule({ fromLocationIds: [ids.main, ids.spare] })
    const outcome = await runOf(ruleId)
    const a = (await snapshotsOf(outcome.runId!)).filter((s) => s.sku === 'AUTO-A')
    expect(Object.fromEntries(a.map((s) => [s.fromLocationId, s.ours]))).toEqual({ [ids.main]: 30, [ids.spare]: 64 })
    expect(computed.at(-1)).toMatchObject({ from: 'TEST-SPARE', productIds: [ids.a] })
    const cards = await cardsOf(ruleId)
    expect(cards.map((c) => [c.fromLocationId, c.units])).toEqual([[ids.main, 30 + 86 + 78], [ids.spare, 64]])
  })
})

describe('snoozed SKUs', () => {
  const DAY = 86_400_000
  const sleep = (productId: string, how: { until?: Date; from?: string; market?: string; endedAt?: Date } = {}) => inside(() => db().fbaSendSnooze.create({
    data: { productId, fromLocationId: how.from ?? ids.main, market: how.market ?? 'IT', until: how.until ?? new Date(NOW.getTime() + 7 * DAY), reason: 'Enough at Amazon', snoozedBy: 'nobody@example.test', endedAt: how.endedAt ?? null },
    select: { id: true },
  }))

  it('are never proposed: logged with who, until when and why, counted, and a sold-out one says that Amazon has none', async () => {
    await sleep(ids.a)
    await sleep(ids.b)
    fixture['TEST-MAIN'][ids.b] = { ...fixture['TEST-MAIN'][ids.b], fbaAvailable: 0 }
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    const snaps = await snapshotsOf(outcome.runId!)
    expect(snaps.find((s) => s.sku === 'AUTO-A')).toMatchObject({ decision: 'SKIP', ours: null, band: 'CRITICAL', reason: 'Snoozed until Mon 21 Dec 07:00 by a person: Enough at Amazon' })
    expect(snaps.find((s) => s.sku === 'AUTO-B')).toMatchObject({ decision: 'SKIP', reason: 'Snoozed until Mon 21 Dec 07:00 by a person: Enough at Amazon. Amazon has none left' })
    expect((await cardsOf(ruleId)).map((c) => linesOf(c).map((l) => l.productId))).toEqual([[ids.d]])
    const stored = await inside(() => db().fbaAutomationRun.findUniqueOrThrow({ where: { id: outcome.runId! } }))
    expect(stored.counts).toMatchObject({ looked: 5, proposed: 1, skipped: 2, snoozed: 2, snoozedOut: 1 })
    // The Test says the same and writes nothing.
    const test = await inside(() => run.testRule(ruleId, deps(), NOW))
    expect(test.counts).toMatchObject({ snoozed: 2, snoozedOut: 1, proposed: 1 })
  })

  it('only for that From → To, and only until then: another market, another warehouse, a snooze that is over or was woken hold nothing', async () => {
    await sleep(ids.a, { market: 'DE' })
    await sleep(ids.b, { from: ids.spare })
    await sleep(ids.d, { until: NOW })
    const ruleId = await rule({})
    await runOf(ruleId)
    expect(linesOf((await cardsOf(ruleId))[0]).map((l) => l.productId)).toEqual([ids.a, ids.b, ids.d])
    await inside(() => db().fbaSendSnooze.deleteMany({}))
    await sleep(ids.a, { endedAt: new Date(NOW.getTime() - 1000) })
    await runOf(ruleId)
    expect(linesOf((await cardsOf(ruleId)).at(-1)!).map((l) => l.productId)).toEqual([ids.a, ids.b, ids.d])
  })

  it('a second From does not send what is snoozed for the first', async () => {
    fixture['TEST-MAIN'][ids.a] = { ...fixture['TEST-MAIN'][ids.a], fromAvailable: 30 }
    fixture['TEST-SPARE'] = { [ids.a]: { speed: 2, fbaAvailable: 8, fromAvailable: 500 } }
    await sleep(ids.a)
    const ruleId = await rule({ fromLocationIds: [ids.main, ids.spare] })
    await runOf(ruleId)
    expect((await cardsOf(ruleId)).flatMap((c) => linesOf(c).map((l) => l.productId))).toEqual([ids.b, ids.d])
  })

  it('a SKU taken out of a card with a snooze stays out while it sleeps, and comes back when it is woken', async () => {
    const { listSnoozes, wakeSnooze } = await import('./snooze.service.js')
    const ruleId = await rule({})
    await runOf(ruleId)
    await inside(async () => proposals.skipProposal((await cardsOf(ruleId))[0].id, { reason: 'Enough at Amazon', productIds: [ids.a], snooze: true }, person))
    await runOf(ruleId)
    const lineOfA = async () => linesOf((await cardsOf(ruleId)).at(-1)!).find((l) => l.productId === ids.a)
    expect(await lineOfA()).toMatchObject({ skipped: true })
    const [sleeping] = (await inside(() => listSnoozes(new Date(), { compute: async () => { throw new Error('no read') } }))).snoozes
    expect(sleeping).toMatchObject({ sku: 'AUTO-A', atAmazon: null, soldOut: false }) // a read that fails is never a 0
    await inside(() => wakeSnooze(sleeping.id, { until: sleeping.until }, person))
    await runOf(ruleId)
    expect(await lineOfA()).toMatchObject({ skipped: false, units: 94 })
    // Without a snooze a skipped line stays out, as before.
    await inside(async () => proposals.skipProposal((await cardsOf(ruleId)).at(-1)!.id, { reason: 'Wrong data', productIds: [ids.d] }, person))
    await runOf(ruleId)
    expect(linesOf((await cardsOf(ruleId)).at(-1)!).find((l) => l.productId === ids.d)).toMatchObject({ skipped: true })
  })

  it('a snooze that a person sets while the run works it out counts: the card is stored without the SKU', async () => {
    const ruleId = await rule({})
    // The card facts are read after the decisions, just before the cards are stored.
    const slow = { ...deps(), refills: async () => new Map(), cardFacts: async () => KNOWN_CARD as never, capacity: async (market: string, _now: Date, productIds: readonly string[]) => { await db().fbaSendSnooze.create({ data: { productId: ids.a, fromLocationId: ids.main, market: 'IT', until: new Date(NOW.getTime() + DAY), reason: 'Product is ending', snoozedBy: 'x' } }); return capacityStateOf(market, 100, productIds) } }
    const outcome = await inside(() => run.runRule(ruleId, { kind: 'MANUAL', now: NOW }, slow))
    expect(outcome.counts).toMatchObject({ proposed: 2, units: 86 + 78, snoozed: 1 })
    expect((await cardsOf(ruleId)).map((c) => [c.units, linesOf(c).map((l) => l.productId)])).toEqual([[86 + 78, [ids.b, ids.d]]])
    expect((await snapshotsOf(outcome.runId!)).find((s) => s.sku === 'AUTO-A')).toMatchObject({ decision: 'SKIP', ours: null, reason: 'Snoozed by a person while this run worked: Product is ending' })
  })

  it('the line of the nightly tick says how many', async () => {
    await sleep(ids.a)
    await rule({})
    expect(await inside(() => run.fbaAutomationTick(NOW, deps()))).toBe('done=1 snoozed=1')
  })
})

describe('dedupe, reruns, dry run and the tick', () => {
  it('a second scheduled run the same Rome day makes no second run', async () => {
    const ruleId = await rule({})
    expect((await runOf(ruleId, { kind: 'SCHEDULED' })).status).toBe('DONE')
    expect((await runOf(ruleId, { kind: 'SCHEDULED', now: new Date(NOW.getTime() + 3_600_000) })).status).toBe('DUPLICATE')
    expect(await inside(() => db().fbaAutomationRun.count({ where: { ruleId } }))).toBe(1)
    expect(await cardsOf(ruleId)).toHaveLength(1)
  })

  it('a rerun expires the open card and keeps the lines a person edited or skipped, unchanged', async () => {
    const ruleId = await rule({})
    await runOf(ruleId)
    const [first] = await cardsOf(ruleId)
    await inside(() => proposals.editProposal(first.id, { lines: [{ productId: ids.a, units: 40, reason: 'promo ends' }] }, person))
    await inside(() => proposals.skipProposal(first.id, { reason: 'enough at Amazon', productIds: [ids.d] }, person))
    fixture['TEST-MAIN'][ids.a] = { ...fixture['TEST-MAIN'][ids.a], fbaAvailable: 2 } // the maths would now say 100
    await runOf(ruleId)
    const cards = await cardsOf(ruleId)
    expect(cards.map((c) => c.status)).toEqual(['EXPIRED', 'PENDING'])
    const lines = linesOf(cards[1])
    expect(lines.find((l) => l.productId === ids.a)).toMatchObject({ units: 40, editedBy: person.actor, editReason: 'promo ends', proposedUnits: 94 })
    expect(lines.find((l) => l.productId === ids.d)).toMatchObject({ skipped: true })
    expect(cards[1].units).toBe(40 + 86)
  })

  it('the Test answers the decisions and the would-be card and writes nothing, even with stale data or the rule OFF', async () => {
    state.syncAt = new Date(NOW.getTime() - 30 * 3_600_000)
    const ruleId = await rule({ level: 'OFF' })
    const answer = await inside(() => run.testRule(ruleId, deps(), NOW))
    expect(answer.skipReason).toMatch(/30 h old/)
    expect(answer.proposals).toHaveLength(1)
    expect(answer.skus).toHaveLength(5)
    expect(await inside(() => db().fbaAutomationRun.count())).toBe(0)
    expect(await inside(() => db().fbaAutomationSkuSnapshot.count())).toBe(0)
    expect(await inside(() => db().fbaAutomationProposal.count())).toBe(0)
  })

  it('the tick waits for the run time (Rome), then runs each rule switched on once that day', async () => {
    const on = await rule({})
    await rule({ level: 'OFF' })
    // No BrandSettings row: the default run time, 02:00 Rome (FB-10) — 01:00 UTC in winter.
    expect(await inside(() => run.fbaAutomationTick(new Date('2026-12-14T00:45:00.000Z'), deps()))).toMatch(/^waits for 02:00 Rome/)
    expect(await inside(() => run.fbaAutomationTick(new Date('2026-12-14T01:30:00.000Z'), deps()))).toBe('done=1')
    expect(await inside(() => run.fbaAutomationTick(new Date('2026-12-14T01:45:00.000Z'), deps()))).toBe('all rules ran today')
    expect(await inside(() => db().fbaAutomationRun.findMany({ select: { ruleId: true, kind: true, dedupeKey: true } }))).toEqual([
      { ruleId: on, kind: 'SCHEDULED', dedupeKey: `sched:${on}:2026-12-14` },
    ])
    // Summer time: 02:00 Rome is 00:00 UTC; 23:45 UTC the day before is 01:45 Rome.
    expect(await inside(() => run.fbaAutomationTick(new Date('2027-06-13T23:45:00.000Z'), deps()))).toMatch(/^waits for 02:00/)
    state.level = 'OFF'
    expect(await inside(() => run.fbaAutomationTick(new Date('2026-12-15T06:00:00.000Z'), deps()))).toBe('business level OFF')
  })

  it('housekeeping: an undecided card past its day expires; a run older than 90 days goes, an approved card stays', async () => {
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    const [card] = await cardsOf(ruleId)
    const later = new Date(NOW.getTime() + 4 * 86_400_000)
    expect((await inside(() => run.housekeeping(later))).expired).toBe(1)
    expect((await cardsOf(ruleId))[0].status).toBe('EXPIRED')
    await inside(() => db().fbaAutomationProposal.update({ where: { id: card.id }, data: { status: 'APPROVED' } }))
    await inside(() => db().fbaAutomationRun.update({ where: { id: outcome.runId! }, data: { startedAt: new Date(NOW.getTime() - 91 * 86_400_000) } }))
    expect((await inside(() => run.housekeeping(NOW))).pruned).toBe(1)
    expect(await inside(() => db().fbaAutomationSkuSnapshot.count())).toBe(0)
    expect((await cardsOf(ruleId)).map((c) => [c.status, c.runId])).toEqual([['APPROVED', null]])
  })
})

describe('FB-11 — one limits decision per send', () => {
  const decisionsOf = (ruleId: string) => inside(() => db().fbaSendDecision.findMany({ where: { ruleId }, orderBy: { decidedAt: 'asc' } }))
  const checksOf = (d: { checks: unknown }) => d.checks as Array<{ code: string; pass: boolean | null; words: string }>
  const KNOWN = { estimateCents: 8_640, amazonFeeCents: 0, boxes: 9, pallets: 0, capacity: { fits: true } }
  let transport: { kind: 'fake'; send: ReturnType<typeof vi.fn> }
  beforeEach(async () => {
    vi.unstubAllEnvs()
    amazon.fetch.mockClear()
    const client = await import('../../clients/amazon-fba-inbound-v2.client.js')
    transport = { kind: 'fake', send: vi.fn(async () => { throw new Error('Amazon must never be called by the run') }) }
    client.setInboundTransportForTests(transport as never)
  })
  afterEach(async () => {
    vi.unstubAllEnvs()
    ;(await import('../../clients/amazon-fba-inbound-v2.client.js')).setInboundTransportForTests(null)
    // Nothing the run does reaches Amazon.
    expect(amazon.fetch).not.toHaveBeenCalled()
    expect(transport.send).not.toHaveBeenCalled()
  })

  it('PROPOSE: one decision per PENDING card; with no quote / fee / boxes / pallets / capacity it is NEEDS_PERSON, never PASS', async () => {
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    const cards = await cardsOf(ruleId)
    const decisions = await decisionsOf(ruleId)
    expect(decisions).toHaveLength(1)
    expect(decisions[0]).toMatchObject({ proposalId: cards[0].id, runId: outcome.runId, level: 'PROPOSE', verdict: 'NEEDS_PERSON', decidedBy: 'auto', planRowId: null })
    const by = Object.fromEntries(checksOf(decisions[0]).map((c) => [c.code, c]))
    expect(by.UNITS_PER_SEND).toMatchObject({ pass: true, words: '258 u within 400 a send' })
    expect(by.UNITS_PER_SKU).toMatchObject({ pass: true, words: 'largest SKU 94 u within 120 a SKU' })
    expect(by.DATA_FRESH).toMatchObject({ pass: true, words: 'FBA stock read 2 h ago, within 6 h' })
    expect(by.OWN_FLOOR).toMatchObject({ pass: true })
    expect(by.EUR_PER_SEND).toMatchObject({ pass: null })
    expect(by.AMAZON_FEE).toMatchObject({ pass: null, words: 'Amazon fee not known yet: a person decides' })
    expect(decisions[0].money).toMatchObject({ estimateCents: null, monthToDateCents: 0, feeCents: null })
    expect(outcome.proposals[0].limits).toMatchObject({ verdict: 'NEEDS_PERSON' })
  })

  it('with every fact known and inside the limits: PASS (10 of 10 held) — and still only a PENDING card for a person', async () => {
    sendFacts = KNOWN; cardFacts = KNOWN_CARD
    const ruleId = await rule({})
    await runOf(ruleId)
    const [decision] = await decisionsOf(ruleId)
    expect(decision).toMatchObject({ verdict: 'PASS', notes: 'Inside every limit', money: { estimateCents: 8_640, feeCents: 0 } })
    expect(checksOf(decision).every((c) => c.pass === true)).toBe(true)
    expect((await cardsOf(ruleId)).map((c) => c.status)).toEqual(['PENDING'])
  })

  it.each([
    ['an Amazon fee above €0', () => { sendFacts = { ...KNOWN, amazonFeeCents: 38 } }, {}, 'AMAZON_FEE', 'Amazon fee €0.38 above €0 stops (fixed)'],
    ['data older than 6 h (the run itself still runs under its 26 h)', () => { sendFacts = KNOWN; cardFacts = KNOWN_CARD; state.syncAt = new Date(NOW.getTime() - 7 * 3_600_000) }, {}, 'DATA_FRESH', 'FBA stock read 7 h ago, older than 6 h'],
    ['€ per send over the business limit', () => { sendFacts = { ...KNOWN, estimateCents: 31_240 } }, {}, 'EUR_PER_SEND', '€312.40 over €250 a send'],
    ['the rule\'s narrower units per send', () => { sendFacts = KNOWN; cardFacts = KNOWN_CARD }, { limits: { sendUnits: 200 } }, 'UNITS_PER_SEND', '258 u over 200 a send'],
  ])('STOP: %s', async (_name, set, ruleData, code, words) => {
    set()
    const ruleId = await rule(ruleData)
    await runOf(ruleId)
    const [decision] = await decisionsOf(ruleId)
    expect(decision.verdict).toBe('STOP')
    expect(checksOf(decision).find((c) => c.code === code)).toMatchObject({ pass: false, words })
  })

  it('FB-17b: the run\'s capacity read decides CAPACITY (258 u × 0.001 m³ = 0.26 m³): fits → PASS', async () => {
    const { capacity: _c, ...noCapacity } = KNOWN
    sendFacts = noCapacity; cardFacts = KNOWN_CARD
    capacityM3 = 1
    const fits = await rule({})
    await runOf(fits)
    const [passed] = await decisionsOf(fits)
    expect(passed.verdict).toBe('PASS')
    expect(checksOf(passed).find((c) => c.code === 'CAPACITY')).toMatchObject({ pass: true, words: 'Fits the capacity left in IT 2026-12: STANDARD: the send needs 0.26 m³, 1.00 m³ left of 1.00 m³' })
  })

  it('FB-17b: a send that does not fit the run\'s capacity read stops on CAPACITY', async () => {
    const { capacity: _c, ...noCapacity } = KNOWN
    sendFacts = noCapacity; cardFacts = KNOWN_CARD
    capacityM3 = 0.2
    const full = await rule({})
    await runOf(full)
    const [stopped] = await decisionsOf(full)
    expect(stopped.verdict).toBe('STOP')
    expect(checksOf(stopped).find((c) => c.code === 'CAPACITY')).toMatchObject({ pass: false, words: 'Does not fit the capacity left in IT 2026-12: STANDARD: the send needs 0.26 m³, 0.20 m³ left of 0.20 m³' })
  })

  it('OBSERVE writes no decision; the Test answers the verdict and writes nothing', async () => {
    state.level = 'OBSERVE'
    const watched = await rule({})
    await runOf(watched)
    expect(await decisionsOf(watched)).toHaveLength(0)
    // The older business rule would own every SKU: out of the way for the Test.
    await inside(() => db().fbaAutomationRule.update({ where: { id: watched }, data: { deletedAt: new Date() } }))
    state.level = 'PROPOSE'
    sendFacts = KNOWN; cardFacts = KNOWN_CARD
    const tested = await rule({})
    const answer = await inside(() => run.testRule(tested, deps(), NOW))
    expect(answer.proposals[0].limits).toMatchObject({ verdict: 'PASS', held: 10, total: 10 })
    expect(await inside(() => db().fbaSendDecision.count())).toBe(0)
  })

  it('AUTO without NEXUS_ENABLE_FBA_AUTO_LEVEL runs exactly as PROPOSE', async () => {
    state.level = 'AUTO'
    const ruleId = await rule({ level: 'AUTO' })
    const outcome = await runOf(ruleId)
    expect(outcome.level).toBe('PROPOSE')
    expect(await inside(() => db().fbaAutomationRun.findUniqueOrThrow({ where: { id: outcome.runId! }, select: { level: true } }))).toEqual({ level: 'PROPOSE' })
    expect((await decisionsOf(ruleId)).map((d) => d.level)).toEqual(['PROPOSE'])
  })

  it('AUTO with the server switch: the decision is AUTO, the card still PENDING (nothing booked); a PASS counts into the month', async () => {
    vi.stubEnv('NEXUS_ENABLE_FBA_AUTO_LEVEL', '1')
    state.level = 'AUTO'
    sendFacts = KNOWN; cardFacts = KNOWN_CARD
    const ruleId = await rule({ level: 'AUTO' })
    const first = await runOf(ruleId)
    expect(first.level).toBe('AUTO')
    expect((await cardsOf(ruleId)).map((c) => c.status)).toEqual(['PENDING'])
    const second = await runOf(ruleId)
    expect(second.level).toBe('AUTO')
    const decisions = await decisionsOf(ruleId)
    expect(decisions.map((d) => [d.level, d.verdict])).toEqual([['AUTO', 'PASS'], ['AUTO', 'PASS']])
    expect(decisions.map((d) => (d.money as { monthToDateCents: number }).monthToDateCents)).toEqual([0, 8_640])
    // Nothing went to Amazon: no plan, no shipment.
    expect(await inside(() => db().fbaInboundPlanV2.count())).toBe(0)
    expect(await inside(() => db().fBAShipment.count())).toBe(0)
  })
})

describe('FB-13 — the exceptions of a card, the list, the window and a person\'s fix', () => {
  const KNOWN = { estimateCents: 8_640, amazonFeeCents: 0, boxes: 9, pallets: 0, capacity: { fits: true } }
  const OWNER = { ...person, isOwner: true }
  const ROLE = { actor: 'anna@example.test', userId: 'u-anna', isOwner: false }
  let ex: typeof import('./exceptions.service.js')
  beforeAll(async () => { ex = await import('./exceptions.service.js') })
  afterEach(async () => {
    await inside(async () => {
      await db().product.updateMany({ where: { id: { in: [ids.a, ids.b, ids.d] } }, data: { fnsku: null, hazmatUnNumber: null } })
      await db().productPackage.deleteMany({})
      await db().brandSettings.updateMany({ data: { fbaAutoLimits: {} } })
    })
  })
  const cardOf = async (ruleId: string) => (await cardsOf(ruleId)).find((c) => c.status === 'PENDING')!
  const exceptionsOf = (card: { exceptions: unknown }) => card.exceptions as Array<{ code: string; pass: boolean | null; skus: string[]; fixes: Array<{ id: string; kind: string; who: string }> }>
  const listed = async () => {
    await inside(() => db().product.updateMany({ where: { id: { in: [ids.a, ids.b, ids.d] } }, data: { fnsku: 'X00FNSKU' } }))
    await inside(() => db().product.update({ where: { id: ids.a }, data: { hazmatUnNumber: 'UN1950' } }))
  }

  it('the run stores the card\'s exceptions from Nexus\'s own facts: one code (the first STOP), missing facts NEEDS_PERSON, never a PASS', async () => {
    sendFacts = KNOWN
    const ruleId = await rule({})
    const outcome = await runOf(ruleId)
    const card = await cardOf(ruleId)
    const list = exceptionsOf(card)
    // No FNSKU, no case pack, no prep owner, the terms not ticked (no market row), nothing from FB-17 yet.
    expect(list.map((e) => [e.code, e.pass])).toEqual([
      ['NO_FNSKU', false], ['NO_CASE_PACK', false], ['PREP_OWNER', null], ['TERMS_NOT_ACCEPTED', false], ['PCP_UNAVAILABLE', null],
      ['CAPACITY', null], ['PLACEMENT_SPLIT', null], ['NOT_WORKING_DAY', null],
    ])
    expect(list[0].skus).toEqual(['AUTO-A', 'AUTO-B', 'AUTO-D'])
    expect(card).toMatchObject({ exceptionCode: 'NO_FNSKU', exceptionDecision: null })
    expect(card.exceptionAt?.toISOString()).toBe(NOW.toISOString())
    expect(outcome.proposals[0]).toMatchObject({ exceptionCode: 'NO_FNSKU', limits: { verdict: 'NEEDS_PERSON' } })
    // The exceptions the limit checks do not carry are in the decision too: a send with an exception is never a PASS.
    const [decision] = await inside(() => db().fbaSendDecision.findMany({ where: { ruleId } }))
    expect(decision.verdict).toBe('NEEDS_PERSON')
    expect((decision.checks as Array<{ code: string }>).map((c) => c.code)).toEqual(expect.arrayContaining(['NO_FNSKU', 'TERMS_NOT_ACCEPTED', 'CAPACITY']))
    // Capacity held as a limit and is an exception (no month typed): one line, not known.
    expect((decision.checks as Array<{ code: string; pass: boolean | null }>).filter((c) => c.code === 'CAPACITY').map((c) => c.pass)).toEqual([null])

    // FNSKUs set, one SKU dangerous goods, one prepped by Amazon → HAZMAT is the card's code.
    await listed()
    await inside(() => db().productPackage.create({ data: { productId: ids.b, fbaPrepOwner: 'AMAZON' } as never }))
    await runOf(ruleId)
    const again = await cardOf(ruleId)
    expect(again.exceptionCode).toBe('HAZMAT')
    const byCode = Object.fromEntries(exceptionsOf(again).map((e) => [e.code, e]))
    expect(byCode.HAZMAT).toMatchObject({ pass: false, skus: ['AUTO-A'] })
    expect(byCode.PREP_OWNER).toMatchObject({ pass: false, skus: ['AUTO-B', 'AUTO-A', 'AUTO-D'] })
    expect(byCode.NO_FNSKU).toBeUndefined()
  })

  it('a stuck inbound left off the card is its exception', async () => {
    const shipment = await inside(() => db().fBAShipment.create({ data: { shipmentId: 'FBA-STUCK-13', destinationFC: 'MXP5', status: 'IN_TRANSIT', shippedAt: new Date(NOW.getTime() - 40 * 86_400_000) } }))
    await inside(() => db().fBAShipmentItem.create({ data: { shipmentId: shipment.id, productId: ids.a, quantitySent: 10 } }))
    cardFacts = KNOWN_CARD
    sendFacts = KNOWN
    const ruleId = await rule({})
    await runOf(ruleId)
    const card = await cardOf(ruleId)
    expect(card.exceptionCode).toBe('STUCK_INBOUND')
    expect(exceptionsOf(card)).toEqual([expect.objectContaining({ code: 'STUCK_INBOUND', pass: false, skus: ['AUTO-A'] })])
  })

  it('list (newest first, filters), the window ("1 of 1", every check) and proposal reads carry the exceptions', async () => {
    sendFacts = KNOWN
    await listed()
    const ruleId = await rule({})
    await runOf(ruleId)
    const card = await cardOf(ruleId)
    const all = await inside(() => ex.listExceptions({}))
    expect(all.exceptions).toHaveLength(1)
    expect(all.exceptions[0]).toMatchObject({ proposalId: card.id, code: 'HAZMAT', title: 'Hazmat', state: 'STOP', override: 'NEVER', market: 'IT', from: { code: 'TEST-MAIN' }, version: card.updatedAt.toISOString() })
    expect(all.exceptions[0].fixes.map((f) => f.id)).toEqual(['OWN_CARRIER', 'LEAVE_OUT'])
    expect(all.byCode).toEqual({ HAZMAT: 1 })
    expect((await inside(() => ex.listExceptions({ code: 'DATA_STALE' }))).exceptions).toEqual([])
    expect((await inside(() => ex.listExceptions({ market: 'de' }))).exceptions).toEqual([])
    expect((await inside(() => ex.listExceptions({ ruleId, status: 'ALL' }))).exceptions).toHaveLength(1)
    expect(await caught(() => inside(() => ex.listExceptions({ code: 'NOPE' })))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => inside(() => ex.listExceptions({ status: 'NOPE' })))).toMatchObject({ code: 'REFUSED' })

    const window = await inside(() => ex.readException(card.id))
    expect(window.position).toEqual({ index: 1, of: 1, prevId: null, nextId: null })
    expect(window.limits.total).toBeGreaterThanOrEqual(10)
    expect(window.limits.checks.map((c) => c.code)).toEqual(expect.arrayContaining(['EUR_PER_SEND', 'HAZMAT']))
    expect(window.proposal).toMatchObject({ id: card.id, exceptionCode: 'HAZMAT', exceptionDecision: null })
    // FB-17c: no plan yet → the booking facts are null with the words; a viewer who is not the Owner decides no Owner fix.
    expect(window).toMatchObject({ planId: null, quotedCents: null, currency: null, carrier: null, voidableUntil: null, viewer: { mayDecideOwner: false, mayStart: false } })
    expect(window.comingLater.quotedCents).toMatch(/No plan yet/)
    expect((await inside(() => ex.readException(card.id, { isOwner: true }))).viewer).toEqual({ mayDecideOwner: true, mayStart: true })
    expect(await caught(() => inside(() => ex.readException('nope')))).toMatchObject({ code: 'NOT_FOUND' })

    const read = await inside(() => proposals.readProposal(card.id))
    expect(read.exceptions.map((e) => e.code)[0]).toBe('HAZMAT')
  })

  it('decide: LATER is 409 COMES_LATER, OPEN 400, a stale version 409; Leave it out skips the line, records who, audits; a second pick is "decided by someone else"', async () => {
    sendFacts = KNOWN
    await listed()
    const ruleId = await rule({})
    await runOf(ruleId)
    const card = await cardOf(ruleId)
    const version = card.updatedAt.toISOString()
    const decide = (body: Record<string, unknown>, who: typeof ROLE = ROLE) => inside(() => ex.decideException(card.id, { version, ...body }, who))

    // FB-17: "Book our own carrier" asks Amazon (QUOTE): the send is refused here (no Amazon account) and the card is untouched.
    expect(await caught(() => decide({ code: 'HAZMAT', fixId: 'OWN_CARRIER' }))).toMatchObject({ code: 'REFUSED' })
    expect((await cardOf(ruleId)).status).toBe('PENDING')
    expect(await caught(() => decide({ code: 'NO_CASE_PACK', fixId: 'OPEN_CASE_PACK' }))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => decide({ code: 'HAZMAT', fixId: 'NOPE' }))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => decide({ code: 'DATA_STALE', fixId: 'RUN_NOW' }))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => decide({ code: 'HAZMAT', fixId: 'LEAVE_OUT', version: undefined }))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => decide({ code: 'HAZMAT', fixId: 'LEAVE_OUT', version: '2020-01-01T00:00:00.000Z' }))).toMatchObject({ code: 'CONFLICT', message: 'The proposal changed meanwhile: read it again.' })
    expect(await caught(() => inside(() => ex.decideException('nope', { code: 'HAZMAT', fixId: 'LEAVE_OUT', version }, ROLE)))).toMatchObject({ code: 'NOT_FOUND' })
    // Nothing above changed the card.
    expect((await cardOf(ruleId)).updatedAt.toISOString()).toBe(version)

    const answer = await decide({ code: 'HAZMAT', fixId: 'LEAVE_OUT' })
    expect(answer.decision).toMatchObject({ code: 'HAZMAT', fixId: 'LEAVE_OUT', kind: 'SKIP_LINES', words: 'Leave it out', by: 'anna@example.test' })
    expect(answer.card.decision).toMatchObject({ fixId: 'LEAVE_OUT' })
    const after = await cardOf(ruleId)
    expect(linesOf(after).filter((l) => l.skipped).map((l) => l.productId)).toEqual([ids.a])
    expect(after.status).toBe('PENDING')
    const audit = await inside(() => db().auditLog.findMany({ where: { entityId: card.id, action: 'decide_fba_exception' } }))
    expect(audit).toHaveLength(1)

    expect(await caught(() => decide({ code: 'HAZMAT', fixId: 'LEAVE_OUT' }))).toMatchObject({
      code: 'CONFLICT', message: expect.stringMatching(/^Decided by someone else: anna@example\.test picked "Leave it out" at \d\d:\d\d\. Read it again\.$/),
    })
  })

  it('decide: a raise is the Owner\'s (403 for the role) and saves the limit; set units and prep owner = us change only Nexus', async () => {
    sendFacts = { ...KNOWN, estimateCents: 31_240 }
    cardFacts = { ...KNOWN_CARD, prep: { amazon: [], unset: ['AUTO-A'] } }
    const ruleId = await rule({ limits: { skuUnits: 80 } })
    await runOf(ruleId)
    let card = await cardOf(ruleId)
    // A known STOP outranks an earlier NEEDS_PERSON (prep owner not set).
    expect(card.exceptionCode).toBe('EUR_PER_SEND')
    expect(exceptionsOf(card).map((e) => e.code)).toEqual(['PREP_OWNER', 'EUR_PER_SEND', 'UNITS_PER_SKU'])
    const decide = (body: Record<string, unknown>, who: typeof ROLE) => inside(() => ex.decideException(card.id, { version: card.updatedAt.toISOString(), ...body }, who))

    expect(await caught(() => decide({ code: 'EUR_PER_SEND', fixId: 'RAISE_LIMIT' }, ROLE))).toMatchObject({ code: 'FORBIDDEN' })
    await decide({ code: 'EUR_PER_SEND', fixId: 'RAISE_LIMIT' }, OWNER)
    expect((await inside(() => db().brandSettings.findFirst({ select: { fbaAutoLimits: true } })))?.fbaAutoLimits).toMatchObject({ sendEurCents: 35_000 })

    card = await cardOf(ruleId)
    await decide({ code: 'UNITS_PER_SKU', fixId: 'SET_UNITS' }, ROLE)
    card = await cardOf(ruleId)
    // 94 → 80 (AUTO-A); 86 → 80 (AUTO-B); 78 stays.
    expect(linesOf(card).map((l) => l.units)).toEqual([80, 80, 78])
    expect(card.units).toBe(238)

    await decide({ code: 'PREP_OWNER', fixId: 'PREP_BY_US' }, ROLE)
    expect(await inside(() => db().productPackage.findMany({ select: { productId: true, fbaPrepOwner: true } }))).toEqual([{ productId: ids.a, fbaPrepOwner: 'SELLER' }])
    // Nothing went to Amazon: no plan, no shipment.
    expect(await inside(() => db().fbaInboundPlanV2.count())).toBe(0)
  })

  it('decide: Skip today skips the card; a skipped card is no longer decided (409)', async () => {
    sendFacts = { ...KNOWN, estimateCents: null }
    cardFacts = KNOWN_CARD
    const ruleId = await rule({})
    await runOf(ruleId)
    const card = await cardOf(ruleId)
    expect(card.exceptionCode).toBe('EUR_PER_SEND')
    const answer = await inside(() => ex.decideException(card.id, { code: 'EUR_PER_SEND', fixId: 'SKIP_TODAY', version: card.updatedAt.toISOString() }, ROLE))
    expect(answer.proposal.status).toBe('SKIPPED')
    expect(answer.proposal.skipReason).toBe('€ per send: Skip today')
    const stale = await caught(() => inside(() => ex.decideException(card.id, { code: 'EUR_PER_SEND', fixId: 'SKIP_TODAY', version: answer.card.version }, ROLE)))
    expect(stale).toMatchObject({ code: 'WRONG_STATE' })
  })
})
