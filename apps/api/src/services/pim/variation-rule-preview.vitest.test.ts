/**
 * "Look first" for a rule of variations (Channels › Mapping), on real SQL (PGlite): one family with the rule on the page, saved or not.
 * It shows what the count shows (the same projection), leaves a listing with a choice of its own alone, and writes nothing.
 */
import Fastify from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
const DEFINITION = vi.hoisted(() => {
  const attribute = () => ({ type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } })
  return { type: 'object', properties: { item_name: attribute(), color: attribute(), size: attribute(),
    variation_theme: { type: 'array', minUniqueItems: 1, maxUniqueItems: 1, items: { type: 'object', properties: { name: { type: 'string', enum: ['COLOR', 'SIZE', 'COLOR/SIZE', 'SIZE/COLOR'] } }, required: ['name'] } } } }
})
vi.mock('../categories/seller-schema.service.js', async () => {
  const { amazonSpecFromDefinition } = await import('./channel-specs/amazon.js')
  return { amazonSellerSpec: async (_account: string, marketplace: string, productType: string) => amazonSpecFromDefinition({ marketplace, productType, fetchedAt: new Date(), schemaVersion: 'fixture', schemaDefinition: DEFINITION as never }) }
})
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import channelMappingRoutes from '../../routes/channel-mapping.routes.js'
import { getVariationRuleView, previewVariationRule, simulateVariationRule } from './variation-rule-view.service.js'
import type { StoredVariationRule } from './variation-rule-store.js'

const BUSINESS = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const scoped = <T>(work: () => Promise<T>) => withWorkspace(BUSINESS, work)
const at = { channel: 'AMAZON', market: 'SE', categoryId: 'OUTERWEAR' }
const rule = (theme: string, included: string[]): StoredVariationRule => ({ theme, axes: ['color', 'size'].map((axisKey, order) => ({ axisKey, target: axisKey, order, included: included.includes(axisKey) })), collisions: { resolver: 'exclude', foldInto: null, foldSeparator: ' / ' }, split: { mode: 'one', axisKey: null } })
const ids: Record<string, string> = {}

async function family(key: string, account: string, theme?: string) {
  ids[key] = (await prisma.product.create({ data: { sku: `LK-${key}`, name: key, basePrice: 10, isParent: true, productType: 'OUTERWEAR', variationAxes: ['Color', 'Size'] } as never })).id
  const listing = (productId: string, own?: string) => prisma.channelListing.create({ data: { productId, channel: 'AMAZON', marketplace: 'SE', region: 'SE', channelMarket: 'AMAZON_SE', channelConnectionId: account, ...(own ? { variationTheme: own } : {}) } as never })
  await listing(ids[key], theme)
  for (const [variant, color, size] of [['A', 'Red', 'S'], ['B', 'Blue', 'M'], ['C', 'Red', 'M']]) {
    const child = await prisma.product.create({ data: { sku: `LK-${key}-${variant}`, name: `${key} ${variant}`, basePrice: 10, parentId: ids[key], productType: 'OUTERWEAR', categoryAttributes: { variations: { Color: color, Size: size } } } as never })
    await listing(child.id)
  }
}
beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'SE', name: 'Sweden', currency: 'SEK', region: 'EU', language: 'sv', languages: ['sv'], marketplaceId: 'FAKE-SE-ID' } as never })
  const account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'look', isActive: true, isPrimary: true, externalAccountId: 'FAKE-SELLER' } as never })).id
  await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'SE', productType: 'OUTERWEAR', schemaVersion: 'fixture', schemaDefinition: DEFINITION as never, expiresAt: new Date('2099-01-01') } })
  await family('plain', account); await family('own', account, 'COLOR/SIZE')
}), 240_000)
afterAll(async () => { await state.db?.close() }, 30_000)

describe('look first', () => {
  it('🔴 shows the variants as the channel would get them, today and with the rule on the page', async () => {
    const today = await scoped(() => previewVariationRule({ ...at, productId: ids.plain }))
    expect(today!.product.sku).toBe('LK-plain')
    expect(today!.listings).toHaveLength(1)
    expect(today!.listings[0]).toMatchObject({ keepsOwn: false, theme: 'COLOR/SIZE', counts: { variants: 3, clash: 0, empty: 0 } })
    expect(today!.listings[0].variants.map((v) => [v.sku, v.values.join('/')]).sort()).toEqual([['LK-plain-A', 'Red/S'], ['LK-plain-B', 'Blue/M'], ['LK-plain-C', 'Red/M']])
    // Only the size: two variants become the same, and the count beside the rule says it too.
    const only = rule('SIZE', ['size']), seen = await scoped(() => previewVariationRule({ ...at, productId: ids.plain, rule: only }))
    expect(seen!.listings[0]).toMatchObject({ theme: 'SIZE', counts: { variants: 3, clash: 2, empty: 0 } })
    expect(seen!.listings[0].variants.filter((v) => v.clashes).map((v) => v.sku).sort()).toEqual(['LK-plain-B', 'LK-plain-C'])
    expect(await scoped(() => simulateVariationRule({ ...at, rule: only }))).toMatchObject({ follow: 1, override: 1, wouldCollide: 1 })
  })
  it('🔴 a listing with a choice of its own keeps it, whatever the rule says', async () => {
    const seen = await scoped(() => previewVariationRule({ ...at, productId: ids.own, rule: rule('SIZE', ['size']) }))
    expect(seen!.listings[0]).toMatchObject({ keepsOwn: true, theme: 'COLOR/SIZE', counts: { clash: 0 } })
  })
  it('🔴 the door reads only, refuses a broken rule by name, and knows no product of nowhere', async () => {
    const app = Fastify(); app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) }); await app.register(channelMappingRoutes, { prefix: '/api' }); await app.ready()
    try {
      const post = (payload: object) => app.inject({ method: 'POST', url: '/api/pim/channel-mapping/AMAZON/SE/variations-preview', payload }), token = (await scoped(() => getVariationRuleView(at))).expectedToken
      expect((await post({ categoryId: 'OUTERWEAR', productId: ids.plain, rule: rule('SIZE', ['size']) })).json().listings[0].theme).toBe('SIZE')
      expect((await post({ categoryId: 'OUTERWEAR', productId: ids.plain, rule: { theme: 42 } })).statusCode).toBe(400)
      expect((await post({ categoryId: 'OUTERWEAR' })).statusCode).toBe(400)
      expect((await post({ categoryId: 'OUTERWEAR', productId: 'nobody' })).statusCode).toBe(404)
      const after = await scoped(() => getVariationRuleView(at))
      expect([after.expectedToken, after.source]).toEqual([token, 'derived'])
    } finally { await app.close() }
  })
  it('🔴 "Write a rule for this category": what is automatic now goes in as it is, for one category, and waits for the review', async () => {
    const app = Fastify(); app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(BUSINESS, done) }); await app.register(channelMappingRoutes, { prefix: '/api' }); await app.ready()
    try {
      const view = await scoped(() => getVariationRuleView(at))
      const body = { expectedToken: view.expectedToken, rule: { theme: view.theme!.code, axes: view.axes.map((a, order) => ({ axisKey: a.axisKey, target: a.target, order, included: a.included })), collisions: { resolver: view.collisions.resolver, foldInto: null, foldSeparator: ' / ' }, split: { mode: 'one', axisKey: null } } }
      const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/pim/channel-mapping/AMAZON/SE/variations/OUTERWEAR', payload })
      expect((await put({ ...body, dryRun: true })).json()).toEqual({ follow: 1, wouldCollide: 0 })
      const saved = await put({ ...body, dryRun: false })
      expect(saved.statusCode).toBe(202)
      expect(saved.json()).toMatchObject({ follow: 1, wouldCollide: 0, jobId: expect.any(String) })
      // Not switched on: nothing changes until a person presses in the review.
      expect((await scoped(() => getVariationRuleView(at))).source).toBe('derived')
    } finally { await app.close() }
  })
})
