/**
 * Buying — orders whose price may be wrong, so that a person can look at them. READ ONLY; it changes no stored price.
 *
 * Until 2026-12-24 two robots could write a wrong price for the supplier: the rule "create a purchase order from a
 * suggestion" wrote the landed cost (transport and customs in it), and the nightly robot wrote a product's own cost in euro
 * into an order in another currency. This lists the lines of robot orders whose price differs from the supplier's own price
 * of today, in the same currency. A difference can also be a new price list: the person decides. An order a person has looked
 * at is not shown again (markLooked): one row in the history of the order.
 */
import prisma from '../../db.js'

const LOOKED = 'price-looked'

export async function robotPrices() {
  const orders = await prisma.purchaseOrder.findMany({
    where: { deletedAt: null, status: { not: 'CANCELLED' }, supplierId: { not: null }, OR: [{ createdBy: { startsWith: 'automation:' } }, { createdBy: 'auto-replenishment' }] },
    orderBy: { createdAt: 'desc' }, take: 500,
    select: { id: true, poNumber: true, status: true, currencyCode: true, createdAt: true, createdBy: true, supplierId: true, supplier: { select: { name: true } }, items: { select: { id: true, sku: true, productId: true, quantityOrdered: true, unitCostCents: true } } },
  })
  const offers = orders.length ? await prisma.supplierProduct.findMany({
    where: { supplierId: { in: [...new Set(orders.map((o) => o.supplierId!))] }, productId: { in: [...new Set(orders.flatMap((o) => o.items.flatMap((i) => (i.productId ? [i.productId] : []))))] }, costCents: { not: null } },
    select: { supplierId: true, productId: true, costCents: true, currencyCode: true },
  }) : []
  const looked = new Set((orders.length ? await prisma.auditLog.findMany({ where: { entityType: 'PurchaseOrder', action: LOOKED, entityId: { in: orders.map((o) => o.id) } }, select: { entityId: true } }) : []).map((a) => a.entityId))
  const price = new Map(offers.map((o) => [`${o.supplierId}|${o.productId}`, o]))
  const rows = orders.filter((o) => !looked.has(o.id)).flatMap((o) => {
    const lines = o.items.flatMap((i) => {
      const own = i.productId ? price.get(`${o.supplierId}|${i.productId}`) : undefined
      if (!own || (own.currencyCode ?? o.currencyCode).toUpperCase() !== o.currencyCode.toUpperCase() || own.costCents === i.unitCostCents) return []
      return [{ sku: i.sku, quantity: i.quantityOrdered, orderedAtCents: i.unitCostCents, supplierPriceCents: own.costCents!, differenceCents: (i.unitCostCents - own.costCents!) * i.quantityOrdered }]
    })
    return lines.length ? [{ orderId: o.id, number: o.poNumber, status: o.status, currency: o.currencyCode, createdAt: o.createdAt, supplier: o.supplier?.name ?? null, robot: o.createdBy === 'auto-replenishment' ? 'Nightly orders' : 'Rule', lines, differenceCents: lines.reduce((n, l) => n + l.differenceCents, 0) }] : []
  })
  return { rows, count: rows.length, looked: orders.length }
}

/** "I looked at these": they are not shown again. */
export async function markLooked(orderIds: readonly string[], actor: string | null): Promise<{ ok: true; count: number }> {
  const own = await prisma.purchaseOrder.findMany({ where: { id: { in: [...new Set(orderIds)].slice(0, 500) } }, select: { id: true, poNumber: true } })
  if (own.length) await prisma.auditLog.createMany({ data: own.map((o) => ({ userId: actor, entityType: 'PurchaseOrder', entityId: o.id, action: LOOKED, metadata: { poNumber: o.poNumber } })) })
  return { ok: true, count: own.length }
}
