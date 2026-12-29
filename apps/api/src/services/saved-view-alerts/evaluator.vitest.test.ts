/**
 * Alerts of saved views count what the products grid shows (25 December 2026), on PGlite.
 *
 * 🔴 WHAT THIS GUARDS. The alerts had filters of their own: they counted deleted products, "low" as 1 to 5 of the main product alone, and
 * a tag saved by its name found nothing. And the release that repairs it must not ring for everybody: the rule changed, not the shop.
 * Every name is invented.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ db: null as any }))
vi.mock('@nexus/database', async () => {
  const { formulaDatabase } = await import('../../test-support/formula-database.js')
  state.db = await formulaDatabase()
  return { default: state.db.client, prisma: state.db.client }
})
vi.mock('../../lib/queue.js', () => ({ outboundSyncQueue: null, redis: { connection: null }, searchIndexQueue: null, readCacheQueue: null, addJobSafely: vi.fn() }))

import prisma from '../../db.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'
import { gridRequestToListQuery } from '../products/products-grid.contract.js'
import { resolveProductsScope } from '../products/list-products.service.js'
import { buildProductWhereFromSavedView } from '../saved-views/build-where.service.js'
import { COUNT_RULE, evaluateAllActiveAlerts } from './evaluator.service.js'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })
const scoped = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const product = async (sku: string, data: Record<string, unknown> = {}) => (await prisma.product.create({ data: { sku, name: sku, basePrice: 10, status: 'ACTIVE', ...data } as never })).id
const skus = (filters: Record<string, unknown>) => scoped(async () => (await prisma.product.findMany({ where: await buildProductWhereFromSavedView(filters), select: { sku: true } })).map((p) => p.sku).sort())

beforeAll(() => scoped(async () => {
  const home = (await prisma.stockLocation.create({ data: { code: 'T-HOME', name: 'Home', type: 'WAREHOUSE' } as never })).id
  const stock = (productId: string, available: number) => prisma.stockLevel.create({ data: { productId, locationId: home, quantity: available, reserved: 0, available } as never })
  const storm = await product('STORM', { isParent: true, brand: 'Rossi, Figli', totalStock: 0, lowStockThreshold: 10 }), size = await product('STORM-M', { parentId: storm })
  await stock(size, 7)
  await stock(await product('GLOVE', { totalStock: 40, lowStockThreshold: 10 }), 40)
  await product('BINNED', { totalStock: 3, deletedAt: new Date() })
  const boot = await product('BOOT', { status: 'DRAFT' })
  const tag = await prisma.tag.create({ data: { name: 'Winter' } as never })
  await prisma.productTag.create({ data: { productId: boot, tagId: tag.id } })
  await prisma.channelListing.create({ data: { productId: size, channel: 'EBAY', marketplace: 'IT', region: 'IT', channelMarket: 'EBAY_IT', listingStatus: 'DRAFT' } })
}))
afterAll(async () => { await state.db?.close() })

describe('a saved view is the grid with its filters', () => {
  it('🔴 no deleted product, the stock of the sizes, the limit of each product, tags by name, a brand with a comma', async () => {
    expect(await skus({})).toEqual(['BOOT', 'GLOVE', 'STORM'])
    expect(await skus({ stockLevel: 'low' })).toEqual(['STORM'])
    expect(await skus({ stockLevel: 'out' })).toEqual(['BOOT'])
    expect(await skus({ tags: ['Winter'] })).toEqual(['BOOT'])
    expect(await skus({ tags: ['Gone'] })).toEqual([])
    expect(await skus({ brands: ['Rossi, Figli'] })).toEqual(['STORM'])
    expect(await skus({ marketplace: ['IT'] })).toEqual(['STORM'])
    expect(await skus({ statuses: 'draft', hasPhotos: 'false' })).toEqual(['BOOT'])
    expect(await skus({ search: 'storm m' })).toEqual(['STORM'])
  })
  it('🔴 the same products as the request of the grid page', async () => {
    const lookups = { tagIdsByName: new Map<string, string>(), familyIdsByCode: new Map<string, string>(), stageIdsByCode: new Map<string, string[]>() }
    const request = { startRow: 0, endRow: 100, sortModel: [], groupKeys: [], rowGroupCols: [], valueCols: [], filterModel: { brand: { filterType: 'set', values: ['Rossi, Figli'] } } }
    const { query } = gridRequestToListQuery({ request, context: { tile: null, familyId: null, salesDays: 90, filters: { stock: ['low'] } } } as never, lookups)
    const grid = await scoped(async () => (await prisma.product.findMany({ where: (await resolveProductsScope(query)).where, select: { sku: true } })).map((p) => p.sku))
    expect(await skus({ stockLevel: 'low', brands: ['Rossi, Figli'] })).toEqual(grid)
  })
})

describe('the first run after the rule changed', () => {
  const alert = async (comparison: string, threshold: number, data: Record<string, unknown> = {}) => scoped(async () => {
    const view = await prisma.savedView.create({ data: { userId: 'person-one', surface: 'products', name: `v-${comparison}-${Math.random()}`, filters: { stockLevel: 'low' } } as never })
    return (await prisma.savedViewAlert.create({ data: { savedViewId: view.id, userId: 'person-one', name: comparison, comparison, threshold, cooldownMinutes: 1, ...data } as never })).id
  })
  const run = () => scoped(() => evaluateAllActiveAlerts({ prisma: prisma as never }))
  const rung = () => scoped(async () => (await prisma.notification.findMany({ where: { type: 'saved-view-alert' }, select: { title: true } })).length)
  const row = (id: string) => scoped(() => prisma.savedViewAlert.findUniqueOrThrow({ where: { id } }))
  beforeEach(() => scoped(async () => { await prisma.notification.deleteMany({}); await prisma.savedViewAlert.deleteMany({}); await prisma.savedView.deleteMany({}) }))

  it('🔴 rings for nobody, however far the new number is from the old one; then only when the number is another one', async () => {
    // Counted by the old rule: 9 products. By the grid it is one.
    const [below, moved] = [await alert('LT', 5, { baselineCount: 9, lastCount: 9 }), await alert('CHANGE_ABS', 1, { baselineCount: 9, lastCount: 9 })]
    await run()
    expect([await rung(), await row(below), await row(moved)]).toMatchObject([0, { countRule: COUNT_RULE, quietCount: 1, lastCount: 1, lastFiredAt: null }, { baselineCount: 1, quietCount: 1 }])
    await run()
    expect(await rung()).toBe(0)

    const glove = await scoped(() => prisma.product.findFirstOrThrow({ where: { sku: 'GLOVE' }, select: { id: true } }))
    const set = (available: number) => scoped(() => prisma.stockLevel.updateMany({ where: { productId: glove.id }, data: { quantity: available, available } }))
    try {
      await set(2)
      await run()
      expect([await rung(), await row(below)]).toMatchObject([2, { quietCount: null, lastCount: 2 }])
    } finally { await set(40) }
  })
  it('an alert made now rings as always, also when its number fits from the beginning', async () => {
    await alert('LT', 5, { countRule: COUNT_RULE, baselineCount: 1, lastCount: 1 })
    await run()
    expect(await rung()).toBe(1)
  })
  it('the orders of the other surface were never counted by this rule', async () => {
    const id = await alert('LT', 5)
    await scoped(async () => prisma.savedView.updateMany({ data: { surface: 'outbound.pending', filters: {} } }))
    await run()
    expect([await rung(), (await row(id)).countRule]).toEqual([1, 1])
  })
})
