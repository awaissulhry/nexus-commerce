/**
 * SAFE-3 (Bulk Operations) — one cron tick sends the stock rows first.
 *
 * 🔴 WHAT THIS GUARDS. A bulk save's master price and shared text rows leave only through the 1-minute cron (inside a
 * caller's transaction the cascades add no BullMQ job). The tick took the OLDEST 200 ready rows, so a 2,000-row price
 * change filled the next ten ticks and a sale's stock row made after it waited behind it. Now the tick takes the ready
 * QUANTITY_UPDATE rows first — except one with an OLDER ready row of the SAME listing (a create, a publish, a price
 * queued before it), which keeps its place: a quantity push to a listing that is not there yet fails.
 *
 * Real PostgreSQL in-process (PGlite); the dispatch itself is a stand-in that records the order. Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, addJobSafely: vi.fn(), readCacheQueue: null, searchIndexQueue: null, readinessQueue: null, redis: null }))
vi.mock('./product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import service, { pendingRowsForTick } from './outbound-sync.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const at = (seconds: number) => new Date(Date.UTC(2026, 11, 8, 12, 0, seconds))

beforeAll(() => scoped(async () => {
  await prisma.product.create({ data: { id: 'tick-p', sku: 'TICK-P', name: 'Tick', basePrice: 10 } })
  const listing = { productId: 'tick-p', channel: 'EBAY', marketplace: 'DE', channelMarket: 'EBAY_DE', region: 'EU', listingStatus: 'ACTIVE', isPublished: true }
  await prisma.channelListing.createMany({ data: [
    { ...listing, id: 'tick-a', aliasKey: 'a', externalListingId: 'ITEM-A' },
    { ...listing, id: 'tick-b', aliasKey: 'b', externalListingId: 'ITEM-B' },
    { ...listing, id: 'tick-c', aliasKey: 'c', externalListingId: null },
  ] as never })
  const row = (id: string, channelListingId: string, syncType: string, createdAt: Date, extra: Record<string, unknown> = {}) =>
    ({ id, productId: 'tick-p', channelListingId, targetChannel: 'EBAY', targetRegion: 'DE', syncType, syncStatus: 'PENDING', createdAt, payload: {}, ...extra })
  await prisma.outboundSyncQueue.createMany({ data: [
    // A bulk price change queued first: two price rows, the oldest rows of the tick.
    row('price-a', 'tick-a', 'PRICE_UPDATE', at(1)),
    row('text-a', 'tick-a', 'CONTENT_UPDATE', at(2)),
    // A sale's stock row for listing B, made after the bulk change: it goes first.
    row('qty-b', 'tick-b', 'QUANTITY_UPDATE', at(5)),
    // Listing C is still being created: its stock row is newer than its create, so it waits for the create.
    row('create-c', 'tick-c', 'LISTING_SYNC', at(3)),
    row('qty-c', 'tick-c', 'QUANTITY_UPDATE', at(4)),
    // Listing A's own stock row is newer than A's price row: it keeps its place behind it.
    row('qty-a', 'tick-a', 'QUANTITY_UPDATE', at(6)),
    // Not ready: its hold has not passed. Not sent in this tick at all.
    row('qty-held', 'tick-b', 'QUANTITY_UPDATE', at(0), { holdUntil: new Date(Date.UTC(2099, 0, 1)) }),
  ] as never })
}), 120_000)
afterAll(async () => { await state.db?.close() }, 30_000)

describe('SAFE-3 — a cron tick sends stock first', () => {
  it('takes the ready quantity rows first, but never ahead of an older row of the same listing', async () => {
    const rows = await scoped(() => pendingRowsForTick(new Date(Date.UTC(2026, 11, 8, 13)), 200))
    expect(rows.map(r => r.id)).toEqual(['qty-b', 'price-a', 'text-a', 'create-c', 'qty-c', 'qty-a'])
    // The dispatch still reads the product and the listing with each row.
    expect(rows[0].product?.id).toBe('tick-p')
    expect(rows[0].channelListing?.id).toBe('tick-b')
  })

  it('a small batch is filled with stock rows first', async () => {
    const rows = await scoped(() => pendingRowsForTick(new Date(Date.UTC(2026, 11, 8, 13)), 2))
    expect(rows.map(r => r.id)).toEqual(['qty-b', 'price-a'])
  })

  it('the tick dispatches in that order', async () => {
    const sent: string[] = []
    // `dispatchSync` is private: the stand-in replaces the channel call and records the order.
    const dispatcher = service as unknown as { dispatchSync: (item: { id: string }) => Promise<unknown> }
    const dispatch = vi.spyOn(dispatcher, 'dispatchSync').mockImplementation(async (item) => { sent.push(item.id); return { success: true } })
    try {
      await scoped(() => service.processPendingSyncs())
    } finally {
      dispatch.mockRestore()
    }
    expect(sent).toEqual(['qty-b', 'price-a', 'text-a', 'create-c', 'qty-c', 'qty-a'])
  })
})
