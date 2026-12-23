import type { FactoryClient } from '@nexus/factory-db'
import type { PaidBefore } from '@nexus/factory-domain/documents/model'
import type { CommandTx } from '../../core/command'
import { paidBeforeOn } from '../payments/paid-before'

/**
 * A deposit without an invoice of its own (from a company outside Italy, for a business of the EU, or paid after the goods left) stands on no
 * invoice, so the paper of the goods' invoice says what was paid before: else its customer pays twice. What goes onto this invoice is the one
 * answer of payments/paid-before (the plan that carries it right after the issue), which the look and the mail give too; money it does not take
 * is said, and not taken off. The Italian e-invoice file says the whole price, as the law asks; this is its paper's word on what is still to pay.
 */
export async function paidBeforeOf(
  db: FactoryClient | CommandTx,
  invoice: { readonly id: string; readonly companyId: string; readonly buyerPartyId: string; readonly docType: string; readonly currency: string; readonly grossTotal: number; readonly salesOrderId: string | null },
  lines: readonly { readonly salesOrderLineId: string | null }[],
): Promise<PaidBefore[]> {
  if (invoice.docType !== 'TD01' && invoice.docType !== 'TD24') return []
  const lineIds = [...new Set(lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))]
  const billed = lineIds.length > 0 ? await db.salesOrderLine.findMany({ where: { id: { in: lineIds } }, select: { orderId: true } }) : []
  const orderIds = [...new Set([...(invoice.salesOrderId ? [invoice.salesOrderId] : []), ...billed.map((line) => line.orderId)])]
  if (orderIds.length === 0) return []
  const { paid, stays } = await paidBeforeOn(db, invoice, orderIds)
  const why = paid.some((row) => !row.takenOff) ? await stays() : null
  return paid.map((row) => ({ day: row.paidOn, amountMinor: row.amount, takenOff: row.takenOff, ...(!row.takenOff && why !== null && why !== 'NEXT' ? { stays: why } : {}) }))
}
