/**
 * Easy Send slice 1 — "Send 36 units": what Amazon needs now becomes ONE draft, through the real need sum
 * (`computeFbaSendQty`) and the real draft writer.
 *
 *   draft     4 SKUs = 36 units in one DRAFT; no hold, no job; sealed cases first; pressed again it changes nothing
 *   typed     a line that is there is never changed: it comes back as "Need 25 · Use 25", also when it has 0 units
 *   left out  every SKU that needs units and is not in the draft is named with its reason; nothing to send = no draft
 *   need      the units in other drafts and sends to the same Amazon stock are not sent a second time
 *   day       a ready day that has passed moves to the next working day, and the answer says so
 *
 * Real SQL (PGlite with the production schema and row-level security). Two presses at once: fba-send-postgres.vitest.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { FBA_SEND_COPY, FBA_SEND_MAX_SKUS, nextWorkingDay, type FbaDraftFromNeedAnswer } from '@nexus/shared/fba-send'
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
const s = vi.hoisted(() => ({ account: '' }))
vi.mock('../../lib/amazon-sp-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/amazon-sp-client.js')>()),
  amazonAccount: vi.fn(async () => { if (!s.account) throw new Error('no Amazon account'); return { id: s.account } }),
}))
vi.mock('./dispatch.js', () => ({ dispatchFbaPlan: vi.fn(async () => 'inline') }))

import { dispatchFbaPlan } from './dispatch.js'

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const person = { actor: 'owner@example.test', userId: 'u-owner' }
const ids: Record<string, string> = {}
let main = ''
let draft: typeof import('./draft.service.js')
let from: typeof import('./draft-from-need.service.js')
let send: typeof import('./send.service.js')

const DAY = 86_400_000
const press = (body: Record<string, unknown> = {}) => inside(() => from.draftFromNeed(body as never, person))
const caught = async (work: () => Promise<unknown>) => { try { await work(); return null } catch (error) { return error as { code: string; message: string } } }
const drafts = () => inside(() => db().fbaInboundPlanV2.findMany({ where: { status: 'DRAFT', source: { not: null } }, select: { id: true, marketplaceId: true, readyToShipOn: true, updatedAt: true } }))
const stored = async (planId: string) => Object.fromEntries((await inside(() => db().fbaInboundPlanLine.findMany({ where: { planRowId: planId }, select: { quantity: true, product: { select: { sku: true } } } }))).map((l) => [l.product.sku, l.quantity]))
const unitsOf = (a: FbaDraftFromNeedAnswer) => Object.fromEntries(a.lines.map((l) => [l.sku, l.units]))
const line = (a: FbaDraftFromNeedAnswer, sku: string) => a.lines.find((l) => l.sku === sku)
const why = (a: FbaDraftFromNeedAnswer) => Object.fromEntries(a.leftOut.map((l) => [l.sku, l.code]))
const wipe = () => inside(() => db().fbaInboundPlanV2.deleteMany({}))

/** 1 a day sold on Amazon IT → 51 wanted (9 + 7 + 35 days); `atAmazon` of them are there. */
async function sku(name: string, atAmazon: number, own: number, o: { weight?: boolean; markets?: string[]; sales?: boolean; cases?: number; parentId?: string } = {}) {
  const d = db()
  const p = await d.product.create({ data: { sku: name, name, basePrice: '10.00', fulfillmentMethod: 'FBA', parentId: o.parentId ?? null, ...(o.weight === false ? {} : { weightValue: '0.5', weightUnit: 'kg' }) } as never })
  ids[name] = p.id
  const level = await d.stockLevel.create({ data: { productId: p.id, locationId: main, quantity: own, reserved: 0, available: own } })
  await d.stockLevel.create({ data: { productId: p.id, locationId: ids.fba, quantity: atAmazon, reserved: 0, available: atAmazon } })
  if (o.cases) {
    const size = await d.productCaseSize.create({ data: { productId: p.id, unitsPerCase: 10, caseLengthCm: '40', caseWidthCm: '30', caseHeightCm: '30', caseWeightKg: '7' } })
    await d.stockCaseCount.create({ data: { stockLevelId: level.id, caseSizeId: size.id, cases: o.cases } })
  }
  if (o.sales !== false) {
    await d.dailySalesAggregate.createMany({ data: Array.from({ length: 30 }, (_, n) => ({ sku: name, channel: 'AMAZON', marketplace: 'IT', day: new Date(`${new Date(Date.now() - (n + 1) * DAY).toISOString().slice(0, 10)}T00:00:00.000Z`), unitsSold: 1 })) as never })
  }
  for (const market of o.markets ?? ['IT', 'DE']) {
    await d.channelListing.create({ data: { productId: p.id, channel: 'AMAZON', marketplace: market, region: market, channelMarket: `AMAZON_${market}`, channelConnectionId: s.account, aliasKey: '', listingStatus: 'ACTIVE', isPublished: true, fulfillmentMethod: 'FBA' } as never })
  }
}

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const d = db()
    const warehouse = (await d.warehouse.create({ data: { code: 'TEST-MAIN', name: 'Main', addressLine1: 'Via Test 1', city: 'Testville', postalCode: '00000', country: 'IT', isDefault: true } })).id
    main = (await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-MAIN', name: 'Main warehouse', warehouseId: warehouse } })).id
    await d.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-SPARE', name: 'Spare' } })
    ids.fba = (await d.stockLocation.create({ data: { type: 'AMAZON_FBA', code: 'AMAZON-EU-FBA', name: 'Amazon FBA', servesMarketplaces: ['IT', 'DE'] } })).id
    s.account = (await d.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'test-need', externalAccountId: 'TEST-SELLER', isActive: true } as never })).id
    for (const [code, marketplaceId] of [['IT', 'APJ6JRA9NG5V4'], ['DE', 'A1PA6795UKMFR9']]) await d.marketplace.create({ data: { channel: 'AMAZON', code, name: `Amazon ${code}`, currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId } as never })
    await d.cronRun.create({ data: { jobName: 'amazon-inventory-sync', status: 'SUCCESS', startedAt: new Date(), finishedAt: new Date(), outputSummary: 'fetched=9 errors=0' } as never })
    ids.family = (await d.product.create({ data: { sku: 'NEED-FAMILY', name: 'Family', basePrice: '10.00', isParent: true } })).id
    await sku('NEED-S', 47, 40, { parentId: ids.family }) // 4
    await sku('NEED-M', 26, 40, { cases: 3 }) // 25
    await sku('NEED-L', 48, 40, { parentId: ids.family, weight: false }) // 3
    await sku('NEED-XL', 47, 40) // 4
    await sku('NEED-NOTHING', 400, 40)
    await sku('NEED-NOSTOCK', 0, 0)
    await sku('NEED-DEONLY', 0, 40, { markets: ['DE'] })
    await sku('NEED-NOSALES', 5, 40, { sales: false })
    ids.fbm = (await d.product.create({ data: { sku: 'NEED-FBM', name: 'FBM', basePrice: '10.00', fulfillmentMethod: 'FBM' } as never })).id
  })
  draft = await import('./draft.service.js')
  from = await import('./draft-from-need.service.js')
  send = await import('./send.service.js')
}, 180_000)
beforeEach(async () => { vi.mocked(dispatchFbaPlan).mockClear(); await wipe() })
afterAll(async () => { await database?.close() })

const ALL = { 'NEED-S': 4, 'NEED-M': 25, 'NEED-L': 3, 'NEED-XL': 4 }

describe('"Send 36 units"', () => {
  it('makes ONE draft with the need of every SKU: sealed cases first, no hold, no job; the SKUs that cannot go are named', async () => {
    const a = await press()
    expect(a).toMatchObject({ from: 'TEST-MAIN', market: 'IT', units: 36, readyToShipOn: null, readyDayMoved: null, message: null, truncated: false })
    expect(unitsOf(a)).toEqual(ALL)
    expect(await drafts()).toHaveLength(1)
    expect(await stored(a.planId!)).toEqual(ALL)
    expect(line(a, 'NEED-M')).toEqual({ productId: ids['NEED-M'], sku: 'NEED-M', units: 25, need: 25, free: 40, use: null, added: true, weightMissing: false, words: null })
    expect(await inside(() => db().fbaInboundPlanLine.findFirst({ where: { productId: ids['NEED-M'] }, select: { caseCounts: true, looseUnits: true } }))).toEqual({ caseCounts: [{ unitsPerCase: 10, cases: 2 }], looseUnits: 5 })
    // No unit weight: it is in the draft, and the window can ask for the weight.
    expect(a.lines.filter((l) => l.weightMissing).map((l) => l.sku)).toEqual(['NEED-L'])
    // Only what needs units is named: not the SKU with enough, not the one without sales.
    expect(why(a)).toEqual({ 'NEED-NOSTOCK': 'NO_STOCK', 'NEED-DEONLY': 'NO_LISTING' })
    expect(a.leftOut.find((l) => l.sku === 'NEED-DEONLY')!.words).toBe(FBA_SEND_COPY.problem.noListing('NEED-DEONLY', 'IT'))
    expect(await inside(() => db().stockLevel.count({ where: { reserved: { gt: 0 } } }))).toBe(0)
    expect(dispatchFbaPlan).not.toHaveBeenCalled()
  })

  it('pressed again: the same draft, still 36 units, nothing written', async () => {
    const first = await press()
    const [before] = await drafts()
    const again = await press()
    expect(again.planId).toBe(first.planId)
    expect(unitsOf(again)).toEqual(ALL)
    expect(again.lines.every((l) => !l.added && l.use === null)).toBe(true)
    expect(await drafts()).toEqual([before])
  })

  it('a typed line is never changed: "Need 25 · Use 25"; saving `use` makes it 25, not 35; a line with no units too', async () => {
    const { planId } = await inside(() => draft.addToDraft({ from: 'TEST-MAIN', market: 'IT', lines: [{ productId: ids['NEED-M'], cases: [], looseUnits: 10 }] }, person, 'matrix'))
    await inside(() => draft.updateDraft(planId, { lines: [{ productId: ids['NEED-M'], cases: [], looseUnits: 10 }, { productId: ids['NEED-S'], cases: [], looseUnits: 0 }] }, person))
    const a = await press()
    expect(a.planId).toBe(planId)
    expect(await stored(planId)).toEqual({ 'NEED-M': 10, 'NEED-S': 0, 'NEED-L': 3, 'NEED-XL': 4 })
    const use = { productId: ids['NEED-M'], cases: [{ unitsPerCase: 10, cases: 2 }], looseUnits: 5 }
    expect(line(a, 'NEED-M')).toMatchObject({ units: 10, need: 25, use, added: false })
    expect(line(a, 'NEED-S')).toMatchObject({ units: 0, need: 4, use: { productId: ids['NEED-S'], cases: [], looseUnits: 4 }, added: false })
    await inside(() => draft.addToDraft({ from: 'TEST-MAIN', market: 'IT', lines: [use] }, person, 'matrix'))
    expect((await stored(planId))['NEED-M']).toBe(25)
    // More than the need, typed by a person: kept, and nothing to raise.
    await inside(() => draft.addToDraft({ from: 'TEST-MAIN', market: 'IT', lines: [{ productId: ids['NEED-M'], cases: [], looseUnits: 40 }] }, person, 'matrix'))
    expect(line(await press(), 'NEED-M')).toMatchObject({ units: 40, need: 25, use: null })
  })

  it('only the asked SKUs; a parent stands for its variations; every asked SKU that is not in the draft says why', async () => {
    const family = await press({ productIds: [ids.family] })
    expect(unitsOf(family)).toEqual({ 'NEED-S': 4, 'NEED-L': 3 })
    const more = await press({ productIds: [ids['NEED-XL'], ids['NEED-NOTHING'], ids['NEED-NOSALES'], ids['NEED-NOSTOCK'], ids.fbm, 'gone'] })
    expect(more.planId).toBe(family.planId)
    expect(unitsOf(more)).toEqual({ 'NEED-S': 4, 'NEED-L': 3, 'NEED-XL': 4 })
    expect(more.lines.filter((l) => l.added).map((l) => l.sku)).toEqual(['NEED-XL'])
    expect(why(more)).toEqual({ 'NEED-NOTHING': 'NO_NEED', 'NEED-NOSALES': 'NO_NEED', 'NEED-NOSTOCK': 'NO_STOCK', 'NEED-FBM': 'NOT_FBA', gone: 'NOT_FOUND' })
    expect(more.leftOut.find((l) => l.sku === 'NEED-NOSALES')!.words).toContain('no Amazon sales')
  })

  it('less own stock than the need: what is free goes, and the line says so', async () => {
    await inside(() => db().stockLevel.updateMany({ where: { productId: ids['NEED-M'], locationId: main }, data: { quantity: 9, available: 9 } }))
    await inside(() => db().stockCaseCount.updateMany({ data: { cases: 0 } }))
    try {
      expect(line(await press(), 'NEED-M')).toMatchObject({ units: 9, need: 25, free: 9, use: null })
    } finally {
      await inside(() => db().stockLevel.updateMany({ where: { productId: ids['NEED-M'], locationId: main }, data: { quantity: 40, available: 40 } }))
      await inside(() => db().stockCaseCount.updateMany({ data: { cases: 3 } }))
    }
  })
})

describe('two drafts are open for the same From → To', () => {
  /** A draft with these units, made after the ones that are there. */
  const make = (name: string, units: number) => inside(() => db().fbaInboundPlanV2.create({
    data: { status: 'DRAFT', currentStep: 'CREATE', source: 'automation', name: 'Draft', createdBy: 'x', channelConnectionId: s.account, marketplaceId: 'APJ6JRA9NG5V4', sourceLocationId: main, steps: [], lines: { create: [{ productId: ids[name], quantity: units, looseUnits: units, caseCounts: [] }] } } as never,
    select: { id: true },
  }))

  it('the asked SKU goes on in the draft it stands in; the window reads the same one; every other press fills the newest, and no unit twice', async () => {
    const older = await make('NEED-M', 10)
    const newest = await make('NEED-XL', 4)
    const asked = await press({ productIds: [ids['NEED-M']] })
    expect(asked).toMatchObject({ planId: older.id, lines: [{ sku: 'NEED-M', units: 10, need: 25, added: false }] })
    expect((await inside(() => send.readSendDraft({ productIds: [ids['NEED-M']], from: 'TEST-MAIN', market: 'IT' }))).draftId).toBe(older.id)
    expect((await inside(() => send.readSendDraft({ productIds: [ids['NEED-S']], from: 'TEST-MAIN', market: 'IT' }))).draftId).toBe(newest.id)
    const all = await press()
    expect(all.planId).toBe(newest.id)
    // 10 of the 25 stand in the older draft: the newest gets the 15 that are missing.
    expect(await stored(newest.id)).toEqual({ 'NEED-XL': 4, 'NEED-S': 4, 'NEED-L': 3, 'NEED-M': 15 })
    expect(await stored(older.id)).toEqual({ 'NEED-M': 10 })
    expect(unitsOf(await press())).toEqual({ 'NEED-XL': 4, 'NEED-S': 4, 'NEED-L': 3, 'NEED-M': 15 })
  })
})

describe('nothing to send = no draft', () => {
  it.each([
    ['need 0', 'NEED-NOTHING', 'NO_NEED'],
    ['no own stock', 'NEED-NOSTOCK', 'NO_STOCK'],
    ['no Amazon listing', 'NEED-DEONLY', 'NO_LISTING'],
  ])('%s: the reason, no draft', async (_name, name, code) => {
    const a = await press({ productIds: [ids[name]] })
    expect(a).toMatchObject({ planId: null, units: 0, lines: [], leftOut: [{ sku: name, code }] })
    expect(a.message).toBe(a.leftOut[0].words)
    expect(await drafts()).toEqual([])
  })

  it('a wrong From, market or list is refused; an empty list is never "every SKU"', async () => {
    expect(await caught(() => press({ from: 'NOPE' }))).toMatchObject({ code: 'REFUSED', message: FBA_SEND_COPY.problem.notWarehouse })
    expect(await caught(() => press({ market: 'FR' }))).toMatchObject({ code: 'REFUSED', message: FBA_SEND_COPY.problem.noAccount('FR') })
    for (const productIds of [[], 'a', [7], ['']]) expect(await caught(() => press({ productIds }))).toMatchObject({ code: 'REFUSED' })
    expect(await caught(() => press({ productIds: ['gone'] }))).toMatchObject({ code: 'NOT_FOUND' })
    expect(await drafts()).toEqual([])
  })
})

describe('the same units never go twice', () => {
  it('a draft to another market of the same Amazon stock, and a send under way, are taken off the need', async () => {
    const it = await press()
    const de = await press({ market: 'DE' })
    expect(unitsOf(de)).toEqual({ 'NEED-DEONLY': 40 })
    expect((await drafts()).map((d) => d.id).sort()).toEqual([it.planId, de.planId].sort())
    // The draft goes to Amazon: its units are in a send now, so a new press has nothing to add.
    await inside(() => db().fbaInboundPlanV2.update({ where: { id: it.planId! }, data: { status: 'QUEUED' } }))
    expect(await press()).toMatchObject({ planId: null, units: 0, message: FBA_SEND_COPY.fromNeed.noneCanGo(2) })
    expect(await press({ productIds: [ids['NEED-M']] })).toMatchObject({ planId: null, leftOut: [{ code: 'NO_NEED', words: FBA_SEND_COPY.fromNeed.noNeed('NEED-M', 25) }] })
    expect((await drafts()).map((d) => d.id)).toEqual([de.planId])
  })

  it('a draft that is full takes no more SKUs, and says so', async () => {
    const { planId } = await inside(() => draft.addToDraft({ from: 'TEST-MAIN', market: 'IT', lines: [] }, person, 'matrix'))
    await inside(async () => {
      const filler = Array.from({ length: FBA_SEND_MAX_SKUS - 1 }, (_, n) => ({ id: `fill-${n}`, sku: `FILL-${n}`, name: 'Filler', basePrice: '1.00' }))
      await db().product.createMany({ data: filler as never })
      await db().fbaInboundPlanLine.createMany({ data: filler.map((p) => ({ planRowId: planId, productId: p.id, quantity: 0 })) as never })
    })
    const a = await press()
    // The SKU that runs out first takes the last place.
    expect(a.lines.filter((l) => l.added).map((l) => l.sku)).toEqual(['NEED-M'])
    expect(Object.entries(why(a)).filter(([, code]) => code === 'DRAFT_FULL').map(([name]) => name).sort()).toEqual(['NEED-L', 'NEED-S', 'NEED-XL'])
    expect(a.lines).toHaveLength(FBA_SEND_MAX_SKUS)
  })
})

it('a ready day that has passed moves to the next working day; a later one stays', async () => {
  const { planId } = await press() as { planId: string }
  await inside(() => db().fbaInboundPlanV2.update({ where: { id: planId }, data: { readyToShipOn: new Date('2026-01-07T00:00:00.000Z') } }))
  const to = nextWorkingDay(send.romeToday())
  expect(await press()).toMatchObject({ planId, readyToShipOn: to, readyDayMoved: { from: '2026-01-07', to } })
  expect((await drafts())[0].readyToShipOn?.toISOString().slice(0, 10)).toBe(to)
  expect(await press()).toMatchObject({ planId, readyToShipOn: to, readyDayMoved: null })
})
