/**
 * "Copy into a new draft": the SKUs and pieces of a send that ended, as a draft in Nexus.
 *
 *   copy      same SKUs, same pieces; sealed cases that are gone go as loose pieces; no hold, no job, nothing to Amazon
 *   checked   again now: no listing, nothing free, a product that is gone → left out with the reason; too few free → said
 *   draft     one open draft per warehouse and market: a SKU that is in it is never changed; two presses put it there once
 *   refused   a send that is still going on; a send of another business
 *
 * Real SQL (PGlite with the production schema and row-level security), business profiles ON. Values are made up (public repo).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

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
const s = vi.hoisted(() => ({ account: '' }))
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/amazon-sp-client.js')>()),
  amazonAccount: vi.fn(async () => { if (!s.account) throw new Error('no Amazon account'); return { id: s.account } }),
}))
vi.mock('./dispatch.js', () => ({ dispatchFbaPlan: vi.fn(async () => 'inline') }))

import { dispatchFbaPlan } from './dispatch.js'

const A = 'cp_alpha', B = 'cp_bravo'
const inside = <T>(work: () => Promise<T>, who = A) => withWorkspace({ workspaceId: who, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
const db = () => database.client
const person = { actor: 'owner@example.test', userId: 'u-owner' }
const ids: Record<string, string> = {}
let copier: typeof import('./copy-draft.service.js')
let main = ''

async function sku(name: string, free: number, o: { listed?: boolean; cases?: number } = {}) {
  const p = await db().product.create({ data: { sku: name, name, basePrice: '10.00', fulfillmentMethod: 'FBA', weightValue: '0.5', weightUnit: 'kg' } as never })
  ids[name] = p.id
  const level = await db().stockLevel.create({ data: { productId: p.id, locationId: main, quantity: 40, reserved: 40 - free, available: free } })
  if (o.cases) {
    const size = await db().productCaseSize.create({ data: { productId: p.id, unitsPerCase: 10, caseLengthCm: '40', caseWidthCm: '30', caseHeightCm: '30', caseWeightKg: '7' } })
    await db().stockCaseCount.create({ data: { stockLevelId: level.id, caseSizeId: size.id, cases: o.cases } })
  }
  if (o.listed !== false) await db().channelListing.create({ data: { productId: p.id, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', channelConnectionId: s.account, aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, fulfillmentMethod: 'FBA' } as never })
}
const old = (status: string, lines: Array<[string, number, number]>) => inside(() => db().fbaInboundPlanV2.create({
  data: { status, currentStep: 'CREATE', source: 'matrix', name: 'Old send', createdBy: 'x', channelConnectionId: s.account, marketplaceId: 'APJ6JRA9NG5V4', sourceLocationId: main, steps: [],
    lines: { create: lines.map(([name, cases, loose]) => ({ productId: ids[name]!, quantity: cases * 10 + loose, caseCounts: cases ? [{ unitsPerCase: 10, cases }] : [], looseUnits: loose })) } } as never,
  select: { id: true },
}))
const copy = (id: string, who = A) => inside(() => copier.copyIntoDraft(id, person), who)
const lines = (planId: string) => inside(() => db().fbaInboundPlanLine.findMany({ where: { planRowId: planId }, select: { quantity: true, looseUnits: true, caseCounts: true, reservationId: true, product: { select: { sku: true } } }, orderBy: { createdAt: 'asc' } }))

beforeAll(async () => {
  database = await formulaDatabase()
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '1')
  for (const id of [A, B]) await database.db.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, [id])
  await inside(async () => {
    const warehouse = (await db().warehouse.create({ data: { code: 'TEST-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } })).id
    main = (await db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse', warehouseId: warehouse } })).id
    s.account = (await db().channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'test', externalAccountId: 'TEST-SELLER', isActive: true } as never })).id
    await db().marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Amazon IT', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'APJ6JRA9NG5V4' } as never })
    await sku('GOOD', 30, { cases: 3 })
    await sku('FEWCASES', 30, { cases: 1 })
    await sku('LESS', 3)
    await sku('NONE', 0)
    await sku('UNLISTED', 30, { listed: false })
    await sku('GONE', 30)
    await db().product.update({ where: { id: ids.GONE }, data: { deletedAt: new Date() } })
  })
  copier = await import('./copy-draft.service.js')
}, 180_000)
beforeEach(async () => { vi.mocked(dispatchFbaPlan).mockClear(); await inside(() => db().fbaInboundPlanV2.deleteMany({})) })
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() }, 30_000)

describe('copy a send into a new draft', () => {
  it('the same SKUs and pieces, checked again; what cannot go is named; nothing is held and nothing goes to Amazon', async () => {
    const plan = await old('CANCELLED', [['GOOD', 2, 5], ['FEWCASES', 2, 0], ['LESS', 0, 8], ['NONE', 0, 4], ['UNLISTED', 0, 6], ['GONE', 0, 2]])
    const a = await copy(plan.id)
    expect(a).toMatchObject({ from: 'TEST-MAIN', market: 'IT', joined: false })
    expect(a.added.map(({ sku: name, units, free }) => ({ name, units, free }))).toEqual([{ name: 'GOOD', units: 25, free: null }, { name: 'FEWCASES', units: 20, free: null }, { name: 'LESS', units: 8, free: 3 }])
    expect(a.leftOut.map((l) => l.sku)).toEqual(['NONE', 'UNLISTED', 'GONE'])
    expect(a.leftOut[0]!.words).toMatch(/40 at TEST-MAIN, none free/)
    expect(await lines(a.planId!)).toMatchObject([
      { product: { sku: 'GOOD' }, quantity: 25, caseCounts: [{ unitsPerCase: 10, cases: 2 }], looseUnits: 5, reservationId: null },
      { product: { sku: 'FEWCASES' }, quantity: 20, caseCounts: [], looseUnits: 20 }, { product: { sku: 'LESS' }, quantity: 8, looseUnits: 8 },
    ])
    expect(await inside(() => db().fbaInboundPlanV2.findUnique({ where: { id: a.planId! }, select: { status: true, planId: true } }))).toEqual({ status: 'DRAFT', planId: null })
    expect(await inside(() => db().stockReservation.count())).toBe(0)
    expect(dispatchFbaPlan).not.toHaveBeenCalled()
  })

  it('a SKU that is in the open draft stays as it is; pressed twice, it is there once', async () => {
    const plan = await old('CLOSED', [['GOOD', 0, 5], ['LESS', 0, 2]])
    const draft = await old('DRAFT', [['GOOD', 0, 12]])
    const first = await copy(plan.id)
    expect(first).toMatchObject({ planId: draft.id, joined: true, added: [{ sku: 'LESS' }], leftOut: [{ sku: 'GOOD', words: 'GOOD is in the open draft already: its pieces stay as they are.' }] })
    expect(await copy(plan.id)).toMatchObject({ planId: draft.id, added: [] })
    expect((await lines(draft.id)).map((l) => [l.product.sku, l.quantity])).toEqual([['GOOD', 12], ['LESS', 2]])
  })

  it('two drafts are open: the SKUs go into the newest, and one that is in the older draft is not put in twice', async () => {
    const plan = await old('CLOSED', [['GOOD', 0, 5], ['LESS', 0, 2]])
    const older = await old('DRAFT', [['GOOD', 0, 12]])
    const newest = await old('DRAFT', [['FEWCASES', 0, 1]])
    expect(await copy(plan.id)).toMatchObject({ planId: newest.id, joined: true, added: [{ sku: 'LESS' }], leftOut: [{ sku: 'GOOD', words: 'GOOD is in another open draft already: its pieces stay as they are.' }] })
    expect((await lines(older.id)).map((l) => [l.product.sku, l.quantity])).toEqual([['GOOD', 12]])
    expect((await lines(newest.id)).map((l) => [l.product.sku, l.quantity])).toEqual([['FEWCASES', 1], ['LESS', 2]])
  })

  it('nothing can go: no draft is made', async () => {
    const plan = await old('CANCELLED', [['NONE', 0, 4]])
    expect(await copy(plan.id)).toMatchObject({ planId: null, added: [], leftOut: [{ sku: 'NONE' }] })
    expect(await inside(() => db().fbaInboundPlanV2.count({ where: { status: 'DRAFT' } }))).toBe(0)
  })

  it('refused: a send that is still going on, and a send of another business', async () => {
    await expect(copy((await old('SHIPPED', [['GOOD', 0, 1]])).id)).rejects.toMatchObject({ code: 'WRONG_STATE' })
    await expect(copy((await old('CLOSED', [['GOOD', 0, 1]])).id, B)).rejects.toMatchObject({ code: 'NOT_FOUND' })
  })
})
