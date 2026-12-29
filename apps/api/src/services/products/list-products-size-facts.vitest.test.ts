import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

/**
 * Market, Bar code and "Differs from the channel" (24 December 2026), on PGlite: a family answers with its sizes. A family
 * without a bar code of its own is not "none yet" when its sizes have one, and a size that is deleted answers nothing.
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

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { listProducts, resolveProductsScope } from './list-products.service.js'
import { recordChannelReadback } from '../channel-drift.service.js'
import { productReadCacheService } from '../product-read-cache.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const run = (q: Record<string, string>) => scoped(() => listProducts(q as never)).then((r: any) => r.body.products.map((p: any) => p.sku).sort())
const product = async (sku: string, data: Record<string, unknown> = {}) => (await prisma.product.create({ data: { sku, name: sku, basePrice: 10, ...data } as never })).id
const family = async (sku: string, own: Record<string, unknown>, sizes: Array<Record<string, unknown>>) => {
  const id = await product(sku, { isParent: true, ...own })
  const ids: string[] = []
  for (const [at, size] of sizes.entries()) ids.push(await product(`${sku}-${at}`, { parentId: id, ...size }))
  return { id, sizes: ids }
}
const listing = async (productId: string, channel: string, marketplace: string) => (await prisma.channelListing.create({ data: {
  productId, channel, marketplace, channelMarket: `${channel}_${marketplace}`, region: marketplace, listingStatus: 'DRAFT' } })).id
const all = { ids: [] as string[] }

beforeAll(() => scoped(async () => {
  const code = { ean: '4006381333931' }
  const alone = await product('one-has', { gtin: '4006381333931' })
  const bare = await product('one-none', { gtin: '', ean: null })
  const every = await family('fam-every', {}, [code, { upc: '036000291452' }])
  const some = await family('fam-some', {}, [code, {}])
  const none = await family('fam-none', {}, [{}, { ...code, deletedAt: new Date() }])
  const own = await family('fam-own', { gtin: '4006381333931' }, [{}, {}])
  all.ids = [alone, bare, ...[every, some, none, own].flatMap((one) => [one.id, ...one.sizes])]
  await listing(alone, 'AMAZON', 'IT')
  await listing(bare, 'EBAY', 'IT')
  const drifted = await listing(every.sizes[1], 'AMAZON', 'IT')
  const clean = await listing(some.sizes[0], 'AMAZON', 'DE')
  await listing(none.sizes[1], 'AMAZON', 'IT') // a deleted size: its listing no longer speaks for the family
  const tried = await listing(own.sizes[0], 'ETSY', 'GLOBAL')
  await recordChannelReadback({ channelListingId: drifted, channel: 'AMAZON', marketplace: 'IT', source: 'report', compared: ['quantity'], differing: [{ field: 'quantity', ours: 4, theirs: 0 }] })
  await recordChannelReadback({ channelListingId: clean, channel: 'AMAZON', marketplace: 'DE', source: 'report', compared: ['quantity'], differing: [] })
  await recordChannelReadback({ channelListingId: tried, channel: 'ETSY', marketplace: 'GLOBAL', source: 'content', compared: [], differing: [], outcome: 'not_compared', reason: 'no answer' })
}), 60_000)
afterAll(async () => { await state.db?.close() })

const EVERYONE = ['fam-every', 'fam-none', 'fam-own', 'fam-some', 'one-has', 'one-none']

describe('Bar code', () => {
  it('a family has one when every size has one, whatever it holds itself', async () => {
    expect(await run({ barCode: 'has' })).toEqual(['fam-every', 'one-has'])
  })
  it('"none yet" is a product where nothing has one; a deleted size does not count', async () => {
    expect(await run({ barCode: 'none' })).toEqual(['fam-none', 'one-none'])
  })
  it('between the two: some sizes, or only the family itself', async () => {
    expect(await run({ barCode: 'part' })).toEqual(['fam-own', 'fam-some'])
  })
  it('every product stands in exactly one of the three; several words are "or"; an unknown word finds nothing', async () => {
    expect(await run({ barCode: 'has,part,none' })).toEqual(EVERYONE)
    expect(await run({ barCode: 'part,none' })).toEqual(['fam-none', 'fam-own', 'fam-some', 'one-none'])
    expect(await run({ barCode: 'gold' })).toEqual([])
  })
})

describe('Market', () => {
  it('is a channel and a country, and a family is there with any of its sizes', async () => {
    expect(await run({ markets: 'AMAZON:IT' })).toEqual(['fam-every', 'one-has'])
    expect(await run({ markets: 'EBAY:IT' })).toEqual(['one-none'])
    expect(await run({ markets: 'EBAY:IT,AMAZON:DE' })).toEqual(['fam-some', 'one-none'])
  })
  it('stands beside "Missing on" and the Channels filter, and a word that is no market finds nothing', async () => {
    expect(await run({ markets: 'AMAZON:IT', missingChannels: 'EBAY', listedChannels: 'AMAZON' })).toEqual(['one-has'])
    expect(await run({ markets: 'IT' })).toEqual([])
  })
})

describe('Differs from the channel', () => {
  it('yes, no, and "never compared" are three different answers', async () => {
    expect(await run({ channelDiffers: 'yes' })).toEqual(['fam-every'])
    expect(await run({ channelDiffers: 'no' })).toEqual(['fam-some'])
    // A source that looked and could not compare says nothing about the product.
    expect(await run({ channelDiffers: 'unknown' })).toEqual(['fam-none', 'fam-own', 'one-has', 'one-none'])
    expect(await run({ channelDiffers: 'yes,no,unknown' })).toEqual(EVERYONE)
    expect(await run({ channelDiffers: 'maybe' })).toEqual([])
  })
})

it('the numbers follow, together, and the read cache (which knows none of this) is not asked', async () => {
  await scoped(() => productReadCacheService.refreshMany(all.ids))
  expect((await scoped(() => resolveProductsScope({} as never))).useCache).toBe(true)
  for (const q of [{ barCode: 'has' }, { markets: 'AMAZON:IT' }, { channelDiffers: 'yes' }]) expect((await scoped(() => resolveProductsScope(q as never))).useCache).toBe(false)
  const r: any = await scoped(() => listProducts({ barCode: 'has', markets: 'AMAZON:IT', channelDiffers: 'yes' } as never))
  expect(r.body.products.map((p: any) => p.sku)).toEqual(['fam-every'])
  expect(r.body.stats.total).toBe(1)
})
