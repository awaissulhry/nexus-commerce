/**
 * "This product is live on 2 channels: it stays on sale there" (2026-12-24) — the number of the delete question, on real SQL
 * (PGlite). It is the number the Deleted view shows for the same product after the delete. Ids invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refreshInTransaction: async () => undefined } }))
import { listDeletedProducts } from './deleted-products.service.js'
import { sellingNow } from './selling-now.service.js'

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client as any
    const product = (id: string, data: Record<string, unknown> = {}) => db.product.create({ data: { id, sku: id.toUpperCase(), name: id, basePrice: '10.00', status: 'ACTIVE', ...data } })
    await product('s-main', { isParent: true }); await product('s-m', { parentId: 's-main' }); await product('s-l', { parentId: 's-main' })
    await product('s-one'); await product('s-quiet')
    const listing = (productId: string, channel: string, marketplace: string, data: Record<string, unknown> = {}) => db.channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, listingStatus: 'ACTIVE', isPublished: true, externalListingId: `X-${productId}-${marketplace}`, platformAttributes: {}, ...data } })
    await listing('s-m', 'AMAZON', 'IT'); await listing('s-l', 'AMAZON', 'IT'); await listing('s-l', 'EBAY', 'DE')
    await listing('s-m', 'EBAY', 'IT', { listingStatus: 'ENDED' }); await listing('s-m', 'ETSY', 'GLOBAL', { listingStatus: 'DRAFT', isPublished: false, externalListingId: null })
    await listing('s-one', 'SHOPIFY', 'GLOBAL'); await listing('s-quiet', 'EBAY', 'IT', { listingStatus: 'DRAFT', isPublished: false, externalListingId: null })
  })
}, 240_000)
afterAll(async () => { await database?.close() })

describe('what still sells', () => {
  it('a main product counts its variations; drafts and ended listings do not sell', async () => {
    expect(await inside(() => sellingNow(['s-main']))).toEqual({ products: 1, channels: ['AMAZON', 'EBAY'], listings: 3 })
  })
  it('several products: how many of them sell; a variation named with its main product is counted once', async () => {
    expect(await inside(() => sellingNow(['s-main', 's-l', 's-one', 's-quiet']))).toEqual({ products: 3, channels: ['AMAZON', 'EBAY', 'SHOPIFY'], listings: 4 })
  })
  it('nothing sells', async () => {
    expect(await inside(() => sellingNow(['s-quiet']))).toEqual({ products: 0, channels: [], listings: 0 })
    expect(await inside(() => sellingNow([]))).toEqual({ products: 0, channels: [], listings: 0 })
  })
  it('is the number the Deleted view shows afterwards', async () => {
    const before = await inside(() => sellingNow(['s-main']))
    await inside(() => (database.client as any).product.updateMany({ where: { id: { in: ['s-main', 's-m', 's-l'] } }, data: { deletedAt: new Date() } }))
    const page = await inside(() => listDeletedProducts())
    expect(page.rows.find((r) => r.id === 's-main')?.usedIn.liveListings).toBe(before.listings)
  })
})
