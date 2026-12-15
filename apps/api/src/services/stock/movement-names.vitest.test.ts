/**
 * Pre-walk audit 7, 10, 13 (docs/fulfillment-redesign/isr-v2/look/PRE-WALK-AUDIT.md), on real SQL (PGlite):
 *   - On hand and Value come from the own shelves, so one stale Product.totalStock cannot split them from Reserved + Available;
 *   - a movement carries the names behind its ids, and its product's photo (the family's when a size has none).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({}, { get: (_t, property) => Reflect.get(database.client, property) }) }))

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)
let size = ''

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client as any
    const loc = async (code: string, type = 'WAREHOUSE') => (await db.stockLocation.create({ data: { type, code, name: code } })).id
    const main = await loc('N-MAIN'); const shop = await loc('N-SHOP'); const fba = await loc('N-FBA', 'AMAZON_FBA')
    const family = await db.product.create({ data: { sku: 'N-JKT', name: 'Jacket', basePrice: '10.00', isParent: true, images: { create: { url: 'https://x.test/jacket.jpg', type: 'MAIN' } } } })
    // The stored total says 0; the shelves hold 10.
    size = (await db.product.create({ data: { sku: 'N-JKT-L', name: 'Jacket L', basePrice: '10.00', costPrice: '94.50', totalStock: 0, parentId: family.id } })).id
    await db.stockLevel.create({ data: { productId: size, locationId: main, quantity: 7, reserved: 2, available: 5 } })
    await db.stockLevel.create({ data: { productId: size, locationId: shop, quantity: 3, reserved: 0, available: 3 } })
    await db.stockLevel.create({ data: { productId: size, locationId: fba, quantity: 50, reserved: 0, available: 50 } })
    const count = await db.cycleCount.create({ data: { locationId: main, notes: 'Shelf check' } })
    const person = await db.userProfile.create({ data: { displayName: 'Sara', email: 'sara@example.test' } })
    const move = (referenceType: string, referenceId: string, actor: string | null, n: number) => db.stockMovement.create({
      data: { productId: size, locationId: main, change: 1, balanceAfter: n, reason: 'INVENTORY_COUNT', referenceType, referenceId, actor, createdAt: new Date(Date.UTC(2026, 11, 1, 10, n)) },
    })
    await move('CycleCount', count.id, person.id, 1)
    await move('CycleCount', 'gone', 'sara@example.test', 2)
    await move('StockReservation', 'hold-1', 'system:order-sync', 3)
  })
}, 180_000)
afterAll(async () => { await database?.close() })

describe('stock numbers and names', () => {
  it('On hand = Reserved + Available from the own shelves, whatever the stored total says; FBA apart', async () => {
    const { readStockKpis } = await import('./stock-kpis.service.js')
    const k = await inside(() => readStockKpis())
    expect(k).toMatchObject({ totalStockUnits: 10, totalStockValue: 945, totalReserved: 2, totalAvailable: 8, fbaOnHand: 50 })
  })
  it('a movement names its count and its person, never fails on a missing one, and carries the photo', async () => {
    const { listStockMovementsPage } = await import('./stock-movement-query.service.js')
    const { movements } = await inside(() => listStockMovementsPage({ productId: size }))
    expect(movements.map((m: any) => [m.referenceLabel, m.actorName])).toEqual([[null, null], [null, 'Sara'], ['Shelf check', 'Sara']])
    expect(movements[0].product).toEqual({ id: size, sku: 'N-JKT-L', name: 'Jacket L', thumbnailUrl: 'https://x.test/jacket.jpg' })
  })
})
