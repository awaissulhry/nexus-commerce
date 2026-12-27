/**
 * A bulk job that names no product is refused: it never means "all of them" (27 December 2026).
 *
 * 🔴 WHAT THIS GUARDS. Two ways led there. (1) A listing job for variations that Nexus does not find (a deleted one, or the
 * id of a product in its place) looked up their products, found none, and ran on EVERY listing of the channel: one price
 * for the whole of Amazon. (2) A job with a filter that says nothing (`filters: {}`), beside an empty list of products,
 * ran on every product. A job says a product, a variation, a listing's market, a brand, a kind, a status or a stock.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('./outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn(async () => undefined) }))
vi.mock('./product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('./product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { BulkActionService } from './bulk-action.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const service = new BulkActionService(prisma as never)
beforeAll(() => scoped(async () => {
  for (const id of ['one', 'two']) {
    await prisma.product.create({ data: { id, sku: id.toUpperCase(), name: id, totalStock: 3, basePrice: 10, brand: 'Test brand' } })
    await prisma.channelListing.create({ data: { productId: id, channel: 'AMAZON', region: 'IT', marketplace: 'IT', channelMarket: 'AMAZON_IT', price: 10 } as never })
  }
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const refused = /which products/
const listings = { jobName: 'a price for one', actionType: 'MARKETPLACE_OVERRIDE_UPDATE' as const, channel: 'AMAZON', actionPayload: { priceOverride: 1 } }
const status = { jobName: 'off', actionType: 'STATUS_UPDATE' as const, actionPayload: { status: 'INACTIVE' } }

describe('a job that names nothing runs on nothing', () => {
  it('a listing job for variations that Nexus does not find: no listing, not all of the channel', () => scoped(async () => {
    const input = { ...listings, targetVariationIds: ['one', 'gone'] }
    expect((await service.previewJob(input)).affectedCount).toBe(0)
    await expect(service.createJob(input)).rejects.toThrow('No items found')
    // A job from before this rule, with the count of all listings, stays empty too when it runs.
    const old = await prisma.bulkActionJob.create({ data: { jobName: 'old', actionType: listings.actionType, channel: 'AMAZON', targetVariationIds: ['gone'], actionPayload: listings.actionPayload, status: 'PENDING', totalItems: 2 } })
    await service.processJob(old.id).catch(() => undefined)
    expect((await prisma.channelListing.findMany({ select: { priceOverride: true } })).map((l) => l.priceOverride)).toEqual([null, null])
  }))
  it('a filter that says nothing, beside an empty list', () => scoped(async () => {
    for (const filters of [{}, { brand: '', productType: ' ' }, { stockMin: null }, { colour: 'black' }] as never[]) {
      await expect(service.createJob({ ...status, targetProductIds: [], filters }), JSON.stringify(filters)).rejects.toThrow(refused)
      await expect(service.previewJob({ ...status, filters }), JSON.stringify(filters)).rejects.toThrow(refused)
      await expect(service.createJob({ ...listings, filters }), JSON.stringify(filters)).rejects.toThrow(refused)
    }
    expect(await prisma.bulkActionJob.count({ where: { jobName: status.jobName } })).toBe(0)
  }))
  it('a filter that says something, and a list, work as before', () => scoped(async () => {
    expect((await service.previewJob({ ...status, filters: { brand: 'Test brand' } })).affectedCount).toBe(2)
    expect((await service.previewJob({ ...status, filters: { stockMin: 0 } })).affectedCount).toBe(2)
    expect((await service.previewJob({ ...listings, filters: { marketplace: 'IT' } })).affectedCount).toBe(2)
    expect((await service.previewJob({ ...listings, targetProductIds: ['one'], filters: {} })).affectedCount).toBe(1)
  }))
})
