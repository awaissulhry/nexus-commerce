/**
 * The pages of the products list (24 December 2026).
 *
 * 🔴 WHAT THIS GUARDS. Two equal prices had no order of their own, so a product could stand on two pages and another on none. And
 * the photos, listings and sizes were counted in the same query that filters: with a price filter and 5,000 products PostgreSQL
 * counted the whole tables once for each product found, and one page took 35 seconds. Now the page is found by its ids first.
 *
 * Real PostgreSQL in-process (PGlite). Every id is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, reads: [] as any[] }))
vi.mock('@nexus/database', async (importOriginal) => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  // Every read of products, as it was asked.
  const heard = (model: any) => new Proxy(model, { get: (m, key) => (key === 'findMany' ? (args: unknown) => { state.reads.push(args); return m.findMany(args) } : m[key]) })
  const client = new Proxy(state.db.client, { get: (c, key) => (key === 'product' ? heard(c.product) : c[key]) })
  return { ...await importOriginal<any>(), default: client, prisma: client }
})

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { listProducts } from './list-products.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
beforeAll(() => scoped(async () => {
  // Written in an order that is not the order of the ids.
  for (const n of [5, 2, 7, 1, 6, 3, 4]) {
    await prisma.product.create({ data: { id: `page-${n}`, sku: `PAGE-${n}`, name: `Glove ${n}`, basePrice: 25, totalStock: n } as never })
    await prisma.productImage.create({ data: { productId: `page-${n}`, url: `https://photos.example.test/${n}.jpg`, type: 'MAIN' } as never })
  }
  await prisma.product.create({ data: { id: 'page-far', sku: 'PAGE-FAR', name: 'Suit', basePrice: 400 } as never })
}), 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)

const page = async (n: number, over: Record<string, string> = {}) => {
  const answer = await listProducts({ page: String(n), limit: '3', sorts: 'price:asc', priceMin: '20', priceMax: '60', includeSales: 'true', ...over } as never)
  if (answer.status !== 200) throw new Error('no list')
  return answer.body
}

describe('pages of products with the same price', () => {
  it('🔴 every product stands on one page, once; the count and the photos of each row are its own', () => scoped(async () => {
    const pages = [await page(1), await page(2), await page(3)]
    expect(pages.map((p) => p.products.map((row: { id: string }) => row.id))).toEqual([['page-1', 'page-2', 'page-3'], ['page-4', 'page-5', 'page-6'], ['page-7']])
    expect(pages.map((p) => p.total)).toEqual([7, 7, 7])
    expect(pages[0].products.map((row: any) => row.photoCount)).toEqual([1, 1, 1])
  }))
  it('🔴 what a row shows is read for the rows of the page, never for every product that the filter admits', () => scoped(async () => {
    state.reads.length = 0
    await page(1)
    const counted = state.reads.filter((args) => args?.select?._count)
    expect(counted).toHaveLength(1)
    expect(counted[0].where).toEqual({ id: { in: ['page-1', 'page-2', 'page-3'] } })
  }))
})
