/**
 * S1 (MCP full control, section 08 §1.4 F10) — the unit cost of a purchase-order line, in the order's currency.
 *
 * The price the SUPPLIER gets, never the landed cost: transport and customs are not theirs. A line carries the supplier's
 * own price for the product when that price is in the order's currency (the supplier's default, else the master currency),
 * else the product's cost price when the order is in the master currency; 0 only when neither is known. Two currencies are
 * never mixed in one order.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { masterCurrency } from '../fx-rate.service.js'

export interface DraftLineCosts {
  /** The order's currency: the supplier's default, else the master currency. */
  currencyCode: string
  /** Unit cost in cents, in `currencyCode`, for one product of the draft; 0 when it is not known. */
  costOf: (productId: string) => number
}

/** `currencyCode`: the order's own currency, when a person chose another. `db`: the open transaction, when there is one. */
export async function draftLineCosts(
  supplierId: string | null, productIds: string[], options: { currencyCode?: string | null; db?: Prisma.TransactionClient | typeof prisma } = {},
): Promise<DraftLineCosts> {
  const db = options.db ?? prisma
  const master = masterCurrency()
  const supplier = supplierId ? await db.supplier.findUnique({ where: { id: supplierId }, select: { defaultCurrency: true } }) : null
  const theirs = (supplier?.defaultCurrency ?? master).toUpperCase()
  const currencyCode = (options.currencyCode || theirs).toUpperCase()
  const offers = supplierId && productIds.length
    ? await db.supplierProduct.findMany({ where: { supplierId, productId: { in: productIds } }, select: { productId: true, costCents: true, currencyCode: true } })
    : []
  const supplierCost = new Map<string, number>()
  for (const o of offers) {
    if (o.costCents != null && (o.currencyCode ?? theirs).toUpperCase() === currencyCode) supplierCost.set(o.productId, o.costCents)
  }
  const masterCost = new Map<string, number>()
  if (currencyCode === master && productIds.length) {
    const products = await db.product.findMany({ where: { id: { in: productIds } }, select: { id: true, costPrice: true } })
    for (const p of products) if (p.costPrice != null) masterCost.set(p.id, Math.round(Number(p.costPrice) * 100))
  }
  return { currencyCode, costOf: (productId) => supplierCost.get(productId) ?? masterCost.get(productId) ?? 0 }
}
