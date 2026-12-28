/**
 * "End now" ends a discount on eBay too (24 December 2026).
 *
 * WHAT THIS GUARDS. "End now" and "Cancel" of a markdown, and "Delete" of a buy-more offer, changed only the row in Nexus:
 * buyers kept the discount and no page knew it any more. And no markdown could ever arrive: the address was the name of
 * eBay's call, not its address. eBay itself is never called: the gateway is a stand-in. Every id is invented.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, calls: [] as Array<{ method: string; path: string; body: any }>, answer: { status: 204, body: null as unknown } }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { ...await importOriginal<any>(), default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.mock('../ebay-auth.service.js', () => ({ EbayAuthService: class { getValidToken = async () => 'token' }, ebayAuthService: {} }))
vi.mock('../gateway/ebay.js', () => ({
  ebaySend: vi.fn(async (_id: string, url: string, init: RequestInit) => {
    state.calls.push({ method: init.method!, path: new URL(url).pathname, body: init.body ? JSON.parse(String(init.body)) : null })
    return new Response(state.answer.body ? JSON.stringify(state.answer.body) : null, { status: state.answer.status })
  }),
}))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { endMarkdownOnEbay } from '../ebay-markdown.service.js'
import { endVolumePromotion } from '../ebay-volume-pricing-push.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const NOW = new Date('2026-12-24T10:00:00Z')
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
let listingId = ''

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
  const account = await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'shop', isActive: true } })
  await prisma.product.create({ data: { id: 'end-a', sku: 'END-A', name: 'a', basePrice: 100 } as never })
  listingId = (await prisma.channelListing.create({ data: { productId: 'end-a', channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', channelConnectionId: account.id, externalListingId: 'ITEM-1', price: 100, listingStatus: 'ACTIVE', isPublished: true } as never })).id
}), 120_000)
beforeEach(() => { state.calls.length = 0; state.answer = { status: 204, body: null }; vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '1'); vi.stubEnv('NEXUS_EBAY_VOLUME_LIVE', '1') })
afterEach(() => vi.unstubAllEnvs())
afterAll(async () => { await state.db?.close() }, 60_000)

const markdown = (over: Record<string, unknown> = {}) => prisma.ebayMarkdown.create({ data: {
  channelListingId: listingId, externalPromotionId: 'P-1', discountType: 'PERCENTAGE', discountValue: 20, originalPrice: 100, markdownPrice: 80, currency: 'EUR', status: 'ACTIVE', startDate: day(-3), endDate: day(5), ...over,
} as never })
const read = (id: string) => prisma.ebayMarkdown.findUniqueOrThrow({ where: { id } })

describe('a markdown', () => {
  it('🔴 that runs: eBay is told that its last moment is now, with the whole offer again', () => scoped(async () => {
    const m = await markdown()
    expect(await endMarkdownOnEbay(prisma as never, m.id, 'ENDED', NOW)).toEqual({ ok: true, onEbay: true })
    expect(state.calls).toEqual([{ method: 'PUT', path: '/sell/marketing/v1/item_price_markdown/P-1', body: expect.objectContaining({
      marketplaceId: 'EBAY_IT', promotionStatus: 'SCHEDULED', endDate: '2026-12-24T10:01:00.000Z',
      selectedInventoryDiscounts: [expect.objectContaining({ discountBenefit: { percentageOffItem: '20' }, inventoryCriterion: { inventoryCriterionType: 'INVENTORY_BY_VALUE', listingIds: ['ITEM-1'] } })],
    }) }])
    expect(await read(m.id)).toMatchObject({ status: 'ENDED', endDate: NOW })
  }))
  it('🔴 that waits for its first day is deleted at eBay', () => scoped(async () => {
    const m = await markdown({ status: 'SCHEDULED', startDate: day(2), externalPromotionId: 'P-2' })
    expect(await endMarkdownOnEbay(prisma as never, m.id, 'CANCELLED', NOW)).toEqual({ ok: true, onEbay: true })
    expect(state.calls).toEqual([{ method: 'DELETE', path: '/sell/marketing/v1/item_price_markdown/P-2', body: null }])
    expect((await read(m.id)).status).toBe('CANCELLED')
  }))
  it('🔴 eBay says no: it is not shown as ended, and eBay\'s words are kept', () => scoped(async () => {
    state.answer = { status: 409, body: { errors: [{ errorId: 38227, message: 'The promotion cannot be changed.' }] } }
    const m = await markdown()
    expect(await endMarkdownOnEbay(prisma as never, m.id, 'ENDED', NOW)).toMatchObject({ ok: false, status: 502, error: expect.stringContaining('The promotion cannot be changed.') })
    // A new end was refused, so it asked for a pause too: both said no.
    expect(state.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['PUT /sell/marketing/v1/item_price_markdown/P-1', 'POST /sell/marketing/v1/promotion/P-1/pause'])
    expect(await read(m.id)).toMatchObject({ status: 'ACTIVE', lastSyncStatus: 'FAILED', lastSyncError: expect.stringContaining('38227') })
  }))
  it('🔴 sending is switched off here: it says so, and nothing is shown as ended', () => scoped(async () => {
    vi.stubEnv('NEXUS_EBAY_MARKDOWN_LIVE', '')
    const m = await markdown()
    expect(await endMarkdownOnEbay(prisma as never, m.id)).toMatchObject({ ok: false, status: 409 })
    expect(state.calls).toEqual([])
    expect((await read(m.id)).status).toBe('ACTIVE')
  }))
  it('a draft that never was on eBay ends in Nexus only', () => scoped(async () => {
    const m = await markdown({ status: 'DRAFT', externalPromotionId: null })
    expect(await endMarkdownOnEbay(prisma as never, m.id, 'CANCELLED', NOW)).toEqual({ ok: true, onEbay: false })
    expect(state.calls).toEqual([])
  }))
})

describe('a buy-more offer', () => {
  it('🔴 that runs ends on eBay, and its row stays as the history of it', () => scoped(async () => {
    const v = await prisma.ebayVolumePromotion.create({ data: { name: 'Two', marketplace: 'IT', tiers: [{ minQty: 2, percentOff: 8 }], skus: ['END-A'], status: 'ACTIVE', startDate: day(-9), externalPromotionId: 'V-1' } })
    expect(await endVolumePromotion(prisma as never, v.id, NOW)).toEqual({ ok: true, onEbay: true })
    expect(state.calls).toEqual([{ method: 'PUT', path: '/sell/marketing/v1/item_promotion/V-1', body: expect.objectContaining({ promotionType: 'VOLUME_DISCOUNT', endDate: '2026-12-24T10:01:00.000Z' }) }])
    expect(await prisma.ebayVolumePromotion.findUniqueOrThrow({ where: { id: v.id } })).toMatchObject({ status: 'ENDED', endDate: NOW })
  }))
  it('🔴 "Ended" on the old page ends it on eBay too, and stays running when eBay says no', () => scoped(async () => {
    const { default: Fastify } = await import('fastify')
    const app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, done) })
    await app.register((await import('../../routes/ebay-volume-pricing.routes.js')).default)
    const v = await prisma.ebayVolumePromotion.create({ data: { name: 'Two', marketplace: 'IT', tiers: [{ minQty: 2, percentOff: 8 }], skus: ['END-A'], status: 'ACTIVE', startDate: new Date(Date.now() - 86_400_000), externalPromotionId: 'V-2' } })
    const patch = () => app.inject({ method: 'PATCH', url: `/ebay/volume-promotions/${v.id}`, payload: { status: 'ENDED' } })
    state.answer = { status: 500, body: { errors: [{ errorId: 1, message: 'Try later' }] } }
    expect((await patch()).statusCode).toBe(502)
    expect((await prisma.ebayVolumePromotion.findUniqueOrThrow({ where: { id: v.id } })).status).toBe('ACTIVE')
    state.answer = { status: 204, body: null }
    expect((await patch()).statusCode).toBe(200)
    expect(state.calls.at(-1)).toMatchObject({ method: 'PUT', path: '/sell/marketing/v1/item_promotion/V-2' })
    await app.close()
  }))
})
