/**
 * Instant outbound jobs fire after the commit (Bulk Operations, 2026-12-08, lead ruling for HIST-3b).
 *
 * 🔴 WHAT THIS GUARDS. `enqueueOutboundRowsInstant` created its queue rows and fired their BullMQ jobs at once, even
 * inside a transaction (`inDatabaseTransaction`). A job that fires first looks for a row that is not committed yet —
 * or never will be: a rolled-back transaction (a bulk roll back's rehearsal) or a rolled-back savepoint (a refused
 * unit) left a job behind for a row that does not exist. Now, inside a transaction, the jobs fire after its commit
 * and are dropped with a rollback or a savepoint rollback. Outside a transaction nothing changes.
 *
 * Real PostgreSQL in-process (PGlite); the queue is a spy.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, jobs: [] as Array<{ jobId: unknown; inTransaction: boolean }> }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', async () => {
  const { activeDatabaseTransaction } = await import('../lib/database-context.js')
  return {
    outboundSyncQueue: { name: 'outbound-sync' }, redis: null, searchIndexQueue: null, readCacheQueue: null,
    addJobSafely: vi.fn(async (_queue: unknown, _name: unknown, _data: unknown, opts: { jobId?: unknown }) => {
      state.jobs.push({ jobId: opts?.jobId, inTransaction: activeDatabaseTransaction() !== undefined })
      return { enqueued: true }
    }),
  }
})

import prisma from '../db.js'
import { inDatabaseTransaction, inSavepoint } from '../lib/database-context.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { enqueueOutboundRowsInstant } from './outbound-enqueue.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
let listingId = ''
let productId = ''

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
  const account = await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'after-commit', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })
  productId = (await prisma.product.create({ data: { sku: 'TEST-AFTER-COMMIT', name: 'After commit', basePrice: 10 } })).id
  listingId = (await prisma.channelListing.create({ data: {
    productId, channel: 'EBAY', marketplace: 'IT', channelMarket: 'EBAY_IT', region: 'EU', channelConnectionId: account.id,
    listingStatus: 'ACTIVE', isPublished: true, externalListingId: 'ITEM-AFTER-COMMIT', price: 10,
  } as never })).id
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(async () => {
  state.jobs.length = 0
  await scoped(() => prisma.outboundSyncQueue.deleteMany({}))
})

const row = (note: string) => ({
  productId, channelListingId: listingId, targetChannel: 'EBAY', targetRegion: 'EU', syncType: 'LISTING_SYNC',
  payload: { kind: 'ATTRIBUTE_UPDATE', note }, syncStatus: 'PENDING',
})
const rows = () => scoped(() => prisma.outboundSyncQueue.findMany({ select: { id: true, payload: true } }))

describe('instant outbound jobs and the transaction they are created in', () => {
  it('outside a transaction: the job fires at once, as before', () => scoped(async () => {
    const entries = await enqueueOutboundRowsInstant(prisma as never, [row('outside')], { source: 'TEST' })
    expect(entries).toHaveLength(1)
    expect(state.jobs).toEqual([{ jobId: entries[0].id, inTransaction: false }])
  }))

  it('🔴 committed: no job before the commit; exactly one, after it', () => scoped(async () => {
    let jobsBeforeCommit = -1
    const entries = await inDatabaseTransaction(prisma as never, async () => {
      const made = await enqueueOutboundRowsInstant(prisma as never, [row('committed')], { source: 'TEST' })
      jobsBeforeCommit = state.jobs.length
      return made
    })
    expect(jobsBeforeCommit).toBe(0)
    expect(state.jobs).toEqual([{ jobId: entries[0].id, inTransaction: false }])
    expect((await rows()).map((r) => r.id)).toEqual([entries[0].id])
  }))

  it('🔴 rolled back: no row and no job', () => scoped(async () => {
    await expect(inDatabaseTransaction(prisma as never, async () => {
      await enqueueOutboundRowsInstant(prisma as never, [row('rolled back')], { source: 'TEST' })
      throw new Error('roll it back')
    })).rejects.toThrow('roll it back')
    expect(state.jobs).toEqual([])
    expect(await rows()).toEqual([])
  }))

  it('🔴 a savepoint rolled back: its row and job are gone; the row beside it keeps its job, fired once after the commit', () => scoped(async () => {
    const kept = await inDatabaseTransaction(prisma as never, async () => {
      const refused = await inSavepoint(async () => {
        await enqueueOutboundRowsInstant(prisma as never, [row('refused unit')], { source: 'TEST' })
        throw new Error('this unit is refused')
      })
      expect(refused.ok).toBe(false)
      return enqueueOutboundRowsInstant(prisma as never, [row('kept unit')], { source: 'TEST' })
    })
    expect(state.jobs).toEqual([{ jobId: kept[0].id, inTransaction: false }])
    const left = await rows()
    expect(left.map((r) => r.id)).toEqual([kept[0].id])
    expect((left[0].payload as { note?: string }).note).toBe('kept unit')
  }))
})
