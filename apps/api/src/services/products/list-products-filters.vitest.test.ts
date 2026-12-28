import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * The filters of the products grid find what the row says (25 December 2026), on PGlite, asked twice: from the live tables (the
 * grid) and from the read cache (every other reader of the list). Every name is invented.
 */
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../../lib/queue.js', () => {
  const store = new Map<string, string>()
  const connection = { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => { store.set(k, v); return 'OK' },
    del: async (...keys: string[]) => { keys.forEach(k => store.delete(k)); return keys.length } }
  return { outboundSyncQueue: null, redis: { connection }, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }
})

import { countedStock, stockLevelOf } from '@nexus/shared/products-grid'
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { productReadCacheService } from '../product-read-cache.service.js'
import { countProductStats, isCacheReady, listProducts, resolveProductsScope } from './list-products.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const skus = (q: Record<string, unknown>) => scoped(() => listProducts(q as never)).then((r: any) => r.body.products.map((p: any) => p.sku).sort())
/** The same answer from the live tables and from the read cache. */
const run = async (q: Record<string, unknown>) => {
  const [live, cached] = [await skus({ ...q, includeSales: '1' }), await skus(q)]
  expect(cached, 'the read cache answers as the live tables do').toEqual(live)
  return live
}
const ids: string[] = []
const product = async (sku: string, data: Record<string, unknown> = {}) => { const { id } = await prisma.product.create({ data: { sku, name: sku, basePrice: 10, ...data } as never }); ids.push(id); return id }

beforeAll(() => scoped(async () => {
  const home = await prisma.stockLocation.create({ data: { code: 'T-HOME', name: 'Home', type: 'WAREHOUSE' } as never }), amazon = await prisma.stockLocation.create({ data: { code: 'T-FBA', name: 'Amazon', type: 'AMAZON_FBA' } as never })
  const stock = (productId: string, locationId: string, available: number) => prisma.stockLevel.create({ data: { productId, locationId, quantity: available, reserved: 0, available } as never })
  const family = await prisma.productFamily.create({ data: { code: 't-jackets', label: 'Jackets' } as never })

  const storm = await product('STORM', { name: 'Giacca moto Storm', isParent: true, brand: 'Rossi, Figli', familyId: family.id, lowStockThreshold: 10 }), stormM = await product('STORM-NE-M', { name: 'Giacca moto Storm Nero M', parentId: storm })
  await stock(stormM, home.id, 7); await stock(stormM, amazon.id, 40)
  await stock(await product('GLOVE', { name: 'Guanti 100% pelle', brand: 'Rossi', lowStockThreshold: 10 }), home.id, 7)
  await stock(await product('BOOT', { name: 'Stivali', brand: 'Figli', lowStockThreshold: 3 }), home.id, 4)
  await stock(await product('SENT', { name: 'Paraschiena', lowStockThreshold: 0 }), amazon.id, 2)
  const offered = await product('OFFER', { name: 'Casco', fulfillmentMethod: 'FBM' })
  const listing = await prisma.channelListing.create({ data: { productId: offered, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', listingStatus: 'DRAFT' } })
  await prisma.offer.create({ data: { channelListingId: listing.id, fulfillmentMethod: 'FBA', sku: 'OFFER-FBA' } as never })
  await product('MARK', { name: 'Tuta', fulfillmentMethod: 'FBM' })
  await product('NOTHING', { name: 'Sottocasco' })
  // Sold at home and at Amazon, and nothing is left at home; and one that lives at Amazon alone, with few pieces.
  const both = await product('HOME-OUT', { name: 'Gilet', lowStockThreshold: 10 }), gilet = await prisma.channelListing.create({ data: { productId: both, channel: 'AMAZON', marketplace: 'IT', region: 'IT', channelMarket: 'AMAZON_IT', listingStatus: 'DRAFT' } })
  for (const fulfillmentMethod of ['FBA', 'FBM']) await prisma.offer.create({ data: { channelListingId: gilet.id, fulfillmentMethod, sku: `HOME-OUT-${fulfillmentMethod}` } as never })
  await stock(both, amazon.id, 40)
  await stock(await product('ONLY-FBA', { name: 'Calze', lowStockThreshold: 10 }), amazon.id, 4)
  await productReadCacheService.refreshMany(ids)
  expect(await isCacheReady()).toBe(true)
}), 60_000)
afterAll(async () => { await state.db?.close() })

describe('Fulfilment finds what the row says', () => {
  it('🔴 "FBM" finds stock at home, also a family that has some at Amazon too, and a product that only says so', async () => {
    expect(await run({ fulfillment: 'FBM' })).toEqual(['BOOT', 'GLOVE', 'HOME-OUT', 'MARK', 'STORM'])
  })
  it('🔴 "FBA" the same; a live offer stands above the word that was stored; "BOTH" is only the two together', async () => {
    expect(await run({ fulfillment: 'FBA' })).toEqual(['HOME-OUT', 'OFFER', 'ONLY-FBA', 'SENT', 'STORM'])
    expect(await run({ fulfillment: 'BOTH' })).toEqual(['HOME-OUT', 'STORM'])
    expect(await run({ fulfillment: 'FBA,FBM' })).toEqual(['BOOT', 'GLOVE', 'HOME-OUT', 'MARK', 'OFFER', 'ONLY-FBA', 'SENT', 'STORM'])
  })
})
describe('Stock', () => {
  it('🔴 "Low" counts the pieces at home up to the limit of each product; a product that lives only at Amazon counts its pieces there', async () => {
    expect(await run({ stockLevels: 'low' })).toEqual(['GLOVE', 'ONLY-FBA', 'STORM'])
    expect(await run({ stockLevels: 'in' })).toEqual(['BOOT', 'GLOVE', 'ONLY-FBA', 'SENT', 'STORM'])
  })
  it('🔴 the row, the filter and the chip say the same of every product', async () => {
    const { body } = await scoped(() => listProducts({ includeSales: '1' } as never)) as any
    const says = (word: string) => body.products.filter((p: any) => stockLevelOf(countedStock({ own: p.fbmStock, amazon: p.fbaStock, fulfilment: p.fulfillmentMethod }).pieces, p.lowStockThreshold) === word).map((p: any) => p.sku).sort()
    expect([says('out'), says('low')]).toEqual([await run({ stockLevels: 'out' }), await run({ stockLevels: 'low' })])
    for (const includeSales of ['1', undefined]) expect(await scoped(() => countProductStats({ includeSales } as never))).toMatchObject({ outOfStock: says('out').length, inStock: body.total - says('out').length })
  })
  it('a word that is no level admits nothing: the filter is never off without a word', async () => {
    expect(await run({ stockLevels: '__none__' })).toEqual([])
    expect(await run({ stockLevels: 'out' })).toEqual(['HOME-OUT', 'MARK', 'NOTHING', 'OFFER'])
  })
})
describe('Family, Brand', () => {
  it('🔴 "No family" together with a family finds both', async () => {
    const [{ id }] = await scoped(() => prisma.productFamily.findMany({ select: { id: true } }))
    expect(await run({ families: id })).toEqual(['STORM'])
    expect(await run({ families: `null,${id}` })).toEqual(['BOOT', 'GLOVE', 'HOME-OUT', 'MARK', 'NOTHING', 'OFFER', 'ONLY-FBA', 'SENT', 'STORM'])
    expect(await run({ families: 'null' })).not.toContain('STORM')
    expect(await run({ workflowStages: 'null,no-such-stage' })).toHaveLength(9)
  })
  it('🔴 a brand with a comma in its name is one brand; a list from a link still has commas', async () => {
    expect(await run({ brands: ['Rossi, Figli'] })).toEqual(['STORM'])
    expect(await run({ brands: 'Rossi, Figli' })).toEqual(['BOOT', 'GLOVE'])
  })
})
describe('the search', () => {
  it('🔴 every word counts, in any order; "%" and "_" are only signs', async () => {
    expect(await run({ search: 'giacca storm' })).toEqual(['STORM'])
    expect(await run({ search: 'storm giacca rossi' })).toEqual(['STORM'])
    expect(await run({ search: 'giacca guanti' })).toEqual([])
    expect(await run({ search: '%' })).toEqual(['GLOVE'])
    expect(await run({ search: '_' })).toEqual([])
    expect(await run({ search: 'storm nero', searchSizes: '1' })).toEqual(['STORM'])
    expect(await run({ search: 'storm nero' })).toEqual([])
  })
  it('the two filters together, and the numbers over the grid, speak of the same products', async () => {
    const { where } = await scoped(() => resolveProductsScope({ fulfillment: 'FBM', stockLevels: 'low' } as never))
    expect((await scoped(() => prisma.product.findMany({ where, select: { sku: true } }))).map((p) => p.sku).sort()).toEqual(['GLOVE', 'STORM'])
  })
})
