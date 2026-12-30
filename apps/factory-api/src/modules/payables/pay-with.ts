import { inWords } from '@nexus/factory-domain/core/errors'
import { keptOf } from './to-pay/kept-state'
import type { Prisma } from '@nexus/factory-db'
import { lineAmounts, payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import type { MatchStatus } from '@nexus/factory-domain/payables/match'
import type { CommandTools } from '../../core/command'
import { inOrder } from './history'
import { RefusedError } from './invoices'
import { lockProposals, PROPOSAL_RECORD, proposalChanged } from './proposal/proposals'
import { holdCreditNotes, RECORD, type InvoiceRow, type Reader } from './store'
import { contradicted } from './from-file/beside'

/**
 * What goes with a supplier invoice that is said paid, inside the same command (./approval.ts payInvoice, ./to-pay/pay.ts takeBackPaid):
 *
 *   the week's payment list   an APPROVED list may be at the bank already: the invoice is paid there, not a second time by hand
 *                             (IN_PAYMENT_LIST). From a list that is still a draft it is taken out.
 *   its credit notes          those with their yes come off what is transferred and are settled with it; one that still waits for its yes
 *                             stops the payment (CREDIT_NOTE_WAITS) unless the person pays the invoice whole: the credit note stays open.
 *                             One in another currency than its invoice comes off nothing, and stops it the same way; so does one of the
 *                             supplier that comes off no open invoice (it names none, or one that is paid), until a person says which one it
 *                             is for (nameInvoice).
 */

const CREDIT_COLUMNS = { id: true, claimId: true, number: true, status: true, companyId: true, partyId: true, currency: true, grossTotal: true, withholdingAmount: true, creditOfId: true, matchStatus: true, paidOn: true, paymentRef: true } as const

/** The open credit notes of these suppliers that come off no open invoice (they name none, or one that is paid), by supplier, company and currency. */
async function namelessCreditsOf(db: Reader, invoices: readonly { readonly companyId: string; readonly partyId: string; readonly currency: string }[]) {
  const by = new Map<string, { id: string; number: string; amount: number; currency: string }[]>()
  if (invoices.length === 0) return by
  const found = await db.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', OR: [{ creditOfId: null }, { creditOf: { status: { in: ['PAID', 'VOIDED'] } } }], status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] }, partyId: { in: [...new Set(invoices.map((row) => row.partyId))] } }, select: CREDIT_COLUMNS, orderBy: { id: 'asc' } })
  // One whose claim was kept back from a payment belongs to that payment: it comes off nothing else, and stops nothing.
  const kept = await keptOf(db, found.flatMap((row) => (row.claimId ? [row.claimId] : [])))
  const rows = found.filter((row) => row.claimId === null || (kept.get(row.claimId)?.done ?? true))
  for (const row of rows) by.set(sideOf(row), [...(by.get(sideOf(row)) ?? []), { id: row.id, number: row.number, amount: Math.abs(payableOf(row)), currency: row.currency }])
  return by
}
const sideOf = (row: { readonly companyId: string; readonly partyId: string; readonly currency: string }): string => `${row.companyId}|${row.partyId}|${row.currency}`

export interface OpenCredit {
  readonly id: string
  readonly number: string
  readonly amount: number
  readonly currency: string
  /** Said yes to, and it comes off this invoice. */
  readonly hasYes: boolean
  /** It names this invoice; false: it comes off no open one, a person says which one it is for. */
  readonly named: boolean
}

/**
 * The open credit notes that name these invoices, by invoice, and beside each the supplier's own that come off no open one. One in another currency than
 * its invoice counts as one without a yes, and so does one from a file that the tax office contradicts: it takes nothing off until that is settled.
 */
export async function openCreditsOf(db: Reader, invoiceIds: readonly string[]) {
  const rows = invoiceIds.length === 0 ? [] : await db.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: { in: [...invoiceIds] }, status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] } }, select: { ...CREDIT_COLUMNS, creditOf: { select: { currency: true } } }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }] })
  const other = await contradicted(db, [...new Set(rows.map((row) => row.companyId))])
  const by = new Map<string, OpenCredit[]>()
  for (const row of rows) by.set(row.creditOfId!, [...(by.get(row.creditOfId!) ?? []), { id: row.id, number: row.number, amount: Math.abs(payableOf(row)), currency: row.currency, hasYes: row.status === 'APPROVED' && !other.has(row.id) && row.currency === row.creditOf?.currency, named: true }])
  const invoices = invoiceIds.length === 0 ? [] : await db.supplierInvoice.findMany({ where: { id: { in: [...invoiceIds] }, kind: 'INVOICE' }, select: { id: true, companyId: true, partyId: true, currency: true } })
  const nameless = await namelessCreditsOf(db, invoices)
  for (const invoice of invoices) {
    const own = nameless.get(sideOf(invoice)) ?? []
    if (own.length > 0) by.set(invoice.id, [...(by.get(invoice.id) ?? []), ...own.map((credit) => ({ ...credit, hasYes: false, named: false }))])
  }
  return by
}

/** What is transferred for an invoice: its credit notes with a yes off, never less than nothing. */
export const transferOf = (invoice: { readonly grossTotal: number; readonly withholdingAmount: number | null }, credits: readonly { readonly amount: number; readonly hasYes: boolean }[]): number => {
  const off = credits.filter((credit) => credit.hasYes).reduce((sum, credit) => sum + credit.amount, 0)
  const all = payableOf(invoice)
  return off <= all ? all - off : all
}

/** What the credit notes with a yes take off an invoice. */
export const creditsOffOf = (credits: readonly { readonly amount: number; readonly hasYes: boolean }[] | undefined): number => (credits ?? []).filter((credit) => credit.hasYes).reduce((sum, credit) => sum + credit.amount, 0)

/**
 * A credit note got its yes, or lost it: what a list that is still a draft pays for its invoice follows. (An approved list may be at the bank:
 * it keeps its sum, and the credit note stays open.) A list whose invoice it covers whole loses that line: nothing is transferred for it.
 */
export async function refreshDraftLines(tools: CommandTools, credited: { readonly id: string; readonly companyId: string } | null): Promise<void> {
  if (!credited) return
  const { tx } = tools
  const where = { supplierInvoiceId: credited.id, proposal: { status: 'DRAFT' as const } }
  if ((await tx.paymentProposalLine.count({ where })) === 0) return
  await lockProposals(tools, credited.companyId)
  const invoice = await tx.supplierInvoice.findUnique({ where: { id: credited.id }, select: { grossTotal: true, withholdingAmount: true } })
  if (!invoice) return
  const off = creditsOffOf((await openCreditsOf(tx, [credited.id])).get(credited.id))
  for (const line of await tx.paymentProposalLine.findMany({ where, select: { id: true, amount: true, discountAmount: true, proposalId: true, proposal: { select: { id: true, companyId: true, weekStart: true } } }, orderBy: { id: 'asc' } })) {
    const amounts = lineAmounts(invoice, line.discountAmount, off)
    if (amounts && amounts.amount === line.amount) continue
    if (amounts) await tx.paymentProposalLine.update({ where: { id: line.id }, data: { amount: amounts.amount, version: { increment: 1 }, updatedAt: tools.now }, select: { id: true } })
    else await tx.paymentProposalLine.delete({ where: { id: line.id }, select: { id: true } })
    await tx.paymentProposal.update({ where: { id: line.proposalId }, data: { version: { increment: 1 } }, select: { id: true } })
    const lines = await tx.paymentProposalLine.count({ where: { proposalId: line.proposalId } })
    tools.audit({ action: 'payables.proposals.lines', recordType: PROPOSAL_RECORD, recordId: line.proposalId, companyId: line.proposal.companyId, after: { lines, invoiceId: credited.id, why: amounts ? 'a credit note changed what is paid' : 'its credit notes cover it' } })
    proposalChanged(tools, line.proposal, 'DRAFT', 'LINES_CHANGED', { lines, held: await tx.paymentProposalLine.count({ where: { proposalId: line.proposalId, supplierBankAccountId: null } }) })
  }
}

/** A credit note an approved list counted: its yes stays, and it is not settled alone, until that list is paid or sent back. */
export async function keptByApprovedList(db: Reader, credit: Pick<InvoiceRow, 'kind' | 'creditOfId' | 'number'> & { readonly approvedAt: Date | null }): Promise<void> {
  if (credit.kind !== 'CREDIT_NOTE' || !credit.creditOfId || !credit.approvedAt) return
  const line = await db.paymentProposalLine.findFirst({ where: { supplierInvoiceId: credit.creditOfId, proposal: { status: 'APPROVED', approvedAt: { gte: credit.approvedAt } } }, select: { proposal: { select: { weekStart: true } } } })
  if (line) throw new RefusedError([{ code: 'IN_PAYMENT_LIST', ...inWords(`Credit note ${credit.number} is taken off in the payment list of the week of ${line.proposal.weekStart.toISOString().slice(0, 10)}, which has its yes: send that list back first.`, `La nota di credito ${credit.number} è già detratta nella lista dei pagamenti della settimana del ${line.proposal.weekStart.toISOString().slice(0, 10)}, che ha il suo sì: prima rimanda indietro la lista.`) }])
}

/** The credit notes an approved list took off an invoice, settled with it: those that had their yes when the list got its own. */
export async function settleCountedCredits(tools: CommandTools, invoiceId: string, off: number, list: { readonly id: string; readonly approvedAt: Date | null }, paid: { readonly paidOn: string; readonly paymentRef: string }): Promise<string[]> {
  if (off <= 0) return []
  const { currency } = await tools.tx.supplierInvoice.findUniqueOrThrow({ where: { id: invoiceId }, select: { currency: true } })
  const credits = await tools.tx.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoiceId, currency, status: 'APPROVED', ...(list.approvedAt ? { approvedAt: { lte: list.approvedAt } } : {}) }, select: CREDIT_COLUMNS, orderBy: [{ approvedAt: 'asc' }, { id: 'asc' }] })
  const settled: string[] = []
  let left = off
  for (const credit of credits) {
    const amount = Math.abs(payableOf(credit))
    if (amount > left) continue
    left -= amount
    await settleCredit(tools, credit, invoiceId, paid)
    settled.push(credit.id)
  }
  return settled
}

/** Out of a list that is still a draft; refused while an approved one holds it. */
export async function outOfDraftLists(tools: CommandTools, invoice: InvoiceRow): Promise<void> {
  const { tx } = tools
  const held = { supplierInvoiceId: invoice.id, proposal: { status: { in: ['DRAFT' as const, 'APPROVED' as const] } } }
  if ((await tx.paymentProposalLine.count({ where: held })) === 0) return
  await lockProposals(tools, invoice.companyId)
  for (const line of await tx.paymentProposalLine.findMany({ where: held, select: { id: true, proposalId: true, proposal: { select: { id: true, companyId: true, weekStart: true, status: true } } }, orderBy: { id: 'asc' } })) {
    if (line.proposal.status === 'APPROVED') {
      throw new RefusedError([{ code: 'IN_PAYMENT_LIST', ...inWords(`Invoice ${invoice.number} is in the payment list of the week of ${line.proposal.weekStart.toISOString().slice(0, 10)}, which has its yes: say it paid there, or send the list back first.`, `La fattura ${invoice.number} è nella lista dei pagamenti della settimana del ${line.proposal.weekStart.toISOString().slice(0, 10)}, che ha il suo sì: di’ lì che è pagata, o prima rimanda indietro la lista.`) }])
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

/**
 * Its credit notes settled with it. `whole`: the person pays the invoice as it is; what still waits stays open. `left`: the money left the bank
 * already, so nothing is asked any more: the credit notes with a yes were taken off, the others stay open.
 */
export async function takeCreditsOff(tools: CommandTools, invoice: InvoiceRow, paid: { readonly paidOn: string; readonly paymentRef: string; readonly whole: boolean; readonly left?: boolean | undefined }): Promise<string[]> {
  const { tx } = tools
  if (invoice.kind !== 'INVOICE' || paid.whole) return []
  const credits = await tx.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoice.id, status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] } }, select: CREDIT_COLUMNS, orderBy: { id: 'asc' } })
  const doubted = await contradicted(tx, credits.length === 0 ? [] : [invoice.companyId])
  if (paid.left) {
    const off = credits.filter((credit) => credit.status === 'APPROVED' && credit.currency === invoice.currency && !doubted.has(credit.id))
    for (const credit of off) await settleCredit(tools, credit, invoice.id, paid)
    return off.map((credit) => credit.id)
  }
  const other = credits.find((credit) => credit.currency !== invoice.currency)
  if (other) throw new RefusedError([{ code: 'CREDIT_NOTE_WAITS', ...inWords(`Credit note ${other.number} is in ${other.currency} and invoice ${invoice.number} in ${invoice.currency}: take the invoice off the credit note, or pay the invoice whole.`, `La nota di credito ${other.number} è in ${other.currency} e la fattura ${invoice.number} in ${invoice.currency}: togli la fattura dalla nota di credito, o paga la fattura intera.`) }])
  const waiting = credits.find((credit) => credit.status !== 'APPROVED')
  if (waiting) throw new RefusedError([{ code: 'CREDIT_NOTE_WAITS', ...inWords(`Credit note ${waiting.number} for invoice ${invoice.number} has no yes yet: say yes to it first, or pay the invoice whole.`, `La nota di credito ${waiting.number} per la fattura ${invoice.number} non ha ancora il sì: prima dille di sì, o paga la fattura intera.`) }])
  const doubt = credits.find((credit) => doubted.has(credit.id))
  if (doubt) throw new RefusedError([{ code: 'CREDIT_NOTE_WAITS', ...inWords(`The tax office says something else than the file that credit note ${doubt.number} came from: settle that in the inbox first, or pay invoice ${invoice.number} whole.`, `Della nota di credito ${doubt.number}, venuta da un file, l’Agenzia delle Entrate dice altro: prima sistema questo tra le fatture in arrivo, o paga la fattura ${invoice.number} intera.`) }])
  const [nameless] = (await namelessCreditsOf(tx, [invoice])).get(sideOf(invoice)) ?? []
  if (nameless) throw new RefusedError([{ code: 'CREDIT_NOTE_WAITS', ...inWords(`Credit note ${nameless.number} of this supplier is open and comes off no invoice: say which one it is for, or pay invoice ${invoice.number} whole.`, `La nota di credito ${nameless.number} di questo fornitore è aperta e non dice per quale fattura è: scrivilo, o paga la fattura ${invoice.number} intera.`) }])
  if (credits.reduce((sum, credit) => sum + Math.abs(payableOf(credit)), 0) > payableOf(invoice)) throw new RefusedError([{ code: 'CREDITS_OVER', ...inWords(`The credit notes for invoice ${invoice.number} are more than the invoice: settle them with the supplier, or pay the invoice whole.`, `Le note di credito per la fattura ${invoice.number} sono più della fattura: mettiti d’accordo con il fornitore, o paga la fattura intera.`) }])
  for (const credit of credits) await settleCredit(tools, credit, invoice.id, paid)
  return credits.map((credit) => credit.id)
}

type CreditRow = Prisma.SupplierInvoiceGetPayload<{ select: typeof CREDIT_COLUMNS }>
/** One credit note settled with a payment that was made less it already: its claim's sum was kept back (./to-pay/claims.ts). */
export async function settleCreditOf(tools: CommandTools, creditId: string, invoiceId: string, paid: { readonly paidOn: string; readonly paymentRef: string }): Promise<void> {
  await settleCredit(tools, await tools.tx.supplierInvoice.findUniqueOrThrow({ where: { id: creditId }, select: CREDIT_COLUMNS }), invoiceId, paid)
}

async function settleCredit(tools: CommandTools, credit: CreditRow, invoiceId: string, paid: { readonly paidOn: string; readonly paymentRef: string }): Promise<void> {
  // Only one that is still open: somebody may have said at this very moment that the supplier sent its money back.
  const { count } = await tools.tx.supplierInvoice.updateMany({ where: { id: credit.id, status: 'APPROVED' }, data: { status: 'PAID', paidOn: new Date(`${paid.paidOn}T00:00:00.000Z`), paymentRef: paid.paymentRef, version: { increment: 1 } } })
  if (count === 0) throw new RefusedError([{ code: 'CREDIT_CHANGED', ...inWords(`Credit note ${credit.number} changed meanwhile: look again.`, `La nota di credito ${credit.number} è cambiata proprio ora: guarda di nuovo.`) }])
  const { version } = await tools.tx.supplierInvoice.findUniqueOrThrow({ where: { id: credit.id }, select: { version: true } })
  tools.audit({ action: 'payables.pay', recordType: RECORD, recordId: credit.id, companyId: credit.companyId, before: { status: 'APPROVED' }, after: { step: version, status: 'PAID', paidOn: paid.paidOn, paymentRef: paid.paymentRef, takenOff: invoiceId } })
  said(tools, credit, { paidOn: paid.paidOn })
}

/** The credit notes of an invoice, taken first of all, before the claims and the payment lists: the order everybody takes them in (a press on a credit note holds its own row already). */
export const lockCredits = async (tools: Pick<CommandTools, 'tx'>, invoiceId: string): Promise<void> => {
  await holdCreditNotes(tools.tx, [invoiceId])
}

/** The invoice's payment is taken back: the credit notes settled with it are open again too, whatever day they were settled on. */
export async function putCreditsBack(tools: CommandTools, invoice: InvoiceRow, reason: string): Promise<void> {
  if (invoice.kind !== 'INVOICE' || invoice.paidOn === null) return
  const credits = await tools.tx.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoice.id, status: 'PAID' }, select: CREDIT_COLUMNS, orderBy: { id: 'asc' } })
  const withIt = await settledWithInvoice(tools.tx, [invoice], credits)
  for (const credit of credits.filter((entry) => withIt.has(entry.id))) {
    await tools.tx.supplierInvoice.update({ where: { id: credit.id }, data: { status: 'APPROVED', paidOn: null, paymentRef: null, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'payables.takeBackPaid', recordType: RECORD, recordId: credit.id, companyId: credit.companyId, reason, before: { status: 'PAID' }, after: { status: 'APPROVED', takenOff: invoice.id } })
    said(tools, credit, null)
  }
}

interface Settled {
  readonly id: string
  readonly paidOn: Date | null
  readonly paymentRef: string | null
}

/**
 * Which of these settled credit notes went off in the payment of their invoice (their ids): they go back with that payment, never alone. Their own
 * history says it, not the day and the words: the supplier may send the money back on the same day with the same words, and the credit note of a
 * claim that was kept back is settled later than its payment. One without a history (it was brought in from another program) is asked by its day
 * and its words.
 */
export async function settledWithInvoice(db: Reader, invoices: readonly (Settled & { readonly status: string })[], credits: readonly (Settled & { readonly creditOfId: string | null })[]): Promise<Set<string>> {
  const paid = new Map(invoices.filter((invoice) => invoice.status === 'PAID').map((invoice) => [invoice.id, invoice]))
  const asked = credits.filter((credit) => credit.creditOfId !== null && paid.has(credit.creditOfId))
  if (asked.length === 0) return new Set()
  const rows = await db.auditLog.findMany({ where: { recordType: RECORD, recordId: { in: asked.map((credit) => credit.id) }, action: 'payables.pay' }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, after: true } })
  const last = new Map(inOrder(rows).map((row) => [row.recordId, (row.after ?? {}) as { takenOff?: unknown }]))
  const withIt = asked.filter((credit) => {
    const said = last.get(credit.id)
    const invoice = paid.get(credit.creditOfId!)!
    return said ? said.takenOff === invoice.id : invoice.paidOn?.getTime() === credit.paidOn?.getTime() && invoice.paymentRef === credit.paymentRef
  })
  return new Set(withIt.map((credit) => credit.id))
}
