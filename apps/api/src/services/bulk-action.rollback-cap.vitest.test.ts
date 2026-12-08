/**
 * HIST-3b — a roll back keeps to the cap of one bulk change (SAFE-3's `BULK_SAVE_MAX_LIVE_PUSHES`).
 *
 * The cap is set to 1 here so a few listings pass it (its real value, 2,000, is SAFE-3's and is checked in
 * `bulk-action.rollback.vitest.test.ts` as the preview's `livePushCap`). Proven:
 *   - above the cap the preview holds the roll back with the reason, and the roll back is refused whole before any
 *     write: no job row, no price, no queue row, no BullMQ job;
 *   - the cap is the SUM of queued rows over the rehearsal's chunks (two products, one listing each: 2 > 1);
 *   - a roll back whose sends pass the cap while it runs (listings added since its rehearsal) stops, and lists every
 *     item it did not reach with the reason.
 *
 * Real PostgreSQL in-process (PGlite).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 120_000 })
const state = vi.hoisted(() => ({ db: null as any }))
const h = vi.hoisted(() => ({ addJob: vi.fn(async () => ({ enqueued: true })) }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: { name: 'outbound-sync' }, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: (...a: unknown[]) => h.addJob(...(a as [])) }))
vi.mock('./product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('./product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))
vi.mock('./products/bulk-save.service.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('./products/bulk-save.service.js')>()), BULK_SAVE_MAX_LIVE_PUSHES: 1 }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { BulkActionService, BulkRollbackCapError, rollbackCapRefusal, rollbackCapStop } from './bulk-action.service.js'
import { emptyTally } from './outbound-tally.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const service = new BulkActionService(prisma as never)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => { h.addJob.mockClear(); vi.restoreAllMocks() })

const PERSON = 'u-hist3b-person'
const everything = () => true
let account: Promise<string> | null = null
let n = 0

async function pricedWithListing(price: number) {
  account ??= scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'Germany', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
    return (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'hist3b-cap', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })).id
  })
  const id = `cap-${++n}`
  await prisma.product.create({ data: { id, sku: `TEST-CAP-${n}`, name: id, basePrice: price } })
  await prisma.channelListing.create({ data: {
    productId: id, channel: 'EBAY', marketplace: 'DE', channelMarket: 'EBAY_DE', region: 'EU', channelConnectionId: await account,
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${id}`, price, masterPrice: price, followMasterPrice: true, pricingRule: 'FIXED',
  } as never })
  return id
}
async function priceRun(ids: string[]) {
  const job = await prisma.bulkActionJob.create({ data: {
    jobName: `cap run ${++n}`, actionType: 'PRICING_UPDATE', targetProductIds: ids, targetVariationIds: [], actionPayload: {},
    status: 'COMPLETED', totalItems: ids.length, completedAt: new Date(), createdBy: 'u-original',
  } })
  for (const productId of ids) {
    await prisma.bulkActionItem.create({ data: { jobId: job.id, productId, status: 'SUCCEEDED', beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } } })
  }
  return job.id
}
const priceOf = async (id: string) => Number((await prisma.product.findUniqueOrThrow({ where: { id } })).basePrice)

describe('HIST-3b — the cap', () => {
  it('🔴 above the cap: the preview holds it with the reason; the roll back is refused whole before any write', () => scoped(async () => {
    const ids = [await pricedWithListing(19.9), await pricedWithListing(19.9)]
    const jobId = await priceRun(ids)

    const preview = await service.rollbackPreview(jobId, everything, PERSON)
    expect(preview).toMatchObject({ canRollBack: false, overCap: true, livePushCap: 1, heldReason: rollbackCapRefusal(1) })
    expect(preview.sends).toMatchObject({ queued: 2, listings: 2, markets: 1 })
    expect(rollbackCapRefusal(1)).toBe('This roll back sends more than 1 updates to live listings. One change may send at most 1. Nothing was put back.')

    const jobs = await prisma.bulkActionJob.count()
    const error = await service.rollbackBulkActionJob(jobId, PERSON, everything).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(BulkRollbackCapError)
    expect(error).toMatchObject({ statusCode: 422, code: 'LIVE_PUSH_CAP', livePushCap: 1, sends: { queued: 2, listings: 2 } })
    expect(await prisma.bulkActionJob.count()).toBe(jobs)
    expect([await priceOf(ids[0]), await priceOf(ids[1])]).toEqual([19.9, 19.9])
    expect(await prisma.outboundSyncQueue.count({ where: { productId: { in: ids } } })).toBe(0)
    expect(h.addJob).not.toHaveBeenCalled()
    expect((await prisma.bulkActionJob.findUniqueOrThrow({ where: { id: jobId } })).rollbackJobId).toBeNull()
  }))

  it('🔴 sends that pass the cap while it runs: it stops, and every item it did not reach is left and listed', () => scoped(async () => {
    const ids = [await pricedWithListing(19.9), await pricedWithListing(19.9), await pricedWithListing(19.9)]
    const jobId = await priceRun(ids)
    // The rehearsal saw nothing to send (as if the listings came after it); the run counts its own sends.
    vi.spyOn(service as never as { rehearseRollback: () => Promise<unknown> }, 'rehearseRollback').mockResolvedValue(emptyTally())

    const result = await service.rollbackBulkActionJob(jobId, PERSON, everything)
    // Item 1 queues 1 row (not past 1); item 2 queues the 2nd (past it); item 3 is not reached.
    expect(result).toMatchObject({ succeeded: 2, skipped: 1, failed: 0, sends: { queued: 2, listings: 2 } })
    expect([await priceOf(ids[0]), await priceOf(ids[1]), await priceOf(ids[2])]).toEqual([18, 18, 19.9])
    const left = await prisma.bulkActionItem.findFirstOrThrow({ where: { jobId: result.rollbackJobId, status: 'SKIPPED' } })
    expect(left).toMatchObject({ productId: ids[2], errorMessage: rollbackCapStop(1) })
    expect(rollbackCapStop(1)).toBe('Not put back: this roll back reached the limit of 1 updates to live listings — left as it is.')
  }))
})
