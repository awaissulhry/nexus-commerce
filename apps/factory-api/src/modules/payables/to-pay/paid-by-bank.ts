import { dayWords } from '@nexus/factory-domain/accounting/periods'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { asksTogether, lineBeside, samePayment, type LineBeside, type LineLeft, type LinePays } from '@nexus/factory-domain/payables/to-pay/rules'
import { PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import { ownReference } from '@nexus/factory-domain/payments/payments'
import { StaleVersionError, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { honourPeriodLocks, periodLockPreview } from '../../accounting/period-guard'
import type { LineRow } from '../../payments/bank/store'
import { paidInCommand } from '../approval'
import { lockCredits, openCreditsOf, putCreditsBack, transferOf } from '../pay-with'
import { dayOf, invoiceInCommand, RECORD, type InvoiceRow } from '../store'
import { bankSaysOf, namesSupplierInvoice } from './bank-says'
import { putClaimsBack, wentOutFor } from './claims'
import { groupToday } from '../../../core/today'

/**
 * A line of the bank accepted for a supplier's invoice IS its payment: the invoice is paid in the same command, on the day and with the words of
 * the bank, and both go back together. So nobody finds it "to pay" afterwards. It is not paid by the line, and the answer says why, while nobody
 * said yes to it (WAITS_YES), while a payment list with its yes holds it (IN_LIST), when the bank moved another amount (AMOUNT), when it is paid
 * already (PAID_BEFORE, or PAID_TWICE when that was another payment), or when the person may match lines and not pay suppliers (NO_RIGHT): "We must pay" says of each what the bank paid, and asks before anybody pays it again.
 */
export type { LinePays }
type PaidLine = Pick<LineRow, 'bookedOn' | 'valueOn' | 'bankReference'>
type LineFacts = Pick<LineRow, 'id' | 'amount' | 'bookedOn' | 'valueOn' | 'bankReference'>
/** What a line did with an invoice it names, as its page says it: its number, and the day it is (or was already) said paid. */
export interface PaidWithLine {
  readonly number: string
  readonly paidOn: string | null
  readonly did: LinePays
}

/** The invoices these matches name, their rows taken before the lines' (as "it is this one" on the invoice takes them), always in one order. */
export async function lockSupplierInvoices(tools: Pick<CommandTools, 'tx'>, ids: readonly (string | null)[]): Promise<void> {
  for (const id of [...new Set(ids.filter((entry): entry is string => entry !== null))].sort()) await tools.tx.$queryRaw`SELECT id FROM "SupplierInvoice" WHERE id = ${id}::uuid FOR UPDATE`
}

/** The match at the version read, taken for this change (after its invoice's row). */
export async function takeMatch(tools: Pick<CommandTools, 'tx'>, matchId: string, version: number): Promise<number> {
  const bumped = await tools.tx.bankMatch.updateMany({ where: { id: matchId, version }, data: { version: version + 1 } })
  if (bumped.count === 1) return version + 1
  const now = await tools.tx.bankMatch.findUnique({ where: { id: matchId }, select: { version: true } })
  throw new StaleVersionError('BankMatch', matchId, now?.version ?? 0, version)
}

const bump = async (tools: CommandTools, invoice: InvoiceRow): Promise<void> => {
  await tools.tx.supplierInvoice.update({ where: { id: invoice.id }, data: { version: { increment: 1 } }, select: { id: true } })
}

/** The day and the words a line of the bank pays an invoice with: a movement before the invoice's own day is written on that day. */
export const paidWithLine = (invoice: InvoiceRow, line: { readonly day: string; readonly reference: string | null }): { paidOn: string; paymentRef: string } => {
  const issued = invoice.issueDate.toISOString().slice(0, 10)
  return { paidOn: line.day < issued ? issued : line.day, paymentRef: line.reference?.trim() || ownReference(invoice.id) }
}

/** These invoices, in the order given, and what the bank paid beside what they ask together: one said paid already counts what was taken off it then. */
async function besideOf(tools: Pick<CommandTools, 'tx'>, invoiceIds: readonly string[], line: { readonly amount: number }): Promise<{ readonly invoices: InvoiceRow[]; readonly beside: LineBeside }> {
  const invoices: InvoiceRow[] = []
  for (const id of invoiceIds) invoices.push(await invoiceInCommand(tools.tx, id))
  const credits = await openCreditsOf(tools.tx, invoiceIds)
  const asks: { transfer: number; whole: number }[] = []
  for (const invoice of invoices) asks.push({ transfer: invoice.status === 'PAID' ? await wentOutFor(tools.tx, invoice) : transferOf(invoice, credits.get(invoice.id) ?? []), whole: payableOf(invoice) })
  return { invoices, beside: lineBeside(-line.amount, asksTogether(asks)) }
}
const numbersOf = (invoices: readonly InvoiceRow[]): string => invoices.map((invoice) => invoice.number).join(', ')

const OTHER_AMOUNT = {
  MORE: (numbers: string, several: boolean) => ({
    en: several ? `The bank paid more than invoices ${numbers} ask together: is one missing here?` : `The bank paid more than invoice ${numbers} asks: it may have paid two invoices at once. Look at the bank's words.`,
    it: several ? `La banca ha pagato più di quanto chiedono insieme le fatture ${numbers}: ne manca una?` : `La banca ha pagato più di quanto chiede la fattura ${numbers}: forse ha pagato due fatture insieme. Guarda le parole della banca.`,
  }),
  LESS: (numbers: string, several: boolean) => ({
    en: several ? `The bank paid less than invoices ${numbers} ask together: a part of them, or a credit note is missing here.` : `The bank paid less than invoice ${numbers} asks: a part of it, or a credit note is missing here.`,
    it: several ? `La banca ha pagato meno di quanto chiedono insieme le fatture ${numbers}: una parte, o qui manca una nota di credito.` : `La banca ha pagato meno di quanto chiede la fattura ${numbers}: una parte, o qui manca una nota di credito.`,
  }),
}
/** Another amount than the invoices ask is never matched without a word. */
export async function askOtherAmount(tools: Pick<CommandTools, 'tx'>, invoiceIds: readonly string[], line: { readonly amount: number }): Promise<void> {
  const { invoices, beside } = await besideOf(tools, invoiceIds, line)
  if (beside === 'FITS') return
  const words = OTHER_AMOUNT[beside](numbersOf(invoices), invoices.length > 1)
  throw new DomainError('conflict', words.en, [{ path: `refusal/BANK_PAID_${beside}`, message: words.en, words }])
}

/** After the acceptance, in its command: each invoice the line names is paid with it, when it can be. */
export async function payWithLines(tools: CommandTools, context: OfficeContext, invoiceIds: readonly string[], line: LineFacts, override: PeriodLockOverride | undefined): Promise<PaidWithLine[]> {
  // The credit notes of all of them first: a press on one of these holds it, and then asks for the payment lists.
  for (const id of [...invoiceIds].sort()) await lockCredits(tools, id)
  const did: PaidWithLine[] = []
  for (const id of invoiceIds) did.push(await payWithLine(tools, context, id, line, override))
  return did
}

/** After the acceptance, in its command: the invoice is paid with it, when it can be. */
async function payWithLine(tools: CommandTools, context: OfficeContext, invoiceId: string, line: LineFacts, override: PeriodLockOverride | undefined): Promise<PaidWithLine> {
  const invoice = await invoiceInCommand(tools.tx, invoiceId)
  const answer = (did: LinePays): PaidWithLine => ({ number: invoice.number, paidOn: dayOf(invoice.paidOn), did })
  if (invoice.status === 'PAID') {
    const others = await tools.tx.bankMatch.count({ where: { AND: [namesSupplierInvoice([invoice.id])], acceptedAt: { not: null }, reversedAt: null, bankLineId: { not: line.id } } })
    const near = [line.valueOn, line.bookedOn].some((day) => day !== null && samePayment(dayOf(invoice.paidOn)!, day.toISOString().slice(0, 10)))
    return answer(others > 0 || !near ? 'PAID_TWICE' : 'PAID_BEFORE')
  }
  if (invoice.status !== 'APPROVED') return answer('WAITS_YES')
  if (!can(actorOf(context), PAYABLES_PAY, { companyId: invoice.companyId, partyId: invoice.partyId })) return answer('NO_RIGHT')
  // The list says it is paid when it went: one that has its yes keeps its invoices.
  if (await inApprovedList(tools.tx, invoice.id)) return answer('IN_LIST')
  const says = (await bankSaysOf(tools.tx, [invoice])).get(invoice.id)
  if (!says?.accepted || says.fits === null) return answer('AMOUNT')
  await bump(tools, invoice)
  const paid = paidWithLine(invoice, says)
  await paidInCommand(tools, invoice, { ...paid, whole: says.whole, periodLockOverride: override }, says.lineId)
  return { number: invoice.number, paidOn: paid.paidOn, did: 'PAID' }
}

const inApprovedList = async (db: Pick<CommandTools, 'tx'>['tx'], invoiceId: string): Promise<boolean> => (await db.paymentProposalLine.count({ where: { supplierInvoiceId: invoiceId, proposal: { status: 'APPROVED' } } })) > 0

/**
 * Whether this line would stop a press of many: it would pay its invoice in a closed month, or the bank moved another amount. Such a line is left
 * out and named, and accepted alone (where the reason, or the word, is asked): a supplier's line never stops the customers' money.
 */
export async function lineLeftOut(tools: Pick<CommandTools, 'tx'>, context: OfficeContext, invoiceIds: readonly string[], line: LineFacts): Promise<{ readonly number: string; readonly why: LineLeft } | null> {
  const { invoices, beside } = await besideOf(tools, invoiceIds, line)
  if (beside !== 'FITS') return { number: numbersOf(invoices), why: 'AMOUNT' }
  const days = await groupToday(tools.tx, serverClock.now())
  const value = line.valueOn?.toISOString().slice(0, 10) ?? null
  for (const invoice of invoices) {
    if (invoice.status !== 'APPROVED' || !can(actorOf(context), PAYABLES_PAY, { companyId: invoice.companyId, partyId: invoice.partyId }) || (await inApprovedList(tools.tx, invoice.id))) continue
    const { paidOn } = paidWithLine(invoice, { day: value !== null && value <= days.of(invoice.companyId) ? value : line.bookedOn.toISOString().slice(0, 10), reference: line.bankReference })
    if (await periodLockPreview(tools.tx, { companyId: invoice.companyId, day: paidOn, refused: '' })) return { number: numbersOf(invoices), why: 'CLOSED_MONTH' }
  }
  return null
}

/** The way back of a "paid", inside a command: the day and the words go, the yes stays, and it is to pay again. */
export async function unpayInCommand(tools: CommandTools, invoice: InvoiceRow, reason: string, override: PeriodLockOverride | undefined, path: string): Promise<void> {
  const paidOn = dayOf(invoice.paidOn)!
  await honourPeriodLocks(tools, [{ companyId: invoice.companyId, day: paidOn, refused: `the payment of supplier invoice ${invoice.number} on ${dayWords(paidOn)} is not taken back`, path, record: { type: RECORD, id: invoice.id } }], override)
  const kept = invoice.kind === 'INVOICE' ? await putClaimsBack(tools, invoice, reason) : []
  // A credit note of a claim that was kept back may stand on another day, in another month: that one is asked for too.
  const others = kept.length === 0 ? [] : await tools.tx.supplierInvoice.findMany({ where: { id: { in: kept }, paidOn: { not: invoice.paidOn } }, select: { id: true, number: true, paidOn: true } })
  await honourPeriodLocks(tools, others.map((credit) => ({ companyId: invoice.companyId, day: dayOf(credit.paidOn)!, refused: `credit note ${credit.number} of ${dayWords(dayOf(credit.paidOn)!)} is not opened again`, path, record: { type: RECORD, id: credit.id } })), override)
  await putCreditsBack(tools, invoice, reason)
  await tools.tx.supplierInvoice.update({ where: { id: invoice.id }, data: { status: 'APPROVED', paidOn: null, paymentRef: null }, select: { id: true } })
  tools.audit({ action: 'payables.takeBackPaid', recordType: RECORD, recordId: invoice.id, companyId: invoice.companyId, reason, before: { status: 'PAID', paidOn, paymentRef: invoice.paymentRef }, after: { status: 'APPROVED' } })
  tools.emit({ type: 'supplier_invoice.payment_taken_back', subject: invoice.id, companyId: invoice.companyId, payload: { supplierInvoiceId: invoice.id, partyId: invoice.partyId, status: 'APPROVED', matchStatus: invoice.matchStatus } })
}

/**
 * A line taken back takes back the payment it made: the one on its day with its words. One a person wrote on another day, or with other words, is
 * another payment and stays. Refused for who may not pay suppliers: the invoice would stay "paid" with nothing behind it.
 */
export async function unpayWithLines(tools: CommandTools, context: OfficeContext, invoiceIds: readonly string[], line: PaidLine, reason: string, override: PeriodLockOverride | undefined): Promise<number> {
  let back = 0
  for (const id of invoiceIds) if (await unpayWithLine(tools, context, id, line, reason, override)) back += 1
  return back
}

async function unpayWithLine(tools: CommandTools, context: OfficeContext, invoiceId: string, line: PaidLine, reason: string, override: PeriodLockOverride | undefined): Promise<boolean> {
  const invoice = await invoiceInCommand(tools.tx, invoiceId)
  // The day it was written on: the bank's value day, or the day it was booked while the value day had not come.
  const ways = [line.valueOn, line.bookedOn].flatMap((day) => (day ? [paidWithLine(invoice, { day: day.toISOString().slice(0, 10), reference: line.bankReference })] : []))
  if (invoice.status !== 'PAID' || !ways.some((way) => way.paidOn === dayOf(invoice.paidOn) && way.paymentRef === invoice.paymentRef)) return false
  if (!can(actorOf(context), PAYABLES_PAY, { companyId: invoice.companyId, partyId: invoice.partyId })) {
    const words = { en: `This line paid supplier invoice ${invoice.number}: who may pay suppliers takes both back.`, it: `Questo movimento ha pagato la fattura ${invoice.number}: li riporta indietro chi può pagare i fornitori.` }
    throw new DomainError('conflict', words.en, [{ path: 'refusal/PAID_A_SUPPLIER', message: words.en, words }])
  }
  await bump(tools, invoice)
  await unpayInCommand(tools, invoice, reason, override, 'matchId')
  return true
}
