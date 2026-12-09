/**
 * Bulk operations BULK-1 — the Edit… window's server re-check (P3 P2-3). The window works each new value out on the page
 * (a base price raised 5 % and rounded, a status, a brand) and saves it as ONE bulk-save, every cell carrying the field
 * stamp of the cell the page read. A row whose field another writer moved since then (a repricer, a schedule, another
 * person) is refused and keeps the other writer's value; every other row saves. This proves bulk-save's field stamps do the
 * re-check for the fields the window writes (Brand is proven in `sheet-stamp-door.vitest.test.ts`), so no second preview
 * / apply engine is needed.
 *
 * Runs the real door, the real row writer and the real sheet read on PostgreSQL (PGlite), as `sheet-stamp-door.vitest`.
 */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as Awaited<ReturnType<typeof import('../../test-support/formula-database.js').formulaDatabase>> | null }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client }
})
vi.mock('../outbound-enqueue.js', () => ({ fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn() }))
vi.mock('../product-event.service.js', () => ({ productEventService: { emit: vi.fn(), emitMany: vi.fn(), emitManyTx: vi.fn() } }))
vi.mock('../product-read-cache.service.js', () => ({ productReadCacheService: { refresh: vi.fn(), refreshMany: vi.fn(async () => []), refreshInTransaction: vi.fn() }, FACE_IMAGE_ORDER_BY: [], FACE_IMAGE_SELECT: {}, pickFaceImage: () => null }))
vi.mock('../pim/readiness-index.service.js', async () => (await import('../../test-support/readiness-module-mock.js')).readinessModuleMock(vi.fn(), { reconcileFamilyReadiness: vi.fn() }))
vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('provider calls are forbidden in this fixture') }))

import { sheetCellStamp } from '@nexus/shared/sheet-stamp'
import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { getStudioSheet, readStudioFamilies } from '../pim/studio-sheet.service.js'
import { applyProductBulkEdits, type ProductBulkInput } from './bulk-edit.service.js'
import { applyProductBulkSave } from './bulk-save.service.js'
import { applySheetBulkEdits } from './sheet-stamp-door.js'

vi.setConfig({ testTimeout: 60_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const context = { formulaCascade: false, contentPerRow: true, logger: { warn: vi.fn(), error: vi.fn() } }
const SHARED_IT = [{ marketplace: 'IT', locale: 'it' }]
let account = ''
let serial = 0

beforeAll(() => scoped(async () => {
  await prisma.marketplace.create({ data: { channel: 'AMAZON', code: 'IT', name: 'Italy', currency: 'EUR', region: 'EU', language: 'it', languages: ['it'], marketplaceId: 'MKT-STAMP-IT' } as never })
  account = (await prisma.channelConnection.create({ data: { channelType: 'AMAZON', accountLabel: 'stamp-door', isActive: true, externalAccountId: 'SELLER-STAMP' } as never })).id
  await prisma.categorySchema.create({ data: { channel: 'AMAZON', marketplace: 'IT', productType: 'COAT', schemaVersion: 'v1', expiresAt: new Date(Date.now() + 86_400_000),
    schemaDefinition: { properties: { item_name: { type: 'array', maxItems: 1, selectors: ['marketplace_id', 'language_tag'], items: { type: 'object',
      properties: { value: { type: 'string', maxLength: 200 }, language_tag: { type: 'string' }, marketplace_id: { const: 'MKT-STAMP-IT' } } } } } } } })
}), 120_000)
afterAll(async () => { await state.db?.close() }, 30_000)

/** A product (and a variation that inherits its brand), at version 1. */
const family = () => scoped(async () => {
  const n = ++serial
  const parent = await prisma.product.create({ data: { sku: `STAMP-${n}`, name: 'Giacca', description: 'Descrizione', brand: 'Brand P', basePrice: 10, isParent: true, productType: 'COAT' } as never })
  const child = await prisma.product.create({ data: { sku: `STAMP-${n}-S`, name: 'Giacca S', basePrice: 10, parentId: parent.id, productType: 'COAT' } as never })
  return { parent: parent.id, child: child.id }
})
/** The Shared sheet as the page reads it. */
const sharedSheet = (productId: string, locale = 'it') => scoped(() => getStudioSheet({ productId, scope: 'master', market: 'IT', locale }))
const cellOf = (sheet: Awaited<ReturnType<typeof sharedSheet>>, productId: string, key: string) => sheet.rows.find(row => row.id === productId)!.values[key]
/** A change the way the page sends it: its write field, and the stamp of the cell the person edited. */
const stamped = (sheet: Awaited<ReturnType<typeof sharedSheet>>, productId: string, key: string, value: unknown, extra: Record<string, unknown> = {}) => {
  const cell = cellOf(sheet, productId, key)
  return { id: productId, field: cell.writeField, value, column: key, expected: sheetCellStamp(cell), ...(cell.contentAddress ? { contentAddress: cell.contentAddress } : {}),
    ...(cell.contentVersion !== undefined ? { contentVersion: cell.contentVersion } : {}), ...extra }
}
const save = (input: ProductBulkInput) => scoped(async () => {
  try { return { status: 200, body: await applySheetBulkEdits(input, context) as any } }
  catch (error: any) { return { status: error?.statusCode ?? 500, body: error?.details ?? { error: String(error) } } }
})
/** Someone else's own write through the same writer (another tab, another person), at the version they read. */
const otherPerson = (input: ProductBulkInput) => scoped(() => applyProductBulkEdits(input, context))
const product = (id: string) => scoped(() => prisma.product.findUniqueOrThrow({ where: { id }, select: { version: true, brand: true, basePrice: true, status: true } }))


/** Two standalone products, at version 1, both with a base price and a status. */
const standalone = () => scoped(async () => {
  const n = ++serial
  const made = await Promise.all([1, 2].map((k) => prisma.product.create({ data: { sku: `BULK1-${n}-${k}`, name: 'Guanti', basePrice: 39.9, status: 'ACTIVE', brand: 'Brand P', productType: 'COAT' } as never })))
  return made.map((p) => p.id) as [string, string]
})

it('a base price another writer moved after the read is refused; the other row of the same save takes the new price', async () => {
  const [a, b] = await standalone()
  const sheetA = await sharedSheet(a), sheetB = await sharedSheet(b)
  // A repricer moves b's base price after the page read it.
  await otherPerson({ changes: [{ id: b, field: 'basePrice', value: 44 }], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  const answer = await scoped(() => applyProductBulkSave({ units: [
    { key: 'a', changes: [stamped(sheetA, a, 'basePrice', 41.99)], marketplaceContexts: SHARED_IT, expectedVersion: 1 },
    { key: 'b', changes: [stamped(sheetB, b, 'basePrice', 41.99)], marketplaceContexts: SHARED_IT, expectedVersion: 1 },
  ] as never }, context))
  expect(answer.units.map(unit => [unit.key, unit.status])).toEqual([['a', 200], ['b', 409]])
  expect(answer.units[1].body).toMatchObject({ code: 'VERSION_CONFLICT', current: { basePrice: { value: 44 } } })
  expect(Number((await product(a)).basePrice)).toBe(41.99)
  expect(Number((await product(b)).basePrice)).toBe(44)
})

it('a base price whose row moved for ANOTHER field still takes the new price (the stamp holds)', async () => {
  const [a] = await standalone()
  const sheet = await sharedSheet(a)
  await otherPerson({ changes: [{ id: a, field: 'brand', value: 'Brand X' }], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  const answer = await save({ changes: [stamped(sheet, a, 'basePrice', 41.99)], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  expect(await product(a)).toMatchObject({ brand: 'Brand X' })
  expect(Number((await product(a)).basePrice)).toBe(41.99)
})

/** The bulk page's own read of one family, which keeps the catalog Status column (the studio's drops it). */
const bulkPageSheet = async (rootId: string) => {
  const read = await scoped(() => readStudioFamilies({ rootIds: [rootId], scope: 'master', market: 'IT', locale: 'it', catalogStatus: true }))
  return { rows: read.families.flatMap((f) => f.rows) } as unknown as Awaited<ReturnType<typeof sharedSheet>>
}

it('a status another writer moved after the read is refused, keeps their status and names it', async () => {
  const [a] = await standalone()
  const sheet = await bulkPageSheet(a)
  await otherPerson({ changes: [{ id: a, field: 'status', value: 'INACTIVE' }], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  const answer = await save({ changes: [stamped(sheet, a, 'status', 'DRAFT')], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  expect(answer.status).toBe(409)
  // BULK-1c: the door re-reads the catalog Status column, so it names the status as it is now.
  expect(answer.body).toMatchObject({ code: 'VERSION_CONFLICT', current: { status: { value: 'INACTIVE' } } })
  expect(await product(a)).toMatchObject({ status: 'INACTIVE' })
})

it('a status whose row moved for ANOTHER field still saves (the stamp holds)', async () => {
  const [a] = await standalone()
  const sheet = await bulkPageSheet(a)
  await otherPerson({ changes: [{ id: a, field: 'brand', value: 'Brand X' }], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  const answer = await save({ changes: [stamped(sheet, a, 'status', 'DRAFT')], marketplaceContexts: SHARED_IT, expectedVersion: 1 } as never)
  expect(answer.status, JSON.stringify(answer.body)).toBe(200)
  expect(await product(a)).toMatchObject({ status: 'DRAFT', brand: 'Brand X' })
})
