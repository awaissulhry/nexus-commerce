import type { FactoryClient } from '@nexus/factory-db'
import type { PaidBefore } from '@nexus/factory-domain/documents/model'
import { depositCarryPlan } from '@nexus/factory-domain/payments/deposit-carry'
import type { CommandTx } from '../../core/command'
import { depositsToCarry, liveRequestAllocations, orderInvoicesOpen } from '../payments/deposit-carry'
import { sellerAbroadOf } from './abroad'

/**
 * From a company outside Italy a deposit has no invoice of its own, so the paper of the goods' invoice says what was paid before: else its
 * customer pays twice. What goes onto this invoice is decided by the rule that carries it right after the issue (payments/auto-carry,
 * factory-domain deposit-carry: whole payments, the oldest invoice that takes them); money it cannot take is said, and not taken off.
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
  const found = await db.depositRequest.findMany({
    where: { companyId: invoice.companyId, partyId: invoice.buyerPartyId, orderId: { in: orderIds }, currency: invoice.currency, status: { in: ['OPEN', 'PAID'] } },
    select: { id: true, status: true, fiscalDocument: true, orderId: true, currency: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  // In the order the worker carries them after the issue; what it cannot carry comes last.
  const carried = [...(await depositsToCarry(db, orderIds)).values()].flat().map((entry) => entry.depositRequestId)
  const place = (id: string): number => (carried.includes(id) ? carried.indexOf(id) : carried.length)
  const requests = [...found].sort((a, b) => place(a.id) - place(b.id))
  const paid: PaidBefore[] = []
  // What each invoice of these orders is still open for, lowered with every payment that goes onto it: also onto one the worker has not reached yet.
  const open = new Map<string, number>([[invoice.id, invoice.grossTotal]])
  for (const request of requests) {
    if (request.fiscalDocument === 'TD02' && (await db.invoice.count({ where: { depositRequestId: request.id, docType: 'TD02' } })) > 0) continue
    const allocations = await liveRequestAllocations(db, request.id)
    if (allocations.length === 0) continue
    const others = (await orderInvoicesOpen(db, { companyId: invoice.companyId, partyId: invoice.buyerPartyId, orderId: request.orderId! })).filter((entry) => entry.id !== invoice.id)
    for (const other of others) if (!open.has(other.id)) open.set(other.id, other.open)
    const { steps } = depositCarryPlan({ ...request, orderNumber: null }, allocations, [...others, { id: invoice.id, number: '', currency: invoice.currency, open: 0 }].map((entry) => ({ ...entry, open: open.get(entry.id)! })))
    for (const step of steps) open.set(step.invoiceId, open.get(step.invoiceId)! - step.amount)
    for (const allocation of allocations) {
      const step = steps.find((entry) => entry.allocationId === allocation.id)
      if (step && step.invoiceId !== invoice.id) continue
      const { receivedOn } = await db.payment.findUniqueOrThrow({ where: { id: allocation.paymentId }, select: { receivedOn: true } })
      paid.push({ day: receivedOn.toISOString().slice(0, 10), amountMinor: allocation.amount, takenOff: step !== undefined })
    }
  }
  return paid
}
