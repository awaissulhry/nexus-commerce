/**
 * WHY THIS ORDER MAY NOT HAVE AN INVOICE NUMBER: the one place, for the order window, the list of orders, Buyers and Claude. A
 * number has no gaps and can never be given back, so everything the paper needs is known before it is taken.
 *
 * Asked before the press (order-window.ts) and again in the transaction that takes the number (fiscal-invoice.service.ts).
 */
import type { Prisma } from '@prisma/client'
import { taxMissing } from './customers/tax-data.js'
import { PAPER_ORDER_SELECT, reasonsOf, type PaperOrder } from './fiscal-paper.js'
import { invoiceVat, PLACE_SELECT, type InvoiceVat, type PlaceOrder } from './fiscal-place.js'
import { isBusinessOrder } from './fulfillment/row-display.js'
import { paidOf } from './orders/line-money.js'
import { buyerGap, PAPER_BUYER_SELECT, type BuyerOrder } from './orders/paper-buyer.js'

/** Everything the question needs, and everything the paper needs. */
export const INVOICE_ORDER_SELECT = {
  id: true, status: true, deletedAt: true, replacesReturnId: true, codiceDestinatario: true, pecEmail: true, amazonMetadata: true, ...PLACE_SELECT, ...PAPER_BUYER_SELECT, ...PAPER_ORDER_SELECT,
  returns: { select: { refunds: { select: { amountCents: true, channelStatus: true } } } },
} satisfies Prisma.OrderSelect
export interface InvoiceOrder extends PaperOrder, Omit<BuyerOrder, 'shopifyMetadata'>, Omit<PlaceOrder, 'items'> {
  status: string; deletedAt: Date | null; replacesReturnId: string | null; codiceDestinatario: string | null; pecEmail: string | null; amazonMetadata?: unknown
  returns: ReadonlyArray<{ refunds: ReadonlyArray<{ amountCents: number; channelStatus: string }> }>
}

export const isCompanyOrder = (order: { fiscalKind: string | null; partitaIva: string | null; amazonMetadata?: unknown }): boolean => order.fiscalKind === 'B2B' || !!order.partitaIva?.trim() || isBusinessOrder(order.amazonMetadata)

/** `vat`: what fiscal-place.ts says about it. null = a number can be taken. Pure. */
export function whyNoInvoice(order: InvoiceOrder, vat: InvoiceVat): string | null {
  if (order.deletedAt) return 'This order is in the trash.'
  if (order.status === 'CANCELLED') return 'This order is cancelled.'
  if (order.status === 'PENDING' || order.status === 'AWAITING_PAYMENT') return 'This order is not paid yet.'
  if (order.replacesReturnId) return 'A swap parcel has no invoice: the first order has it.'
  const total = Math.round(Number(order.totalPrice ?? 0) * 100)
  const back = order.returns.flatMap((r) => r.refunds).filter((r) => r.channelStatus === 'POSTED').reduce((sum, r) => sum + r.amountCents, 0)
  if (total > 0 && (order.status === 'REFUNDED' || back >= total)) return 'All the money went back to the buyer, so there is nothing to invoice. Ask your accountant when an invoice is needed all the same.'
  if (paidOf(order).notes.includes('NO_TOTAL')) return 'The channel sent no total, so Nexus does not know what the buyer paid. Look at the order on its channel, and read the order again.'
  if (total <= 0) return 'The buyer paid nothing, so there is nothing to invoice.'
  if (vat.kind === 'DRAFT') return 'This order is from a foreign market, and Nexus makes no invoice with a number for it. Its paper stays a draft.'
  if (taxMissing(order, isCompanyOrder(order)).length) return 'This company has no tax code yet. Press “Add tax data” first.'
  if (vat.why) return vat.why
  if (reasonsOf(order.items).open) return 'A line has 0 % VAT and nobody said why, and an invoice must say it. Choose the reason beside the 0 % first.'
  return buyerGap(order)
}
/** The same outside a transaction. */
export const whyNoInvoiceNow = async (order: InvoiceOrder): Promise<string | null> => whyNoInvoice(order, await invoiceVat(order))
