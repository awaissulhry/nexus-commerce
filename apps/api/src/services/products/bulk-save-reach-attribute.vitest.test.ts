/**
 * A reach count of an attribute change leaves nothing behind (Bulk Operations, 2026-12-08, lead ruling for HIST-3b).
 *
 * SAFE-3's proof (`bulk-save-reach.vitest.test.ts`) covers a master price and a listing's own price. This covers the
 * attribute path: a shared brand change on a product with live listings, through the same writer and doors. The reach
 * count rolls its transaction back on purpose, so: no row in any table changes, no BullMQ job, no channel call. The
 * save of the same change keeps the brand, so the spies and the table checksums are seen to work.
 *
 * Real writer, real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 120_000 })
const state = vi.hoisted(() => ({ db: null as any }))
const h = vi.hoisted(() => ({ addJob: vi.fn(async () => ({ enqueued: true })), queueAdd: vi.fn(), gateway: vi.fn() }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../../lib/queue.js', () => {
  const queue = (name: string) => ({ name, add: (...a: unknown[]) => h.queueAdd(name, ...a) })
  return { outboundSyncQueue: queue('outbound-sync'), readCacheQueue: queue('read-cache'), searchIndexQueue: queue('search-index'), readinessQueue: queue('readiness'), redis: null,
    addJobSafely: (...a: unknown[]) => h.addJob(...(a as [])) }
})
vi.mock('../gateway/gateway.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../gateway/gateway.js')>()
  return { ...real,
    gatewayCall: (...a: unknown[]) => { h.gateway('gatewayCall', ...a); throw new Error('No channel call in this test') },
    gatewayFetch: (...a: unknown[]) => { h.gateway('gatewayFetch', ...a); throw new Error('No channel call in this test') } }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { applyProductBulkSave, countProductBulkSaveReach, type BulkSaveInput } from './bulk-save.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const context = { formulaCascade: false, userId: 'user-reach-attr', logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } } as never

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

const operation: BulkSaveInput = { operationId: 'op-reach-attr', units: [
  { key: 'MASTER::attr-p', changes: [{ id: 'attr-p', field: 'brand', value: 'New brand', target: 'master' } as never] },
] }

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'DE', name: 'Germany', currency: 'EUR', region: 'EU', language: 'de', languages: ['de'] } })
  await prisma.marketplace.create({ data: { channel: 'EBAY', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'] } })
  const account = (await prisma.channelConnection.create({ data: { channelType: 'EBAY', accountLabel: 'reach-attr', isActive: true, isPrimary: true, externalAccountId: 'FAKE-EBAY' } as never })).id
  await prisma.product.create({ data: { id: 'attr-p', sku: 'ATTR-P', name: 'Attribute reach', basePrice: 10, brand: 'Old brand' } })
  const live = { listingStatus: 'ACTIVE', isPublished: true, price: 10, masterPrice: 10, followMasterPrice: true, pricingRule: 'FIXED', region: 'EU', channel: 'EBAY', channelConnectionId: account, productId: 'attr-p' }
  await prisma.channelListing.createMany({ data: [
    { ...live, id: 'attr-ebay-de', marketplace: 'DE', channelMarket: 'EBAY_DE', externalListingId: 'ITEM-ATTR-DE' },
    { ...live, id: 'attr-ebay-it', marketplace: 'IT', channelMarket: 'EBAY_IT', externalListingId: 'ITEM-ATTR-IT' },
  ] as never })
}), 180_000)
afterAll(async () => { await state.db?.close() }, 30_000)
beforeEach(() => { for (const spy of Object.values(h)) spy.mockClear() })

describe('a reach count of an attribute change', () => {
  it('🔴 leaves nothing behind: no row in any table, no BullMQ job, no channel call', async () => {
    const before = await everyTable()
    const reach = await scoped(() => countProductBulkSaveReach(operation, context))
    expect(reach.failed, JSON.stringify(reach.units)).toBe(0)
    expect(reach.rehearsal).toBe(true)
    expect(await everyTable()).toEqual(before)
    expect(h.addJob).not.toHaveBeenCalled()
    expect(h.queueAdd).not.toHaveBeenCalled()
    expect(h.gateway).not.toHaveBeenCalled()
  })

  it('the save of the same change keeps the brand and takes the same count (the checks above can see a change)', async () => {
    const reach = await scoped(() => countProductBulkSaveReach(operation, context))
    const before = await everyTable()
    const saved = await scoped(() => applyProductBulkSave(operation, context))
    expect(saved.failed, JSON.stringify(saved.units)).toBe(0)
    expect(saved.sends).toEqual(reach.sends)
    expect(await everyTable()).not.toEqual(before)
    expect((await scoped(() => prisma.product.findUniqueOrThrow({ where: { id: 'attr-p' } }))).brand).toBe('New brand')
    expect(h.gateway).not.toHaveBeenCalled()
  })
})
