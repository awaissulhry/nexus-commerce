/**
 * "Import from eBay" never writes over a shared fact without a yes to exactly that fact.
 *
 * 🔴 WHAT THIS GUARDS. One press with no question put eBay's title over the shared name of every product with the same SKU,
 * also brand, barcode, weight and the size of the box, and an item without a title turned the SKU into the name. No undo.
 *
 * PGlite behind the real service; eBay's answer is a mock. Every SKU and name is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any, items: [] as unknown[] }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../lib/queue.js', () => ({ outboundSyncQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))
vi.mock('./connection-resolver.service.js', async (original) => ({ ...(await original<object>()), tryResolveConnection: vi.fn(async () => ({ id: 'ebay-account', displayName: 'eBay' })) }))
vi.mock('./ebay-auth.service.js', async (original) => ({ ...(await original<object>()), ebayAuthService: { getValidToken: vi.fn(async () => 'token') } }))
vi.mock('./gateway/ebay.js', async (original) => ({ ...(await original<object>()), ebaySend: vi.fn(async () => new Response(JSON.stringify({ inventoryItems: state.items, total: state.items.length }))) }))

import prisma from '../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../lib/workspace-context.js'
import { importEbayCatalog, previewEbayImport } from './ebay-import.service.js'

const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const product = (sku: string, data: Record<string, unknown> = {}) => scoped(() => prisma.product.create({ data: { sku, name: `Our ${sku}`, basePrice: 10, ...data } as never }))
const read = (sku: string) => scoped(() => prisma.product.findFirstOrThrow({ where: { sku } }))
const item = (sku: string, more: Record<string, unknown> = {}) => ({ sku, product: { title: `eBay ${sku}`, ean: ['4000000000001'], aspects: { Marca: ['EbayBrand'], Colore: ['Blu'] } },
  packageWeightAndSize: { weight: { value: 2, unit: 'KILOGRAM' } }, ...more })

beforeAll(async () => { await scoped(async () => undefined) }, 180_000)
afterAll(async () => { await state.db?.close() }, 60_000)
beforeEach(() => scoped(() => prisma.product.deleteMany({})))

describe('import from eBay', () => {
  it('🔴 the look names every fact it would write over, what it fills and what is new, and changes nothing', async () => {
    await product('T-HAS', { brand: 'OurBrand' }); await product('T-BIN', { deletedAt: new Date() })
    state.items = [item('T-HAS'), item('T-NEW'), item('T-BIN')]
    const before = await read('T-HAS')
    const look = await scoped(() => previewEbayImport())
    expect(look).toEqual({
      total: 3, newProducts: ['T-NEW'], inBin: ['T-BIN'], fills: { facts: 3, products: 1 },
      overwrites: [
        { sku: 'T-HAS', field: 'name', label: 'Name', from: 'Our T-HAS', to: 'eBay T-HAS' },
        { sku: 'T-HAS', field: 'brand', label: 'Brand', from: 'OurBrand', to: 'EbayBrand' },
      ],
    })
    expect(await read('T-HAS')).toEqual(before)
    expect(await scoped(() => prisma.product.count())).toBe(2)
  })

  it('🔴 without a yes it fills what is empty and writes over nothing', async () => {
    await product('T-HAS', { brand: 'OurBrand' })
    state.items = [item('T-HAS')]
    expect(await scoped(() => importEbayCatalog())).toMatchObject({ created: 0, updated: 1, leftAlone: 2 })
    const after = await read('T-HAS')
    expect(after).toMatchObject({ name: 'Our T-HAS', brand: 'OurBrand', ean: '4000000000001', weightUnit: 'KILOGRAM', categoryAttributes: { color: 'Blu' } })
    // A second press has nothing left to do.
    expect(await scoped(() => importEbayCatalog())).toMatchObject({ updated: 0, leftAlone: 2 })
  })

  it('writes over exactly the fact with the yes; a yes to a value that changed since does nothing', async () => {
    await product('T-HAS', { brand: 'OurBrand' })
    state.items = [item('T-HAS')]
    const [name, brand] = (await scoped(() => previewEbayImport())).overwrites
    await scoped(() => prisma.product.updateMany({ where: { sku: 'T-HAS' }, data: { brand: 'NewerBrand' } }))
    expect(await scoped(() => importEbayCatalog({ overwrite: [name, brand] }))).toMatchObject({ updated: 1, leftAlone: 1 })
    expect(await read('T-HAS')).toMatchObject({ name: 'eBay T-HAS', brand: 'NewerBrand' })
  })

  it('an item without a title never turns the SKU into the name; a product in the bin is left alone', async () => {
    await product('T-HAS'); await product('T-BIN', { deletedAt: new Date() })
    state.items = [item('T-HAS', { product: { aspects: {} } }), item('T-BIN')]
    expect((await scoped(() => previewEbayImport())).overwrites).toEqual([])
    await scoped(() => importEbayCatalog())
    expect((await read('T-HAS')).name).toBe('Our T-HAS')
    expect(await read('T-BIN')).toMatchObject({ name: 'Our T-BIN', ean: null })
  })
})
