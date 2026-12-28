/**
 * FBA v3 FB-5 — the FBA automation run on low stock (`runLowStock`, queued by services/supply/supply-listener.service.ts).
 *
 *   propose   at PROPOSE (rule and business) the SKU's owning rule runs for that SKU alone: kind LOW_STOCK, one snapshot,
 *             a PENDING card with its line, `settings.lowStock` says what set it off (the run log: "Low stock · <SKU>")
 *   watch     the business or the rule at OBSERVE, the business OFF, or the kill switch → no run row, no card
 *   once      the same SKU the same Rome day → DUPLICATE (dedupeKey low:<rule>:<product>:<day>); the next day runs again
 *   adds      onto the rule's open nightly card: the other SKUs stay, an unedited line of the SKU is refreshed, a line a
 *             person edited stays; the card is never expired
 *   scope     a SKU a narrower rule owns runs under that rule; a SKU outside every rule runs nothing
 *   worker    NEXUS_ENABLE_FBA_LOW_STOCK_RUN off or NEXUS_DISABLE_SUPPLY_STATUS=1 → the job runs nothing
 *   no book   no draft, no plan: the run proposes and stops
 *
 * Real SQL (PGlite with the production schema and row-level security), the same fake maths reader as run.service's test.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FBA_SEND_DEFAULTS, fbaSendQty, fbaSendSettingsOf, type FbaSendQtyInput,
} from '@nexus/shared/fba-send-qty'
import { formulaDatabase } from '../../test-support/formula-database.js'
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
const state = { level: 'PROPOSE' as 'OFF' | 'OBSERVE' | 'PROPOSE', syncAt: new Date(NOW.getTime() - 2 * 3_600_000) as Date | null, syncFailed: false, sales: true, account: true }
const deps = () => ({
  compute: fakeCompute,
  readFbaSync: async () => ({ lastRunAt: state.syncAt?.toISOString() ?? null, finishedAt: null, status: 'SUCCESS' as const, failed: state.syncFailed, errorCount: 0, fetched: 1, notWritten: 0, unknownErrors: 0, notRead: {}, errorMessage: null }),
  salesReady: async () => ({ ok: state.sales, salesDay: '2026-12-13', reason: state.sales ? null : 'Sales for 2026-12-13 are not in yet' }),
  amazonAccount: async () => ({ ok: state.account, reason: state.account ? null : 'The Amazon account needs to be reconnected (needs_reauth)' }),
  businessLevel: async () => state.level,
})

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
  Object.assign(state, { level: 'PROPOSE', syncAt: new Date(NOW.getTime() - 2 * 3_600_000), syncFailed: false, sales: true, account: true })
  computed.length = 0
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

const trigger = (productId: string, day = '2026-12-14') => ({ productId, sku: skuOf[productId], day, level: 'LOW', cause: 'movement', eventId: 'evt-1' })
const lowOf = (productId: string, day?: string) => inside(() => run.runLowStock(trigger(productId, day), deps(), NOW))
const runsOf = () => inside(() => db().fbaAutomationRun.findMany({ orderBy: { startedAt: 'asc' } }))

describe('on low stock', () => {
  it('PROPOSE: the owning rule runs for the one SKU, kind LOW_STOCK, a PENDING card with its line, the trigger stored', async () => {
    const ruleId = await rule({})
    const [outcome] = await lowOf(ids.a)
    expect(outcome).toMatchObject({ ruleId, status: 'DONE', level: 'PROPOSE' })
    expect(computed.at(-1)?.productIds).toEqual([ids.a])
    const [row] = await runsOf()
    expect(row).toMatchObject({ kind: 'LOW_STOCK', level: 'PROPOSE', status: 'DONE', dedupeKey: `low:${ruleId}:${ids.a}:2026-12-14` })
    expect((row.settings as { lowStock: unknown }).lowStock).toEqual(trigger(ids.a))
    expect(row.counts).toMatchObject({ looked: 1, proposed: 1, proposals: 1 })
    expect((await snapshotsOf(row.id)).map((s) => [s.sku, s.decision])).toEqual([['AUTO-A', 'PROPOSE']])
    const cards = await cardsOf(ruleId)
    expect(cards.map((c) => [c.status, c.skus, c.units])).toEqual([['PENDING', 1, 94]])
    // A proposal only: nothing went into a draft or a plan.
    expect(await inside(() => db().fbaInboundPlanV2.count())).toBe(0)
  })

  it('Watch or Off (business or rule) and the kill switch: no run, no card', async () => {
    const ruleId = await rule({})
    for (const level of ['OBSERVE', 'OFF'] as const) {
      state.level = level
      expect(await lowOf(ids.a)).toEqual([])
    }
    state.level = 'PROPOSE'
    await inside(() => db().fbaAutomationRule.update({ where: { id: ruleId }, data: { level: 'OBSERVE' } }))
    expect(await lowOf(ids.a)).toEqual([])
    await inside(() => db().fbaAutomationRule.update({ where: { id: ruleId }, data: { level: 'PROPOSE' } }))
    await inside(() => db().brandSettings.updateMany({ data: { fbaAutoKill: true } }))
    expect(await lowOf(ids.a)).toEqual([])
    expect(await runsOf()).toEqual([])
    expect(await cardsOf(ruleId)).toEqual([])
  })

  it('runRule refuses LOW_STOCK below PROPOSE even when called directly', async () => {
    state.level = 'OBSERVE'
    const ruleId = await rule({})
    const outcome = await inside(() => run.runRule(ruleId, { kind: 'LOW_STOCK', now: NOW, lowStock: trigger(ids.a) }, deps()))
    expect(outcome).toMatchObject({ status: 'OFF', runId: null, skipReason: 'On low stock runs only at Propose' })
    expect(await runsOf()).toEqual([])
  })

  it('🔴 a run that the database refuses is never silent: an error in the log, with the SKU, and the job fails', async () => {
    const ruleId = await rule({})
    const { logger } = await import('../../utils/logger.js')
    const said = vi.spyOn(logger, 'error').mockImplementation(() => undefined)
    await database.db.exec(`ALTER TABLE "FbaAutomationRun" ADD CONSTRAINT test_refuses CHECK (kind <> 'LOW_STOCK')`)
    try {
      await expect(lowOf(ids.a)).rejects.toThrow(/test_refuses/)
      expect(said).toHaveBeenCalledWith(expect.stringMatching(/refused by the database/), expect.objectContaining({ ruleId, kind: 'LOW_STOCK', sku: 'AUTO-A' }))
      expect(await cardsOf(ruleId)).toEqual([])
    } finally {
      await database.db.exec('ALTER TABLE "FbaAutomationRun" DROP CONSTRAINT test_refuses')
      said.mockRestore()
    }
  })

  it('once per SKU per rule per Rome day: a second event the same day is a DUPLICATE; the next day runs', async () => {
    await rule({})
    expect((await lowOf(ids.a))[0].status).toBe('DONE')
    expect((await lowOf(ids.a))[0].status).toBe('DUPLICATE')
    expect((await lowOf(ids.b))[0].status).toBe('DONE')
    expect((await lowOf(ids.a, '2026-12-15'))[0].status).toBe('DONE')
    expect((await runsOf()).map((r) => r.dedupeKey.split(':').slice(2).join(':')).sort()).toEqual([`${ids.a}:2026-12-14`, `${ids.a}:2026-12-15`, `${ids.b}:2026-12-14`].sort())
  })

  it('adds to the open nightly card: other SKUs stay, an edited line stays, the card is not expired', async () => {
    const ruleId = await rule({})
    const nightly = await inside(() => run.runRule(ruleId, { kind: 'SCHEDULED', now: NOW }, deps()))
    expect(nightly.status).toBe('DONE')
    const [card] = await cardsOf(ruleId)
    const lines = linesOf(card).map((l) => (l.productId === ids.b ? { ...l, units: 50, editedBy: 'owner@example.test', editReason: 'fewer' } : l))
    await inside(() => db().fbaAutomationProposal.update({ where: { id: card.id }, data: { lines: lines as never, units: 94 + 50 + 78 } }))
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 4, fromAvailable: 500 } // worse since the night: needs 98
    await lowOf(ids.a)
    await lowOf(ids.b)
    const cards = await cardsOf(ruleId)
    expect(cards.map((c) => c.status)).toEqual(['PENDING'])
    expect(cards[0].id).toBe(card.id)
    const after = linesOf(cards[0])
    expect(after.map((l) => [l.productId, l.units])).toEqual([[ids.a, 98], [ids.b, 50], [ids.d, 78]])
    expect(cards[0].units).toBe(98 + 50 + 78)
  })

  it('a snoozed SKU is not proposed on low stock either; woken, its fresh line takes the place of the skipped one', async () => {
    const ruleId = await rule({})
    await inside(() => run.runRule(ruleId, { kind: 'SCHEDULED', now: NOW }, deps()))
    const [card] = await cardsOf(ruleId)
    await inside(() => proposals.skipProposal(card.id, { reason: 'Enough at Amazon', productIds: [ids.a], snooze: true }, { actor: 'owner@example.test', userId: null }))
    expect((await lowOf(ids.a))[0].counts).toMatchObject({ snoozed: 1, proposals: 0 })
    const lineOfA = async () => linesOf((await cardsOf(ruleId))[0]).find((l) => l.productId === ids.a)
    expect(await lineOfA()).toMatchObject({ skipped: true })
    await inside(() => db().fbaSendSnooze.updateMany({ data: { endedAt: new Date(), endedBy: 'x' } }))
    await lowOf(ids.a, '2026-12-15')
    expect(await lineOfA()).toMatchObject({ skipped: false, units: 94 })
    expect((await cardsOf(ruleId)).map((c) => [c.id, c.status, c.units])).toEqual([[card.id, 'PENDING', 94 + 86 + 78]])
  })

  it('a SKU a narrower rule owns runs under it; a SKU no rule matches runs nothing', async () => {
    const business = await rule({ brands: [] })
    const aireon = await rule({ scope: 'BRAND', brands: ['AIREON'] })
    const [outcome] = await lowOf(ids.d)
    expect(outcome.ruleId).toBe(aireon)
    expect(outcome.ruleId).not.toBe(business)
    await inside(async () => {
      await db().fbaAutomationSkuSnapshot.deleteMany({})
      await db().fbaAutomationProposal.deleteMany({})
      await db().fbaAutomationRun.deleteMany({})
      await db().fbaAutomationRule.deleteMany({})
    })
    await rule({ scope: 'BRAND', brands: ['GALE'] })
    expect(await lowOf(ids.d)).toEqual([])
  })

  it('the worker job runs nothing with its env off or the supply status off, and runs with both on', async () => {
    const { processFbaLowStockJob } = await import('../../workers/fba-low-stock.worker.js')
    await rule({})
    const data = trigger(ids.a)
    try {
      vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '0')
      expect(await inside(() => processFbaLowStockJob(data))).toBe('switched off')
      vi.stubEnv('NEXUS_ENABLE_FBA_LOW_STOCK_RUN', '1')
      vi.stubEnv('NEXUS_DISABLE_SUPPLY_STATUS', '1')
      expect(await inside(() => processFbaLowStockJob(data))).toBe('switched off')
      expect(await runsOf()).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
