/**
 * The Variants page of the shared product asks every place of ONE market in the SHARED language. A market that is
 * written in another language (Italian text, a Swedish market) must still answer whether each variant is listed there:
 * its own first language is read. And a place that could not be read is "not read", never "not set up".
 *
 * In-process PostgreSQL with the generated schema and the production row policies. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any, schemaFails: false }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
const DEFINITION = vi.hoisted(() => {
  const attribute = () => ({ type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } })
  return { type: 'object', properties: { item_name: attribute(), color: attribute(),
    variation_theme: { type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { name: { type: 'string', enum: ['COLOR'] } }, required: ['name'] } } } }
})
vi.mock('../categories/seller-schema.service.js', async () => {
  const { amazonSpecFromDefinition } = await import('./channel-specs/amazon.js')
  return { amazonSellerSpec: async (_account: string, marketplace: string, productType: string) => amazonSpecFromDefinition({ marketplace, productType, fetchedAt: new Date(), schemaVersion: 'fixture', schemaDefinition: DEFINITION }) }
})
/* The one outside call a place can fail on (a store that does not answer), without calling a store. */
vi.mock('../shopify/channel-sheet.service.js', () => ({ enrichShopifyChannelSheet: async (sheet: unknown) => { if (state.schemaFails) throw new Error('The store did not answer.'); return sheet } }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { getFamilyRead } from './family-projection.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const ids: Record<string, string> = {}

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'SE', name: 'Sweden', currency: 'SEK', region: 'EU', language: 'sv', languages: ['sv'], marketplaceId: 'FAKE-SE-ID' } as never })
  await prisma.marketplace.create({ data: { channel: 'SHOPIFY', code: 'GLOBAL', name: 'Store', currency: 'EUR', region: 'GLOBAL', language: 'it', languages: ['it'] } as never })
  const amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'language', isActive: true, isPrimary: true, externalAccountId: 'FAKE-SELLER' } as never })).id
  const shopify = (await prisma.channelConnection.create({ data: { channelType: 'SHOPIFY', accountLabel: 'store', isActive: true, isPrimary: true } as never })).id
  await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'SE', productType: 'OUTERWEAR', schemaVersion: 'fixture', schemaDefinition: DEFINITION as never, expiresAt: new Date('2099-01-01') } })
  ids.parent = (await prisma.product.create({ data: { sku: 'LANG', name: 'lang', basePrice: 10, isParent: true, productType: 'OUTERWEAR', variationAxes: ['Color'] } as never })).id
  ids.child = (await prisma.product.create({ data: { sku: 'LANG-RED', name: 'lang red', basePrice: 10, parentId: ids.parent, productType: 'OUTERWEAR', categoryAttributes: { variations: { Color: 'Red' } } } as never })).id
  for (const [channel, marketplace, connection] of [['AMAZON', 'SE', amazon], ['SHOPIFY', 'GLOBAL', shopify]] as const)
    for (const productId of [ids.parent, ids.child])
      await prisma.channelListing.create({ data: { productId, channel, marketplace, region: marketplace, channelMarket: `${channel}_${marketplace}`, channelConnectionId: connection, aliasKey: '', externalListingId: `X-${channel}-${productId === ids.parent ? 'P' : 'C'}`, listingStatus: 'ACTIVE', isPublished: true } as never })
}), 120_000)
afterAll(async () => { await state.db?.close?.() }, 60_000)

describe('the family read of a market written in another language', () => {
  it('reads that place in its own language: the variant is listed, not "not set up"', async () => {
    const read = await scoped(() => getFamilyRead(ids.parent, 'SE', 'it'))
    expect(read.parent.projections['AMAZON:SE']).toMatchObject({ included: true, state: 'listed', externalId: 'X-AMAZON-P' })
    expect(read.children[0].projections['AMAZON:SE']).toMatchObject({ included: true, state: 'listed' })
    expect(read.children[0].projections['AMAZON:SE'].unread).toBeUndefined()
  })

  it('a place that could not be read says so, with the reason, and is not called "not set up" by a reader', async () => {
    state.schemaFails = true
    try {
      const read = await scoped(() => getFamilyRead(ids.parent, 'SE', 'it'))
      expect(read.children[0].projections['SHOPIFY:GLOBAL']).toMatchObject({ unread: true, reason: 'Shopify did not answer, so its variants cannot be shown. The store did not answer.' })
      expect(read.parent.projections['SHOPIFY:GLOBAL']).toMatchObject({ unread: true })
      expect(read.children[0].projections['AMAZON:SE'].unread).toBeUndefined()
    } finally { state.schemaFails = false }
  })
})
