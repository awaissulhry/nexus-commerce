/** A listing preset fills the draft listing, on a REAL PostgreSQL with the real writers. Every name is invented; no channel is called. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', () => ({ default: new Proxy({}, { get: (_t, key) => { const client = state.db?.client; if (!client) throw new Error(`no database (read "${String(key)}")`); const value = client[key]; return typeof value === 'function' ? value.bind(client) : value } }) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { seedCopyShop } from '../../test-support/copy-shop.js'
import { SSR } from '../../test-support/studio-sheet-families.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import { presetDo, presetPlan, presetUndo, sameTheme, type PresetAsk } from './copy-preset.js'

const scopedTo = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const scoped = scopedTo(LEGACY_WORKSPACE_ID)
const anna = { id: 'person-anna', name: 'Anna Test' } as never
const B = [SSR.b.root, SSR.b.m], amazon = (market: string): PresetAsk => ({ productId: SSR.b.root, channel: 'AMAZON', market, accountId: SSR.account.AMAZON })

it('SIZE_COLOR of the old wizard and SIZE/COLOR of Amazon today are the same kind of variants', () => {
  expect([sameTheme('SIZE_COLOR', 'SIZE/COLOR'), sameTheme('SIZE_NAME', 'SIZE'), sameTheme('COLOR_NAME/SIZE_NAME', 'SIZE/COLOR'), sameTheme('', '')]).toEqual([true, true, false, false])
})

describe.skipIf(!concurrentDatabaseUrl())(`A preset fills the draft listing (needs ${CONCURRENT_PG_ENV})`, () => {
  const preset = (id: string, defaults: unknown) => prisma.wizardTemplate.create({ data: { id, name: `Preset ${id}`, channels: [{ platform: 'AMAZON', marketplace: 'DE' }, { platform: 'AMAZON', marketplace: 'IT' }, { platform: 'EBAY', marketplace: 'IT' }], defaults: defaults as never } })
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await state.db.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, ['preset-other-business'])
    await scoped(async () => {
      await seedCopyShop(prisma)
      await preset('each', { skuStrategy: { parentSku: 'per-marketplace', childSku: 'per-marketplace', fbaFbm: 'suffixed' }, variations: { commonTheme: 'SIZE_NAME' }, pricing: { basePrice: 9 } })
      await preset('same', { skuStrategy: { parentSku: 'shared', childSku: 'shared' } })
      // Two sizes in two colours; and one size in two colours, which would become one variant when only the size counts.
      for (const [id, variants] of [['two', [['m', 'M', 'Nero'], ['l', 'L', 'Blu']]], ['clash', [['a', 'M', 'Nero'], ['b', 'M', 'Blu']]]] as const) {
        await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, isParent: true, productType: 'OUTERWEAR', variationAxes: ['Size', 'Color'] } })
        for (const [v, size, color] of variants) await prisma.product.create({ data: { id: `${id}-${v}`, sku: `${id}-${v}`.toUpperCase(), name: `${id} ${v}`, basePrice: 10, parentId: id, productType: 'OUTERWEAR', categoryAttributes: { variations: { Size: size, Color: color } } } })
      }
      await preset('bogus', { variations: { commonTheme: 'BOGUS' } })
    })
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)
  beforeEach(() => scoped(() => prisma.channelListing.deleteMany({ where: { productId: { in: B }, channel: 'AMAZON' } })).then(() => undefined))
  const rows = (market = 'DE') => scoped(() => prisma.channelListing.findMany({ where: { productId: { in: B }, channel: 'AMAZON', marketplace: market }, select: { id: true, productId: true, channelSku: true, variationTheme: true, listingStatus: true, version: true }, orderBy: { productId: 'asc' } }))
  const plan = (id: string, ask = amazon('DE')) => scoped(() => presetPlan(id, ask))

  const states = (p: Awaited<ReturnType<typeof plan>>) => p.lines.map((l) => [l.key, l.was, l.value, l.state])
  const fill = async (id: string, ask: PresetAsk) => { const p = await plan(id, ask); return scoped(() => presetDo(id, ask, p.token, anna)) }

  it('🔴 fills the new draft listing with the kind of variants and the SKUs, and Undo takes all of it away', async () => {
    const ask = { ...amazon('DE'), productId: 'two' }, p = await plan('each', ask)
    expect(p).toMatchObject({ listing: 'NONE', left: ['Prices: a preset never brings them', 'An ending for FBA and FBM: Nexus keeps one SKU for both'] })
    expect(states(p)).toEqual([['theme', 'SIZE/COLOR', 'SIZE', 'NEW'], ['two', 'TWO', 'TWO-DE', 'NEW'], ['two-l', 'TWO-L', 'TWO-L-DE', 'NEW'], ['two-m', 'TWO-M', 'TWO-M-DE', 'NEW']])
    const before = await scoped(() => prisma.wizardTemplate.findUniqueOrThrow({ where: { id: 'each' } })), done = await scoped(() => presetDo('each', ask, p.token, anna)), now = () => scoped(() => prisma.channelListing.findMany({ where: { productId: { startsWith: 'two' } }, select: { productId: true, channelSku: true, variationTheme: true, listingStatus: true, syncPaused: true }, orderBy: { productId: 'asc' } }))
    expect(done.saved).toBe(4)
    expect((await now()).map((r) => [r.productId, r.channelSku, r.variationTheme, r.listingStatus, r.syncPaused])).toEqual([['two', 'TWO-DE', 'SIZE', 'DRAFT', true], ['two-l', 'TWO-L-DE', null, 'DRAFT', true], ['two-m', 'TWO-M-DE', null, 'DRAFT', true]])
    expect(await scoped(() => prisma.listingWizard.count())).toBe(0)
    expect(await scoped(() => prisma.wizardTemplate.findUniqueOrThrow({ where: { id: 'each' } }))).toMatchObject({ usageCount: before.usageCount + 1, updatedAt: before.updatedAt })
    expect(states(await plan('each', ask)).map((x) => x[3])).toEqual(['SAME', 'SAME', 'SAME', 'SAME'])
    expect(await scoped(() => presetUndo(done.undo, anna))).toEqual({ back: 4, kept: 0 })
    expect(await now()).toEqual([])
    await expect(scoped(() => presetUndo(done.undo, anna))).rejects.toThrow('It is taken back already.')
  }, 120_000)

  it('🔴 what a person chose for this listing stays, before the preset and after it', async () => {
    const ask = { ...amazon('DE'), productId: 'two' }, sku = (productId: string, value: string) => scoped(() => prisma.channelListing.updateMany({ where: { productId, marketplace: 'DE' }, data: { channelSku: value, version: { increment: 1 } } }))
    await scoped(() => ensureDraftListingsInTransaction({ channel: 'AMAZON', market: 'DE', accountId: SSR.account.AMAZON, productIds: ['two'], family: true }))
    await sku('two-m', 'MY-OWN-M')
    const p = await plan('each', ask)
    expect(states(p)).toContainEqual(['two-m', 'MY-OWN-M', 'MY-OWN-M', 'KEEPS'])
    const { undo } = await scoped(() => presetDo('each', ask, p.token, anna))
    await sku('two-l', 'LATER-L')
    expect(await scoped(() => presetUndo(undo, anna))).toEqual({ back: 2, kept: 1 })
    const rowsNow = await scoped(() => prisma.channelListing.findMany({ where: { productId: { startsWith: 'two' } }, select: { productId: true, channelSku: true, variationTheme: true }, orderBy: { productId: 'asc' } }))
    expect(rowsNow.map((r) => [r.productId, r.channelSku, r.variationTheme])).toEqual([['two', null, null], ['two-l', 'LATER-L', null], ['two-m', 'MY-OWN-M', null]])
    await scoped(() => prisma.channelListing.deleteMany({ where: { productId: { startsWith: 'two' } } }))
  }, 120_000)

  it('🔴 a listing at the shop is never touched; a plan that is old is refused', async () => {
    const live = { ...amazon('IT'), productId: SSR.a.root }, p = await plan('each', live)
    expect([p.listing, p.lines, p.left[0]]).toEqual(['LIVE', [], 'This listing stands at Amazon already. Its SKUs and its kind of variants stay as they are.'])
    await expect(scoped(() => presetDo('each', live, p.token, anna))).rejects.toThrow('There is nothing to fill.')
    const old = await plan('each')
    await fill('each', amazon('DE'))
    await expect(scoped(() => presetDo('each', amazon('DE'), old.token, anna))).rejects.toThrow('Something changed while you looked. Look again.')
  }, 120_000)

  it('🔴 two people press at the same moment: the listing is filled once', async () => {
    const { token } = await plan('each'), both = await Promise.allSettled([1, 2].map(() => scoped(() => presetDo('each', amazon('DE'), token, anna))))
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason.message).toMatch(/Something changed while you looked|at the same moment/)
    expect((await rows()).map((r) => [r.channelSku, r.version])).toEqual([['SSR-B-DE', 2], ['SSR-B-M-DE', 2]])
  }, 120_000)

  it('🔴 what does not fit is left out and says why: no such kind, two sizes that would become one, a SKU that is taken', async () => {
    expect((await plan('bogus')).lines).toMatchObject([{ state: 'LEFT', note: 'AMAZON DE has no such kind of variants for this category' }])
    const [theme] = (await plan('each', { ...amazon('DE'), productId: 'clash' })).lines
    expect([theme.state, theme.value, theme.note?.length]).toEqual(['LEFT', 'SIZE', expect.any(Number)])
    await scoped(() => prisma.product.create({ data: { id: 'thief', sku: 'SSR-B-M-DE', name: 'thief', basePrice: 1 } }))
    expect((await plan('each')).lines.find((l) => l.key === SSR.b.m)).toMatchObject({ state: 'LEFT', note: 'Another product has this SKU' })
    await scoped(() => prisma.product.delete({ where: { id: 'thief' } }))
    await expect(plan('each', { ...amazon('DE'), channel: 'EBAY', accountId: SSR.account.EBAY })).rejects.toThrow('This preset is not for EBAY DE.')
  }, 120_000)

  it('🔴 eBay: the variant fields in the order of the preset; SKUs stay the ones of the product', async () => {
    await scoped(() => prisma.channelListing.createMany({ data: ['two', 'two-l', 'two-m'].map((productId) => ({ productId, channel: 'EBAY', marketplace: 'IT', channelMarket: 'EBAY_IT', region: 'EU', channelConnectionId: SSR.account.EBAY, listingStatus: 'DRAFT', isPublished: false, platformAttributes: { categoryId: '177104' } })) }))
    const ask = { productId: 'two', channel: 'EBAY', market: 'IT', accountId: SSR.account.EBAY }, p = await plan('each', ask)
    expect([states(p), p.left.at(-2)]).toEqual([[['theme', 'Taglia, Colore', 'Taglia', 'NEW']], 'A SKU for each market: this preset does it only at Amazon'])
    const { undo } = await scoped(() => presetDo('each', ask, p.token, anna)), axes = async () => (await scoped(() => prisma.channelListing.findFirstOrThrow({ where: { productId: 'two', channel: 'EBAY' } }))).platformAttributes as Record<string, unknown>
    expect((await axes())._variationAxesMode).toBe('override')
    expect(await scoped(() => presetUndo(undo, anna))).toEqual({ back: 1, kept: 0 })
    expect(await axes()).toMatchObject({ categoryId: '177104', _variationAxesMode: 'inherit' })
  }, 120_000)

  it('🔴 another business sees nothing of it and takes nothing back', async () => {
    const { undo } = await fill('each', amazon('DE')), other = scopedTo('preset-other-business')
    await expect(other(() => presetPlan('each', amazon('DE')))).rejects.toThrow('This preset is not here any more.')
    await expect(other(() => presetUndo(undo, anna))).rejects.toThrow('This cannot be taken back.')
    expect((await rows()).length).toBe(2)
  }, 120_000)
})
