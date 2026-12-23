import { dayWords } from '@nexus/factory-domain/accounting/periods'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { DomainError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { lineBeside, type LinePays } from '@nexus/factory-domain/payables/to-pay/rules'
import { PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import { ownReference } from '@nexus/factory-domain/payments/payments'
import { StaleVersionError, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { honourPeriodLocks } from '../../accounting/period-guard'
import { paidInCommand } from '../approval'
import { openCreditsOf, putCreditsBack, transferOf } from '../pay-with'
import { dayOf, invoiceInCommand, RECORD, type InvoiceRow } from '../store'
import { bankSaysOf } from './bank-says'

/**
 * A line of the bank accepted for a supplier's invoice IS its payment: the invoice is paid in the same command, on the day and with the words of
 * the bank, and both go back together. So nobody finds it "to pay" afterwards. It is not paid by the line, and the answer says why, while nobody
 * said yes to it (WAITS_YES), when the bank moved another amount (AMOUNT), when it is paid already (PAID_BEFORE), or when the person may match
 * lines and not pay suppliers (NO_RIGHT): "We must pay" says of each what the bank paid, and asks before anybody pays it again.
 */
export type { LinePays }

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

const OTHER_AMOUNT = {
  MORE: (number: string) => ({ en: `The bank paid more than invoice ${number} asks: it may have paid two invoices at once. Look at the bank's words.`, it: `La banca ha pagato più di quanto chiede la fattura ${number}: forse ha pagato due fatture insieme. Guarda le parole della banca.` }),
  LESS: (number: string) => ({ en: `The bank paid less than invoice ${number} asks: a part of it, or a credit note is missing here.`, it: `La banca ha pagato meno di quanto chiede la fattura ${number}: una parte, o qui manca una nota di credito.` }),
}
/** Another amount than the invoice asks is never matched without a word. */
export async function askOtherAmount(tools: Pick<CommandTools, 'tx'>, invoiceId: string, line: { readonly amount: number }): Promise<void> {
  const invoice = await invoiceInCommand(tools.tx, invoiceId)
  const beside = lineBeside(-line.amount, { transfer: transferOf(invoice, (await openCreditsOf(tools.tx, [invoiceId])).get(invoiceId) ?? []), whole: payableOf(invoice) })
  if (beside === 'FITS') return
  const words = OTHER_AMOUNT[beside](invoice.number)
  throw new DomainError('conflict', words.en, [{ path: `refusal/BANK_PAID_${beside}`, message: words.en, words }])
}

/** After the acceptance, in its command: the invoice is paid with it, when it can be. */
export async function payWithLine(tools: CommandTools, context: OfficeContext, invoiceId: string, override: PeriodLockOverride | undefined): Promise<LinePays> {
  const invoice = await invoiceInCommand(tools.tx, invoiceId)
  if (invoice.status === 'PAID') return 'PAID_BEFORE'
  if (invoice.status !== 'APPROVED') return 'WAITS_YES'
  if (!can(actorOf(context), PAYABLES_PAY, { companyId: invoice.companyId, partyId: invoice.partyId })) return 'NO_RIGHT'
  const says = (await bankSaysOf(tools.tx, [invoice])).get(invoice.id)
  if (!says?.accepted || says.fits === null) return 'AMOUNT'
  await bump(tools, invoice)
  await paidInCommand(tools, invoice, { ...paidWithLine(invoice, says), whole: says.amount === payableOf(invoice), periodLockOverride: override }, says.lineId)
  return 'PAID'
}

/** The way back of a "paid", inside a command: the day and the words go, the yes stays, and it is to pay again. */
export async function unpayInCommand(tools: CommandTools, invoice: InvoiceRow, reason: string, override: PeriodLockOverride | undefined, path: string): Promise<void> {
  const paidOn = dayOf(invoice.paidOn)!
  await honourPeriodLocks(tools, [{ companyId: invoice.companyId, day: paidOn, refused: `the payment of supplier invoice ${invoice.number} on ${dayWords(paidOn)} is not taken back`, path, record: { type: RECORD, id: invoice.id } }], override)
  await putCreditsBack(tools, invoice, reason)
  await tools.tx.supplierInvoice.update({ where: { id: invoice.id }, data: { status: 'APPROVED', paidOn: null, paymentRef: null }, select: { id: true } })
  tools.audit({ action: 'payables.takeBackPaid', recordType: RECORD, recordId: invoice.id, companyId: invoice.companyId, reason, before: { status: 'PAID', paidOn, paymentRef: invoice.paymentRef }, after: { status: 'APPROVED' } })
  tools.emit({ type: 'supplier_invoice.payment_taken_back', subject: invoice.id, companyId: invoice.companyId, payload: { supplierInvoiceId: invoice.id, partyId: invoice.partyId, status: 'APPROVED', matchStatus: invoice.matchStatus } })
}

/**
 * A line taken back takes back the payment it made: the one on its day with its words. One a person wrote on another day, or with other words, is
 * another payment and stays. Refused for who may not pay suppliers: the invoice would stay "paid" with nothing behind it.
 */
export async function unpayWithLine(tools: CommandTools, context: OfficeContext, invoiceId: string, line: { readonly bookedOn: Date; readonly valueOn: Date | null; readonly bankReference: string | null }, reason: string, override: PeriodLockOverride | undefined): Promise<boolean> {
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
