/**
 * Buying — orders whose price may be wrong, so that a person can look at them. READ ONLY; it changes no stored price.
 *
 * Until 2026-12-24 two robots could write a wrong price for the supplier: the rule "create a purchase order from a
 * suggestion" wrote the landed cost (transport and customs in it), and the nightly robot wrote a product's own cost in euro
 * into an order in another currency. This lists the lines of robot orders whose price differs from the supplier's own price
 * of today, in the same currency. A difference can also be a new price list: the person decides.
 */
import prisma from '../../db.js'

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
  const price = new Map(offers.map((o) => [`${o.supplierId}|${o.productId}`, o]))
  const rows = orders.flatMap((o) => {
    const lines = o.items.flatMap((i) => {
      const own = i.productId ? price.get(`${o.supplierId}|${i.productId}`) : undefined
      if (!own || (own.currencyCode ?? o.currencyCode).toUpperCase() !== o.currencyCode.toUpperCase() || own.costCents === i.unitCostCents) return []
      return [{ sku: i.sku, quantity: i.quantityOrdered, orderedAtCents: i.unitCostCents, supplierPriceCents: own.costCents!, differenceCents: (i.unitCostCents - own.costCents!) * i.quantityOrdered }]
    })
    return lines.length ? [{ orderId: o.id, number: o.poNumber, status: o.status, currency: o.currencyCode, createdAt: o.createdAt, supplier: o.supplier?.name ?? null, robot: o.createdBy === 'auto-replenishment' ? 'Nightly orders' : 'Rule', lines, differenceCents: lines.reduce((n, l) => n + l.differenceCents, 0) }] : []
  })
  return { rows, count: rows.length, looked: orders.length }
}
