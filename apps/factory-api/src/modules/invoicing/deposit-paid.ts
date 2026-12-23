import type { FactoryClient } from '@nexus/factory-db'
import type { PaidBefore } from '@nexus/factory-domain/documents/model'
import type { CommandTx } from '../../core/command'
import { paidBeforeOn } from '../payments/paid-before'
import { sellerAbroadOf } from './abroad'

/**
 * From a company outside Italy a deposit has no invoice of its own, so the paper of the goods' invoice says what was paid before: else its
 * customer pays twice. What goes onto this invoice is the one answer of payments/paid-before (the plan that carries it right after the
 * issue), which the look and the mail give too; money it cannot take is said, and not taken off.
 */
export async function paidBeforeOf(
  db: FactoryClient | CommandTx,
  invoice: { readonly id: string; readonly companyId: string; readonly buyerPartyId: string; readonly docType: string; readonly currency: string; readonly grossTotal: number; readonly salesOrderId: string | null },
  lines: readonly { readonly salesOrderLineId: string | null }[],
): Promise<PaidBefore[]> {
  if (invoice.docType !== 'TD01' || (await sellerAbroadOf(db, invoice.companyId)) === null) return []
  const lineIds = [...new Set(lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  const billed = lineIds.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } }) : []
  const orderIds = [...new Set([...(invoice.salesOrderId ? [invoice.salesOrderId] : []), ...billed.map((line) => line.orderId)])]
  if (orderIds.length === 0) return []
  return (await paidBeforeOn(db, invoice, orderIds)).map((paid) => ({ day: paid.paidOn, amountMinor: paid.amount, takenOff: paid.takenOff }))
}
