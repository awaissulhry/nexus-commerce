/**
 * GET /api/fulfillment/work-orders — the newest work orders with the product each one makes (table rules R10): its SKU,
 * name and photo, also when the SKU left Replenishment or was deleted since. For Complete: the own warehouses the pieces can go
 * into (the default one is marked) and what lies there of each product that is still being made. Read only.
 */
import prisma from '../../db.js'
import { PRODUCT_PHOTO, photoUrl } from '../stock/product-photo.js'

const MAX_ROWS = 200

export async function listWorkOrders(status: string | null | undefined) {
  const orders = await prisma.workOrder.findMany({
    where: status && status !== 'ALL' ? { status: status as never } : {},
    orderBy: { createdAt: 'desc' },
    take: MAX_ROWS,
  })
  const ids = [...new Set(orders.map((o) => o.productId))]
  const products = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, ...PRODUCT_PHOTO } })
    : []
  const byId = new Map(products.map((p) => [p.id, { sku: p.sku, name: p.name, thumbnailUrl: photoUrl(p) }]))
  const items = orders.map((o) => ({ ...o, product: byId.get(o.productId) ?? null }))
  return { items, total: items.length, ...(await whereTheyGo(orders)) }
}

/** `places` = the own warehouses that are switched on; `onHand` = product id → place id → pieces there now, for the open orders. */
async function whereTheyGo(orders: ReadonlyArray<{ productId: string; status: string }>) {
  const making = [...new Set(orders.filter((o) => o.status === 'PLANNED' || o.status === 'IN_PROGRESS').map((o) => o.productId))]
  const locations = await prisma.stockLocation.findMany({
    where: { type: 'WAREHOUSE', isActive: true },
    select: { id: true, code: true, name: true, warehouse: { select: { isDefault: true } } },
    orderBy: { code: 'asc' },
  })
  const places = locations.map((l) => ({ id: l.id, code: l.code, name: l.name, isDefault: l.warehouse?.isDefault === true }))
  const levels = making.length && places.length
    ? await prisma.stockLevel.groupBy({ by: ['productId', 'locationId'], where: { productId: { in: making }, locationId: { in: places.map((l) => l.id) } }, _sum: { quantity: true } })
    : []
  const onHand: Record<string, Record<string, number>> = {}
  for (const l of levels) (onHand[l.productId] ??= {})[l.locationId] = l._sum.quantity ?? 0
  return { places, onHand }
}
