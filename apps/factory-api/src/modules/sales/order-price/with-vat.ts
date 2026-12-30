import type { FactoryClient } from '@nexus/factory-db'
import { typedPrices, type TypedPrices } from '@nexus/factory-domain/sales/order-price/typed'
import type { CommandTx } from '../../../core/command'

/**
 * A price on a request, a draft or in the catalogue is without VAT; on the order of a private customer the same price stands with their VAT. What was
 * said about the first speaks of the second: written as the order writes it, at the rate the order itself was made with. A business's order: as it is.
 */
export async function requestPriceOnOrder(db: FactoryClient | CommandTx, order: { readonly id: string; readonly withVat: boolean }): Promise<(price: string) => string> {
  const { onOrder } = await typedPricesOf(db, order)
  return (price) => onOrder(price)
}

/** The same of an order in the database: at the rate the order was made with. */
export async function typedPricesOf(db: FactoryClient | CommandTx, order: { readonly id: string; readonly withVat: boolean }): Promise<TypedPrices> {
  if (!order.withVat) return typedPrices({ withVat: false, rate: null })
  const line = await db.salesOrderLine.findFirst({ where: { orderId: order.id, vatRatePct: { not: null } }, orderBy: [{ seq: 'asc' }, { id: 'asc' }], select: { vatRatePct: true } })
  return typedPrices({ withVat: true, rate: line?.vatRatePct?.toFixed(2) ?? null })
}
