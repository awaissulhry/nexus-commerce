/**
 * FBA suggested sends on a REAL PostgreSQL through the workspace-scoped client, with business profiles ON (28 December 2026):
 *
 *   new draft  "Make a new draft instead" pressed by several people at once on one card makes one draft, whichever button the
 *              others press; on two cards at once it makes two drafts, each with a name of its own.
 *   snooze     two people who skip and snooze one card at once: one does it, the other hears that it is decided; "Wake up now"
 *              by two at once ends the snooze once; a skip with a snooze and the run at the same moment never leave a card that
 *              proposes a sleeping SKU.
 *   business   another business never sees, wakes or keeps to a snooze, and a draft of it is never the one Approve fills.
 *   table      the migration makes exactly the columns, keys and rules of the schema.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway local PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { FBA_SEND_DEFAULTS, fbaSendQty, fbaSendSettingsOf } from '@nexus/shared/fba-send-qty'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'
import type { FbaSendQtyAnswer, FbaSendQtyQuery } from '../replenishment/fba-send-qty.service.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))
vi.mock('../../lib/queue.js', () => {
  const queue = { add: vi.fn(async () => ({})), addBulk: vi.fn(async () => []) }
  return { addJobSafely: vi.fn(async () => undefined), outboundSyncQueue: queue, readCacheQueue: queue,
    searchIndexQueue: queue, channelSyncQueue: queue, bulkJobQueue: queue, redis: { connection: null } }
})
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(async () => undefined), refreshMany: vi.fn(async () => undefined), refreshInTransaction: vi.fn(async () => undefined) } }))
const accounts = vi.hoisted(() => ({ of: {} as Record<string, string> }))
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/amazon-sp-client.js')>()),
  amazonAccount: vi.fn(async () => ({ id: accounts.of[(await import('../../lib/workspace-context.js')).requireWorkspace().workspaceId] })),
}))
const amazon = vi.hoisted(() => ({ fetch: vi.fn(async () => { throw new Error('Amazon must never be called here') }) }))
vi.mock('../gateway/amazon-sdk.js', () => ({ amazonSellerFetch: amazon.fetch }))
vi.mock('../fba-inbound/contract.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../fba-inbound/contract.js')>()), dispatchFbaPlan: vi.fn(async () => 'inline') }))

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `fss-other-${randomUUID().slice(0, 8)}`
const MIGRATION = '20261228l_fba_send_snooze'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(workspaceId: string, work: () => Promise<T>) =>
  withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const anna = { actor: 'anna@example.test', userId: 'u-anna' }
const ben = { actor: 'ben@example.test', userId: 'u-ben' }
const settled = <T>(work: Promise<T>) => work.then((value) => ({ value, code: null as string | null }), (error: { code?: string }) => ({ value: null, code: error.code ?? String(error) }))

describe.skipIf(!serverUrl)(`FBA suggested sends on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let proposals: typeof import('./proposals.service.js')
  let snooze: typeof import('./snooze.service.js')
  let run: typeof import('./run.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const at: Record<string, { from: string; a: string; b: string }> = {}
  const db = () => database.client

  const card = (ws: string, productIds: string[], ruleId = 'rule-1') => inBusiness(ws, () => db().fbaAutomationProposal.create({
    data: {
      ruleId, market: 'IT', fromLocationId: at[ws].from, runDay: new Date('2026-12-14T00:00:00Z'), status: 'PENDING', units: 10 * productIds.length, skus: productIds.length,
      expiresAt: new Date(Date.now() + 3 * 86_400_000),
      lines: productIds.map((productId) => ({ productId, sku: productId.slice(0, 6), cases: [], looseUnits: 10, units: 10, snapshotId: null, skipped: false, proposedUnits: 10 })) as never,
    }, select: { id: true },
  })).then((r) => r.id)
  const drafts = (ws: string) => inBusiness(ws, () => db().fbaInboundPlanV2.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, name: true, lines: { select: { productId: true, quantity: true } } } }))
  const sleepingIn = (ws: string) => inBusiness(ws, () => snooze.listSnoozes(new Date(), { compute: async () => ({ rows: [] }) as never }))

  /** Every SKU sells 2 a day and has 8 at Amazon: each is due, 94 units. */
  const compute = async (query: FbaSendQtyQuery): Promise<FbaSendQtyAnswer> => {
    const settings = fbaSendSettingsOf({ ...FBA_SEND_DEFAULTS, ...(query.settings ?? {}) })
    const products = await db().product.findMany({ where: { sku: { startsWith: 'SUG-' } }, select: { id: true, sku: true }, orderBy: { sku: 'asc' } })
    const input = { fbaAvailable: 8, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 2, ownChannelsPerDay: 0, fromAvailable: 500, inOpenDraftsFromHere: 0, freeSealed: [], soldFbaAndFbm: false, settings }
    return {
      from: { id: '', code: query.from! }, market: 'IT', settings, truncated: false,
      rows: products.map((p) => ({ ...fbaSendQty(input), productId: p.id, sku: p.sku, name: p.sku, thumbnailUrl: null, amazonInTransit: 0, markedShipped: 0, amazonSays: null, sendQty: 94, fromAvailable: 500, fromFreeSealed: [], inOpenDraftsFromHere: 0, ownChannelsPerDay: 0 })),
    } as never
  }
  const deps = () => ({
    compute, salesReady: async () => ({ ok: true, salesDay: '2026-12-13', reason: null }), amazonAccount: async () => ({ ok: true, reason: null }), businessLevel: async () => 'PROPOSE' as const,
    readFbaSync: async () => ({ lastRunAt: new Date().toISOString(), finishedAt: null, status: 'SUCCESS' as const, failed: false, errorCount: 0, fetched: 1, notWritten: 0, unknownErrors: 0, notRead: {}, errorMessage: null }),
    refills: async () => new Map(),
  })

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 10 })
    await q('INSERT INTO "Workspace" (id,name,"createdByUserId","creationKey","updatedAt") VALUES ($1,\'Other business fixture\',\'test\',$1,now())', [OTHER_WS])
    for (const ws of [WS, OTHER_WS]) {
      await inBusiness(ws, async () => {
        const d = db()
        const from = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main' } })).id
        accounts.of[ws] = (await d.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: `test-${ws}`, externalAccountId: `SELLER-${ws}`, isActive: true } as never })).id
        await d.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'TEST-MKT-IT' } as never })
        const product = async (sku: string) => (await d.product.create({ data: { sku, name: sku, basePrice: '10.00' } })).id
        at[ws] = { from, a: await product('SUG-A'), b: await product('SUG-B') }
      })
    }
    proposals = await import('./proposals.service.js')
    snooze = await import('./snooze.service.js')
    run = await import('./run.service.js')
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  beforeEach(async () => {
    for (const table of ['FbaSendSnooze', 'FbaSendDecision', 'FbaAutomationSkuSnapshot', 'FbaAutomationProposal', 'FbaAutomationRun', 'FbaAutomationRule', 'FbaInboundPlanLine', 'FbaInboundPlanV2']) await q(`DELETE FROM "${table}"`)
    expect(amazon.fetch).not.toHaveBeenCalled()
  })

  it('one card, pressed by six at once with both buttons: one approval, one draft, everybody gets it', async () => {
    const { a, b } = at[WS]
    // A draft is open already, so "a new one" and "the open one" are two answers: the first press decides for all.
    await inBusiness(WS, async () => proposals.approveProposal(await card(WS, [a], 'rule-0'), anna))
    const id = await card(WS, [b])
    const presses = await Promise.all([true, true, true, false, true, false].map((newDraft, i) => settled(inBusiness(WS, () => proposals.approveProposal(id, i % 2 ? ben : anna, { newDraft })))))
    expect(presses.map((p) => p.code)).toEqual(Array(6).fill(null))
    expect(new Set(presses.map((p) => p.value!.planId)).size).toBe(1)
    const all = await drafts(WS)
    expect(all.flatMap((d) => d.lines).filter((l) => l.productId === b)).toEqual([{ productId: b, quantity: 10 }])
    expect(all.length).toBeLessThanOrEqual(2)
  })

  it('two people press "a new draft" on two cards at once: two drafts, each with a name of its own', async () => {
    const { a, b } = at[WS]
    const [one, two] = [await card(WS, [a], 'rule-1'), await card(WS, [b], 'rule-2')]
    const [x, y] = await Promise.all([inBusiness(WS, () => proposals.approveProposal(one, anna, { newDraft: true })), inBusiness(WS, () => proposals.approveProposal(two, ben, { newDraft: true }))])
    expect(x.planId).not.toBe(y.planId)
    expect((await drafts(WS)).map((d) => d.name).sort()).toEqual(['Draft TEST-MAIN → Amazon IT', 'Draft TEST-MAIN → Amazon IT · 2'])
  })

  it('two people skip and snooze one card at once: one does it, the other hears that it is decided; two wake it: it ends once', async () => {
    const id = await card(WS, [at[WS].a, at[WS].b])
    const presses = await Promise.all([anna, ben].map((who) => settled(inBusiness(WS, () => proposals.skipProposal(id, { reason: `by ${who.userId}`, snooze: true }, who)))))
    expect(presses.map((p) => p.code).sort()).toEqual(['WRONG_STATE', null].sort())
    const { snoozes } = await sleepingIn(WS)
    expect(snoozes).toHaveLength(2)
    expect(new Set(snoozes.map((s) => s.reason)).size).toBe(1)
    const wakes = await Promise.all([anna, ben, anna].map((who) => inBusiness(WS, () => snooze.wakeSnooze(snoozes[0].id, { until: snoozes[0].until }, who))))
    expect(new Set(wakes.map((w) => w.endedAt)).size).toBe(1)
    expect((await sleepingIn(WS)).snoozes.map((s) => s.id)).toEqual([snoozes[1].id])
  })

  it('a skip with a snooze and the run at the same moment: no card ever proposes a sleeping SKU', async () => {
    const { a, from } = at[WS]
    const rule = (await inBusiness(WS, () => db().fbaAutomationRule.create({ data: { name: 'race', level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', fromLocationIds: [from], trigger: { reorderPoint: true }, createdBy: 'test' } as never, select: { id: true } }))).id
    const nightly = () => inBusiness(WS, () => run.runRule(rule, { kind: 'MANUAL' }, deps()))
    await nightly()
    let won = 0
    for (let round = 0; round < 8; round++) {
      const [open] = await inBusiness(WS, () => db().fbaAutomationProposal.findMany({ where: { status: 'PENDING' }, select: { id: true } }))
      const pressed = settled(new Promise((ok) => { setTimeout(ok, round * 12) }).then(() => inBusiness(WS, () => proposals.skipProposal(open.id, { reason: 'Enough at Amazon', productIds: [a], snooze: true }, anna))))
      const [skip, outcome] = await Promise.all([pressed, nightly()])
      expect(outcome.status).toBe('DONE')
      const sleeps = (await sleepingIn(WS)).snoozes.some((s) => s.productId === a)
      // The person's press either counted, or was refused because the run had just replaced the card.
      expect([skip.code, sleeps]).toEqual(skip.code === null ? [null, true] : ['WRONG_STATE', false])
      const cards = await inBusiness(WS, () => db().fbaAutomationProposal.findMany({ where: { status: 'PENDING' }, select: { lines: true } }))
      expect(cards).toHaveLength(1)
      const proposed = (cards[0].lines as Array<{ productId: string; skipped: boolean; units: number }>).some((l) => l.productId === a && !l.skipped && l.units > 0)
      expect(proposed).toBe(!sleeps)
      if (sleeps) { won++; await q('UPDATE "FbaSendSnooze" SET "endedAt" = now()'); await nightly() }
    }
    expect(won).toBeGreaterThan(0)
  })

  it('another business never sees, wakes or keeps to a snooze, and its draft is never the one Approve fills', async () => {
    const id = await card(WS, [at[WS].a])
    await inBusiness(WS, () => proposals.skipProposal(id, { reason: 'Enough at Amazon', snooze: true }, anna))
    const [mine] = (await sleepingIn(WS)).snoozes
    expect((await sleepingIn(OTHER_WS)).snoozes).toEqual([])
    expect((await settled(inBusiness(OTHER_WS, () => snooze.wakeSnooze(mine.id, { until: mine.until }, ben)))).code).toBe('NOT_FOUND')
    expect((await settled(inBusiness(OTHER_WS, () => proposals.skipProposal(id, { reason: 'x', snooze: true }, ben)))).code).toBe('NOT_FOUND')
    expect((await settled(inBusiness(OTHER_WS, () => proposals.approveProposal(id, ben, { newDraft: true })))).code).toBe('NOT_FOUND')
    // Its own run proposes its own SKUs, whatever sleeps next door.
    const rule = (await inBusiness(OTHER_WS, () => db().fbaAutomationRule.create({ data: { name: 'other', level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', fromLocationIds: [at[OTHER_WS].from], trigger: { reorderPoint: true }, createdBy: 'test' } as never, select: { id: true } }))).id
    expect((await inBusiness(OTHER_WS, () => run.runRule(rule, { kind: 'MANUAL' }, deps()))).counts).toMatchObject({ proposed: 2, snoozed: 0 })
    // Its draft is its own: the card of this business makes the first draft here.
    await inBusiness(OTHER_WS, async () => proposals.approveProposal(await card(OTHER_WS, [at[OTHER_WS].a], 'r'), ben))
    const next = await card(WS, [at[WS].b], 'rule-2')
    expect((await inBusiness(WS, () => proposals.readProposal(next))).goesInto).toBeNull()
    await inBusiness(WS, () => proposals.approveProposal(next, anna))
    expect([(await drafts(WS)).length, (await drafts(OTHER_WS)).length]).toEqual([1, 1])
    expect((await sleepingIn(WS)).snoozes).toHaveLength(1)
  })

  it('the migration makes exactly the columns, keys and rules of the schema', async () => {
    const shape = async () => ({
      columns: await q(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'FbaSendSnooze' ORDER BY column_name`),
      keys: await q(`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'FbaSendSnooze' ORDER BY indexname`),
      policies: await q(`SELECT policyname, qual, with_check FROM pg_policies WHERE tablename = 'FbaSendSnooze'`),
      forced: await q(`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'FbaSendSnooze'`),
    })
    const schema = await shape()
    expect(schema.columns).toHaveLength(12)
    expect(schema.forced).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }])
    await q('DROP TABLE "FbaSendSnooze"')
    await q(readFileSync(new URL(`../../../../../packages/database/prisma/migrations/${MIGRATION}/migration.sql`, import.meta.url), 'utf8'))
    expect(await shape()).toEqual(schema)
  })
})
