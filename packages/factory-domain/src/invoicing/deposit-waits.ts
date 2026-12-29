import type { BusinessDate } from '../core/time'
import { addDays, daysBetween, DUE_SOON_DAYS, IMMEDIATE_INVOICE_DAYS, type DeadlineState } from './from-shipment/deadlines'

/**
 * A paid deposit whose invoice is not made: by which day it must go, what it waits for, and when the worker looks at it anew. The page
 * Invoices, the page Today and the order say the same (apps/factory-api modules/payments/deposit-waits.ts reads it once for all three).
 */

/** The days of an immediate invoice, from the day the money came: a deposit is invoiced as of the payment (DPR 633/1972 art. 6 c.4, art. 21 c.4). */
export function depositInvoiceDeadline(paidOn: BusinessDate, today: BusinessDate): { readonly dueBy: BusinessDate; readonly daysLeft: number; readonly state: DeadlineState } {
  const dueBy = addDays(paidOn, IMMEDIATE_INVOICE_DAYS)
  const daysLeft = daysBetween(today, dueBy)
  return { dueBy, daysLeft, state: daysLeft < 0 ? 'LATE' : daysLeft <= DUE_SOON_DAYS ? 'DUE_SOON' : 'OPEN' }
}

/** What a check said when it stopped the invoice: its code, the place it names, its sentence. */
export interface HeldProblem {
  readonly code: string
  readonly path: string
  readonly message: string
}
/** The same stop as before: the history does not say it a second time. */
export const sameProblems = (before: readonly HeldProblem[], now: readonly HeldProblem[]): boolean =>
  before.length === now.length && before.every((problem, index) => problem.code === now[index]!.code && problem.path === now[index]!.path && problem.message === now[index]!.message)

const CLOSED: readonly string[] = ['PERIOD_LOCKED', 'SOFT_LOCKED', 'HARD_LOCKED']
/** A closed month stopped it: by its code, or by the place it names (the issue says it on the day of the invoice, and nothing else does). */
export const monthClosed = (problems: readonly HeldProblem[]): boolean => problems.some((problem) => CLOSED.includes(problem.code) || problem.path === 'issueDate')

/**
 * Whether the worker asks again by itself. Not when a closed month stopped it: which day the invoice has is a person's word then, and a new try
 * would only find another day.
 */
export const askedAgain = (problems: readonly HeldProblem[]): boolean => !monthClosed(problems)

/** What a waiting deposit invoice needs, in one word: who is asked for it. */
export const DEPOSIT_WAITS_FOR = ['CUSTOMER_TAX', 'CUSTOMER', 'COMPANY', 'VAT', 'OTHER'] as const
export type DepositWaitsFor = (typeof DEPOSIT_WAITS_FOR)[number]
export function depositWaitsFor(problems: readonly HeldProblem[], vatFirst = false): DepositWaitsFor {
  if (vatFirst || problems.some((problem) => problem.code === 'VAT_DIFFERS' || problem.path.endsWith('/VAT_DIFFERS'))) return 'VAT'
  const [first] = problems
  if (!first) return 'OTHER'
  if (first.path === 'party/taxIdentity') return 'CUSTOMER_TAX'
  if (first.code.startsWith('PARTY_') || first.code === 'BUYER' || first.code === 'NO_VIES_PROOF' || /^(party|buyer|billTo)/.test(first.path)) return 'CUSTOMER'
  return first.code === 'SELLER' || first.code === 'SERIES' || /^(company|seller|numbering)/.test(first.path) ? 'COMPANY' : 'OTHER'
}

/** Of `count` deposits that wait, those the worker looks at in this minute: at most `most`, all of them in turn, so a long list starves nobody. */
export function turnOf<T>(rows: readonly T[], minute: number, most: number): readonly T[] {
  if (rows.length <= most) return rows
  const start = (minute * most) % rows.length
  return [...rows.slice(start), ...rows.slice(0, start)].slice(0, most)
}
