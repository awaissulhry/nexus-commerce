/** "Save as preset" on a REAL PostgreSQL with the real readers and writers, and the way back through "Fill from a preset". Every name is invented; no channel is called. */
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
import { listHistory } from '../change-history/history.service.js'
import { reusablePresetDefaults } from '../listing-wizard/preset-defaults.js'
import { ensureDraftListingsInTransaction } from '../pim/draft-listing.service.js'
import { getProjectionRead, writeProjectionMapping } from '../pim/family-projection.service.js'
import { presetDo, presetPlan, type PresetAsk } from './copy-preset.js'
import { presetsNamed, savePreset, savePresetPlan, savePresetUndo, type SaveWant } from './save-preset.js'

const scopedTo = (workspaceId: string) => <T>(work: () => Promise<T>) => withWorkspace({ workspaceId, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const scoped = scopedTo(LEGACY_WORKSPACE_ID), other = scopedTo('preset-other-business')
const anna = { id: 'person-anna', name: 'Anna Test' } as never
const at = (productId: string, channel: 'AMAZON' | 'EBAY', market: string): PresetAsk => ({ productId, channel, market, accountId: SSR.account[channel] })

describe.skipIf(!concurrentDatabaseUrl())(`A listing is saved as a preset (needs ${CONCURRENT_PG_ENV})`, () => {
  const families = ['two', 'trio']
  beforeAll(async () => {
    state.db = await concurrentDatabase()
    await state.db.pool.query(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1, $1, 'active', 'test', $1, CURRENT_TIMESTAMP)`, ['preset-other-business'])
    await scoped(async () => {
      await seedCopyShop(prisma)
      for (const id of families) {
        await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: 10, isParent: true, productType: 'OUTERWEAR', variationAxes: ['Size', 'Color'] } })
        for (const [v, size, color] of [['m', 'M', 'Nero'], ['l', 'L', 'Blu']]) await prisma.product.create({ data: { id: `${id}-${v}`, sku: `${id}-${v}`.toUpperCase(), name: `${id} ${v}`, basePrice: 10, parentId: id, productType: 'OUTERWEAR', categoryAttributes: { variations: { Size: size, Color: color } } } })
      }
      await prisma.product.create({ data: { id: 'solo', sku: 'SOLO', name: 'solo', basePrice: 10, productType: 'OUTERWEAR' } })
    })
  }, 180_000)
  afterAll(async () => { await state.db?.close() }, 60_000)
  beforeEach(() => scoped(async () => { await prisma.wizardTemplate.deleteMany({}); await prisma.channelListing.deleteMany({ where: { productId: { in: [...families, ...families.flatMap((f) => [`${f}-m`, `${f}-l`]), 'solo', SSR.b.root, SSR.b.m] }, NOT: { productId: { startsWith: 'ssr' }, channel: 'EBAY' } } }) }))

  /** A draft listing of the family with the wanted SKUs and kind of variants, through the studio's own writer. */
  const draft = (id: string, channel: 'AMAZON' | 'EBAY', market: string, skus: Record<string, string> = {}, kind?: { theme?: string; mapping: Array<{ axisKey: string; target: string; order: number }> }) => scoped(async () => {
    await ensureDraftListingsInTransaction({ channel, market, accountId: SSR.account[channel], productIds: [id], family: true })
    if (channel === 'EBAY') await prisma.channelListing.updateMany({ where: { productId: { startsWith: id }, channel }, data: { platformAttributes: { categoryId: '177104' } } })
    if (kind) { const row = await prisma.channelListing.findFirstOrThrow({ where: { productId: id, channel, marketplace: market } }); await writeProjectionMapping({ ...at(id, channel, market), includeOrder: false, expectedVersion: row.version, ...kind, userId: 'person-anna' } as never) }
    for (const [productId, channelSku] of Object.entries(skus)) await prisma.channelListing.updateMany({ where: { productId, channel, marketplace: market }, data: { channelSku } })
  })
  const plan = (ask: PresetAsk) => scoped(() => savePresetPlan(ask))
  const want = async (ask: PresetAsk, name: string, places: string[], replace: SaveWant['replace'] = null): Promise<SaveWant> => ({ name, places, token: (await plan(ask)).token, replace })
  const save = async (ask: PresetAsk, name: string, places: string[], replace: SaveWant['replace'] = null) => { const w = await want(ask, name, places, replace); return scoped(() => savePreset(ask, w, anna)) }
  const row = (id: string) => scoped(() => prisma.wizardTemplate.findUniqueOrThrow({ where: { id } }))
  const presets = () => scoped(() => prisma.wizardTemplate.findMany({ orderBy: { name: 'asc' } }))
  const fill = async (id: string, ask: PresetAsk) => { const p = await scoped(() => presetPlan(id, ask)); return { lines: p.lines.map((l) => [l.key, l.value, l.state]), done: await scoped(() => presetDo(id, ask, p.token, anna)) } }

  it('🔴 the round trip at Amazon: what one listing is, another product gets', async () => {
    const from = at('two', 'AMAZON', 'DE')
    await draft('two', 'AMAZON', 'DE', { two: 'TWO-DE', 'two-m': 'TWO-M-DE', 'two-l': 'TWO-L-DE' }, { theme: 'SIZE', mapping: [{ axisKey: 'Size', target: 'size', order: 0 }] })
    const seen = await plan(from)
    expect(seen).toMatchObject({ listing: 'DRAFT', place: { key: 'AMAZON:DE' }, defaults: { variations: { commonTheme: 'SIZE' }, skuStrategy: { parentSku: 'per-marketplace', childSku: 'per-marketplace' } }, examples: { parentSku: { of: 'TWO', here: 'TWO-DE' }, childSku: { of: 'TWO-L', here: 'TWO-L-DE' } }, left: [] })
    expect(seen.places.map((p) => p.key).sort()).toEqual(['AMAZON:DE', 'AMAZON:IT', 'EBAY:DE', 'EBAY:IT'])
    const { id } = await save(from, '  Ours   for each market ', ['EBAY:IT', 'AMAZON:IT'])
    const kept = await row(id)
    expect(kept).toMatchObject({ name: 'Ours for each market', channels: [{ platform: 'AMAZON', marketplace: 'IT' }, { platform: 'EBAY', marketplace: 'IT' }], defaults: seen.defaults, builtIn: false, createdBy: 'person-anna' })
    expect(reusablePresetDefaults(kept.defaults)).toEqual({ defaults: kept.defaults, excluded: [] })
    // The other half reads it: another product, another market.
    const { lines } = await fill(id, at('trio', 'AMAZON', 'IT'))
    expect(lines).toEqual([['theme', 'SIZE', 'NEW'], ['trio', 'TRIO-IT', 'NEW'], ['trio-l', 'TRIO-L-IT', 'NEW'], ['trio-m', 'TRIO-M-IT', 'NEW']])
    // And the filled listing, saved again, is the same preset.
    expect((await plan(at('trio', 'AMAZON', 'IT'))).defaults).toEqual(seen.defaults)
    await expect(scoped(() => presetPlan(id, from))).rejects.toThrow('This preset is not for')
  }, 180_000)

  it('🔴 the round trip at eBay: the order of the variant fields goes along, also to Amazon', async () => {
    const from = at('two', 'EBAY', 'IT')
    await draft('two', 'EBAY', 'IT', {}, { mapping: [{ axisKey: 'Color', target: 'Colore', order: 0 }, { axisKey: 'Size', target: 'Taglia', order: 1 }] })
    const seen = await plan(from)
    expect([seen.defaults, seen.left]).toEqual([{ variations: { commonTheme: 'COLOR/SIZE' }, skuStrategy: { parentSku: 'shared', childSku: 'shared' } }, []])
    const { id } = await save(from, 'Colour first', ['EBAY:DE', 'EBAY:IT', 'AMAZON:DE'])
    await draft('trio', 'EBAY', 'DE')
    const { lines } = await fill(id, at('trio', 'EBAY', 'DE')), now = await scoped(() => getProjectionRead({ ...at('trio', 'EBAY', 'DE'), includeOrder: false } as never))
    expect([lines.length, lines[0][0], lines[0][2]]).toEqual([1, 'theme', 'NEW'])
    expect(now.mapping.filter((m) => m.target).map((m) => m.axisKey)).toEqual(['Color', 'Size'])
    expect((await plan(at('trio', 'EBAY', 'DE'))).defaults).toEqual(seen.defaults)
    // Amazon of this category knows only SIZE/COLOR: the fill says so and invents nothing.
    expect((await scoped(() => presetPlan(id, at('trio', 'AMAZON', 'DE')))).lines[0]).toMatchObject({ key: 'theme', state: 'LEFT', value: 'COLOR/SIZE' })
  }, 180_000)

  it('🔴 SKUs that follow no rule stay out and say why; a product without sizes, and a place without a listing', async () => {
    const from = at('two', 'AMAZON', 'DE')
    await draft('two', 'AMAZON', 'DE', { 'two-l': 'MY-OWN-L' })
    expect(await plan(from)).toMatchObject({ defaults: { skuStrategy: { parentSku: 'shared' } }, left: [{ what: 'SKU of a size', why: 'TWO-L is “MY-OWN-L” here, a SKU of its own' }] })
    await scoped(() => prisma.channelListing.updateMany({ where: { productId: 'two-l' }, data: { channelSku: 'TWO-L-DE' } }))
    expect((await plan(from)).left).toEqual([{ what: 'SKU of a size', why: 'Some are the same as the product, some have the market behind them' }])
    // The ending of another market is no rule of this one.
    await scoped(() => prisma.channelListing.updateMany({ where: { productId: { startsWith: 'two-' } }, data: { channelSku: 'TWO-L-IT' } }))
    expect((await plan(from)).defaults.skuStrategy).toEqual({ parentSku: 'shared' })
    // At the shop the SKU counts that the shop holds, not the one Nexus wants next.
    await scoped(() => prisma.channelListing.updateMany({ where: { productId: 'two' }, data: { listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'B0TEST', liveChannelSku: 'TWO-DE' } }))
    expect(await plan(from)).toMatchObject({ listing: 'LIVE', defaults: { skuStrategy: { parentSku: 'per-marketplace' } } })
    await draft('solo', 'AMAZON', 'DE', { solo: 'SOLO-DE' })
    expect(await plan(at('solo', 'AMAZON', 'DE'))).toMatchObject({ defaults: { skuStrategy: { parentSku: 'per-marketplace' } }, left: [{ what: 'The kind of variants', why: 'This product has no sizes' }] })
    const none = at('trio', 'AMAZON', 'DE')
    expect(await plan(none)).toMatchObject({ listing: 'NONE', defaults: {} })
    await expect(save(none, 'Nothing', ['AMAZON:DE'])).rejects.toThrow('There is nothing here that a preset can hold.')
  }, 180_000)

  it('🔴 a name stands for one preset: refused, replaced when a person says so, and Undo brings the old one back whole', async () => {
    const from = at('two', 'AMAZON', 'DE'), older = { skuStrategy: { parentSku: 'shared', fbaFbm: 'suffixed' }, pricing: { basePrice: 9 } }
    await draft('two', 'AMAZON', 'DE')
    const old = await scoped(() => prisma.wizardTemplate.create({ data: { name: 'Boots', description: 'Ours', channels: [{ platform: 'EBAY', marketplace: 'IT' }], defaults: older, usageCount: 4 } }))
    await expect(save(from, ' boots', ['AMAZON:DE'])).rejects.toThrow('A preset “Boots” is there already.')
    await expect(save(from, 'boots', ['AMAZON:DE'], { id: old.id, updatedAt: new Date(0).toISOString() })).rejects.toThrow('changed while you looked')
    const done = await save(from, 'boots', ['AMAZON:DE'], { id: old.id, updatedAt: old.updatedAt.toISOString() })
    expect(done).toMatchObject({ id: old.id, replaced: true })
    expect(await row(old.id)).toMatchObject({ name: 'boots', description: 'Ours', usageCount: 4, channels: [{ platform: 'AMAZON', marketplace: 'DE' }], defaults: { variations: { commonTheme: 'SIZE/COLOR' }, skuStrategy: { parentSku: 'shared', childSku: 'shared' } } })
    expect(await scoped(() => savePresetUndo(done.undo, anna))).toEqual({ back: 'old' })
    expect(await row(old.id)).toMatchObject({ name: 'Boots', description: 'Ours', channels: old.channels, defaults: older })
    await expect(scoped(() => savePresetUndo(done.undo, anna))).rejects.toThrow('It is taken back already.')
    // One from Nexus is never replaced, and of two with one name nobody can say which one is meant.
    await scoped(() => prisma.wizardTemplate.update({ where: { id: old.id }, data: { builtIn: true } }))
    const now = await row(old.id)
    await expect(save(from, 'Boots', ['AMAZON:DE'], { id: old.id, updatedAt: now.updatedAt.toISOString() })).rejects.toThrow('A preset from Nexus stays as it is.')
    await scoped(() => prisma.wizardTemplate.createMany({ data: [1, 2].map(() => ({ name: 'Twins', channels: [], defaults: {} })) }))
    const [twin] = await scoped(() => presetsNamed('twins'))
    await expect(save(from, 'Twins', ['AMAZON:DE'], { id: twin.id, updatedAt: twin.updatedAt.toISOString() })).rejects.toThrow('changed while you looked')
  }, 180_000)

  it('🔴 Undo right after saving; a preset that somebody changed or used since', async () => {
    const from = at('two', 'AMAZON', 'DE')
    await draft('two', 'AMAZON', 'DE', { two: 'TWO-DE' })
    const one = await save(from, 'New one', ['AMAZON:IT'])
    // Used is not changed: the preset can still go, and the listing it filled stays.
    await fill(one.id, at('trio', 'AMAZON', 'IT'))
    expect(await scoped(() => savePresetUndo(one.undo, anna))).toEqual({ back: 'gone' })
    expect([await presets(), await scoped(() => prisma.channelListing.count({ where: { productId: 'trio', channelSku: 'TRIO-IT' } }))]).toEqual([[], 1])
    const next = await save(from, 'New one', ['AMAZON:IT'])
    await scoped(() => prisma.wizardTemplate.update({ where: { id: next.id }, data: { description: 'Later' } }))
    await expect(scoped(() => savePresetUndo(next.undo, anna))).rejects.toThrow('Somebody changed this preset after you.')
    expect((await presets()).length).toBe(1)
    const words = await scoped(() => prisma.auditLog.findMany({ where: { entityType: 'WizardTemplate', entityId: next.id } }))
    expect(words.map((w) => [w.action, w.userId, w.after])).toEqual([['create', 'person-anna', { name: 'New one', places: ['AMAZON IT'], kindOfVariants: 'SIZE/COLOR', skuOfTheProduct: 'With the market behind it', skuOfTheSizes: 'The same as the product' }]])
    // The page Change history, the newest first: saved, taken back, saved again.
    const page = await scoped(() => listHistory({ kind: 'listings' }, { userId: 'person-anna', seesMoney: true, can: () => true }))
    expect(page.rows.filter((r) => r.title === 'New one').map((r) => [r.title, r.detail, r.href, r.changes.map((c) => [c.label, c.to])])).toEqual([
      ['New one', 'Listing preset', '/channels/listing-presets', [['Preset saved for', 'AMAZON IT']]],
      ['New one', 'Listing preset', '/channels/listing-presets', [['Preset taken back', null]]],
      ['New one', 'Listing preset', '/channels/listing-presets', [['Preset saved for', 'AMAZON IT']]],
    ])
  }, 180_000)

  it('🔴 six people save one name at the same moment: one preset; six Undos of it: once; a listing that changed is looked at again', async () => {
    const from = at('two', 'AMAZON', 'DE')
    await draft('two', 'AMAZON', 'DE')
    const w = await want(from, 'Rush', ['AMAZON:DE']), all = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => scoped(() => savePreset(from, { ...w, name: i % 2 ? 'rush' : 'Rush' }, anna))))
    const saved = all.filter((r) => r.status === 'fulfilled') as Array<PromiseFulfilledResult<{ undo: string }>>
    expect([saved.length, (await presets()).length]).toEqual([1, 1])
    for (const r of all) if (r.status === 'rejected') expect(r.reason.message).toMatch(/is there already|at the same moment/)
    const back = await Promise.allSettled(Array.from({ length: 6 }, () => scoped(() => savePresetUndo(saved[0].value.undo, anna))))
    expect([back.filter((r) => r.status === 'fulfilled').length, (await presets()).length]).toEqual([1, 0])
    await scoped(() => prisma.channelListing.updateMany({ where: { productId: 'two' }, data: { channelSku: 'TWO-DE' } }))
    await expect(scoped(() => savePreset(from, w, anna))).rejects.toThrow('The listing changed while you looked. Look again.')
    await expect(save(from, 'Rush', ['AMAZON:FR'])).rejects.toThrow('A place is not connected any more.')
  }, 180_000)

  it('🔴 another business sees nothing of it, takes nothing back, and may use the same name', async () => {
    const from = at('two', 'AMAZON', 'DE')
    await draft('two', 'AMAZON', 'DE')
    const { undo } = await save(from, 'Mine', ['AMAZON:DE'])
    await expect(other(() => savePresetPlan(from))).rejects.toThrow('This product is not here any more.')
    await expect(other(() => savePresetUndo(undo, anna))).rejects.toThrow('This cannot be taken back.')
    expect(await other(() => presetsNamed('mine'))).toEqual([])
    expect((await scoped(() => presetsNamed('MINE'))).length).toBe(1)
  }, 120_000)
})
