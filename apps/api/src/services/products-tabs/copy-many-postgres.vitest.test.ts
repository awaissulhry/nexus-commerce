/**
 * "Copy to other markets" on a REAL PostgreSQL with the real sheet and the real writer: one product and many. Two families: A is
 * listed at Amazon and eBay in Italy, B only at eBay. Every name is invented; no channel is called.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', () => ({ default: new Proxy({}, { get: (_t, key) => { const client = state.db?.client; if (!client) throw new Error(`no database (read "${String(key)}")`); const value = client[key]; return typeof value === 'function' ? value.bind(client) : value } }) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../content/content-ai.js', async (original) => ({ ...(await original<object>()), contentAiProblem: async () => null }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { seedCopyShop } from '../../test-support/copy-shop.js'
import { SSR } from '../../test-support/studio-sheet-families.js'
import { copyManyPlan, copyManyStart, lastCopy } from './copy-many.js'
import { copyDo, copyPlan, copyUndo } from './copy-markets.js'
import { saveEdits } from './save-edits.js'

const scopedTo = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const scoped = scopedTo(LEGACY_WORKSPACE_ID)
const anna = { id: 'person-anna', name: 'Anna Test' } as never

describe.skipIf(!concurrentDatabaseUrl())(`Copy to other markets (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await state.db.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, ['copy-other-business'])
    await scoped(() => seedCopyShop(prisma))
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)

  type Channel = 'AMAZON' | 'EBAY'
  const type = (id: string, field: string, value: unknown, channel: Channel, marketplace: string) => scoped(async () => { const a = await saveEdits({ changes: [{ id, field, value: value as never, target: 'channel', intent: value === null ? 'reset' : 'set' } as never], marketplaceContexts: [{ channel, marketplace, accountId: SSR.account[channel], locale: marketplace === 'IT' ? 'it' : 'de' } as never] }, { formulaCascade: false, userId: 'person-anna', logger: { warn: vi.fn(), error: vi.fn() } }); if (a.errors.length) throw new Error(JSON.stringify(a.errors)) })
  const rows = (productIds: string[], channel: Channel, marketplace: string) => scoped(async () => (await prisma.channelListing.findMany({ where: { productId: { in: productIds }, channel, marketplace, aliasKey: '' }, select: { productId: true, overrideData: true, platformAttributes: true, translations: { select: { language: true, name: true } } }, orderBy: { productId: 'asc' } })))
  const own = async (productId: string, key: string, channel: Channel = 'AMAZON', marketplace = 'IT') => ((await rows([productId], channel, marketplace))[0]?.overrideData as Record<string, unknown> | undefined)?.[key] ?? null
  const plan = (id: string, want: Partial<Parameters<typeof copyPlan>[1]> & { from: string; to: string[] }) => scoped(() => copyPlan(id, { onlyEmpty: true, ...want }))
  const B = [SSR.b.root, SSR.b.m]
  const pelle = { spot: 'AMAZON:IT', fact: 'material_1', productIds: [SSR.b.root], value: 'Pelle', was: '' }, title = { spot: 'AMAZON:IT', fact: 'name', productIds: [SSR.b.root], value: 'Giacca B', was: 'Roots jacket B' }

  it('🔴 Undo of a copy that made the listings takes them away again, with the text in them', async () => {
    const { saved, undo, problems } = await scoped(() => copyDo(SSR.b.root, [pelle, title], anna))
    expect([saved, problems, undo.length]).toEqual([2, [], 1])
    expect((await rows(B, 'AMAZON', 'IT')).map((r) => [r.productId, r.overrideData, r.translations])).toEqual([[SSR.b.root, { material: ['Pelle'] }, [{ language: 'it', name: 'Giacca B' }]], [SSR.b.m, {}, []]])
    expect(await scoped(() => copyUndo(undo, anna))).toEqual({ back: 2, kept: 0 })
    expect(await rows(B, 'AMAZON', 'IT')).toEqual([])
  }, 120_000)

  it('🔴 what somebody wrote on the new listing meanwhile stays, and so do the listings', async () => {
    const { undo } = await scoped(() => copyDo(SSR.b.root, [pelle], anna))
    await type(SSR.b.m, 'attr_country_of_origin', 'AF', 'AMAZON', 'IT')
    expect(await scoped(() => copyUndo(undo, anna))).toEqual({ back: 1, kept: 0 })
    expect((await rows(B, 'AMAZON', 'IT')).map((r) => r.productId)).toEqual(B)
    expect([await own(SSR.b.root, 'material'), await own(SSR.b.m, 'country_of_origin') ?? await own(SSR.b.m, 'countryOfOrigin')]).toEqual([null, 'AF'])
    await scoped(() => prisma.channelListing.deleteMany({ where: { productId: { in: B }, channel: 'AMAZON' } }))
  }, 120_000)

  it('🔴 two people copy into the same field at the same moment: one is saved, the other is told to look again', async () => {
    const press = (value: string) => scoped(() => copyDo(SSR.a.root, [{ ...pelle, productIds: [SSR.a.root], value }], anna))
    const [one, two] = await Promise.all([press('Lana'), press('Lino')]), won = one.saved ? 'Lana' : 'Lino'
    expect([one.saved + two.saved, one.undo.length + two.undo.length]).toEqual([1, 1])
    expect([...one.problems, ...two.problems].map((p) => p.words)).toEqual([expect.stringMatching(/changed on AMAZON IT while you looked|at the same moment/)])
    expect(await own(SSR.a.root, 'material')).toEqual([won])
    const undo = [...one.undo, ...two.undo], both = await Promise.allSettled([scoped(() => copyUndo(undo, anna)), scoped(() => copyUndo(undo, anna))])
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await own(SSR.a.root, 'material')).toBeNull()
  }, 120_000)

  it('🔴 one line of a list: the other lines stay as somebody typed them, and a list the listing held itself is never emptied', async () => {
    const list = () => own(SSR.a.root, 'material'), copy = (fact: string, value: string) => scoped(() => copyDo(SSR.a.root, [{ spot: 'AMAZON:IT', fact, productIds: [SSR.a.root], value, was: '' }], anna)), back = (undo: string[]) => scoped(() => copyUndo(undo, anna))
    const one = await copy('material_1', 'Lana')
    await type(SSR.a.root, 'attr_material[2]', 'Lino', 'AMAZON', 'IT')
    expect(await back(one.undo)).toEqual({ back: 1, kept: 0 })
    expect(((await list()) as unknown[]).map((x) => x ?? '').join('|')).toBe('|Lino')
    const two = await copy('material_1', 'Cotone')
    await back(two.undo)
    expect(((await list()) as unknown[]).map((x) => x ?? '').join('|')).toBe('|Lino')
    await type(SSR.a.root, 'attr_material', null, 'AMAZON', 'IT')
    const both = await scoped(() => copyDo(SSR.a.root, [['material_1', 'Lana'], ['material_2', 'Lino']].map(([fact, value]) => ({ spot: 'AMAZON:IT', fact, productIds: [SSR.a.root], value, was: '' })), anna))
    expect(await list()).toEqual(['Lana', 'Lino'])
    await back(both.undo)
    expect(await list()).toBeNull()
  }, 120_000)

  it('🔴 a weight goes over with its unit, a yes as a yes; in another language only what is no word', async () => {
    await type(SSR.a.root, 'attr_item_weight', { value: 1.5, unit: 'kilograms' }, 'AMAZON', 'IT')
    await type(SSR.a.root, 'attr_batteries_included', false, 'AMAZON', 'IT')
    await type(SSR.a.root, 'attr_inner', 'Fodera in rete', 'AMAZON', 'IT')
    const { items } = await plan(SSR.a.root, { from: 'AMAZON:IT', to: ['AMAZON:DE'], facts: ['item_weight', 'batteries_included', 'inner', 'brand'] })
    expect(items.map((i) => [i.fact, i.was, i.value, i.state]).sort()).toEqual([['batteries_included', '', 'No', 'NEW'], ['brand', 'RootsBrand', 'RootsBrand', 'KEEPS'], ['inner', '', '', 'LANGUAGE'], ['item_weight', '', '1.5 kilograms', 'NEW']])
    const { undo } = await scoped(() => copyDo(SSR.a.root, items.filter((i) => i.state === 'NEW').map((i) => ({ spot: i.spot, fact: i.fact, productIds: i.productIds, value: i.value, was: i.was })), anna))
    expect([await own(SSR.a.root, 'item_weight', 'AMAZON', 'DE'), await own(SSR.a.root, 'batteries_included', 'AMAZON', 'DE')]).toEqual([{ value: 1.5, unit: 'kilograms' }, false])
    await scoped(() => copyUndo(undo, anna))
    expect(await rows([SSR.a.root], 'AMAZON', 'DE')).toEqual([])
  }, 120_000)

  it('🔴 a text is judged by the language it is in: Italian that only fills in for a missing German text is no German', async () => {
    const { items } = await plan(SSR.a.root, { from: 'AMAZON:DE', to: ['EBAY:DE'], facts: ['name'], onlyEmpty: false })
    expect(items.map((i) => [i.state, i.value, i.was, i.note])).toEqual([['LANGUAGE', '', '', 'It is in Italian']])
    const back = await plan(SSR.a.root, { from: 'AMAZON:IT', to: ['EBAY:IT'], facts: ['name'], onlyEmpty: false })
    expect(back.items.map((i) => i.state)).toEqual(['SAME'])
  }, 120_000)

  it('🔴 a size that somebody left out of a listing is not brought back by a copy', async () => {
    await scoped(() => prisma.channelListing.deleteMany({ where: { productId: SSR.a.l, channel: 'EBAY', aliasKey: '' } }))
    for (const id of [SSR.a.m, SSR.a.l]) await type(id, 'attr_material[1]', 'Lana', 'AMAZON', 'IT')
    const { items } = await plan(SSR.a.root, { from: 'AMAZON:IT', to: ['EBAY:IT'], facts: ['material_1'] })
    expect(items.map((i) => [i.productIds, i.state, i.note])).toEqual([[[SSR.a.l], 'LOCKED', 'This size is not part of the listing on EBAY IT'], [[SSR.a.m], 'NEW', null]])
    const wide = await scoped(() => copyDo(SSR.a.root, [{ spot: 'EBAY:IT', fact: 'material', productIds: [SSR.a.m, SSR.a.l], value: 'Lana', was: '' }], anna))
    expect([wide.saved, wide.problems]).toEqual([0, [{ spot: 'EBAY:IT', words: 'A size is not part of the listing on EBAY IT. Look again.' }]])
    expect((await rows([SSR.a.l], 'EBAY', 'IT')).length).toBe(0)
  }, 120_000)

  it('many: what the ticks mean, and on which place each product stands', async () => {
    const start = await scoped(() => copyManyStart([SSR.b.m, SSR.a.root, 'gone'], anna))
    expect(start.products.map((p) => [p.id, p.productIds, p.sizes, p.at])).toEqual([[SSR.b.root, [], 1, ['EBAY:IT']], [SSR.a.root, [], 2, ['AMAZON:IT', 'EBAY:IT']]])
    expect(start.places.map((p) => [p.spot, p.products, p.languageName])).toEqual([['AMAZON:IT', 1, 'Italian'], ['AMAZON:DE', 0, 'German'], ['EBAY:IT', 2, 'Italian'], ['EBAY:DE', 0, 'German']])
    expect([start.from, start.gone]).toEqual(['EBAY:IT', 1])
    expect((await scoped(() => copyManyStart([SSR.a.m], anna))).products.map((p) => [p.id, p.productIds, p.sizes])).toEqual([[SSR.a.root, [SSR.a.m], 1]])
    await expect(scoped(() => copyManyStart(Array.from({ length: 201 }, (_, i) => `p${i}`), anna))).rejects.toThrow('Tick 200 products or fewer. 201 are ticked.')
    expect((await scopedTo('copy-other-business')(() => copyManyStart([SSR.a.root], anna)))).toMatchObject({ products: [], places: [], gone: 1, last: null })
  }, 120_000)

  it('🔴 many: only one size is ticked: its value goes over, and the new draft still holds the whole family', async () => {
    await type(SSR.a.m, 'attr_material[1]', 'Lana', 'AMAZON', 'IT')
    // The invented Germany has the word list of Italy, so "Lana" is a word of it.
    const { items } = await scoped(() => copyManyPlan(SSR.a.root, { from: 'AMAZON:IT', to: ['AMAZON:DE'], onlyEmpty: true, productIds: [SSR.a.m] })), mine = items.find((i) => i.fact === 'material_1')!
    expect([mine.productIds, mine.state, mine.value, mine.note]).toEqual([[SSR.a.m], 'NEW', 'Lana', null])
    const { undo } = await scoped(() => copyDo(SSR.a.root, [{ spot: mine.spot, fact: mine.fact, productIds: mine.productIds, value: mine.value, was: mine.was }], anna, 'run-0002'))
    expect((await rows([SSR.a.root, SSR.a.m, SSR.a.l], 'AMAZON', 'DE')).map((r) => [r.productId, (r.overrideData as { material?: unknown } | null)?.material ?? null]).sort()).toEqual([[SSR.a.l, null], [SSR.a.m, ['Lana']], [SSR.a.root, null]].sort())
    await scoped(() => copyUndo(undo, anna))
    expect(await rows([SSR.a.root, SSR.a.m, SSR.a.l], 'AMAZON', 'DE')).toEqual([])
  }, 120_000)

  it('🔴 many: a word list travels only where a person must pick, and once', async () => {
    await type(SSR.a.root, 'attr_country_of_origin', 'PK', 'AMAZON', 'IT')
    const { items, lists } = await scoped(() => copyManyPlan(SSR.a.root, { from: 'AMAZON:IT', to: ['EBAY:IT', 'AMAZON:DE', 'EBAY:DE'], onlyEmpty: true, texts: true }))
    const words = items.filter((i) => i.list)
    expect(words.map((i) => [i.spot, i.fact, i.state])).toEqual([['EBAY:IT', 'paese_di_origine', 'WORD'], ['AMAZON:DE', 'country_of_origin', 'WORD']])
    expect(Object.keys(lists).sort()).toEqual([...new Set(words.map((i) => i.list!))].sort())
    expect(items.some((i) => 'options' in i)).toBe(false)
    expect(items.some((i) => i.fact === 'name' && i.spot === 'EBAY:DE')).toBe(true)
  }, 120_000)

  it('🔴 many: two copies into one field go back step by step, in whatever order they are named', async () => {
    await scoped(async () => {
      const write = (value: string, was: string) => copyDo(SSR.a.root, [{ ...pelle, productIds: [SSR.a.root], value, was }], anna, 'run-0003'), one = await write('Lana', ''), two = await write('Lino', 'Lana')
      expect(await copyUndo([...one.undo, ...two.undo], anna)).toEqual({ back: 2, kept: 0 })
    })
    expect(await own(SSR.a.root, 'material')).toBeNull()
  }, 120_000)

  it('🔴 a copy into a listing that buyers see waits for Publish: nothing is put on its way to the shop, also not by the Undo', async () => {
    await scoped(async () => {
      const at = { productId: { in: [SSR.a.root, SSR.a.m] }, channel: 'EBAY' as const, marketplace: 'IT', aliasKey: '' }, waiting = () => prisma.outboundSyncQueue.count()
      await prisma.channelListing.updateMany({ where: at, data: { listingStatus: 'ACTIVE', isPublished: true, externalListingId: '110000000001', syncPaused: false, lastSyncStatus: 'SUCCESS' } })
      const before = await waiting(), { items } = await copyPlan(SSR.a.root, { from: 'AMAZON:IT', to: ['EBAY:IT'], facts: ['name'], onlyEmpty: false }), [name] = items
      const { saved, undo, problems } = await copyDo(SSR.a.root, [{ spot: name.spot, fact: name.fact, productIds: [SSR.a.root], value: 'Giacca nuova', was: name.was }, { spot: 'EBAY:IT', fact: 'material', productIds: [SSR.a.root], value: 'Lana', was: '' }], anna)
      expect([saved, problems]).toEqual([2, []])
      expect(await waiting()).toBe(before)
      expect(await copyUndo(undo, anna)).toEqual({ back: 2, kept: 0 })
      expect(await waiting()).toBe(before)
      expect(new Set((await prisma.channelListing.findMany({ where: at, select: { lastSyncStatus: true } })).map((l) => l.lastSyncStatus))).toEqual(new Set(['SUCCESS']))
    })
  }, 120_000)

  it('🔴 many: the last press is found again after the page was closed, until it is taken back', async () => {
    const write = (value: string) => ({ ...pelle, value })
    await scoped(async () => {
      expect(await lastCopy(anna)).toBeNull()
      const a = await copyDo(SSR.a.root, [{ ...write('Lino'), productIds: [SSR.a.root] }], anna, 'run-0001'), b = await copyDo(SSR.b.root, [write('Lana')], anna, 'run-0001')
      expect(await lastCopy(anna)).toMatchObject({ run: 'run-0001', products: 2, values: 2, undo: [...b.undo, ...a.undo] })
      expect(await lastCopy({ id: 'person-other', name: 'Other' } as never)).toBeNull()
      expect(await scopedTo('copy-other-business')(() => lastCopy(anna))).toBeNull()
      await copyUndo(b.undo, anna)
      expect(await lastCopy(anna)).toMatchObject({ products: 1, values: 1, undo: a.undo })
      await copyUndo(a.undo, anna)
      expect(await lastCopy(anna)).toBeNull()
    })
  }, 120_000)

  it('🔴 another business reads and takes back nothing of it', async () => {
    const { undo } = await scoped(() => copyDo(SSR.a.root, [{ ...pelle, productIds: [SSR.a.root], value: 'Lino' }], anna))
    await expect(scopedTo('copy-other-business')(() => copyUndo(undo, anna))).rejects.toThrow('This cannot be taken back.')
    await expect(scopedTo('copy-other-business')(() => copyPlan(SSR.a.root, { from: 'AMAZON:IT', to: [], onlyEmpty: true }))).rejects.toThrow()
    expect(await own(SSR.a.root, 'material')).toEqual(['Lino'])
    await scoped(() => copyUndo(undo, anna))
  }, 120_000)
})
