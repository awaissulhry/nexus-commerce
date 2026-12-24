import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/** Images server — all families to the photo plan: looked at first, counted, goes on after a stop, put back; colours keep
 *  their own photos; nothing reaches a channel (any fetch in this file is a failure). */
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../listing-events.service.js', () => ({ publishListingEvent: () => undefined }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: async () => undefined } }))
vi.mock('../pim/catalog-source-fetch.js', () => ({ fetchCatalogSource: async (url: string) => { throw new Error(`no network in this test: ${url}`) } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { makeMediaFamily, type MediaFamilyIds } from '../../test-support/media-family.js'
import { applyMediaPlanOps, readMediaWorkspace } from './media-plan.service.js'
import { countPlanMove, previewPlanMove, runPlanMove, undoPlanMove } from './media-plan-move.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let ids: MediaFamilyIds
const p: Record<string, string> = {}
const web = vi.fn(async () => { throw new Error('a channel was called') })

beforeAll(async () => {
  vi.stubGlobal('fetch', web)
  await scoped(async () => {
    const family = await makeMediaFamily(prisma)
    ids = family.ids
    // The main product holds every colour's photos; a variant holds its own colour's first photos.
    for (const name of ['jacket-black-1', 'jacket-black-2', 'jacket-black-3', 'jacket-yellow-1', 'jacket-yellow-2', 'size-chart', 'clip']) p[name] = await family.photo(name, name === 'clip' ? { mediaType: 'VIDEO', type: 'VIDEO' } : {})
    const copy = (productId: string, name: string, sortOrder: number) => prisma.productImage.create({ data: { productId, url: `https://cdn.example/${name}.jpg`, type: 'ALT', sortOrder } })
    for (const id of [ids.bm, ids.bl]) { await copy(id, 'jacket-black-2', 0); await copy(id, 'jacket-black-1', 1) }
    await copy(ids.ym, 'jacket-yellow-1', 0)
    // A single product, and a family with a photo at an address the library does not have (it cannot be read here).
    const single = await prisma.product.create({ data: { sku: 'TEST-GLOVE', name: 'Glove', basePrice: 5 } })
    p.single = single.id
    await prisma.productImage.create({ data: { productId: single.id, url: 'https://cdn.example/glove.jpg', type: 'MAIN' } })
    const broken = await prisma.product.create({ data: { sku: 'TEST-BROKEN', name: 'Broken', basePrice: 5 } })
    p.broken = broken.id
    await prisma.listingImage.create({ data: { productId: broken.id, platform: 'EBAY', scope: 'PLATFORM', role: 'GALLERY', url: 'https://cdn.example/only-on-ebay.jpg', position: 0 } as never })
  })
}, 120_000)
afterAll(async () => { vi.unstubAllGlobals(); await state.db?.close() })

const setNames = async () => {
  const read = await scoped(() => readMediaWorkspace(ids.root))
  const name = new Map(read.library.flatMap(a => [a.id, ...a.copies].map(id => [id, a.url.split('/').pop()!.replace('.jpg', '')] as const)))
  const sets = read.layers.find(l => l.key === 'SHARED')?.plan.sets
  const list = (items?: Array<{ assetId: string }>) => (items ?? []).map(i => name.get(i.assetId))
  return { common: list(sets?.common), black: list(sets?.values?.['color:black']), yellow: list(sets?.values?.['color:yellow']) }
}

describe('all products to the photo plan', () => {
  it('the dry run says what would happen and writes nothing', async () => {
    const seen = await scoped(() => previewPlanMove())
    expect(seen.totals).toMatchObject({ families: 3, ready: 3, withError: 0 })
    expect(seen.rows.find(r => r.productId === ids.root)!.numbers).toMatchObject({ photos: 6, videos: 1, placed: 6, notPlaced: 0 })
    expect(await scoped(() => prisma.productMediaPlan.count())).toBe(0)
    expect(await scoped(() => prisma.mediaPlanMove.count())).toBe(0)
    expect(await scoped(countPlanMove)).toEqual({ families: 3, onPlan: 0, moved: 0, failed: 0, undone: 0, toMove: 3 })
  })
  it('a colour gets its own photos, never another colour\'s; the chart stays for every colour', async () => {
    const run = await scoped(() => runPlanMove({ ids: [ids.root] }))
    expect(run).toMatchObject({ moved: 1, failed: 0 })
    // The variants' order first (their first photo is what buyers see first), then the main product's by name.
    expect(await setNames()).toEqual({ common: ['size-chart'], black: ['jacket-black-2', 'jacket-black-1', 'jacket-black-3'], yellow: ['jacket-yellow-1', 'jacket-yellow-2'] })
  })
  it('goes on with the families that are left; one that fails is written down and does not stop the others', async () => {
    const run = await scoped(() => runPlanMove())
    expect(run.rows.map(r => [r.sku, r.ok]).sort()).toEqual([['TEST-BROKEN', false], ['TEST-GLOVE', true]])
    expect(run.rows.find(r => !r.ok)!.error).toContain('could not be downloaded')
    expect(run.count).toEqual({ families: 3, onPlan: 2, moved: 2, failed: 1, undone: 0, toMove: 1 })
    // Nothing left to do: a second start does nothing (a failed one only when asked).
    expect((await scoped(() => runPlanMove())).rows).toEqual([])
    expect((await scoped(() => runPlanMove({ failedToo: true }))).failed).toBe(1)
  })
  it('puts a family back; not over work done after the move', async () => {
    await scoped(() => undoPlanMove(p.single))
    expect(await scoped(() => prisma.productMediaPlan.count({ where: { productId: p.single } }))).toBe(0)
    await expect(scoped(() => undoPlanMove(p.single))).rejects.toThrow(/back already/)
    // A family a person put back is not moved again by itself.
    expect((await scoped(() => runPlanMove())).rows).toEqual([])
    const extra = await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: [{ op: 'remove', set: 'common', assetId: p['size-chart'] }] }, null))
    await expect(scoped(() => undoPlanMove(ids.root))).rejects.toThrow(/changed photos of this product after the move/)
    await scoped(() => applyMediaPlanOps(ids.root, { address: { layer: 'SHARED' }, ops: extra.undo }, null))
    await scoped(() => undoPlanMove(ids.root))
    expect(await scoped(countPlanMove)).toMatchObject({ onPlan: 0, moved: 0, undone: 2 })
  })
  it('called no channel at all', () => { expect(web).not.toHaveBeenCalled() })
})
