/**
 * SAFE-3 (Bulk Operations) — count what a bulk change reaches before it runs; cap what one change may send.
 *
 * 🔴 WHAT THIS GUARDS.
 *   1. A bulk master price (or shared title) went to every following live listing with no count and no cap: 500
 *      families could queue ~15,000 pushes and hold every stock push back for an hour. `countProductBulkSaveReach` (the
 *      reach count, `POST /api/products/bulk-save/reach`) runs the SAME operation through the same writer, doors and
 *      cascades, reads the tally the save would take, and rolls the whole transaction back on purpose.
 *   2. A reach count must leave NOTHING behind (lead, 2026-12-08): no row in any table (counted and checksummed, table by
 *      table), no BullMQ job (the channel price door's job is an after-commit effect), no event, no gateway call, no
 *      in-process readiness run. The control save of the same operation takes the same count and does fire its job, so
 *      the "nothing" above is seen by spies that work.
 *   3. A save that queues more than 2,000 rows for live listings is refused whole (422 `LIVE_PUSH_CAP`, nothingSaved).
 *
 * Real writer, real cascades, real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 120_000 })
const state = vi.hoisted(() => ({ db: null as any }))
const h = vi.hoisted(() => ({ addJob: vi.fn(async () => ({ enqueued: true })), queueAdd: vi.fn(), gateway: vi.fn(), publish: vi.fn(), readiness: vi.fn() }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
// Every queue is a spy: a job added anywhere (the outbound lane, the read cache, search, readiness) is seen.
vi.mock('../../lib/queue.js', () => {
  const queue = (name: string) => ({ name, add: (...a: unknown[]) => h.queueAdd(name, ...a) })
  return { outboundSyncQueue: queue('outbound-sync'), readCacheQueue: queue('read-cache'), searchIndexQueue: queue('search-index'), readinessQueue: queue('readiness'), redis: null,
    addJobSafely: (...a: unknown[]) => h.addJob(...(a as [])) }
})
// Every channel call goes through the gateway (hard rule 4): a call there is seen, and never leaves.
vi.mock('../gateway/gateway.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../gateway/gateway.js')>()
  return { ...real,
    gatewayCall: (...a: unknown[]) => { h.gateway('gatewayCall', ...a); throw new Error('No channel call in this test') },
    gatewayFetch: (...a: unknown[]) => { h.gateway('gatewayFetch', ...a); throw new Error('No channel call in this test') } }
})
vi.mock('../listing-events.service.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../listing-events.service.js')>()), publishListingEvent: (...a: unknown[]) => h.publish(...a) }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock((...a: unknown[]) => h.readiness(...a)))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { inDatabaseTransaction } from '../../lib/database-context.js'
import { familiesRebuildingAfterResponse } from '../pim/readiness-after-response.js'
import { applyProductBulkSave, BULK_SAVE_MAX_LIVE_PUSHES, BulkSaveError, countProductBulkSaveReach, type BulkSaveInput } from './bulk-save.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
// As the route passes it (readiness after the answer included).
const context = { formulaCascade: false, userId: 'user-reach', readinessAfterResponse: true, logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } } as never
const ebayDE = { channel: 'EBAY' as const, marketplace: 'DE', aliasKey: '' }
const accounts: Record<string, string> = {}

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

/** The operation: a master price (queued · held · two refusals) and a listing's own price (its door fires a job after commit). */
const operation = async (): Promise<BulkSaveInput> => {
  // A listing price is guarded on the listing's version, as the sheet sends it.
  const { version } = await scoped(() => prisma.channelListing.findUniqueOrThrow({ where: { id: 'reach-q-ebay' }, select: { version: true } }))
  return { operationId: 'op-reach', units: [
    { key: 'MASTER::reach-p', changes: [{ id: 'reach-p', field: 'basePrice', value: 10.5, target: 'master' } as never] },
    { key: 'EBAY::reach-q', changes: [{ id: 'reach-q', field: 'ebay_price', value: 12, target: 'channel', intent: 'set' } as never], marketplaceContexts: [ebayDE], expectedVersion: version },
  ] }
}

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'Germany', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'FAKE-IT-ID' } as never })
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'UK', name: 'United Kingdom', currency: 'GBP', region: 'UK', language: 'en', languages: ['en'], marketplaceId: 'FAKE-UK-ID' } as never })
  accounts.ebay = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'safe3-reach', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })).id
  accounts.amazon = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'safe3-reach', isActive: true, isPrimary: true, externalAccountId: 'FAKE-SELLER' } as never })).id

  const live = { listingStatus: 'ACTIVE', isPublished: true, price: 10, masterPrice: 10, followMasterPrice: true, pricingRule: 'FIXED' }
  const ebay = (market: 'DE' | 'IT') => ({ channel: 'EBAY', marketplace: market, channelMarket: `EBAY_${market}`, region: 'EU', channelConnectionId: accounts.ebay })
  // reach-p at master 10: eBay DE + eBay IT follow it (queued, two markets, one region), a paused alias (held),
  // Amazon UK in GBP (refused: currency), Amazon IT with a minimum price of 11 (refused: Amazon bounds).
  await prisma.product.create({ data: { id: 'reach-p', sku: 'REACH-P', name: 'Reach', basePrice: 10 } })
  // reach-q: one live eBay DE listing, priced on its own by the unit's `ebay_price`.
  await prisma.product.create({ data: { id: 'reach-q', sku: 'REACH-Q', name: 'Reach Q', basePrice: 10 } })
  await prisma.channelListing.createMany({ data: [
    { ...live, ...ebay('DE'), productId: 'reach-p', id: 'reach-ebay-de', externalListingId: 'ITEM-DE' },
    { ...live, ...ebay('IT'), productId: 'reach-p', id: 'reach-ebay-it', externalListingId: 'ITEM-IT' },
    { ...live, ...ebay('DE'), productId: 'reach-p', id: 'reach-paused', aliasKey: 'second', externalListingId: 'ITEM-2', syncPaused: true },
    { ...live, productId: 'reach-p', id: 'reach-uk', channel: 'AMAZON', marketplace: 'UK', channelMarket: 'AMAZON_UK', region: 'UK', channelConnectionId: accounts.amazon, externalListingId: 'B0REACHUK' },
    { ...live, productId: 'reach-p', id: 'reach-it', channel: 'AMAZON', marketplace: 'IT', channelMarket: 'AMAZON_IT', region: 'EU', channelConnectionId: accounts.amazon, externalListingId: 'B0REACHIT',
      platformAttributes: { amazonOffer: { minimum_seller_allowed_price: 11 } } },
    { ...live, ...ebay('DE'), productId: 'reach-q', id: 'reach-q-ebay', externalListingId: 'ITEM-Q' },
  ] as never })

  // cap-p: one more following live listing than one change may send.
  await prisma.product.create({ data: { id: 'cap-p', sku: 'CAP-P', name: 'Cap', basePrice: 10 } })
  await prisma.channelListing.createMany({ data: Array.from({ length: BULK_SAVE_MAX_LIVE_PUSHES + 1 }, (_, i) =>
    ({ ...live, ...ebay('DE'), productId: 'cap-p', id: `cap-${i}`, aliasKey: `cap-${i}`, externalListingId: `ITEM-CAP-${i}` })) as never })
}), 180_000)
afterAll(async () => { await state.db?.close() }, 30_000)
beforeEach(() => { for (const spy of Object.values(h)) spy.mockClear() })

describe('SAFE-3 — the reach count', () => {
  it('counts what the save would send, and leaves nothing behind: no row, no job, no event, no gateway call, no readiness run', async () => {
    const op = await operation()
    const before = await everyTable()
    const reach = await scoped(() => countProductBulkSaveReach(op, context))

    expect(reach.failed, JSON.stringify(reach.units)).toBe(0)
    expect(reach).toMatchObject({ rehearsal: true, livePushCap: 2000, overCap: false, operationId: 'op-reach' })
    // queued: eBay DE + eBay IT (the master price) and reach-q's eBay DE (its own price); 3 live listings on 2 markets.
    expect(reach.sends).toEqual({ queued: 3, held: 1, refused: 2, refusedBy: { currency: 1, productBounds: 0, amazonBounds: 1 }, listings: 3, markets: 2 })

    // Nothing behind, in any table.
    expect(await everyTable()).toEqual(before)
    // No job, no event, no channel call, no in-process readiness run.
    expect(h.addJob).not.toHaveBeenCalled()
    expect(h.queueAdd).not.toHaveBeenCalled()
    expect(h.publish).not.toHaveBeenCalled()
    expect(h.gateway).not.toHaveBeenCalled()
    expect(familiesRebuildingAfterResponse()).toEqual([])
  })

  it('the save of the same operation takes the same count, keeps its rows, and fires its job after commit', async () => {
    const op = await operation()
    const reach = await scoped(() => countProductBulkSaveReach(op, context))
    const before = await everyTable()
    const saved = await scoped(() => applyProductBulkSave(op, context))

    expect(saved.failed, JSON.stringify(saved.units)).toBe(0)
    expect(saved.sends).toEqual(reach.sends)
    expect(await everyTable()).not.toEqual(before)
    const rows = await scoped(() => prisma.outboundSyncQueue.findMany({ where: { syncStatus: 'PENDING' }, select: { channelListingId: true }, orderBy: { channelListingId: 'asc' } }))
    expect(rows.map(r => r.channelListingId)).toEqual(['reach-ebay-de', 'reach-ebay-it', 'reach-q-ebay'])
    // The listing price door's job, after the commit, behind the stock pushes (priority 10): the spies see what a reach did not do.
    expect(h.addJob).toHaveBeenCalled()
    expect(h.addJob.mock.calls.map(call => (call as unknown[])[3])).toContainEqual(expect.objectContaining({ priority: 10 }))
    expect(h.gateway).not.toHaveBeenCalled()
  })
})

describe('SAFE-3 — a reach count keeps its own transaction', () => {
  it('refuses to run inside a caller\'s transaction (its rollback could not undo writes made there)', async () => {
    const before = await everyTable()
    const refusal = await scoped(() => inDatabaseTransaction(prisma, () => countProductBulkSaveReach({ units: [
      { key: 'MASTER::reach-p', changes: [{ id: 'reach-p', field: 'basePrice', value: 9.5, target: 'master' } as never] },
    ] }, context))).then(() => null, (error: unknown) => error)
    expect(String(refusal)).toMatch(/runs in its own transaction/)
    expect(await everyTable()).toEqual(before)
  })
})

describe('SAFE-3 — the live push cap', () => {
  it(`a change that would send more than ${BULK_SAVE_MAX_LIVE_PUSHES} updates to live listings: the count says so, the save is refused whole`, async () => {
    const op: BulkSaveInput = { units: [{ key: 'MASTER::cap-p', changes: [{ id: 'cap-p', field: 'basePrice', value: 11, target: 'master' } as never] }] }

    const reach = await scoped(() => countProductBulkSaveReach(op, context))
    expect(reach.overCap).toBe(true)
    expect(reach.sends).toMatchObject({ queued: BULK_SAVE_MAX_LIVE_PUSHES + 1, listings: BULK_SAVE_MAX_LIVE_PUSHES + 1, markets: 1 })

    const before = await everyTable()
    const refusal = await scoped(() => applyProductBulkSave(op, context)).then(() => null, (error: unknown) => error)
    expect(refusal).toBeInstanceOf(BulkSaveError)
    expect((refusal as BulkSaveError).statusCode).toBe(422)
    expect((refusal as BulkSaveError).details).toEqual({
      code: 'LIVE_PUSH_CAP',
      error: 'This change sends more than 2,000 updates to live listings. One change may send at most 2,000. Nothing was saved. Split it into smaller changes.',
      livePushCap: 2000,
      nothingSaved: true,
    })
    expect(await everyTable()).toEqual(before)
    expect(h.addJob).not.toHaveBeenCalled()
  })

  it('at the cap exactly, the save goes through', async () => {
    await scoped(() => prisma.channelListing.update({ where: { id: 'cap-0' }, data: { followMasterPrice: false } }))
    const saved = await scoped(() => applyProductBulkSave({ units: [{ key: 'MASTER::cap-p', changes: [{ id: 'cap-p', field: 'basePrice', value: 11, target: 'master' } as never] }] }, context))
    expect(saved.failed, JSON.stringify(saved.units)).toBe(0)
    expect(saved.sends.queued).toBe(BULK_SAVE_MAX_LIVE_PUSHES)
  })
})
