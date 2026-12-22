import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import type { MatchStatus } from '@nexus/factory-domain/payables/match'
import type { CommandTools } from '../../core/command'
import { RefusedError } from './invoices'
import { lockProposals, PROPOSAL_RECORD, proposalChanged } from './proposal/proposals'
import { RECORD, type InvoiceRow, type Reader } from './store'

/**
 * What goes with a supplier invoice that is said paid, inside the same command (./approval.ts payInvoice, ./to-pay/pay.ts takeBackPaid):
 *
 *   the week's payment list   an APPROVED list may be at the bank already: the invoice is paid there, not a second time by hand
 *                             (IN_PAYMENT_LIST). From a list that is still a draft it is taken out.
 *   its credit notes          those with their yes come off what is transferred and are settled with it; one that still waits for its yes
 *                             stops the payment (CREDIT_NOTE_WAITS) unless the person pays the invoice whole: the credit note stays open.
 */

const CREDIT_COLUMNS = { id: true, number: true, status: true, companyId: true, partyId: true, currency: true, grossTotal: true, withholdingAmount: true, creditOfId: true, matchStatus: true, paidOn: true, paymentRef: true } as const

/** The open credit notes that name these invoices, by invoice. */
export async function openCreditsOf(db: Reader, invoiceIds: readonly string[]) {
  const rows = invoiceIds.length === 0 ? [] : await db.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: { in: [...invoiceIds] }, status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] } }, select: CREDIT_COLUMNS, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }] })
  const by = new Map<string, { id: string; number: string; amount: number; hasYes: boolean }[]>()
  for (const row of rows) by.set(row.creditOfId!, [...(by.get(row.creditOfId!) ?? []), { id: row.id, number: row.number, amount: Math.abs(payableOf(row)), hasYes: row.status === 'APPROVED' }])
  return by
}

/** What is transferred for an invoice: its credit notes with a yes off, never less than nothing. */
export const transferOf = (invoice: { readonly grossTotal: number; readonly withholdingAmount: number | null }, credits: readonly { readonly amount: number; readonly hasYes: boolean }[]): number => {
  const off = credits.filter((credit) => credit.hasYes).reduce((sum, credit) => sum + credit.amount, 0)
  const all = payableOf(invoice)
  return off <= all ? all - off : all
}

/** Out of a list that is still a draft; refused while an approved one holds it. */
export async function outOfDraftLists(tools: CommandTools, invoice: InvoiceRow): Promise<void> {
  const { tx } = tools
  const held = { supplierInvoiceId: invoice.id, proposal: { status: { in: ['DRAFT' as const, 'APPROVED' as const] } } }
  if ((await tx.paymentProposalLine.count({ where: held })) === 0) return
  await lockProposals(tools, invoice.companyId)
  for (const line of await tx.paymentProposalLine.findMany({ where: held, select: { id: true, proposalId: true, proposal: { select: { id: true, companyId: true, weekStart: true, status: true } } }, orderBy: { id: 'asc' } })) {
    if (line.proposal.status === 'APPROVED') {
      throw new RefusedError([{ code: 'IN_PAYMENT_LIST', message: `Invoice ${invoice.number} is in the payment list of the week of ${line.proposal.weekStart.toISOString().slice(0, 10)}, which has its yes: say it paid there, or send the list back first.` }])
    }
    await tx.paymentProposalLine.delete({ where: { id: line.id }, select: { id: true } })
    await tx.paymentProposal.update({ where: { id: line.proposalId }, data: { version: { increment: 1 } }, select: { id: true } })
    const lines = await tx.paymentProposalLine.count({ where: { proposalId: line.proposalId } })
    tools.audit({ action: 'payables.proposals.lines', recordType: PROPOSAL_RECORD, recordId: line.proposalId, companyId: invoice.companyId, after: { lines, takenOut: invoice.id, why: 'paid by hand' } })
    proposalChanged(tools, line.proposal, 'DRAFT', 'LINES_CHANGED', { lines, held: await tx.paymentProposalLine.count({ where: { proposalId: line.proposalId, supplierBankAccountId: null } }) })
  }
}

const said = (tools: CommandTools, credit: { readonly id: string; readonly companyId: string; readonly partyId: string; readonly matchStatus: string }, paid: { readonly paidOn: string } | null): void => {
  const payload = { supplierInvoiceId: credit.id, partyId: credit.partyId, matchStatus: credit.matchStatus as MatchStatus }
  if (paid) tools.emit({ type: 'supplier_invoice.paid', subject: credit.id, companyId: credit.companyId, payload: { ...payload, status: 'PAID', paidOn: paid.paidOn } })
  else tools.emit({ type: 'supplier_invoice.payment_taken_back', subject: credit.id, companyId: credit.companyId, payload: { ...payload, status: 'APPROVED' } })
}

/** Its credit notes settled with it. `whole`: the person pays the invoice as it is; what still waits stays open. */
export async function takeCreditsOff(tools: CommandTools, invoice: InvoiceRow, paid: { readonly paidOn: string; readonly paymentRef: string; readonly whole: boolean }): Promise<string[]> {
  const { tx } = tools
  if (invoice.kind !== 'INVOICE' || paid.whole) return []
  const credits = await tx.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoice.id, status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] } }, select: CREDIT_COLUMNS, orderBy: { id: 'asc' } })
  const waiting = credits.find((credit) => credit.status !== 'APPROVED')
  if (waiting) throw new RefusedError([{ code: 'CREDIT_NOTE_WAITS', message: `Credit note ${waiting.number} for invoice ${invoice.number} has no yes yet: say yes to it first, or pay the invoice whole.` }])
  if (credits.reduce((sum, credit) => sum + Math.abs(payableOf(credit)), 0) > payableOf(invoice)) throw new RefusedError([{ code: 'CREDIT_NOTE_WAITS', message: `The credit notes for invoice ${invoice.number} are more than the invoice: settle them with the supplier, or pay the invoice whole.` }])
  for (const credit of credits) {
    await tx.supplierInvoice.update({ where: { id: credit.id }, data: { status: 'PAID', paidOn: new Date(`${paid.paidOn}T00:00:00.000Z`), paymentRef: paid.paymentRef, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'payables.pay', recordType: RECORD, recordId: credit.id, companyId: credit.companyId, before: { status: 'APPROVED' }, after: { status: 'PAID', paidOn: paid.paidOn, paymentRef: paid.paymentRef, takenOff: invoice.id } })
    said(tools, credit, { paidOn: paid.paidOn })
  }
  return credits.map((credit) => credit.id)
}

/** The invoice's payment is taken back: the credit notes settled with it are open again too. */
export async function putCreditsBack(tools: CommandTools, invoice: InvoiceRow, reason: string): Promise<void> {
  if (invoice.kind !== 'INVOICE' || invoice.paidOn === null) return
  const credits = await tools.tx.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoice.id, status: 'PAID', paidOn: invoice.paidOn, paymentRef: invoice.paymentRef }, select: CREDIT_COLUMNS, orderBy: { id: 'asc' } })
  for (const credit of credits) {
    await tools.tx.supplierInvoice.update({ where: { id: credit.id }, data: { status: 'APPROVED', paidOn: null, paymentRef: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'payables.takeBackPaid', recordType: RECORD, recordId: credit.id, companyId: credit.companyId, reason, before: { status: 'PAID' }, after: { status: 'APPROVED', takenOff: invoice.id } })
    said(tools, credit, null)
  }
}
