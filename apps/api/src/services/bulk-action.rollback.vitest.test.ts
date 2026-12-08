/**
 * HIST-3 (Bulk Operations, 2026-12-08) — roll back only what still holds the run's value.
 *
 * 🔴 WHAT THIS GUARDS (P3 P1-8). The roll back wrote every item's old value back with no check: a price set by hand
 * after the run was overwritten and sent to the channels; a stock roll back booked the sales made since the run back
 * as stock (oversold); and every write was recorded under the robot name `bulk-action-rollback`.
 *
 * Proven here, on a real PostgreSQL in-process (PGlite, ONE connection — a write outside the roll back's own
 * transaction would hang the test, so every check-and-put-back runs on that transaction):
 *   - the preview lists each item's value now → the value it gets back, or why it is left; it writes nothing;
 *   - the roll back puts back only items still at the run's value; the others are SKIPPED with the reason;
 *   - a stock run is refused whole (nothing written, no job made);
 *   - a status roll back says "Nexus status only — channels unchanged" and leaves listings and the queue alone;
 *   - the person is the actor (the job, the audit row); a price roll back needs the price permission;
 *   - a run is rolled back once; a roll back that put nothing back does not mark the run rolled back;
 *   - Retry failed's preview shows the retry job's own Now → New; a price retry needs the price permission.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 120_000 })
const state = vi.hoisted(() => ({ db: null as any }))
// HIST-3b — every queue job and every channel call is seen; each product lock statement is recorded (ids per call).
const h = vi.hoisted(() => ({ addJob: vi.fn(async () => ({ enqueued: true })), gateway: vi.fn(), locks: [] as string[][] }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: { name: 'outbound-sync' }, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: (...a: unknown[]) => h.addJob(...(a as [])) }))
vi.mock('./gateway/gateway.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./gateway/gateway.js')>()
  return { ...real,
    gatewayCall: (...a: unknown[]) => { h.gateway('gatewayCall', ...a); throw new Error('No channel call in this test') },
    gatewayFetch: (...a: unknown[]) => { h.gateway('gatewayFetch', ...a); throw new Error('No channel call in this test') } }
})
vi.mock('./stock-lock.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./stock-lock.js')>()
  return { ...real, lockProductStock: (tx: never, ids: Iterable<string>) => { h.locks.push([...new Set(ids)]); return real.lockProductStock(tx, ids) } }
})
vi.mock('./product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('./product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { BulkActionPermissionError, BulkActionService, BulkRollbackRefusedError, ROLLBACK_REHEARSAL_PRODUCTS, rollbackChunks } from './bulk-action.service.js'
import { PRICE_EDIT_REFUSAL } from './master-price.service.js'
import { STATUS_ROLLBACK_NOTE, STOCK_ROLLBACK_REFUSAL } from './bulk-action/rollback-check.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const service = new BulkActionService(prisma as never)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => { h.addJob.mockClear(); h.gateway.mockClear(); h.locks.length = 0 })

const PERSON = 'u-hist3-person'
const everything = () => true
const noPrices = (permission: string) => permission !== 'products.price.edit'

type Row = Record<string, any>
let n = 0
async function product(data: Row) {
  n += 1
  return prisma.product.create({ data: { sku: `TEST-HIST3-${n}`, name: `Hist3 product ${n}`, basePrice: 10, totalStock: 5, ...data } })
}
async function run(actionType: string, items: Row[], data: Row = {}) {
  const job = await prisma.bulkActionJob.create({
    data: {
      jobName: `Hist3 ${actionType} ${++n}`, actionType: actionType as never, targetProductIds: items.map((i) => i.productId).filter(Boolean),
      targetVariationIds: [], actionPayload: data.actionPayload ?? {}, status: 'COMPLETED', totalItems: items.length,
      completedAt: new Date(), createdBy: 'u-original', ...data,
    },
  })
  for (const item of items) await prisma.bulkActionItem.create({ data: { jobId: job.id, status: 'SUCCEEDED', ...item } })
  return job.id
}
const priceOf = async (id: string) => Number((await prisma.product.findUniqueOrThrow({ where: { id } })).basePrice)

describe('a price run', () => {
  it('🔴 puts back only the price still at the run\'s value; a price changed since is left and listed; the person is the actor', () => scoped(async () => {
    const kept = await product({ basePrice: 19.9 })
    const moved = await product({ basePrice: 21.9 }) // set by hand after the run
    const jobId = await run('PRICING_UPDATE', [
      { productId: kept.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } },
      { productId: moved.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } },
    ])

    const preview = await service.rollbackPreview(jobId, everything)
    expect(preview).toMatchObject({
      jobId, actionType: 'PRICING_UPDATE', canRollBack: true, heldReason: null, note: null,
      counts: { items: 2, putBack: 1, leftAsIs: 1 }, moreItems: 0,
    })
    expect(preview.items).toEqual([
      expect.objectContaining({ productId: kept.id, sku: kept.sku, field: 'Base price', now: 19.9, new: 18, putBack: true, reason: null }),
      expect.objectContaining({ productId: moved.id, now: 21.9, new: 18, putBack: false, reason: 'Changed since this run (now 21.90; the run set 19.90) — left as it is.' }),
    ])
    // The preview writes nothing.
    expect([await priceOf(kept.id), await priceOf(moved.id)]).toEqual([19.9, 21.9])
    expect(await prisma.bulkActionJob.count({ where: { jobName: { endsWith: '(rollback)' } } })).toBe(0)

    const result = await service.rollbackBulkActionJob(jobId, PERSON, everything)
    expect(result).toMatchObject({ succeeded: 1, failed: 0, skipped: 1 })
    expect([await priceOf(kept.id), await priceOf(moved.id)]).toEqual([18, 21.9])

    const rollback = await prisma.bulkActionJob.findUniqueOrThrow({ where: { id: result.rollbackJobId } })
    expect(rollback).toMatchObject({ createdBy: PERSON, isRollbackable: false, status: 'COMPLETED', processedItems: 1, skippedItems: 1 })
    const items = await prisma.bulkActionItem.findMany({ where: { jobId: result.rollbackJobId }, orderBy: { status: 'asc' } })
    expect(items.map((i) => [i.productId, i.status, i.errorMessage])).toEqual([
      [moved.id, 'SKIPPED', 'Changed since this run (now 21.90; the run set 19.90) — left as it is.'],
      [kept.id, 'SUCCEEDED', null],
    ])
    expect(items.find((i) => i.status === 'SUCCEEDED')).toMatchObject({ beforeState: { basePrice: 19.9 }, afterState: { basePrice: 18 } })
    // The audit row names the person, never the robot name.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: kept.id, entityType: 'Product' }, orderBy: { createdAt: 'desc' } })
    expect(audit).toMatchObject({ userId: PERSON, before: { basePrice: 19.9 }, after: { basePrice: 18 } })
    expect(await prisma.auditLog.count({ where: { entityId: moved.id } })).toBe(0)

    // Rolled back once: a second roll back is refused, and its preview holds the button with the reason.
    expect((await prisma.bulkActionJob.findUniqueOrThrow({ where: { id: jobId } })).rollbackJobId).toBe(result.rollbackJobId)
    await expect(service.rollbackBulkActionJob(jobId, PERSON, everything)).rejects.toThrow(new BulkRollbackRefusedError('This run was already rolled back.'))
    expect(await service.rollbackPreview(jobId, everything)).toMatchObject({ canRollBack: false, heldReason: 'This run was already rolled back.' })
  }))

  it('🔴 a value changed between the preview and the roll back is left: the check runs again at the write', () => scoped(async () => {
    const p = await product({ basePrice: 19.9 })
    const jobId = await run('PRICING_UPDATE', [{ productId: p.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } }])
    expect((await service.rollbackPreview(jobId, everything)).counts.putBack).toBe(1)
    await prisma.product.update({ where: { id: p.id }, data: { basePrice: 24.5 } })

    const result = await service.rollbackBulkActionJob(jobId, PERSON, everything)
    expect(result).toMatchObject({ succeeded: 0, skipped: 1 })
    expect(await priceOf(p.id)).toBe(24.5)
    // Nothing went back: the run is not marked rolled back; the roll back job lists why.
    expect((await prisma.bulkActionJob.findUniqueOrThrow({ where: { id: jobId } })).rollbackJobId).toBeNull()
    expect(await prisma.bulkActionItem.findFirstOrThrow({ where: { jobId: result.rollbackJobId } })).toMatchObject({
      status: 'SKIPPED', errorMessage: 'Changed since this run (now 24.50; the run set 19.90) — left as it is.',
    })
  }))

  it('🔴 a person without the price permission: the preview holds it with the reason, the roll back is refused, nothing written', () => scoped(async () => {
    const p = await product({ basePrice: 19.9 })
    const jobId = await run('PRICING_UPDATE', [{ productId: p.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } }])
    expect(await service.rollbackPreview(jobId, noPrices)).toMatchObject({ canRollBack: false, heldReason: PRICE_EDIT_REFUSAL })
    const jobsBefore = await prisma.bulkActionJob.count()
    await expect(service.rollbackBulkActionJob(jobId, PERSON, noPrices)).rejects.toBeInstanceOf(BulkActionPermissionError)
    expect(await priceOf(p.id)).toBe(19.9)
    expect(await prisma.bulkActionJob.count()).toBe(jobsBefore)
  }))

  it('an item with no record of the value the run set, or whose product is gone, is left with the reason', () => scoped(async () => {
    const old = await product({ basePrice: 19.9 })
    const gone = await product({ basePrice: 19.9, deletedAt: new Date() })
    const jobId = await run('PRICING_UPDATE', [
      { productId: old.id, beforeState: { basePrice: 18 }, afterState: null },
      { productId: gone.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } },
    ])
    const preview = await service.rollbackPreview(jobId, everything)
    expect(preview).toMatchObject({
      canRollBack: false, counts: { items: 2, putBack: 0, leftAsIs: 2 },
      heldReason: 'Nothing to put back: every item changed since this run, or kept no record of its old value.',
    })
    expect(preview.items.map((i) => [i.productId, i.reason])).toEqual([
      [old.id, 'This run kept no record of the value it replaced — left as it is.'],
      [gone.id, 'The product is no longer in Nexus — left as it is.'],
    ])
  }))
})

describe('a stock run', () => {
  it('🔴 is never rolled back: stock moved since — count it instead (nothing written, no job made)', () => scoped(async () => {
    const p = await product({ totalStock: 3 })
    const jobId = await run('INVENTORY_UPDATE', [{ productId: p.id, beforeState: { totalStock: 9 }, afterState: { totalStock: 3 } }])
    expect(await service.rollbackPreview(jobId, everything)).toMatchObject({ canRollBack: false, heldReason: STOCK_ROLLBACK_REFUSAL, items: [] })
    const jobsBefore = await prisma.bulkActionJob.count()
    await expect(service.rollbackBulkActionJob(jobId, PERSON, everything)).rejects.toThrow(new BulkRollbackRefusedError(STOCK_ROLLBACK_REFUSAL))
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).totalStock).toBe(3)
    expect(await prisma.bulkActionJob.count()).toBe(jobsBefore)
    expect(await prisma.stockMovement.count({ where: { productId: p.id } })).toBe(0)
  }))
})

describe('a status run', () => {
  it('🔴 says "Nexus status only — channels unchanged", puts the status back, and leaves listings and the queue alone', () => scoped(async () => {
    const p = await product({ status: 'ACTIVE' })
    const listing = await prisma.channelListing.create({ data: {
      productId: p.id, channel: 'EBAY', channelMarket: 'EBAY_IT', marketplace: 'IT', region: 'EU', listingStatus: 'ACTIVE', price: 10,
    } })
    const jobId = await run('STATUS_UPDATE', [{ productId: p.id, beforeState: { status: 'DRAFT' }, afterState: { status: 'ACTIVE' } }])
    const preview = await service.rollbackPreview(jobId, noPrices) // a status run needs no price permission
    expect(preview).toMatchObject({ canRollBack: true, note: STATUS_ROLLBACK_NOTE, counts: { putBack: 1 } })
    expect(preview.items[0]).toMatchObject({ field: 'Status', now: 'ACTIVE', new: 'DRAFT' })
    expect(STATUS_ROLLBACK_NOTE).toBe('Nexus status only — channels unchanged.')

    const queued = await prisma.outboundSyncQueue.count()
    expect(await service.rollbackBulkActionJob(jobId, PERSON, noPrices)).toMatchObject({ succeeded: 1, skipped: 0 })
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('DRAFT')
    expect((await prisma.channelListing.findUniqueOrThrow({ where: { id: listing.id } })).listingStatus).toBe('ACTIVE')
    expect(await prisma.outboundSyncQueue.count()).toBe(queued)
    expect(await prisma.auditLog.findFirstOrThrow({ where: { entityId: p.id }, orderBy: { createdAt: 'desc' } })).toMatchObject({ userId: PERSON })
  }))
})

describe('an attribute run', () => {
  it('puts back the attribute still at the run\'s value; one changed since is left', () => scoped(async () => {
    const kept = await product({ brand: 'New brand' })
    const moved = await product({ brand: 'Changed by hand' })
    const state = (value: string) => ({ attributeName: 'brand', kind: 'scalar', jsonKey: null, value })
    const jobId = await run('ATTRIBUTE_UPDATE', [
      { productId: kept.id, beforeState: state('Old brand'), afterState: state('New brand') },
      { productId: moved.id, beforeState: state('Old brand'), afterState: state('New brand') },
    ], { actionPayload: { attributeName: 'brand', value: 'New brand' } })
    const preview = await service.rollbackPreview(jobId, everything)
    expect(preview.items.map((i) => [i.field, i.now, i.new, i.putBack])).toEqual([['brand', 'New brand', 'Old brand', true], ['brand', 'Changed by hand', 'Old brand', false]])

    expect(await service.rollbackBulkActionJob(jobId, PERSON, everything)).toMatchObject({ succeeded: 1, skipped: 1 })
    const brands = await prisma.product.findMany({ where: { id: { in: [kept.id, moved.id] } }, select: { id: true, brand: true } })
    expect(Object.fromEntries(brands.map((b) => [b.id, b.brand]))).toEqual({ [kept.id]: 'Old brand', [moved.id]: 'Changed by hand' })
  }))

  it('an attribute a bulk run may no longer write (fulfilment) is left with that sentence', () => scoped(async () => {
    const p = await product({ fulfillmentMethod: 'FBA' })
    const state = (value: string) => ({ attributeName: 'fulfillmentMethod', kind: 'scalar', jsonKey: null, value })
    const jobId = await run('ATTRIBUTE_UPDATE', [{ productId: p.id, beforeState: state('FBM'), afterState: state('FBA') }])
    const preview = await service.rollbackPreview(jobId, everything)
    expect(preview.canRollBack).toBe(false)
    expect(preview.items[0].reason).toMatch(/Left as it is\.$/)
    expect((await prisma.product.findUniqueOrThrow({ where: { id: p.id } })).fulfillmentMethod).toBe('FBA')
  }))
})

describe('runs that cannot be rolled back', () => {
  it('each answers its reason: the preview holds the button, the roll back is refused (409)', () => scoped(async () => {
    const p = await product({})
    const running = await run('PRICING_UPDATE', [], { status: 'IN_PROGRESS' })
    const sync = await run('LISTING_SYNC', [])
    const rollbackRun = await run('PRICING_UPDATE', [], { isRollbackable: false })
    const nothing = await run('PRICING_UPDATE', [])
    for (const [jobId, reason] of [
      [running, 'Only a finished run can be rolled back.'],
      [sync, 'This kind of run cannot be rolled back.'],
      [rollbackRun, 'A roll back cannot itself be rolled back.'],
      [nothing, 'Nothing in this run changed, so there is nothing to put back.'],
    ] as const) {
      expect(await service.rollbackPreview(jobId, everything), reason).toMatchObject({ canRollBack: false, heldReason: reason })
      await expect(service.rollbackBulkActionJob(jobId, PERSON, everything), reason).rejects.toThrow(new BulkRollbackRefusedError(reason))
    }
    await expect(service.rollbackPreview('no-such-run', everything)).rejects.toThrow('Job not found: no-such-run')
    expect(await priceOf(p.id)).toBe(10)
  }))
})

describe('Retry failed', () => {
  async function failedPriceRun() {
    const a = await product({ basePrice: 10 })
    const b = await product({ basePrice: 20 })
    const jobId = await run('PRICING_UPDATE', [], { status: 'PARTIALLY_COMPLETED', actionPayload: { adjustmentType: 'PERCENT', value: 10 } })
    await prisma.bulkActionItem.create({ data: { jobId, productId: a.id, status: 'FAILED', errorMessage: 'timeout' } })
    await prisma.bulkActionItem.create({ data: { jobId, productId: b.id, status: 'SUCCEEDED', beforeState: { basePrice: 18 }, afterState: { basePrice: 20 } } })
    return { jobId, a, b }
  }

  it('🔴 its preview is the retry job\'s own Now → New, for the failed items only; it writes nothing', () => scoped(async () => {
    const { jobId, a } = await failedPriceRun()
    const jobsBefore = await prisma.bulkActionJob.count()
    const preview = await service.retryFailedPreview(jobId, everything)
    expect(preview).toMatchObject({ jobId, actionType: 'PRICING_UPDATE', failedItems: 1, canRetry: true, heldReason: null, affectedCount: 1 })
    expect(preview.sampleItems).toEqual([expect.objectContaining({ id: a.id, currentValue: '10.00', newValue: '11.00', status: 'processed' })])
    expect(await prisma.bulkActionJob.count()).toBe(jobsBefore)
    expect(await priceOf(a.id)).toBe(10)
  }))

  it('🔴 a price retry needs the price permission: the preview holds it, the retry is refused, no job made', () => scoped(async () => {
    const { jobId } = await failedPriceRun()
    expect(await service.retryFailedPreview(jobId, noPrices)).toMatchObject({ canRetry: false, heldReason: PRICE_EDIT_REFUSAL })
    const jobsBefore = await prisma.bulkActionJob.count()
    await expect(service.retryFailedItems(jobId, PERSON, noPrices)).rejects.toBeInstanceOf(BulkActionPermissionError)
    expect(await prisma.bulkActionJob.count()).toBe(jobsBefore)
    const retry = await service.retryFailedItems(jobId, PERSON, everything)
    expect(retry).toMatchObject({ createdBy: PERSON, targetProductIds: [expect.any(String)] })
  }))

  it('a run with no failed item has nothing to retry', () => scoped(async () => {
    const p = await product({})
    const jobId = await run('PRICING_UPDATE', [{ productId: p.id, beforeState: { basePrice: 9 }, afterState: { basePrice: 10 } }])
    expect(await service.retryFailedPreview(jobId, everything)).toMatchObject({ failedItems: 0, canRetry: false, heldReason: 'No item of this run failed.' })
  }))
})

/** Every table of the database: its row count and a checksum of every row (an insert, update or delete changes it). */
async function everyTable(): Promise<Record<string, string>> {
  const { rows } = await state.db.db.query(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)
  const out: Record<string, string> = {}
  for (const { t } of rows as Array<{ t: string }>) {
    const r = await state.db.db.query(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS sum FROM "${t}" x`)
    const row = r.rows[0] as { n: number; sum: string }
    out[t] = `${row.n}:${row.sum}`
  }
  return out
}

let markets: Promise<string> | null = null
/** eBay DE + IT and one live eBay account, once; each call returns the account id. */
function ebayAccount(): Promise<string> {
  return (markets ??= scoped(async () => {
    await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'Germany', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
    await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
    return (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'hist3b', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })).id
  }))
}
/** Live eBay listings of a product on the given markets, following the master price. */
async function liveListings(productId: string, price: number, codes: Array<'DE' | 'IT'>) {
  const account = await ebayAccount()
  await prisma.channelListing.createMany({ data: codes.map((code) => ({
    productId, channel: 'EBAY', marketplace: code, channelMarket: `EBAY_${code}`, region: 'EU', channelConnectionId: account,
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: `ITEM-${productId}-${code}`, price, masterPrice: price, followMasterPrice: true, pricingRule: 'FIXED',
  })) as never })
}

describe('HIST-3b — what a roll back reaches, counted by a rehearsal of the same put backs', () => {
  it('🔴 the preview counts the live listings and markets, and leaves nothing behind: no row, no job, no channel call', () => scoped(async () => {
    const p = await product({ basePrice: 19.9 })
    await liveListings(p.id, 19.9, ['DE', 'IT'])
    const jobId = await run('PRICING_UPDATE', [{ productId: p.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } }])

    const before = await everyTable()
    const preview = await service.rollbackPreview(jobId, everything, PERSON)
    expect(preview).toMatchObject({ canRollBack: true, overCap: false, livePushCap: 2000 })
    expect(preview.sends).toEqual({ queued: 2, held: 0, refused: 0, refusedBy: { currency: 0, productBounds: 0, amazonBounds: 0 }, listings: 2, markets: 2 })
    expect(await everyTable()).toEqual(before)
    expect(h.addJob).not.toHaveBeenCalled()
    expect(h.gateway).not.toHaveBeenCalled()

    // The roll back sends what the rehearsal counted; its price jobs fire after the commit, one per queued row.
    const result = await service.rollbackBulkActionJob(jobId, PERSON, everything)
    expect(result).toMatchObject({ succeeded: 1, sends: preview.sends })
    expect(await priceOf(p.id)).toBe(18)
    const queued = await prisma.outboundSyncQueue.findMany({ where: { productId: p.id, syncStatus: 'PENDING' }, select: { id: true } })
    expect(queued).toHaveLength(2)
    expect(h.addJob.mock.calls.map((call) => ((call as unknown[])[3] as { jobId?: string }).jobId).sort()).toEqual(queued.map((q) => q.id).sort())
    expect(h.gateway).not.toHaveBeenCalled()
  }))

  it('🔴 an attribute roll back\'s rehearsal (the instant enqueue) leaves no job; the run fires it after the commit', () => scoped(async () => {
    const p = await product({ brand: 'New brand' })
    await liveListings(p.id, 10, ['DE'])
    const state = (value: string) => ({ attributeName: 'brand', kind: 'scalar', jsonKey: null, value })
    const jobId = await run('ATTRIBUTE_UPDATE', [{ productId: p.id, beforeState: state('Old brand'), afterState: state('New brand') }])

    const before = await everyTable()
    const preview = await service.rollbackPreview(jobId, everything, PERSON)
    expect(preview.sends).toMatchObject({ queued: 1, listings: 1, markets: 1 })
    expect(await everyTable()).toEqual(before)
    expect(h.addJob).not.toHaveBeenCalled()

    expect(await service.rollbackBulkActionJob(jobId, PERSON, everything)).toMatchObject({ succeeded: 1, sends: { queued: 1, listings: 1 } })
    expect(h.addJob).toHaveBeenCalledTimes(1)
  }))

  it('🔴 the rehearsal holds at most 25 products\' locks per transaction', () => scoped(async () => {
    const items: Row[] = []
    for (let i = 0; i < 30; i++) {
      const p = await product({ basePrice: 19.9 })
      items.push({ productId: p.id, beforeState: { basePrice: 18 }, afterState: { basePrice: 19.9 } })
    }
    const jobId = await run('PRICING_UPDATE', items)
    expect((await service.rollbackPreview(jobId, everything, PERSON)).counts.putBack).toBe(30)
    // The chunk locks (one ordered statement per chunk); the per-item locks name one product each.
    expect(h.locks.filter((ids) => ids.length > 1).map((ids) => ids.length)).toEqual([ROLLBACK_REHEARSAL_PRODUCTS, 5])
    expect(Math.max(...h.locks.map((ids) => ids.length))).toBeLessThanOrEqual(25)
  }))

  it('chunks cut a run by products, in its order (an item with no product rides along)', () => {
    const item = (productId: string | null) => ({ productId })
    const many = Array.from({ length: 27 }, (_, i) => item(`p${i}`))
    expect(rollbackChunks(many).map((c) => c.length)).toEqual([25, 2])
    expect(rollbackChunks([item('a'), item('a'), item(null), item('b')], 1).map((c) => c.map((i) => i.productId))).toEqual([['a', 'a', null], ['b']])
  })
})
