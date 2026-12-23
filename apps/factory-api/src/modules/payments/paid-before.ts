import { depositCarryPlan, inCarryOrder, type CarryAllocation, type CarryInvoice } from '@nexus/factory-domain/payments/deposit-carry'
import { movable } from './deposit-carry'
import { orderInvoicesOpen } from './deposit-waiting'
import type { Reader } from './store'

export interface PaidBeforeOn {
  readonly depositRequestId: string
  readonly paymentId: string
  /** The day it was paid. */
  readonly paidOn: string
  readonly amount: number
  /** It goes onto this invoice; else it fits on none, and waits for a person. */
  readonly takenOff: boolean
}

/**
 * What a customer paid on deposits of an invoice's orders that is on no invoice yet, as far as it goes onto THIS one: the very plan that moves
 * it (whole payments, each onto the oldest invoice that takes it), so two invoices of one order never both say they were paid by the same
 * money. A draft counts as the newest invoice of its orders. THE one answer of the look, the mail and the paper.
 */
export async function paidBeforeOn(
  db: Reader,
  invoice: { readonly id: string; readonly companyId: string; readonly buyerPartyId: string; readonly docType: string; readonly currency: string; readonly grossTotal: number },
  orderIds: readonly string[],
): Promise<PaidBeforeOn[]> {
  if ((invoice.docType !== 'TD01' && invoice.docType !== 'TD24') || orderIds.length === 0) return []
  const requests = await db.depositRequest.findMany({
    where: { companyId: invoice.companyId, partyId: invoice.buyerPartyId, orderId: { in: [...orderIds] }, currency: invoice.currency, status: { in: ['OPEN', 'PAID'] } },
    select: { id: true, status: true, fiscalDocument: true, orderId: true, currency: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const paid: PaidBeforeOn[] = []
  const open = new Map<string, number>()
  const dayOf = async (paymentId: string): Promise<string> => (await db.payment.findUniqueOrThrow({ where: { id: paymentId }, select: { receivedOn: true } })).receivedOn.toISOString().slice(0, 10)
  const held: { readonly orderId: string | null; readonly request: (typeof requests)[number]; readonly allocations: readonly CarryAllocation[] }[] = []
  for (const request of requests) {
    const allocations = await movable(db, request)
    if (allocations.length > 0) held.push({ orderId: request.orderId, request, allocations })
  }
  // As the worker moves them after the issue (payments/auto-carry), so the paper and the books say the same.
  for (const { request, allocations } of inCarryOrder(held)) {
    const issued: CarryInvoice[] = await orderInvoicesOpen(db, { companyId: invoice.companyId, partyId: invoice.buyerPartyId, orderId: request.orderId! })
    const invoices = [...issued, ...(issued.some((entry) => entry.id === invoice.id) ? [] : [{ id: invoice.id, number: '', currency: invoice.currency, open: invoice.grossTotal }])].map((entry) => ({ ...entry, open: open.get(entry.id) ?? entry.open }))
    const { steps } = depositCarryPlan({ status: request.status, fiscalDocument: request.fiscalDocument, orderId: request.orderId, orderNumber: null, currency: request.currency }, allocations, invoices)
    for (const allocation of allocations) {
      const step = steps.find((entry) => entry.allocationId === allocation.id)
      if (step) open.set(step.invoiceId, invoices.find((entry) => entry.id === step.invoiceId)!.open - steps.filter((entry) => entry.invoiceId === step.invoiceId).reduce((sum, entry) => sum + entry.amount, 0))
      if (!step || step.invoiceId === invoice.id) paid.push({ depositRequestId: request.id, paymentId: allocation.paymentId, paidOn: await dayOf(allocation.paymentId), amount: allocation.amount, takenOff: step !== undefined })
    }
  }
  return paid
}
