import type { CustomerRow, OpenItem, Payment, PaymentRow } from '../../_shared/api'
import type { PaymentStatus } from '@nexus/factory-domain/payments/payments' // N33
import { PAYMENT_FILTERS, REFUND_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance' // N33
import { withAsk } from '@nexus/factory-domain/views/filters/spec' // N33
import { termOfAddress, valuesIn, withOlder } from '../../../../list-frame/filters/model' // N33
import type { LiveState, StepUpState } from '../../_shared/hooks'
import type { FinanceAbilities, Phrase } from '../../_shared/model'
import type { OpenRefunds, Refund, ToRefund } from '../refunds/api'
import { REFUND_STATES_OF, type RefundAbilities, type RefundDraft, type RefundMove, type RefundRows, type RefundTarget } from '../refunds/model'
import type { RefundDialogModel } from '../refunds/view/RefundDialogs'
import type { RefundsListModel } from '../refunds/view/RefundsList'
// B-W2b-425: what is not placed, what came back unpaid by Ri.Ba., the Ri.Ba. batch.
import type { RibaUnpaidListActions, RibaUnpaidListModel } from '../riba/unpaid/view/RibaUnpaidList'
import type { NotPlacedListActions, NotPlacedListModel } from '../write-off/view/NotPlacedList'

/** SCR-082 — the payments page's view model (PaymentsListView draws it and fetches nothing). */

/**
 * B-W2a-80: `refunds` (design "Rows ▾: … Refunds") shows the refunds and what is to refund in place of the payments.
 * B-W2b-425: `notPlaced` (design "Rows ▾: Not placed"; the tile "Not placed on an invoice") the unapplied queue, `ribaUnpaid`
 * (the tile "Ri.Ba. unpaid") the instalments that came back. N33: a payment's status (the older `received`, `voided`) is in the filter bar.
 */
export const PAYMENT_ROWS_VIEWS = ['all', 'refunds', 'notPlaced', 'ribaUnpaid'] as const
export type PaymentRowsView = (typeof PAYMENT_ROWS_VIEWS)[number]

// ---- N33: the address. The page draws ONE of its four lists, each with a filter bar of its own: the payments `f`, the refunds `f2`,
// ---- the money not placed `f3`, the Ri.Ba. unpaid `f4`. A list that is not drawn has no filter (its tile counts every row).
export interface PaymentsAddress {
  readonly rows: PaymentRowsView
  /** Every refund once the bar asks a state; else "To make now", or the rows the menu picked. */
  readonly refunds: RefundRows
  readonly f: string
  readonly f2: string
  readonly f3: string
  readonly f4: string
}

const OLDER_STATUS: Readonly<Record<string, PaymentStatus>> = { received: 'RECEIVED', voided: 'VOIDED' }

export function paymentsAddressOf(params: { get(name: string): string | null } | null): PaymentsAddress {
  const asked = params?.get('rows') ?? ''
  const rows = (PAYMENT_ROWS_VIEWS as readonly string[]).includes(asked) ? (asked as PaymentRowsView) : 'all'
  const of = (list: PaymentRowsView, name: string) => (rows === list ? termOfAddress(params, name) : '')
  const refunds = params?.get('refunds') ?? ''
  const states = REFUND_STATES_OF[refunds]
  const plain = of('refunds', 'f2')
  const f2 = rows === 'refunds' && states && valuesIn(REFUND_FILTERS, plain, 'state').length === 0 ? withAsk(plain, 'state', { kind: 'choice', values: states }) : plain
  return {
    rows,
    refunds: refunds === 'all' || valuesIn(REFUND_FILTERS, f2, 'state').length > 0 ? 'all' : 'open',
    f: rows === 'all' ? withOlder(PAYMENT_FILTERS, termOfAddress(params), { status: OLDER_STATUS[asked] ?? null }) : '',
    f2,
    f3: of('notPlaced', 'f3'),
    f4: of('ribaUnpaid', 'f4'),
  }
}

/** The page's address with these terms changed. Another list drops the bars of the others; a bar's change takes the older words away. */
export function paymentsAddressWith(search: string, next: Partial<PaymentsAddress>): string {
  if (next.rows !== undefined) return next.rows === 'all' ? '' : `?rows=${next.rows}`
  const params = new URLSearchParams(search)
  if (next.f !== undefined && OLDER_STATUS[params.get('rows') ?? '']) params.delete('rows')
  if (next.refunds !== undefined || (next.f2 !== undefined && params.get('refunds') !== 'all')) params.delete('refunds')
  if (next.refunds === 'all') params.set('refunds', 'all')
  for (const key of ['f', 'f2', 'f3', 'f4'] as const) {
    const term = next[key]
    if (term) params.set(key, term)
    else if (term !== undefined) params.delete(key)
  }
  const text = params.toString()
  return text ? `?${text}` : ''
}
// ---- end N33

/**
 * gh-b-12 (glitch hunt 2026-12-07, wave 3, the page sweep): the payments and their tiles are read with payments.view (`GET /payments`,
 * the API manifest). Without it the list says "Your role does not show this." at once and nothing is asked: before, both reads went
 * out and came back 403.
 */
export function paymentsReads(can: Pick<FinanceAbilities, 'viewPayments'>): 'read' | 'held' {
  return can.viewPayments ? 'read' : 'held'
}

/** The customer a payment is recorded for, in the company it is recorded in. */
export interface PickedCustomer {
  id: string
  name: string
  companyId: string
}

/** "Record a payment": who paid (step 1), then where it goes (step 2), then what was recorded. */
export interface RecordDialogState {
  kind: 'record'
  step: 1 | 2
  customer: PickedCustomer | null
  /** Opened from an invoice ("Record payment"): that invoice is chosen in step 2. */
  invoiceId: string | null
}

export interface RecordedPayment {
  payment: Payment
  /** A deposit paid in full with its TD02 issued now (or not: why). */
  depositInvoice: { required: boolean; number: string | null; filesPending: boolean } | null
  /** B-W2b-425: the order whose deposit it paid in full (its production unlocked). */
  depositOrder?: string | null
}

export interface PaymentsListModel {
  /** `/w/<company>`. */
  prefix: string
  can: FinanceAbilities
  /** Today in the site's zone (YYYY-MM-DD). */
  today: string
  /** The company a new payment is recorded in (the address's). */
  companyId: string | null
  rows: PaymentRowsView
  /** N33: the filter bar of the payments. */
  filter?: string
  list: { items: PaymentRow[] | null; more: boolean; problem: string | null }
  /** Money in this month, from the latest 200 payments; null while unread or failed. */
  tiles: { monthCount: number; monthAmount: number | null } | null
  asOf: string | null
  live: LiveState
  updates: number
  notice: { tone: 'success' | 'warning' | 'danger' | 'info'; words: Phrase } | null
  dialog: RecordDialogState | null
  /** B-W2a-80: who may refund; the tile "Refunds to make"; the refunds rows (`?rows=refunds&refunds=`); the Refund dialog and a refund's move. */
  refundCan?: RefundAbilities
  openRefunds?: OpenRefunds | null
  refunds?: RefundsListModel | null
  refundDialog?: RefundDialogModel | null
  refundMove?: { refund: Refund; move: RefundMove; busy: boolean; problem: Phrase | null; start?: { reference?: string; reason?: string } } | null
  /**
   * B-W2b-425: the tile and rows "Not placed on an invoice" (the unapplied queue) and "Ri.Ba. unpaid"; why the band's ⋯ Ri.Ba.
   * batch waits (a key a `finance`-scoped translator reads; null: it opens); whether the person sees work orders (a paid deposit's "Open its work orders").
   */
  notPlaced?: NotPlacedListModel & { tile: { count: number; amount: number | null; others: number } | null }
  ribaUnpaid?: RibaUnpaidListModel & { tile: { count: number; open: number | null; currency: string; others: number } | null }
  ribaHeld?: string | null
  workOrders?: boolean
  /** Step 1's customer search. */
  customers: { q: string; items: CustomerRow[] | null; problem: string | null }
  /** Step 2's open items of the chosen customer, oldest first. */
  items: { value: OpenItem[] | null; problem: string | null }
  recorded: RecordedPayment | null
  busy: boolean
  dialogProblem: Phrase | null
  stepUp: StepUpState
  /** Design cases: the starting selection, the keys panel, what the dialog holds typed. */
  selected?: string[]
  helpOpen?: boolean
  draft?: { amount?: string; receivedOn?: string; reference?: string; plan?: Record<string, string>; issue?: boolean }
}

export interface RecordInput {
  customer: PickedCustomer
  amount: number
  receivedOn: string
  reference: string
  note: string
  /** Minor units by open item id. */
  plan: Record<string, number>
  /** One deposit request paid in full: issue its TD02 now. */
  issueDepositInvoice: boolean
}

export interface PaymentsListActions {
  onRows?: (rows: PaymentRowsView) => void
  /** N33: the filter bar of the payments, of the refunds. */
  onFilter?: (term: string) => void
  onRefundFilter?: (term: string) => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onOpen?: (id: string) => void
  onExport?: (ids: string[]) => void
  onDialog?: (dialog: RecordDialogState | null) => void
  onSearchCustomers?: (q: string) => void
  onPickCustomer?: (customer: PickedCustomer) => void
  onRetryItems?: () => void
  onRecord?: (input: RecordInput) => void
  onDismissNotice?: () => void
  onStepUpSubmit?: (code: string) => void
  onStepUpCancel?: () => void
  /** B-W2a-80: the refunds. */
  onRefundRows?: (rows: RefundRows) => void
  onRefundMore?: () => void
  onRetryRefunds?: () => void
  onOpenRefund?: (note: ToRefund | null) => void
  onRecordRefund?: (target: RefundTarget, draft: RefundDraft) => void
  onCloseRefund?: () => void
  onMoveRefund?: (refund: Refund, move: RefundMove) => void
  onDoMove?: (input: { paidOn: string; reference: string; reason: string }) => void
  onCloseMove?: () => void
  onExportRefunds?: (ids: string[]) => void
  /** B-W2b-425: the band's ⋯ Ri.Ba. batch; the two rows views. */
  onRiba?: () => void
  notPlaced?: NotPlacedListActions
  ribaUnpaid?: RibaUnpaidListActions
}
