import type { BusinessDate } from '../../core/time'
import type { MatchStatus } from '../match'
import type { InvoiceStatus } from '../rules'

/**
 * What the company must pay (pure): where an open supplier invoice stands for a person who pays, and in which part of the list it lies.
 *
 *   RIGHT          approved: pay it in the bank, then say so
 *   SAY_YES        it is as ordered (or without an order) and waits for a person's yes; SECOND_YES: one yes stands, a large one needs two
 *   DIFFERENT      it asks more or other than was ordered or received: take the difference, or say no
 *   GOODS          the goods on it have not all arrived
 *   NO_ORDER_YET   nobody has said yet which order it is for
 *   SAID_NO        said no to: the supplier's credit note is awaited
 *
 *   This week      approved, due by the week's end (what is past its day too, and what names no day)
 *   Look first     everything that is not approved yet
 *   Later          approved, due after this week
 */

export const TO_PAY_STATES = ['RIGHT', 'SAY_YES', 'SECOND_YES', 'DIFFERENT', 'GOODS', 'NO_ORDER_YET', 'SAID_NO'] as const
export type ToPayState = (typeof TO_PAY_STATES)[number]
export const TO_PAY_PARTS = ['WEEK', 'LOOK', 'LATER'] as const
export type ToPayPart = (typeof TO_PAY_PARTS)[number]

export interface ToPayFacts {
  readonly status: InvoiceStatus
  readonly matchStatus: MatchStatus
  /** Differences outside the tolerance nobody took yet. */
  readonly unaccepted: number
  /** The first of two yeses stands. */
  readonly firstYes: boolean
}

/** Where an open invoice stands; null: nothing to pay (paid, voided). */
export function toPayStateOf(invoice: ToPayFacts): ToPayState | null {
  if (invoice.status === 'APPROVED') return 'RIGHT'
  if (invoice.status === 'DISPUTED') return 'SAID_NO'
  if (invoice.status !== 'RECEIVED') return null
  if (invoice.matchStatus === 'PENDING') return 'NO_ORDER_YET'
  if (invoice.matchStatus === 'WAITING_GOODS') return 'GOODS'
  if (invoice.unaccepted > 0) return 'DIFFERENT'
  return invoice.firstYes ? 'SECOND_YES' : 'SAY_YES'
}

export function toPayPartOf(state: ToPayState, dueDate: BusinessDate | null, weekEnds: BusinessDate): ToPayPart {
  if (state !== 'RIGHT') return 'LOOK'
  return dueDate === null || dueDate <= weekEnds ? 'WEEK' : 'LATER'
}

/** What the bank paid beside what the invoice asks: the same (whole, or with its credit notes off), more, or less. */
export const LINE_BESIDE = ['FITS', 'MORE', 'LESS'] as const
export type LineBeside = (typeof LINE_BESIDE)[number]
export const lineBeside = (paid: number, asks: { readonly transfer: number; readonly whole: number }): LineBeside => (bankFits(paid, asks) ? 'FITS' : paid > asks.whole ? 'MORE' : 'LESS')

/**
 * What an accepted line of the bank does to the supplier's invoice it names: PAID (with it); PAID_BEFORE (it was paid already); WAITS_YES
 * (nobody said yes to it yet); AMOUNT (the bank moved another amount); NO_RIGHT (this person matches lines and does not pay suppliers).
 */
export const LINE_PAYS = ['PAID', 'PAID_BEFORE', 'WAITS_YES', 'AMOUNT', 'NO_RIGHT'] as const
export type LinePays = (typeof LINE_PAYS)[number]

/**
 * How a movement of the bank fits an open invoice it seems to have paid: what is transferred for it (its credit notes off), the whole invoice
 * (they stay open), or neither (null: a person looks at the two).
 */
export const bankFits = (paid: number, invoice: { readonly transfer: number; readonly whole: number }): 'TRANSFER' | 'WHOLE' | null => (paid === invoice.transfer ? 'TRANSFER' : paid === invoice.whole ? 'WHOLE' : null)

/** The order of a part: the day it is to pay first, one without a day last, then its number. */
export const byDueDay = (a: { readonly dueDate: string | null; readonly number: string }, b: { readonly dueDate: string | null; readonly number: string }): number =>
  a.dueDate === b.dueDate ? a.number.localeCompare(b.number, 'en') : a.dueDate === null ? 1 : b.dueDate === null ? -1 : a.dueDate < b.dueDate ? -1 : 1
