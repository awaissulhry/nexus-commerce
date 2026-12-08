/**
 * SAFE-4 (Bulk Operations) — what counts toward the 25-product part limit (the lock's hold, measured in
 * `bulk-save-lock-order-postgres.vitest.test.ts`).
 *
 * 🔴 WHAT THIS GUARDS. One request may hold at most 25 products whose changes reach their listings — a master price, a
 * shared or translated text; a parent's `cascade` counts its children — unless they are all ONE family. A listing's own
 * value (a channel price, a pinned text) reaches no other listing and does not count. The refusal comes before any write.
 *
 * Real writer, real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../outbound-enqueue.js')>()), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(async () => []), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn()))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { applyProductBulkSave, BulkSaveError, type BulkSaveUnit } from './bulk-save.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const context = { formulaCascade: false, logger: { warn: vi.fn(), error: vi.fn() } } as never
const loose = Array.from({ length: 26 }, (_, i) => `solo-${String(i).padStart(2, '0')}`)
const twin = (root: string) => Array.from({ length: 13 }, (_, i) => `${root}-${String(i).padStart(2, '0')}`)
const unit = (id: string, change: Record<string, unknown>, extra: Record<string, unknown> = {}): BulkSaveUnit => ({ key: `U::${id}::${String(change.field)}`, changes: [{ id, ...change } as never], ...extra })
const price = (id: string, value = 11) => unit(id, { field: 'basePrice', value, target: 'master' })
const refusalOf = (units: BulkSaveUnit[]) => scoped(() => applyProductBulkSave({ units }, context)).then(() => null, (error: unknown) => error)

beforeAll(() => scoped(async () => {
  await prisma.product.createMany({ data: loose.map(id => ({ id, sku: id.toUpperCase(), name: id, basePrice: 10 })) })
  for (const root of ['tw-a', 'tw-b', 'parent']) await prisma.product.create({ data: { id: root, sku: root.toUpperCase(), name: root, basePrice: 10, isParent: true } })
  await prisma.product.createMany({ data: [...twin('tw-a').map(id => ({ id, parentId: 'tw-a' })), ...twin('tw-b').map(id => ({ id, parentId: 'tw-b' })),
    ...Array.from({ length: 30 }, (_, i) => ({ id: `parent-${String(i).padStart(2, '0')}`, parentId: 'parent' }))].map(row => ({ ...row, sku: row.id.toUpperCase(), name: row.id, basePrice: 10 })) })
}), 120_000)
afterAll(async () => { await state.db?.close() }, 30_000)

describe('SAFE-4 — the 25-product part limit', () => {
  it('26 master prices on 26 products of their own (26 families) are refused before any write; 25 are saved', async () => {
    const refusal = await refusalOf(loose.map(id => price(id)))
    expect(refusal).toBeInstanceOf(BulkSaveError)
    expect((refusal as BulkSaveError).details).toMatchObject({ code: 'CASCADE_PART_TOO_BIG', limit: 25, products: 26, families: 26, nothingSaved: true })
    expect(await scoped(() => prisma.product.count({ where: { id: { in: loose }, basePrice: 11 } }))).toBe(0)

    const saved = await scoped(() => applyProductBulkSave({ units: loose.slice(0, 25).map(id => price(id)) }, context))
    expect(saved.failed, JSON.stringify(saved.units.find(u => u.status !== 200))).toBe(0)
    expect(await scoped(() => prisma.product.count({ where: { id: { in: loose }, basePrice: 11 } }))).toBe(25)
  })

  it('shared and translated text count; a listing\'s own pinned text and a channel price do not', async () => {
    const products = [...twin('tw-a'), ...twin('tw-b')]
    const text = (tier: Record<string, unknown>) => products.map(id => unit(id, { field: 'name', value: `New ${id}`, contentAddress: tier }))
    for (const tier of [{ tier: 'source' }, { tier: 'language', language: 'de' }]) {
      expect((await refusalOf(text(tier)) as BulkSaveError).details).toMatchObject({ code: 'CASCADE_PART_TOO_BIG', products: 26, families: 2 })
    }
    // A pin and a channel price reach no other listing: the limit does not refuse them (the writer judges each unit).
    const pin = text({ tier: 'pin', language: 'de', coordinate: { channel: 'EBAY', market: 'DE' } })
    const channel = products.map(id => unit(id, { field: 'ebay_price', value: 12, target: 'channel', intent: 'set' }, { marketplaceContexts: [{ channel: 'EBAY', marketplace: 'DE', aliasKey: '' }] }))
    for (const units of [pin, channel]) {
      const outcome = await scoped(() => applyProductBulkSave({ units }, context)).then(result => result, (error: unknown) => error)
      expect(outcome).not.toBeInstanceOf(BulkSaveError)
    }
  })

  it('a parent\'s cascading price counts its children; a whole family of any size is one part', async () => {
    // The parent's own price, its 30 children and one product of its own: 32 products in 2 families.
    const cascade = [unit('parent', { field: 'basePrice', value: 12, target: 'master', cascade: true }), price('solo-25', 12)]
    expect((await refusalOf(cascade) as BulkSaveError).details).toMatchObject({ code: 'CASCADE_PART_TOO_BIG', products: 32, families: 2 })
    // The same family alone, all 30 children priced one by one: one family, accepted.
    const family = Array.from({ length: 30 }, (_, i) => price(`parent-${String(i).padStart(2, '0')}`, 13))
    const saved = await scoped(() => applyProductBulkSave({ units: family }, context))
    expect(saved.failed, JSON.stringify(saved.units.find(u => u.status !== 200))).toBe(0)
  })
})
