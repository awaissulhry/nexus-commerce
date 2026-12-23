import { dayWords } from '@nexus/factory-domain/accounting/periods'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { isDomainError } from '@nexus/factory-domain/core/errors'
import { PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import type { InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import { command, type CommandCaller } from '../../../core/command'
import { honourPeriodLocks } from '../../accounting/period-guard'
import { reverseMoneyOut } from '../../payments/matching/accept'
import { payInvoice } from '../approval'
import { detailInCommand, RefusedError } from '../invoices'
import { putCreditsBack } from '../pay-with'
import { dayOf, invoiceInCommand, officeInvoice, officeOf, RECORD } from '../store'
import type { DetailView } from '../views'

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

async function each<Done extends { readonly status: InvoiceStatus; readonly version: number }>(items: readonly PayItem[], key: string | undefined, act: (item: PayItem, key: string | undefined) => Promise<Done>) {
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
export async function payMany(caller: CommandCaller, input: { readonly items: readonly PayItem[]; readonly paidOn: string; readonly paymentRef?: string | null | undefined; readonly whole?: boolean | undefined; /** The bank has a payment for one already, and this is another one. */ readonly bankOther?: boolean | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string) {
  officeOf(caller)
  const results = await each(input.items, idempotencyKey, async (item, key) => (await payInvoice(caller, item.id, { version: item.version, paidOn: input.paidOn, paymentRef: input.paymentRef, whole: input.whole, bankOther: input.bankOther, periodLockOverride: input.periodLockOverride }, key)).invoice)
  return { results: results.map(({ done, ...row }) => ({ ...row, paid: done })), paid: results.filter((row) => row.done).length, refused: results.filter((row) => !row.done).length }
}

/** payables.pay: one wrong "paid" taken back. */
async function takeBackOne(caller: CommandCaller, item: PayItem, input: { readonly reason: string; readonly bankLine?: boolean | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, key: string | undefined): Promise<DetailView> {
  const { context } = await officeInvoice(caller, item.id, PAYABLES_PAY)
  const { result } = await command(caller, { name: 'payables.takeBackPaid', idempotencyKey: key, input: { invoiceId: item.id, ...input }, record: { type: RECORD, id: item.id, expectedVersion: item.version } }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, item.id)
    if (invoice.status !== 'PAID' || invoice.paidOn === null) throw new RefusedError([{ code: 'NOT_PAID', message: `Invoice ${invoice.number} is not paid: there is nothing to take back.` }])
    const line = await tools.tx.bankMatch.findFirst({ where: { supplierInvoiceId: item.id, acceptedAt: { not: null }, reversedAt: null }, select: { id: true } })
    if (line && input.bankLine) await reverseMoneyOut(tools, context, line.id, input.reason.trim())
    else if (line) throw new RefusedError([{ code: 'BANK_LINE', message: `The bank says invoice ${invoice.number} is paid: take the bank line back first.` }])
    const paidOn = dayOf(invoice.paidOn)!
    await honourPeriodLocks(tools, [{ companyId: invoice.companyId, day: paidOn, refused: `the payment of supplier invoice ${invoice.number} on ${dayWords(paidOn)} is not taken back`, path: 'body/items', record: { type: RECORD, id: item.id } }], input.periodLockOverride)
    await putCreditsBack(tools, invoice, input.reason.trim())
    await tools.tx.supplierInvoice.update({ where: { id: item.id }, data: { status: 'APPROVED', paidOn: null, paymentRef: null }, select: { id: true } })
    tools.audit({ action: 'payables.takeBackPaid', recordType: RECORD, recordId: item.id, companyId: invoice.companyId, reason: input.reason.trim(), before: { status: 'PAID', paidOn, paymentRef: invoice.paymentRef }, after: { status: 'APPROVED' } })
    tools.emit({ type: 'supplier_invoice.payment_taken_back', subject: item.id, companyId: invoice.companyId, payload: { supplierInvoiceId: item.id, partyId: invoice.partyId, status: 'APPROVED', matchStatus: invoice.matchStatus } })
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
