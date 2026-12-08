/**
 * SAFE-1 (Bulk Operations, 2026-12-08) — the product bulk writer (`PATCH /api/products/bulk`, the sheets' saves)
 * refuses a fulfilment cell; the rest of the request still saves.
 *
 * 🔴 WHAT THIS GUARDS. `fulfillmentChannel` was an editable master field: a paste down a column wrote FBA / FBM on many
 * products, skipping the Matrix's confirmed Set fulfilment… action. It is refused per cell in the row writer (not in
 * `master-field-gate.ts`, whose allow-list also feeds the mapping reads).
 *
 * Runs the real writer on PostgreSQL (PGlite) and reads the rows it STORED.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(), refreshInTransaction: vi.fn() } }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn()))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { BULK_FULFILMENT_REFUSAL } from '../../lib/amazon-fulfillment.js'
import { applyProductBulkEdits, ProductBulkError } from './bulk-edit.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const logger = { warn: vi.fn(), error: vi.fn() }
let productId = ''

beforeAll(() => scoped(async () => {
  productId = (await prisma.product.create({ data: { sku: 'FULFIL-REFUSE-1', name: 'Fulfilment jacket', basePrice: 10, fulfillmentMethod: 'FBA', fulfillmentChannel: 'FBA', brand: 'Old' } as never })).id
}), 60_000)
afterAll(async () => { await state.db?.close() })

const stored = () => scoped(() => prisma.product.findUniqueOrThrow({ where: { id: productId }, select: { fulfillmentMethod: true, fulfillmentChannel: true, brand: true } }))

it('🔴 a fulfilment cell is refused with 400 and the Matrix sentence, and nothing is stored', async () => {
  for (const field of ['fulfillmentChannel', 'fulfillmentMethod']) {
    // Every change of the request refused → the writer answers 400 with the per-cell sentences.
    const refused = await scoped(() => applyProductBulkEdits({ changes: [{ id: productId, field, value: 'FBM' }] }, { formulaCascade: false, logger })).then(() => null, (err: unknown) => err)
    expect(refused).toBeInstanceOf(ProductBulkError)
    expect((refused as ProductBulkError).statusCode).toBe(400)
    expect((refused as ProductBulkError).details.errors).toEqual([expect.objectContaining({ id: productId, field, error: BULK_FULFILMENT_REFUSAL })])
  }
  expect(await stored()).toEqual({ fulfillmentMethod: 'FBA', fulfillmentChannel: 'FBA', brand: 'Old' })
}, 60_000)

it('the other cells of the same request still save', async () => {
  const saved = await scoped(() => applyProductBulkEdits({ changes: [
    { id: productId, field: 'fulfillmentChannel', value: 'FBM' },
    { id: productId, field: 'brand', value: 'New' },
  ] }, { formulaCascade: false, logger })) as { updated?: number; errors?: Array<{ field: string; error: string }> }
  expect(saved.errors).toEqual([expect.objectContaining({ field: 'fulfillmentChannel', error: BULK_FULFILMENT_REFUSAL })])
  expect(await stored()).toEqual({ fulfillmentMethod: 'FBA', fulfillmentChannel: 'FBA', brand: 'New' })
}, 60_000)
