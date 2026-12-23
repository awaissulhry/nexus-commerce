import type { Prisma } from '@nexus/factory-db'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { DEPOSIT_PAYMENT_CONDITION, instalmentsOf } from '@nexus/factory-domain/sales/terms/terms'
// B-W2b-396 (FIN-076): the Italian due-date conventions agreed with the customer (end of month, skipped months).
import { conventionsOf, invoiceDueUnder } from '@nexus/factory-domain/money/terms/due-dates'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { ValidationError } from '@nexus/factory-domain/core/errors'
import { companyAccountsOf } from '../../platform/documents/accounts'
import type { PaymentInput } from './drafts'
import { paymentTermsOf } from './facts'
import type { Reader } from './store'

/**
 * An invoice's payment terms (B-W2a-54; B-W2a-19's terms library, FIN-075; FatturaPA DatiPagamento): Invoice.paymentTerms
 * holds { condition, installments, source }, `source` saying where they come from so a new total (a line changed) and the
 * issue (the invoice's own date) make them again the same way:
 *
 *   MANUAL    the office's own (the W1 `payment` input): one instalment of the whole amount (TP02), its method, due date
 *             and IBAN as typed (one of the company's own accounts). A stored W1 row without a source reads as this.
 *   TERMS     a payment terms entry of the library: the order's (SalesOrder.paymentTermsId, kept as sold) when the
 *             invoice bills one order, else the customer's (Party.paymentTermsId): factory-domain sales/terms
 *             invoiceDueOf — the instalments counted from the invoice's date (B-W2b-396: under the terms' conventions,
 *             money/terms/due-dates: from the end of the month, skipped months moved to the next), their shares among themselves (TP01 for
 *             several, TP02 for one; terms that ask everything before the invoice leave one instalment due on its day),
 *             the company's IBAN on a bank transfer (MP05), and the early-payment discount as the terms state it (kept
 *             in the JSON only: FatturaPA ScontoPagamentoAnticipato is an amount, and its base is the accountant's).
 *   ADVANCE   a deposit invoice (TD02): TP03, one instalment of the whole amount, due the day it was paid.
 * A total of 0 or less asks nothing: no instalment (the file then has no DatiPagamento).
 */

export type TermsSource =
  | { readonly kind: 'MANUAL'; readonly method: string; readonly dueDate: string | null; readonly iban: string | null }
  | { readonly kind: 'TERMS'; readonly termsId: string }
  | { readonly kind: 'ADVANCE'; readonly method: string; readonly paidOn: string }

const METHOD = /^MP(0[1-9]|1[0-9]|2[0-3])$/

/** The office's payment input as a source (null: no terms). */
const sourceOfPayment = (payment: PaymentInput | null): TermsSource | null =>
  payment === null ? null : { kind: 'MANUAL', method: payment.method ?? 'MP05', dueDate: payment.dueDate ?? null, iban: payment.iban ? payment.iban.replace(/\s+/g, '').toUpperCase() : null }

/** Where a stored invoice's terms came from: its `source`, else (a W1 row) the office's own from its first instalment. */
export function storedSourceOf(stored: unknown): TermsSource | null {
  if (!stored || typeof stored !== 'object') return null
  const source = (stored as { source?: Record<string, unknown> }).source
  if (source && typeof source === 'object') {
    if (source.kind === 'TERMS' && typeof source.termsId === 'string' && isUuid(source.termsId)) return { kind: 'TERMS', termsId: source.termsId }
    if (source.kind === 'ADVANCE' && typeof source.method === 'string' && METHOD.test(source.method) && typeof source.paidOn === 'string') return { kind: 'ADVANCE', method: source.method, paidOn: source.paidOn }
    if (source.kind === 'MANUAL' && typeof source.method === 'string' && METHOD.test(source.method)) {
      return { kind: 'MANUAL', method: source.method, dueDate: typeof source.dueDate === 'string' ? source.dueDate : null, iban: typeof source.iban === 'string' ? source.iban : null }
    }
  }
  const first = paymentTermsOf(stored)?.installments[0]
  return first ? { kind: 'MANUAL', method: first.method, dueDate: first.dueDate ?? null, iban: first.iban ?? null } : null
}

export const STRANGE_ACCOUNT = "This is no account of the company: an invoice asks to pay to the company's own. Who may change that account changes it with the company."

/** Whether an account is one of the company's own: what an invoice asks its customer to pay to. */
export const ownAccount = async (db: Reader, companyId: string, iban: string): Promise<boolean> => (await companyAccountsOf(db, companyId)).includes(iban.replace(/\s+/g, '').toUpperCase())

/**
 * The office's payment input as a source, its account checked: an invoice asks to pay to an account of the company. Another one is not
 * typed on an invoice, by nobody; who may change the company's account changes it there (companies.bank.manage, with a fresh code).
 */
export async function sourceTyped(db: Reader, companyId: string, payment: PaymentInput | null): Promise<TermsSource | null> {
  const source = sourceOfPayment(payment)
  if (source?.kind === 'MANUAL' && source.iban && !(await ownAccount(db, companyId, source.iban))) throw new ValidationError(STRANGE_ACCOUNT, [{ path: 'body/payment/iban', message: STRANGE_ACCOUNT }])
  return source
}

/** The library terms each of these orders is paid by: its own, else the customer's; '' where neither names any. */
export async function termsOfOrders(db: Reader, orderIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(orderIds.filter((id) => isUuid(id)))]
  const rows = ids.length === 0 ? [] : await db.salesOrder.findMany({ where: { id: { in: ids } }, select: { id: true, paymentTermsId: true, party: { select: { paymentTermsId: true } } } })
  return new Map(rows.map((row) => [row.id, row.paymentTermsId ?? row.party.paymentTermsId ?? '']))
}

/** The library terms an invoice takes: its orders' (when they all have the same), else the customer's. */
export async function orderTermsSource(db: Reader, of: { readonly salesOrderId: string | null; readonly orderIds?: readonly string[]; readonly partyId: string }): Promise<TermsSource | null> {
  const terms = new Set((await termsOfOrders(db, of.orderIds ?? (of.salesOrderId ? [of.salesOrderId] : []))).values())
  const [only] = terms
  if (terms.size === 1 && only) return { kind: 'TERMS', termsId: only }
  const party = await db.party.findUnique({ where: { id: of.partyId }, select: { paymentTermsId: true } })
  return party?.paymentTermsId ? { kind: 'TERMS', termsId: party.paymentTermsId } : null
}

/** Invoice.paymentTerms for a total of `gross` (minor units) issued on `day`, from `source`; null: none. */
export async function termsJsonOf(db: Reader, companyId: string, source: TermsSource | null, gross: number, day: BusinessDate): Promise<Prisma.InputJsonValue | null> {
  if (source === null) return null
  if (source.kind === 'MANUAL') {
    return {
      condition: 'TP02',
      installments: [{ method: source.method, amount: gross, ...(source.dueDate ? { dueDate: source.dueDate } : {}), ...(source.iban ? { iban: source.iban } : {}) }],
      source,
    }
  }
  if (source.kind === 'ADVANCE') {
    return { condition: DEPOSIT_PAYMENT_CONDITION, installments: gross > 0 ? [{ method: source.method, amount: gross, dueDate: source.paidOn }] : [], source }
  }
  const row = await db.paymentTerms.findUnique({ where: { id: source.termsId }, select: { code: true, method: true, instalments: true, earlyPaymentDiscountPct: true, earlyPaymentDays: true, fromEndOfMonth: true, skipMonths: true } })
  if (!row) return null
  const due = invoiceDueUnder(
    { method: row.method, instalments: instalmentsOf(row.instalments), earlyPaymentDiscountPct: row.earlyPaymentDiscountPct === null ? null : decimalText(row.earlyPaymentDiscountPct.toString()), earlyPaymentDays: row.earlyPaymentDays, ...conventionsOf(row) },
    day,
    Math.max(0, gross),
  )
  const company = due.method === 'MP05' ? await db.company.findUnique({ where: { id: companyId }, select: { iban: true } }) : null
  const iban = company?.iban ? company.iban.replace(/\s+/g, '').toUpperCase() : null
  // A share that rounds to nothing (a cent split in two) is no instalment: TP01 needs two or more.
  const installments = gross > 0 ? due.instalments.filter((item) => item.amount > 0).map((item) => ({ method: due.method, amount: item.amount, dueDate: item.dueDate, ...(iban ? { iban } : {}) })) : []
  return {
    condition: installments.length > 1 ? 'TP01' : 'TP02',
    installments,
    source: { kind: 'TERMS', termsId: source.termsId, code: row.code },
    ...(due.earlyPayment ? { earlyPayment: due.earlyPayment } : {}),
  }
}
