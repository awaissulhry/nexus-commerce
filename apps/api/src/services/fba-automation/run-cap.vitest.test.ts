/**
 * FBA v3 FB-13a — a capped proposal line says why and which PO refills it.
 *
 *   own stock  the From warehouse has less free than the need: the line sends what is free, `cap` says OWN_STOCK; at 0
 *              free the SKU is on the card as a waiting 0 line (never counted, never approved) with the earliest open
 *              PO / inbound that refills it (the real reader: resolveAtp's open POs and inbounds)
 *   own floor  the keep-back takes part of the stock: OWN_FLOOR
 *   limits     per SKU, per day (business): SKU_LIMIT, DAY_UNITS; several at once add up to need − sent
 *   no cap     a line that sends its need has cap null (also on the read)
 *   stored     the cap is in FbaAutomationProposal.lines (JSON, no column) and the read gives it back as stored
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
    }
  })
  return {
    from: { id: fromId, code: q.from! }, market: q.market ?? 'IT', pool: { locationId: 'pool', code: 'AMAZON-EU-FBA', markets: ['IT'] },
    settings, settingsSource: 'BUSINESS', speedWindowDays: 30, generatedAt: new Date().toISOString(),
    fbaSync: { lastRunAt: null, finishedAt: null, status: null, failed: false, errorCount: null, fetched: null, errorMessage: null },
    truncated: false, rows,
  }
}

const NOW = new Date('2026-12-14T06:00:00.000Z') // 07:00 Rome
const state = { level: 'PROPOSE' as 'OFF' | 'OBSERVE' | 'PROPOSE', syncAt: new Date(NOW.getTime() - 2 * 3_600_000) as Date | null, syncFailed: false, sales: true, account: true }
const deps = () => ({
  compute: fakeCompute,
  readFbaSync: async () => ({ lastRunAt: state.syncAt?.toISOString() ?? null, finishedAt: null, status: 'SUCCESS' as const, failed: state.syncFailed, errorCount: 0, fetched: 1, errorMessage: null }),
  salesReady: async () => ({ ok: state.sales, salesDay: '2026-12-13', reason: state.sales ? null : 'Sales for 2026-12-13 are not in yet' }),
  amazonAccount: async () => ({ ok: state.account, reason: state.account ? null : 'The Amazon account needs to be reconnected (needs_reauth)' }),
  businessLevel: async () => state.level,
})

type Cap = { cappedTo: number; need: number; reasons: Array<{ code: string; units: number; words: string }>; refill: { poId: string | null; poNumber: string | null; inboundId: string | null; eta: string | null; units: number; words: string } | null }
type Line = { productId: string; units: number; proposedUnits: number; cap?: Cap | null }
const rule = (data: Record<string, unknown> = {}) => inside(() => db().fbaAutomationRule.create({
  data: { name: `rule-${Math.random().toString(36).slice(2, 8)}`, level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', fromLocationIds: [ids.main], trigger: { reorderPoint: true }, createdBy: 'test', ...data } as never,
  select: { id: true },
})).then((r) => r.id)
const runOf = (ruleId: string, extra: Record<string, unknown> = {}) => inside(() => run.runRule(ruleId, { kind: 'MANUAL', now: NOW }, { ...deps(), ...extra }))
const cardOf = async (ruleId: string) => {
  const cards = await inside(() => db().fbaAutomationProposal.findMany({ where: { ruleId }, orderBy: { createdAt: 'asc' } }))
  expect(cards).toHaveLength(1)
  return cards[0]
}
const lineOf = (card: { lines: unknown }, productId: string) => (card.lines as Line[]).find((l) => l.productId === productId)
const sum = (cap: Cap) => cap.reasons.reduce((n, r) => n + r.units, 0)

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    ids.main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main' } })).id
    ids.spare = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SPARE', name: 'Spare' } })).id
    await d.brandSettings.create({ data: { companyName: 'Test' } })
    await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
    const product = async (key: keyof typeof ids, sku: string) => {
      ids[key] = (await d.product.create({ data: { sku, name: sku, basePrice: '10.00', brand: 'GALE' } as never })).id
      skuOf[ids[key]] = sku
    }
    await product('a', 'CAP-A')
    await product('b', 'CAP-B')
    await product('c', 'CAP-C')
    await product('d', 'CAP-D')
    await product('e', 'CAP-E')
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
  // Speed 2/d, L 9 SD 7 C 35 → target 102. A needs 94 (8 at Amazon), B 86 (16), C 22 (80, OK band: not due).
  fixture['TEST-MAIN'] = {
    [ids.a]: { speed: 2, fbaAvailable: 8, fromAvailable: 500 },
    [ids.b]: { speed: 2, fbaAvailable: 16, fromAvailable: 500 },
    [ids.c]: { speed: 2, fbaAvailable: 80, fromAvailable: 500 },
  }
  await inside(async () => {
    const d = db()
    await d.fbaAutomationSkuSnapshot.deleteMany({})
    await d.fbaAutomationProposal.deleteMany({})
    await d.fbaAutomationRun.deleteMany({})
    await d.fbaAutomationRule.deleteMany({})
    await d.inboundShipmentItem.deleteMany({})
    await d.inboundShipment.deleteMany({})
    await d.purchaseOrderItem.deleteMany({})
    await d.purchaseOrder.deleteMany({})
    await d.brandSettings.updateMany({ data: { fbaAutoKill: false, fbaAutoMaxUnitsPerRun: null, fbaAutoMaxUnitsPerSku: null, fbaAutoMinUnits: null, fbaAutoFeedLocationIds: [] } })
  })
})

const po = (data: { poNumber: string; status: string; eta: string | null; sku: string; productId: string; ordered: number; received?: number }) => inside(() => db().purchaseOrder.create({
  data: {
    poNumber: data.poNumber, status: data.status, expectedDeliveryDate: data.eta ? new Date(`${data.eta}T00:00:00.000Z`) : null,
    items: { create: [{ sku: data.sku, productId: data.productId, quantityOrdered: data.ordered, quantityReceived: data.received ?? 0 }] },
  } as never,
  select: { id: true },
})).then((r) => r.id)

describe('own stock', () => {
  it('0 free: the SKU waits on the card as a 0 line, says why, and names the earliest decided PO that refills it', async () => {
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 0, ownChannelsPerDay: 3.1 }
    const late = await po({ poNumber: 'PO-2700', status: 'SUBMITTED', eta: '2027-01-18', sku: 'CAP-A', productId: ids.a, ordered: 108 })
    const early = await po({ poNumber: 'PO-2662', status: 'APPROVED', eta: '2026-12-18', sku: 'CAP-A', productId: ids.a, ordered: 60 })
    await po({ poNumber: 'PO-DRAFT', status: 'DRAFT', eta: '2026-12-15', sku: 'CAP-A', productId: ids.a, ordered: 500 }) // a draft never refills
    void late
    const ruleId = await rule()
    const outcome = await runOf(ruleId)
    expect(outcome.status).toBe('DONE')
    const card = await cardOf(ruleId)
    const a = lineOf(card, ids.a)!
    expect(a).toMatchObject({ units: 0, proposedUnits: 0 })
    expect(a.cap).toEqual({
      cappedTo: 0, need: 94,
      reasons: [{ code: 'OWN_STOCK', units: 94, words: 'Capped by own stock: TEST-MAIN has 0 free (the 14 d floor is kept for own channels). PO-2662 lands 18 Dec (60).' }],
      refill: { poId: early, poNumber: 'PO-2662', inboundId: null, eta: '2026-12-18', units: 60, words: 'PO-2662 lands 18 Dec (60)' },
    })
    // The waiting line is never counted: the card's totals are what can go now.
    expect(card).toMatchObject({ units: 86, skus: 1 })
    expect(lineOf(card, ids.b)!.cap).toBeNull()
  })

  it('some free: the line sends what is free; no PO → refill null; an inbound with its PO refills another SKU', async () => {
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 30 }
    fixture['TEST-MAIN'][ids.b] = { speed: 2, fbaAvailable: 16, fromAvailable: 70, inOpenDraftsFromHere: 20 }
    const poId = await po({ poNumber: 'PO-2671', status: 'SUBMITTED', eta: '2027-01-30', sku: 'CAP-B', productId: ids.b, ordered: 240 })
    const inbound = await inside(async () => {
      const item = await db().purchaseOrderItem.findFirstOrThrow({ where: { purchaseOrderId: poId }, select: { id: true } })
      return (await db().inboundShipment.create({
        data: { type: 'SUPPLIER', status: 'IN_TRANSIT', reference: 'AWB 123', purchaseOrderId: poId, expectedAt: new Date('2027-01-09T00:00:00.000Z'),
          items: { create: [{ sku: 'CAP-B', productId: ids.b, quantityExpected: 100, purchaseOrderItemId: item.id }] } } as never,
        select: { id: true },
      })).id
    })
    const ruleId = await rule()
    await runOf(ruleId)
    const card = await cardOf(ruleId)
    const a = lineOf(card, ids.a)!
    expect(a.units).toBe(30)
    expect(a.cap).toEqual({ cappedTo: 30, need: 94, reasons: [{ code: 'OWN_STOCK', units: 64, words: 'Capped by own stock: TEST-MAIN has 30 free.' }], refill: null })
    const b = lineOf(card, ids.b)!
    expect(b.units).toBe(50)
    // The inbound lands first (9 Jan) and names its PO; the PO's own rest (140) comes later.
    expect(b.cap?.refill).toEqual({ poId, poNumber: 'PO-2671', inboundId: inbound, eta: '2027-01-09', units: 100, words: 'PO-2671 lands 9 Jan (100)' })
    expect(b.cap?.reasons[0].words).toBe('Capped by own stock: TEST-MAIN has 50 free. PO-2671 lands 9 Jan (100).')
  })

  it('the own floor keeps part of the stock: OWN_FLOOR', async () => {
    // 2 a day on own channels × 14 d = 28 kept back of 100 → 72 may go.
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 100, ownChannelsPerDay: 2 }
    // 60 there: 34 short of the need, and the floor keeps 28 of the 60.
    fixture['TEST-MAIN'][ids.b] = { speed: 2, fbaAvailable: 16, fromAvailable: 60, ownChannelsPerDay: 2 }
    const ruleId = await rule()
    await runOf(ruleId, { refills: async () => new Map() })
    const card = await cardOf(ruleId)
    const a = lineOf(card, ids.a)!
    expect(a.units).toBe(72)
    expect(a.cap?.reasons).toEqual([{ code: 'OWN_FLOOR', units: 22, words: 'Own floor caps it: TEST-MAIN keeps 28 for own channels (14 d floor), so 72 may go.' }])
    const b = lineOf(card, ids.b)!
    expect(b.units).toBe(32)
    expect(b.cap?.reasons.map((r) => [r.code, r.units])).toEqual([['OWN_STOCK', 26], ['OWN_FLOOR', 28]])
  })
})

describe('limits', () => {
  it('per SKU and per day, several at once: each says its units, they add up to need − sent', async () => {
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 70 }
    await inside(() => db().brandSettings.updateMany({ data: { fbaAutoMaxUnitsPerRun: 100 } }))
    const ruleId = await rule({ maxUnitsPerSku: 60 })
    await runOf(ruleId, { refills: async () => new Map() })
    const card = await cardOf(ruleId)
    // Worst band first: A (CRITICAL) takes 60 of the day's 100, B gets the 40 left.
    const a = lineOf(card, ids.a)!
    expect(a.units).toBe(60)
    expect(a.cap?.reasons.map((r) => [r.code, r.units])).toEqual([['OWN_STOCK', 24], ['SKU_LIMIT', 10]])
    expect(sum(a.cap!)).toBe(94 - 60)
    const b = lineOf(card, ids.b)!
    expect(b.units).toBe(40)
    expect(b.cap?.reasons).toEqual([
      { code: 'SKU_LIMIT', units: 26, words: 'Capped at 60 units per SKU.' },
      { code: 'DAY_UNITS', units: 20, words: 'Cut by the daily cap: the business sends at most 100 units a day, 40 were left.' },
    ])
    expect(b.cap?.refill).toBeNull()
  })

  it('no cap: a line that sends its need has cap null', async () => {
    const ruleId = await rule()
    await runOf(ruleId)
    const card = await cardOf(ruleId)
    expect((card.lines as Line[]).map((l) => [l.units, l.cap])).toEqual([[94, null], [86, null]])
  })
})

describe('stored and read', () => {
  it('the read gives the cap back as the run stored it, also after today\'s numbers changed; an old line without one reads null', async () => {
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 30 }
    const ruleId = await rule()
    await runOf(ruleId, { refills: async () => new Map() })
    const card = await cardOf(ruleId)
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 500 } // today's numbers move on
    const view = await inside(() => proposals.readProposal(card.id))
    const a = view.lines.find((l) => l.productId === ids.a)!
    expect(a.cap).toEqual(lineOf(card, ids.a)!.cap)
    expect(a.cap?.reasons[0]).toMatchObject({ code: 'OWN_STOCK', units: 64 })
    // A line stored before FB-13a has no cap key: the read says null.
    const old = (card.lines as Line[]).map(({ cap: _cap, ...line }) => line)
    await inside(() => db().fbaAutomationProposal.update({ where: { id: card.id }, data: { lines: old as never } }))
    const list = await inside(() => proposals.listProposals({ status: 'PENDING' }))
    expect(list.proposals[0].lines.every((l) => l.cap === null)).toBe(true)
  })

  it('the dry run answers the same cap and writes nothing', async () => {
    fixture['TEST-MAIN'][ids.a] = { speed: 2, fbaAvailable: 8, fromAvailable: 0 }
    const ruleId = await rule()
    const answer = await inside(() => run.testRule(ruleId, { ...deps(), refills: async () => new Map([[ids.a, { poId: 'p', poNumber: 'PO-1', inboundId: null, eta: '2026-12-20', units: 12 }]]) }, NOW))
    const a = answer.proposals[0].lines.find((l) => l.productId === ids.a)!
    expect(a.cap?.refill?.words).toBe('PO-1 lands 20 Dec (12)')
    expect(await inside(() => db().fbaAutomationProposal.count({ where: { ruleId } }))).toBe(0)
    void rules
  })
})
