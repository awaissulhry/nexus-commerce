import type { FactoryClient } from '@nexus/factory-db'
import type { PricesTold } from '@nexus/factory-domain/portal/notifications/messages'
import { samePrice } from '@nexus/factory-domain/pricing/agreed'
import { readThisPrice } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { readAcceptedLineMap } from '../portal-ordering/store'
import { priceBasisOf } from '@nexus/factory-domain/sales/quotes/quotes'
import { pricesAskedOf } from './facts'
import { requestPriceOnOrder } from './with-vat'

/**
 * What the news "your order is confirmed" says about its price, never an amount. The customer did not read the price of a line before (it read none,
 * or another one): it is on it now (`NOW`), or it still comes (`LATER`). Null: it read every price it has (also in our question for it), or it was agreed before.
 */
export async function pricesToldOf(db: FactoryClient | CommandTx, orderId: string, now: Date = serverClock.now()): Promise<PricesTold | null> {
  const lines = (await db.salesOrderLine.findMany({ where: { orderId, takenOut: false }, select: { id: true, kind: true, priceToFollow: true, priceSource: true, unitPrice: true } })).filter(isGoodsLine)
  if (lines.some((line) => line.priceToFollow)) return 'LATER'
  const priceOf = new Map(lines.flatMap((line) => (line.priceSource === 'AGREED' || line.unitPrice === null ? [] : [[line.id, line.unitPrice.toString()] as const])))
  if (priceOf.size === 0) return null
  const shown = await pricesAskedOf(db, 'ORDER', orderId, now)
  for (const [lineId, price] of [...priceOf]) if (samePrice(shown.get(lineId) ?? null, price)) priceOf.delete(lineId)
  if (priceOf.size === 0) return null
  const requests = await db.portalOrderRequest.findMany({ where: { salesOrderId: orderId }, select: { id: true, lines: { select: { id: true, unitPriceShown: true, brandUnitPrice: true } } } })
  const { taxMode } = await db.salesOrder.findUniqueOrThrow({ where: { id: orderId }, select: { taxMode: true } })
  const onOrder = await requestPriceOnOrder(db, { id: orderId, withVat: priceBasisOf(taxMode) === 'GROSS' })
  const known = (price: { toString(): string } | null): string | null => (price === null ? null : onOrder(price.toString()))
  for (const request of requests) {
    const asked = new Map(request.lines.map((line) => [line.id, { unitPriceShown: known(line.unitPriceShown), brandUnitPrice: known(line.brandUnitPrice) }]))
    for (const entry of (await readAcceptedLineMap(db, request.id)) ?? []) {
      const line = asked.get(entry.requestLineId)
      if (line && entry.into.some((lineId) => priceOf.has(lineId) && !readThisPrice(priceOf.get(lineId)!, line))) return 'NOW'
    }
  }
  return null
}
