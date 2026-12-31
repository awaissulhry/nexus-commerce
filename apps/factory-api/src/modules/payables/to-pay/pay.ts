import { refreshDraftLines, settledWithInvoice } from '../pay-with'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { inWords, isDomainError } from '@nexus/factory-domain/core/errors'
import { PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import type { InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import { command, type CommandCaller } from '../../../core/command'
import { reverseMoneyOut } from '../../payments/matching/accept'
import { payInvoice } from '../approval'
import { detailInCommand, RefusedError } from '../invoices'
import { invoiceInCommand, invoiceRecord, officeInvoice, officeOf } from '../store'
import type { DetailView } from '../views'
import { invoicesOfMatch, namesSupplierInvoice } from './bank-says'
import { heldByKept } from './claims'
import { lockSupplierInvoices, unpayInCommand, unpayWithLines } from './paid-by-bank'

/**
 * Several approved supplier invoices said paid with one press, and a wrong "paid" taken back. Each invoice is its own command with its own
 * key: one that is refused (not approved, changed meanwhile, a closed month) says why and the others go on. Only an APPROVED invoice is
 * paid, so the yes of another person than the one who typed it in always stands before the money.
 *
 * Taken back (payables.pay, with why): the day and the bank's words go, the approval stays, and it is to pay again. Refused in words when
 * the day it was paid on lies in a closed month, and while a line of the bank says it is paid (that line is taken back first, or with it:
 * `bankLine`). In a
 * payment list that is paid it is taken back too: the list says what was sent, the invoice says whether the money left.
 */

export interface PayItem {
  readonly id: string
  readonly version: number
}
const refusalsOf = (error: unknown): { code: string; message: string }[] => {
  if (!isDomainError(error)) throw error
  if (error instanceof RefusedError) return error.issues.map((issue) => ({ code: issue.path.replace(/^refusal\//, ''), message: issue.message }))
  // A closed month and other rules name themselves in the issue's path ("period/SOFT_LOCKED"); else the error's own code.
  const named = error.issues?.map((issue) => issue.path.split('/').pop()!).find((code) => /^[A-Z][A-Z_]+$/.test(code))
  return [{ code: named ?? error.code.toUpperCase(), message: error.message }]
}

async function each<Item extends PayItem, Done extends { readonly status: InvoiceStatus; readonly version: number }>(items: readonly Item[], key: string | undefined, act: (item: Item, key: string | undefined) => Promise<Done>) {
  const results: { id: string; done: boolean; status: InvoiceStatus | null; version: number | null; refusals: { code: string; message: string }[] }[] = []
  for (const [index, item] of items.entries()) {
    try {
      const invoice = await act(item, key ? `${key}:${index}` : undefined)
      results.push({ id: item.id, done: true, status: invoice.status, version: invoice.version, refusals: [] })
    } catch (error) {
      results.push({ id: item.id, done: false, status: null, version: null, refusals: refusalsOf(error) })
    }
  }
  return results
}

/** POST /payables/invoices/pay */
export async function payMany(caller: CommandCaller, input: { readonly items: readonly (PayItem & { /** Claims whose sum is kept back from it now. */ readonly lessClaims?: readonly string[] | undefined })[]; readonly paidOn: string; readonly paymentRef?: string | null | undefined; readonly whole?: boolean | undefined; /** The bank has a payment for one already, and this is another one. */ readonly bankOther?: boolean | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string) {
  officeOf(caller)
  const results = await each(input.items, idempotencyKey, async (item, key) => (await payInvoice(caller, item.id, { version: item.version, paidOn: input.paidOn, paymentRef: input.paymentRef, whole: input.whole, bankOther: input.bankOther, lessClaims: item.lessClaims, periodLockOverride: input.periodLockOverride }, key)).invoice)
  return { results: results.map(({ done, ...row }) => ({ ...row, paid: done })), paid: results.filter((row) => row.done).length, refused: results.filter((row) => !row.done).length }
}

/** payables.pay: one wrong "paid" taken back. */
async function takeBackOne(caller: CommandCaller, item: PayItem, input: { readonly reason: string; readonly bankLine?: boolean | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, key: string | undefined): Promise<DetailView> {
  const { context } = await officeInvoice(caller, item.id, PAYABLES_PAY)
  const { result } = await command(caller, { name: 'payables.takeBackPaid', idempotencyKey: key, input: { invoiceId: item.id, ...input }, record: invoiceRecord(item.id, item.version) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, item.id)
    if (invoice.status !== 'PAID' || invoice.paidOn === null) throw new RefusedError([{ code: 'NOT_PAID', ...inWords(`Invoice ${invoice.number} is not paid: there is nothing to take back.`, `La fattura ${invoice.number} non è pagata: non c’è niente da annullare.`) }])
    // One that is settled with a payment its claim was kept back from goes back with that payment, never alone.
    await heldByKept(tools.tx, invoice)
    if (invoice.kind === 'CREDIT_NOTE' && invoice.creditOfId) {
      const bill = await tools.tx.supplierInvoice.findUnique({ where: { id: invoice.creditOfId }, select: { id: true, number: true, status: true, paidOn: true, paymentRef: true } })
      if (bill && (await settledWithInvoice(tools.tx, [bill], [invoice])).has(invoice.id)) throw new RefusedError([{ code: 'WITH_ITS_INVOICE', ...inWords(`Credit note ${invoice.number} was taken off when invoice ${bill.number} was paid: take that payment back, and it is open again.`, `La nota di credito ${invoice.number} è stata detratta quando hai pagato la fattura ${bill.number}: annulla quel pagamento, e torna aperta.`) }])
    }
    const match = await tools.tx.bankMatch.findFirst({ where: { AND: [namesSupplierInvoice([item.id])], acceptedAt: { not: null }, reversedAt: null }, select: { id: true, supplierInvoiceId: true, moreSupplierInvoiceIds: true } })
    if (match && !input.bankLine) throw new RefusedError([{ code: 'BANK_LINE', ...inWords(`The bank says invoice ${invoice.number} is paid: take the bank line back first.`, `La banca dice che la fattura ${invoice.number} è pagata: prima stacca il movimento della banca.`) }])
    if (match) {
      // One transfer for several: what the line paid goes back with it, all of them.
      const others = invoicesOfMatch(match).filter((id) => id !== item.id)
      await lockSupplierInvoices(tools, others)
      const line = await reverseMoneyOut(tools, context, match.id, input.reason.trim())
      await unpayWithLines(tools, context, others, line, input.reason.trim(), input.periodLockOverride)
    }
    await unpayInCommand(tools, invoice, input.reason.trim(), input.periodLockOverride, 'body/items')
    // A credit note that was marked by mistake comes off its invoice again, in a draft payment list too.
    if (invoice.kind === 'CREDIT_NOTE' && invoice.creditOfId) await refreshDraftLines(tools, { id: invoice.creditOfId, companyId: invoice.companyId })
    return { invoice: await detailInCommand(tools, item.id) }
  })
  return result.invoice
}

/** POST /payables/invoices/take-back */
export async function takeBackPaid(caller: CommandCaller, input: { readonly items: readonly PayItem[]; readonly reason: string; /** The bank line that says so goes back too: it is to match again. */ readonly bankLine?: boolean | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string) {
  officeOf(caller)
  const results = await each(input.items, idempotencyKey, (item, key) => takeBackOne(caller, item, { reason: input.reason, bankLine: input.bankLine, periodLockOverride: input.periodLockOverride }, key))
  return { results: results.map(({ done, ...row }) => ({ ...row, takenBack: done })), takenBack: results.filter((row) => row.done).length, refused: results.filter((row) => !row.done).length }
}
