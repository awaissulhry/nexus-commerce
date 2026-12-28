/**
 * Buying — where one order stands, in one place: its state, its group (the views and the strip), the mail, the supplier's
 * answer, whether it is late, the invoice, and THE next step. Pure: every page, the strip and Claude say the same.
 *
 *   to-send        the supplier does not have it: drafts, orders that wait for a yes, orders whose mail did not leave
 *   with-supplier  they have it, nothing has left them yet (also: they said no, or asked for another day)
 *   on-the-way     goods are moving or partly here     received     all is here     cancelled
 */
import { dayStart } from '../supply/inbound-arrivals-tiles.js'
import { taxOf } from './order-place.js'

export type OrderGroup = 'to-send' | 'with-supplier' | 'on-the-way' | 'received' | 'cancelled'
export type OrderState = 'draft' | 'waits_for_yes' | 'not_sent' | 'sent' | 'confirmed' | 'new_date' | 'declined' | 'on_the_way' | 'partly_received' | 'received' | 'cancelled'
/** `ready`: nothing was tried yet. `by_hand`: a person sent it, or it was sent before mails were kept. `no_mail`: a person chose to
 *  send the link. `change_not_told`: they have the order, but not its last change (no mail went, or it `change_failed`). */
export type MailWord = 'ready' | 'no_price' | 'no_mail' | 'change_not_told' | 'change_failed' | 'over_limit' | 'no_supplier' | 'no_address' | 'no_date' | 'off' | 'failed' | 'going' | 'sent' | 'opened' | 'not_opened' | 'by_hand'
export type NextKind = 'pick_supplier' | 'add_price' | 'add_email' | 'send' | 'send_again' | 'by_hand' | 'message' | 'accept_date' | 'change' | 'receive' | 'invoice' | 'check_invoice' | 'order_again' | 'restore'
export type AnswerWord = 'not_asked' | 'none' | 'yes' | 'other_date' | 'no'

export interface StateInput {
  status: string
  deletedAt: Date | null
  supplierId: string | null
  /** Somewhere a mail can go. */
  hasAddress: boolean
  /** A person emptied the address on this order: no mail, they send the link. */
  noMail?: boolean
  /** Lines with pieces and without a price: the order cannot leave (line-price.ts). */
  unpricedLines?: number
  /** A change stands on the order that the supplier does not know. */
  changeOpen?: boolean
  submittedAt: Date | null
  expectedDeliveryDate: Date | null
  supplierConfirmedAt: Date | null
  supplierConfirmedDeliveryDate: Date | null
  supplierAnsweredBy: string | null
  supplierOpenedAt: Date | null
  supplierDeclinedAt: Date | null
  supplierDeclineReason: string | null
  declineSettledAt: Date | null
  supplierLinkAskedAt: Date | null
  cancelledReason: string | null
  /** The last mail of this order to the supplier (never a cancel mail). */
  mail: { mailState: string | null; mailError: string | null; createdAt: Date; sentAt: Date | null; emailTo: string | null } | null
  /** A delivery left the supplier, or stands at our door. */
  moving: boolean
  /** The last delivery that arrived. */
  arrivedAt: Date | null
  pieces: number
  received: number
  closedShort: number
  totalCents: number
  /** What the pieces that were closed short would have cost. */
  closedShortCents: number
  supplierCountry: string | null
  invoiceCents: number | null
  invoiceNumber: string | null
  invoiceCheckedAt: Date | null
}

const DAY = 86_400_000
/** Whole days of the business (Rome) from one day to another. */
export const daysBetween = (from: Date, to: Date) => Math.round((dayStart(to).getTime() - dayStart(from).getTime()) / DAY)
/** After so many days without a look at the order, the next step is to send it again. */
export const REMIND_AFTER_DAYS = 3
/** An invoice a few cents off is the same invoice. */
const SAME_CENTS = 5

export type InvoiceState = 'missing' | 'matches' | 'differs' | 'checked'
/** Against the order without the pieces that never came, with or without the tax of an Italian supplier. */
export function invoiceOf(o: Pick<StateInput, 'invoiceCents' | 'invoiceNumber' | 'invoiceCheckedAt' | 'totalCents' | 'closedShortCents' | 'supplierCountry' | 'unpricedLines'>): { state: InvoiceState; expectedCents: number | null; differenceCents: number | null } {
  // A price nobody knows: the invoice cannot be compared, a person looks at it.
  if (o.unpricedLines) return { state: o.invoiceCents == null ? 'missing' : o.invoiceCheckedAt ? 'checked' : 'differs', expectedCents: null, differenceCents: null }
  const net = o.totalCents - o.closedShortCents
  if (o.invoiceCents == null) return { state: 'missing', expectedCents: net, differenceCents: null }
  const differences = [net, taxOf(net, o.supplierCountry).totalGrossCents].map((expected) => ({ expected, by: o.invoiceCents! - expected })).sort((a, b) => Math.abs(a.by) - Math.abs(b.by))
  const [near] = differences
  if (Math.abs(near.by) <= SAME_CENTS) return { state: 'matches', expectedCents: near.expected, differenceCents: 0 }
  return { state: o.invoiceCheckedAt ? 'checked' : 'differs', expectedCents: near.expected, differenceCents: near.by }
}

export function orderState(o: StateInput, now = new Date()) {
  const has = ['SUBMITTED', 'ACKNOWLEDGED', 'CONFIRMED'].includes(o.status)
  const left = has || o.status === 'PARTIAL'
  const changeOpen = left && o.changeOpen === true
  // The last try failed after they had the order: "Send again" did not arrive. (A mail that failed before a person sent the order by hand is history.)
  const failedLater = left && o.mail?.mailState === 'FAILED' && !o.supplierOpenedAt && !o.supplierConfirmedAt && (!o.submittedAt || o.mail.createdAt > o.submittedAt)
  const declined = o.status === 'CANCELLED' && !!o.supplierDeclinedAt && !o.declineSettledAt
  const otherDate = has && !!o.supplierConfirmedAt && !!o.supplierConfirmedDeliveryDate && !!o.expectedDeliveryDate && daysBetween(o.expectedDeliveryDate, o.supplierConfirmedDeliveryDate) > 0
  const state: OrderState = o.status === 'DRAFT' ? 'draft' : o.status === 'REVIEW' ? 'waits_for_yes' : o.status === 'APPROVED' ? 'not_sent'
    : o.status === 'RECEIVED' ? 'received' : o.status === 'PARTIAL' ? 'partly_received' : o.status === 'CANCELLED' ? (declined ? 'declined' : 'cancelled')
      : o.moving ? 'on_the_way' : otherDate ? 'new_date' : o.supplierConfirmedAt || o.status !== 'SUBMITTED' ? 'confirmed' : 'sent'
  const group: OrderGroup = ['draft', 'waits_for_yes', 'not_sent'].includes(state) ? 'to-send' : ['sent', 'confirmed', 'new_date', 'declined'].includes(state) ? 'with-supplier'
    : state === 'on_the_way' || state === 'partly_received' ? 'on-the-way' : state === 'received' ? 'received' : 'cancelled'

  // ── the mail
  const sentAt = o.mail?.sentAt ?? (o.submittedAt || null)
  const waitedDays = sentAt ? daysBetween(sentAt, now) : null
  const mailWord: MailWord = !o.supplierId ? 'no_supplier'
    : group === 'to-send' ? (o.unpricedLines ? 'no_price' : state === 'waits_for_yes' ? 'over_limit' : o.mail?.mailState === 'WAITING' ? 'going' : o.mail?.mailState === 'FAILED' ? 'failed' : o.noMail ? 'no_mail' : !o.hasAddress ? 'no_address' : o.mail?.mailState === 'OFF' ? 'off' : !o.expectedDeliveryDate ? 'no_date' : 'ready')
      : changeOpen ? (failedLater ? 'change_failed' : 'change_not_told') : failedLater ? 'failed'
      : group === 'cancelled' && !o.mail && !o.submittedAt && !o.supplierDeclinedAt ? 'ready' : o.supplierOpenedAt ? 'opened' : o.mail?.mailState === 'SENT' ? ((waitedDays ?? 0) >= 1 && !o.supplierConfirmedAt ? 'not_opened' : 'sent') : 'by_hand'
  const mail = { word: mailWord, at: mailWord === 'opened' ? o.supplierOpenedAt : o.mail?.createdAt ?? null, to: o.mail?.emailTo ?? null, reason: o.mail?.mailError ?? null, days: mailWord === 'not_opened' ? waitedDays : null }

  // ── what the supplier said
  const answer: { word: AnswerWord; at: Date | null; by: string | null; date: Date | null; reason: string | null } = o.supplierDeclinedAt && o.status === 'CANCELLED'
    ? { word: 'no', at: o.supplierDeclinedAt, by: o.supplierAnsweredBy, date: null, reason: o.supplierDeclineReason }
    : o.supplierConfirmedAt ? { word: otherDate ? 'other_date' : 'yes', at: o.supplierConfirmedAt, by: o.supplierAnsweredBy, date: o.supplierConfirmedDeliveryDate, reason: null }
      : { word: group === 'to-send' ? 'not_asked' : 'none', at: null, by: null, date: null, reason: null }

  // ── the day: late from the day AFTER it, and only an order the supplier has can be late
  const due = o.expectedDeliveryDate ?? o.supplierConfirmedDeliveryDate
  const open = (group === 'with-supplier' && state !== 'declined') || group === 'on-the-way'
  const lateDays = open && due ? Math.max(0, daysBetween(due, now)) : 0
  const cameLateDays = state === 'received' && due && o.arrivedAt ? daysBetween(due, o.arrivedAt) : null

  const invoice = state === 'received' || (state === 'partly_received' && o.invoiceCents != null) ? invoiceOf(o) : null
  const dueNow = !!due && daysBetween(due, now) >= 0
  const next: NextKind = o.deletedAt ? 'restore'
    : !o.supplierId && group === 'to-send' ? 'pick_supplier'
      : group === 'to-send' && o.unpricedLines ? 'add_price'
      : state === 'waits_for_yes' ? 'send'
        : group === 'to-send' ? (o.noMail ? (state === 'not_sent' ? 'by_hand' : 'send') : !o.hasAddress ? 'add_email' : o.mail?.mailState === 'FAILED' ? 'send_again' : o.mail?.mailState === 'OFF' && state === 'not_sent' ? 'by_hand' : 'send')
          : state === 'declined' ? 'change' : state === 'new_date' ? 'accept_date'
            : group === 'on-the-way' ? 'receive'
              : group === 'with-supplier' ? (o.supplierLinkAskedAt || failedLater ? 'send_again' : changeOpen ? 'by_hand' : dueNow ? 'receive' : state === 'sent' && !o.supplierOpenedAt && (waitedDays ?? 0) >= REMIND_AFTER_DAYS ? 'send_again' : 'message')
                : state === 'received' ? (invoice?.state === 'missing' ? 'invoice' : invoice?.state === 'differs' ? 'check_invoice' : 'order_again') : 'order_again'
  return {
    state, group, sentAt: group === 'to-send' ? null : sentAt, mail, answer, invoice, next,
    due: { date: due, lateDays, cameLateDays, cameAt: state === 'received' ? o.arrivedAt : null },
    /** Of an approver who said no: the order is a draft again, and this is why. */
    sentBackReason: state === 'draft' && o.cancelledReason?.startsWith('Approver declined') ? o.cancelledReason.replace(/^Approver declined(: | via email link)?/, '') || 'without a reason' : null,
  }
}
export type OrderFacts = ReturnType<typeof orderState>

export const VIEWS = ['to-send', 'with-supplier', 'late', 'on-the-way', 'received', 'all', 'trash'] as const
export type OrderView = (typeof VIEWS)[number]
export const inView = (view: OrderView, f: Pick<OrderFacts, 'group' | 'due'>, deleted: boolean): boolean =>
  view === 'trash' ? deleted : !deleted && (view === 'all' || (view === 'late' ? f.due.lateDays > 0 : f.group === view))
