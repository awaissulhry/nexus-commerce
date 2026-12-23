import type { FactoryClient } from '@nexus/factory-db'
import type { PricesTold } from '@nexus/factory-domain/portal/notifications/messages'
import { isGoodsLine } from '@nexus/factory-domain/sales/quotes/quotes'
import type { CommandTx } from '../../../core/command'
import { readAcceptedLineMap } from '../portal-ordering/store'

/**
 * What the news "your order is confirmed" says about its price, never an amount. The customer read no price for a line when it sent the order: the
 * price is on it now (`NOW`), or it still comes (`LATER`). Null: every price it read stands, or it was agreed before.
 */
export async function pricesToldOf(db: FactoryClient | CommandTx, orderId: string): Promise<PricesTold | null> {
  const lines = (await db.salesOrderLine.findMany({ where: { orderId, takenOut: false }, select: { id: true, kind: true, priceToFollow: true, priceSource: true } })).filter(isGoodsLine)
  if (lines.some((line) => line.priceToFollow)) return 'LATER'
  const unread = new Set(lines.flatMap((line) => (line.priceSource === 'AGREED' ? [] : [line.id])))
  if (unread.size === 0) return null
  const requests = await db.portalOrderRequest.findMany({ where: { salesOrderId: orderId }, select: { id: true, lines: { select: { id: true, unitPriceShown: true, brandUnitPrice: true } } } })
  for (const request of requests) {
    const silent = new Set(request.lines.flatMap((line) => (line.unitPriceShown === null && line.brandUnitPrice === null ? [line.id] : [])))
    if (((await readAcceptedLineMap(db, request.id)) ?? []).some((entry) => silent.has(entry.requestLineId) && entry.into.some((lineId) => unread.has(lineId)))) return 'NOW'
  }
  return null
}
