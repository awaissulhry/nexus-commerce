/**
 * Bulk Operations PAGE-2b — three more filters on the many-family read (`getCatalogueSheet`, Shared product scope):
 * listed on a channel × market (or not, any account), a base price range (the root or any variation), and stock (the
 * products list's own roll-up and rule: in > 0, low 1–5, out ≤ 0). Read only.
 *
 * In-process PostgreSQL (PGlite); every id and SKU is invented. Run: cd apps/api && npx vitest run src/services/pim/studio-catalogue-sheet-filters.vitest.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.setConfig({ testTimeout: 60_000 })
const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../outbound-enqueue.js', async (importOriginal) => ({ ...await importOriginal<any>(), fireOutboundJobs: vi.fn(async () => undefined) }))
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null, addJobSafely: vi.fn(async () => null) }))
vi.stubGlobal('fetch', vi.fn(async (url: unknown) => { throw new Error(`network refused in a test: ${String(url)}`) }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { SSR, seedStudioFamilies } from '../../test-support/studio-sheet-families.js'
import { getCatalogueSheet, type CatalogueSheetQuery } from './studio-catalogue-sheet.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)

/*
 * A: root, M, L at 40 — on Amazon IT and eBay IT; stock M 7 (+3 at Amazon FBA), L 4 → 14 in the roll-up.
 * B: root, M at 40 — on eBay IT only; stock M 9 (low: the limit of a product is 10 when nobody typed another one).
 * C: no variations, 0, no stock (out). D: family row 0, its variation 25, no stock (out). E: no variations, 12, stock 3 (low).
 */
beforeAll(() => scoped(async () => {
  await seedStudioFamilies(prisma)
  await prisma.product.create({ data: { id: 'ssr-c', sku: 'SSR-C', name: 'Roots gloves C', basePrice: 0, productType: 'OUTERWEAR', brand: 'OtherBrand' } as never })
  await prisma.product.create({ data: { id: 'ssr-d', sku: 'SSR-D', name: 'Roots jacket D', basePrice: 0, isParent: true, productType: 'OUTERWEAR', variationAxes: ['Size'], brand: 'RootsBrand' } as never })
  await prisma.product.create({ data: { id: 'ssr-d-m', sku: 'SSR-D-M', name: 'Roots jacket D M', basePrice: 25, parentId: 'ssr-d', productType: 'OUTERWEAR', variationAxes: ['Size'], variantAttributes: { Size: 'M' } } as never })
  await prisma.product.create({ data: { id: 'ssr-e', sku: 'SSR-E', name: 'Roots cap E', basePrice: 12, productType: 'OUTERWEAR', brand: 'RootsBrand' } as never })
  await prisma.stockLevel.create({ data: { productId: 'ssr-e', locationId: 'ssr-wh', quantity: 3, available: 3 } as never })
}), 120_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const read = (q: Partial<CatalogueSheetQuery> = {}) => scoped(() => getCatalogueSheet({ market: 'IT', locale: 'it', canEditPrice: true, canSee: () => true, columns: ['name'], ...q }))
const ids = (sheet: { families: Array<{ id: string }> }) => sheet.families.map((f) => f.id)
const ALL = [SSR.a.root, SSR.b.root, 'ssr-c', 'ssr-d', 'ssr-e']

describe('PAGE-2b — Listed on (Shared product, any account)', () => {
  it('listed on one coordinate; on any of several; on none of them', async () => {
    expect(ids(await read({ listedOn: [{ channel: 'AMAZON', market: 'IT', listed: true }] }))).toEqual([SSR.a.root])
    expect(ids(await read({ listedOn: [{ channel: 'EBAY', market: 'IT', listed: true }] }))).toEqual([SSR.a.root, SSR.b.root])
    expect(ids(await read({ listedOn: [{ channel: 'AMAZON', market: 'IT', listed: true }, { channel: 'EBAY', market: 'IT', listed: true }] }))).toEqual([SSR.a.root, SSR.b.root])
    expect(ids(await read({ listedOn: [{ channel: 'AMAZON', market: 'IT', listed: false }] }))).toEqual([SSR.b.root, 'ssr-c', 'ssr-d', 'ssr-e'])
    expect(ids(await read({ listedOn: [{ channel: 'EBAY', market: 'IT', listed: true }, { channel: 'AMAZON', market: 'IT', listed: false }] }))).toEqual([SSR.b.root])
  })
  it('the totals follow the filter; a channel view refuses it (it takes listed=)', async () => {
    expect((await read({ listedOn: [{ channel: 'EBAY', market: 'IT', listed: true }] })).totals).toMatchObject({ families: 2 })
    await expect(read({ channel: 'EBAY', listedOn: [{ channel: 'EBAY', market: 'IT', listed: true }] })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_filter' })
  })
})

describe('PAGE-2b — base price range (the root or any variation, inclusive)', () => {
  it('from, up to, between', async () => {
    expect(ids(await read({ priceMin: 30 }))).toEqual([SSR.a.root, SSR.b.root])
    expect(ids(await read({ priceMax: 12 }))).toEqual(['ssr-c', 'ssr-d', 'ssr-e'])
    expect(ids(await read({ priceMin: 20, priceMax: 25 }))).toEqual(['ssr-d'])
    expect(ids(await read({ priceMin: 0 }))).toEqual(ALL)
  })
  it('a wrong range is refused', async () => {
    await expect(read({ priceMin: 50, priceMax: 10 })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_filter' })
    await expect(read({ priceMin: -1 })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_filter' })
  })
})

describe('PAGE-2b — stock: the products list\'s roll-up and rule', () => {
  it('in, low (up to the limit of the product, 10 here), out, and several together', async () => {
    expect(ids(await read({ stock: ['in'] }))).toEqual([SSR.a.root, SSR.b.root, 'ssr-e'])
    expect(ids(await read({ stock: ['low'] }))).toEqual([SSR.b.root, 'ssr-e'])
    expect(ids(await read({ stock: ['out'] }))).toEqual(['ssr-c', 'ssr-d'])
    expect(ids(await read({ stock: ['low', 'out'] }))).toEqual([SSR.b.root, 'ssr-c', 'ssr-d', 'ssr-e'])
  })
  it('with the other filters, in the totals, and never on a read-back', async () => {
    expect(ids(await read({ stock: ['in'], priceMin: 30 }))).toEqual([SSR.a.root, SSR.b.root])
    expect((await read({ stock: ['out'], limit: 1 })).totals).toMatchObject({ families: 2 })
    expect(ids(await read({ stock: ['out'], rootIds: [SSR.a.root] }))).toEqual([SSR.a.root])
    await expect(read({ stock: ['some' as never] })).rejects.toMatchObject({ statusCode: 400, code: 'invalid_filter' })
  })
  it('nothing is written', async () => {
    const before = await scoped(() => prisma.stockLevel.findMany({ orderBy: { id: 'asc' } }))
    await read({ stock: ['in', 'low', 'out'] })
    expect(await scoped(() => prisma.stockLevel.findMany({ orderBy: { id: 'asc' } }))).toEqual(before)
  })
})
