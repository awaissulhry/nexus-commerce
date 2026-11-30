import type { CollectState, CollectStepKind } from '@nexus/factory-domain/sales/orders/customer-worth'
import { word, type MoneyWord } from '../../../orders/record/money/word'
import { orderMoneyHref } from './doors'
import { isFailed, isReading, type MoneyTabInput } from './model'
import { collectAnchor } from './sections'
import { readProblem } from '../../../orders/model' // cm-fx2: the orders catalogue's own key of a failed read (its rule, never a literal here)

/**
 * owr-s2-32 step 5c (C-O10c; prototype rec.js:225 To collect — S2's answer (b): the design's face) — section 2, To collect (#collect):
 * ONE row per order IN WORK of this customer (the order-worth read: GET /sales/customers/:partyId/order-worth, its `collect`), oldest
 * first, as the design draws it: the order's picture, its number in bold, and one small line of its payment steps —
 *
 *   "Deposit € 168: open · On the invoice € 392: not due yet"
 *
 * each step named as the order's Money tab names it (`orders:moneyTab.plan.kind.*`), its amount with the price grain only, its state
 * by the order Money tab's rule (factory-domain customer-worth.ts collectStateOf; the design's "not due yet" for a step not asked yet).
 * The row OPENS that order's Money tab, where the design draws the payment acts (prototype rec.js:699 Record a payment, :711 Change the
 * payment step). Ten rows, then "Show n more rows" in place. Left out without payments.view or without the read (never 0).
 *
 * The acts today's rows had (F-CM-201), each checked against the office order's Money tab (orders/record/money/plan.ts, invoices.ts):
 *   moved there (the design draws them there)   Record a payment · Send the page… · Move due day… · Change the deposit… · Accept short
 *                                               (bank charges)… · Waive… · Record payment… on an invoice · Credit note… · Open {invoice} ›
 *   kept on the row, in its More actions menu   Promise to pay / dispute… (Finance's stop form: the order's Money tab has none — one item
 *   (the Owner's D12 rule)                      per open invoice of the order, receivables.reminders.manage + receivables.view) · Show
 *                                               in the thread · Copy link to this row
 */

/** The row's More actions menu: kept acts (never a payment act: those are on the order's Money tab). */
export type CollectItemId = 'stop' | 'show' | 'link'

/** An open invoice of the row's order, for Finance's stop form (use-money-windows.ts StopAsk['invoice']: the same shape). */
export interface StopInvoice {
  readonly id: string
  readonly number: string | null
  readonly dueDate: string | null
}

export interface CollectItem {
  readonly id: CollectItemId
  readonly label: MoneyWord
  /** The stop's invoice (Finance's stop form on it). */
  readonly invoice?: StopInvoice
}

export interface CollectStep {
  readonly kind: CollectStepKind
  readonly state: CollectState
  /** "Deposit € 168: open" — with the price grain; "Deposit: open" without it. */
  readonly words: MoneyWord
}

export interface CollectRow {
  /** Its address on this tab (`#cm-Order-<id>`). */
  readonly anchor: string
  readonly order: { readonly id: string; readonly number: string; readonly href: string }
  readonly currency: string
  readonly steps: readonly CollectStep[]
  readonly more: readonly CollectItem[]
}

export interface CollectModel {
  readonly reading: boolean
  /** The read failed: an `orders` problem key (the kit's PartFailed with its own Try again). */
  readonly problem: string | null
  readonly rows: readonly CollectRow[]
}

/** Ten rows at first (Z25 keeps To collect at 10), then "Show n more rows". */
export const COLLECT_SHOWN = 10

/**
 * "3 days late" · "today" · "in 2 d" (null: no due day) — the catalogue's own day words (Z30): the customer's `cell.daysLate` (10-design
 * §13.3) and the customers list's promise words (`customers-list prom.today`, `prom.in`), never a second word. (Payments & refunds' rows.)
 */
export function dayTagOf(late: number | null): { readonly word: MoneyWord; readonly tone: 'danger' | 'warning' | 'neutral' } | null {
  if (late === null) return null
  if (late > 0) return { word: word('cell.daysLate', { params: { count: late } }), tone: 'danger' }
  if (late === 0) return { word: word('customers-list:prom.today'), tone: 'warning' }
  return { word: word('customers-list:prom.in', { params: { days: -late } }), tone: 'neutral' }
}

/** One step's words: its kind as the order's Money tab names it, its amount (price grain only), its state. */
export function stepWordsOf(step: { readonly kind: CollectStepKind; readonly state: CollectState; readonly amount?: number | undefined }, price: boolean): MoneyWord {
  const kind = word(`orders:moneyTab.plan.kind.${step.kind}`)
  const state = word(`cm.collect.state.${step.state}`)
  return price && typeof step.amount === 'number' ? word('cm.collect.step', { money: { amount: step.amount }, words: { kind, state } }) : word('cm.collect.stepWords', { words: { kind, state } })
}

/** The section's model (pure). Left out (null) without payments.view or without the worth read. */
export function collectOf(input: MoneyTabInput, prefix: string): CollectModel | null {
  const part = input.worth ?? null
  if (!input.can.payments || !part) return null
  if (isReading(part)) return { reading: true, problem: null, rows: [] }
  if (isFailed(part) || !part.value) return { reading: false, problem: part.problem ?? readProblem(null), rows: [] }
  const can = input.can
  const openInvoices = (input.openItems?.value?.items ?? []).filter((item) => item.target === 'INVOICE')
  const rows = part.value.collect.map((order): CollectRow => {
    const steps = order.steps.map((step) => ({ kind: step.kind, state: step.state, words: stepWordsOf(step, can.price) }))
    // Kept on the row (the Owner's D12 rule): Finance's stop form, once per open invoice of THIS order (the order's Money tab has none).
    const stops: CollectItem[] =
      can.remindersManage && can.receivables
        ? openInvoices
            .filter((item) => item.orderId === order.orderId)
            .map((item) => ({ id: 'stop', label: word('cm.dot', { words: { first: word('cm.collect.stop'), second: word('cm.text', { params: { text: item.number ?? '' } }) } }), invoice: { id: item.id, number: item.number, dueDate: item.dueDate } }))
        : []
    return {
      anchor: collectAnchor(order.orderId),
      order: { id: order.orderId, number: order.number, href: orderMoneyHref(prefix, order.orderId, 'payments') },
      currency: order.currency,
      steps,
      more: [...stops, { id: 'show', label: word('record-frame:discuss.showInThread') }, { id: 'link', label: word('orders:moneyTab.menu.copyLinkRow') }],
    }
  })
  return { reading: false, problem: null, rows }
}
