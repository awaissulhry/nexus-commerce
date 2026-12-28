import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ workOrder: { findMany: vi.fn() }, product: { findMany: vi.fn() }, stockLocation: { findMany: vi.fn() }, stockLevel: { groupBy: vi.fn() } }))
vi.mock('../../db.js', () => ({ default: db }))

import { listWorkOrders } from './work-order-list.service.js'

beforeEach(() => { vi.clearAllMocks(); db.stockLocation.findMany.mockResolvedValue([]) })

describe('GET /fulfillment/work-orders', () => {
  it('each order names its product, with its photo or its family\'s; one product read for all; a lost product is null', async () => {
    db.workOrder.findMany.mockResolvedValue([{ id: 'w1', productId: 'p1' }, { id: 'w2', productId: 'p2' }, { id: 'w3', productId: 'p1' }, { id: 'w4', productId: 'gone' }])
    db.product.findMany.mockResolvedValue([
      { id: 'p1', sku: 'GLV-M', name: 'Gloves M', images: [{ url: 'own.jpg' }], parent: { images: [{ url: 'fam.jpg' }] } },
      { id: 'p2', sku: 'GLV-L', name: 'Gloves L', images: [], parent: { images: [{ url: 'fam.jpg' }] } },
    ])
    const { items, total } = await listWorkOrders('PLANNED')
    expect(items.map((i) => i.product?.thumbnailUrl ?? null)).toEqual(['own.jpg', 'fam.jpg', 'own.jpg', null])
    expect(items[1]!.product).toEqual({ sku: 'GLV-L', name: 'Gloves L', thumbnailUrl: 'fam.jpg' })
    expect(total).toBe(4)
    expect(db.product.findMany).toHaveBeenCalledTimes(1)
    expect(db.workOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: 'PLANNED' }, take: 200 }))
  })
  it('ALL: no filter; no order: the products are not read', async () => {
    db.workOrder.findMany.mockResolvedValue([])
    expect(await listWorkOrders('ALL')).toEqual({ items: [], total: 0, places: [], onHand: {} })
    expect(db.workOrder.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: {} }))
    expect(db.product.findMany).not.toHaveBeenCalled()
  })
  it('for Complete: the own warehouses that are on, the default one marked, and what lies there of each product still being made', async () => {
    db.workOrder.findMany.mockResolvedValue([{ id: 'w1', productId: 'p1', status: 'PLANNED' }, { id: 'w2', productId: 'p2', status: 'COMPLETED' }])
    db.product.findMany.mockResolvedValue([])
    db.stockLocation.findMany.mockResolvedValue([{ id: 'a', code: 'MAIN', name: 'Main', warehouse: { isDefault: true } }, { id: 'b', code: 'SHOP', name: 'Shop', warehouse: null }])
    db.stockLevel.groupBy.mockResolvedValue([{ productId: 'p1', locationId: 'a', _sum: { quantity: 12 } }])
    const { places, onHand } = await listWorkOrders('ALL')
    expect(places).toEqual([{ id: 'a', code: 'MAIN', name: 'Main', isDefault: true }, { id: 'b', code: 'SHOP', name: 'Shop', isDefault: false }])
    expect(onHand).toEqual({ p1: { a: 12 } })
    expect(db.stockLocation.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { type: 'WAREHOUSE', isActive: true } }))
    expect(db.stockLevel.groupBy).toHaveBeenCalledWith(expect.objectContaining({ where: { productId: { in: ['p1'] }, locationId: { in: ['a', 'b'] } } }))
  })
})
