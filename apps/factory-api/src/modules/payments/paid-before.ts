import type { DepositStays } from '@nexus/factory-domain/documents/model'
import { depositCarryPlan, inCarryOrder, type CarryAllocation, type CarryInvoice } from '@nexus/factory-domain/payments/deposit-carry'
import { movable } from './deposit-money'
import { goodsInvoicedOf, notOntoOf, orderInvoicesOpen } from './deposit-waiting'
import type { Reader } from './store'

export interface PaidBeforeOn {
  readonly depositRequestId: string
  readonly paymentId: string
  /** The day it was paid. */
  readonly paidOn: string
  readonly amount: number
  /** It goes onto this invoice; else no invoice takes it yet, and it stays for the next one. */
  readonly takenOff: boolean
}

type InvoiceOf = { readonly id: string; readonly companyId: string; readonly buyerPartyId: string; readonly docType: string; readonly currency: string; readonly grossTotal: number }

/**
 * What becomes of money that stays on the deposits of these orders. Goods are still to be invoiced after this invoice (a draft of it counts as
 * made): it is for them, also when a deposit's own invoice says all of it already. No goods left, and an invoice of the orders still open: it
 * is not on that invoice. Neither: it is more than the orders ask.
 */
async function staysOf(db: Reader, invoice: InvoiceOf, orderIds: readonly string[], openAfter: ReadonlyMap<string, number>): Promise<DepositStays> {
  const draft = (await db.invoice.count({ where: { id: invoice.id, status: { not: 'DRAFT' } } })) === 0
  let left = 0
  let open = draft && (openAfter.get(invoice.id) ?? invoice.grossTotal) > 0
  for (const orderId of orderIds) {
    const order = { orderId, companyId: invoice.companyId, partyId: invoice.buyerPartyId }
    left += (await goodsInvoicedOf(db, order))?.left ?? (await db.salesOrder.findUnique({ where: { id: orderId }, select: { grossAmount: true } }))?.grossAmount ?? 0
    open ||= (await orderInvoicesOpen(db, order)).some((entry) => (openAfter.get(entry.id) ?? entry.open) > 0)
  }
  return left - (draft ? invoice.grossTotal : 0) > 0 ? 'NEXT' : open ? 'NOT_HERE' : 'OVER'
}

/**
 * What a customer paid on deposits of an invoice's orders that is on no invoice yet, as far as it goes onto THIS one: the very plan that moves
 * it (onto the oldest invoices first, as far as each is open), so two invoices of one order never both say they were paid by the same
 * money. A draft counts as the newest invoice of its orders. THE one answer of the look, the mail and the paper.
 */
export async function paidBeforeOn(
  db: Reader,
  invoice: InvoiceOf,
  orderIds: readonly string[],
): Promise<{ readonly paid: PaidBeforeOn[]; /** What becomes of the money that is not taken off. */ readonly stays: () => Promise<DepositStays> }> {
  if ((invoice.docType !== 'TD01' && invoice.docType !== 'TD24') || orderIds.length === 0) return { paid: [], stays: async () => 'NEXT' }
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
    const { steps } = depositCarryPlan({ status: request.status, fiscalDocument: request.fiscalDocument, orderId: request.orderId, orderNumber: null, currency: request.currency }, allocations, invoices, null, await notOntoOf(db, request.id))
    for (const step of steps) open.set(step.invoiceId, (open.get(step.invoiceId) ?? invoices.find((entry) => entry.id === step.invoiceId)!.open) - step.amount)
    for (const allocation of allocations) {
      const mine = steps.filter((step) => step.allocationId === allocation.id)
      const here = mine.reduce((sum, step) => sum + (step.invoiceId === invoice.id ? step.amount : 0), 0)
      const stays = allocation.amount - mine.reduce((sum, step) => sum + step.amount, 0)
      const row = { depositRequestId: request.id, paymentId: allocation.paymentId, paidOn: await dayOf(allocation.paymentId) }
      if (here > 0) paid.push({ ...row, amount: here, takenOff: true })
      if (stays > 0) paid.push({ ...row, amount: stays, takenOff: false })
    }
  }
  return { paid, stays: () => staysOf(db, invoice, orderIds, open) }
}
