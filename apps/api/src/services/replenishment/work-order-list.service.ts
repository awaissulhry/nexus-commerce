/**
 * GET /api/fulfillment/work-orders — the newest work orders with the product each one makes (table rules R10): its SKU,
 * name and photo, also when the SKU left Replenishment or was deleted since. Read only.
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
  return { items, total: items.length }
}
