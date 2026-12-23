import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { canOf, COMPANY, inShell, OPEN_ITEMS, PAYMENT, PAYMENT_REVERSED, PAYMENT_ROWS, PREFIX, TODAY, withoutPrices, type Role } from '../../_demo/fixtures'
import type { PaymentRecordModel } from '../record/record-model'
import { PaymentRecordView } from '../record/view/PaymentRecordView'
import { permissionsOf } from '../../invoices/daily/demo/fixtures'
import { OPEN_REFUNDS, REFUND_DUE, REFUND_OF_BALANCE, REFUND_PAID, REFUNDS_ALL } from '../refunds/demo/fixtures'
import { refundAbilitiesOf, refundRowsFrom, targetOfNote } from '../refunds/model'
import type { PaymentsListModel } from './list-model'
import { PaymentsListView } from './view/PaymentsListView'

/**
 * SCR-082 — Payments (design finance.payments) with made-up data only: the tiles, every payment with where it is placed
 * and what is left, Record a payment (step 1: the customer, day, amount, bank reference; step 2: where it goes, oldest
 * first, Suggest, what is left; a deposit paid in full with "Issue the deposit invoice (TD02) now" and the step-up), the
 * reference recorded already (held), opened from an invoice, done; the payment record (placed, partly, taken back,
 * voided; Place the rest; Take back with a reason; Void), the states (loading, error, empty, no permission) and the
 * roles: Owner, Finance, Sales (read-only).
 */

export type PaymentsCase = { role: Role; kind: 'list'; list: PaymentsListModel } | { role: Role; kind: 'record'; record: PaymentRecordModel }

/** B-W2b-425: SCR-512 and SCR-513 build their cases on these. */
export const list = (role: Role, over: Partial<PaymentsListModel> = {}): PaymentsCase => {
  const can = canOf(role)
  return {
    role,
    kind: 'list',
    list: {
      prefix: PREFIX,
      can,
      today: TODAY,
      companyId: COMPANY,
      rows: 'all',
      list: { items: can.price ? PAYMENT_ROWS : withoutPrices(PAYMENT_ROWS), more: false, problem: null },
      asOf: '2026-10-29T15:05:00.000Z',
      live: 'live',
      updates: 0,
      notice: null,
      refundCan: refundAbilitiesOf(permissionsOf(role)),
      openRefunds: can.price ? OPEN_REFUNDS : withoutPrices(OPEN_REFUNDS),
      ...over,
    },
  }
}

export const record = (role: Role, payment = PAYMENT, over: Partial<PaymentRecordModel> = {}): PaymentsCase => {
  const can = canOf(role)
  return {
    role,
    kind: 'record',
    record: { prefix: PREFIX, can, today: TODAY, tab: 'allocation', payment: { status: 'ready', value: can.price ? payment : withoutPrices(payment) }, items: { value: null, problem: null }, live: 'live', notice: null, busy: false, dialog: null, dialogProblem: null, refundCan: refundAbilitiesOf(permissionsOf(role)), ...over },
  }
}


function PaymentsDesign({ model }: { model: PaymentsCase }) {
  if (model.kind === 'list') return inShell('/finance/payments', createElement(PaymentsListView, { model: model.list }), model.role)
  const id = model.record.payment.status === 'ready' ? model.record.payment.value.id : 'x'
  return inShell(`/finance/payments/${id}`, createElement(PaymentRecordView, { model: model.record }), model.role)
}

export const designScreen = defineDesignScreen<PaymentsCase>({
  screen: 'SCR-082',
  title: 'Payments: money in and where it is placed; the payment record',
  view: PaymentsDesign,
  cases: [
    { id: 'finance', label: 'Finance · Tiles and every payment with where it is placed', model: list('finance') },
    { id: 'owner', label: 'Owner · the same list', model: list('owner') },
    { id: 'sales-read-only', label: 'Sales · Read-only: Record payment held with the reason', model: list('sales') },
    { id: 'list-empty', label: 'Finance · No payment recorded yet', model: list('finance', { list: { items: [], more: false, problem: null } }) },
    { id: 'list-voided', label: 'Finance · The bar: Voided', model: list('finance', { filter: 'status:VOIDED', list: { items: PAYMENT_ROWS.filter((row) => row.status === 'VOIDED'), more: false, problem: null } }) },
    { id: 'list-selected', label: 'Finance · Rows chosen: Export N (CSV)', model: list('finance', { selected: PAYMENT_ROWS.slice(0, 2).map((row) => row.id) }) },
    { id: 'list-loading', label: 'Loading', model: list('finance', { list: { items: null, more: false, problem: null }, asOf: null, live: 'connecting' }) },
    { id: 'list-error', label: 'The read failed (in words, Try again)', model: list('finance', { list: { items: null, more: false, problem: 'problem.read.unavailable' } }) },
    { id: 'list-keys', label: 'Finance · The keys panel (?)', model: list('finance', { helpOpen: true }) },
    { id: 'list-no-permission', label: 'No permission (payments.view over this company)', model: list('sales', { list: { items: null, more: false, problem: 'problem.read.forbidden' } }) },
    { id: 'payment-partly', label: 'Finance · Payment record: partly placed; Place the rest', model: record('finance') },
    { id: 'payment-place', label: 'Finance · Place the rest on the customer’s open items', model: record('finance', PAYMENT, { dialog: { kind: 'place' }, items: { value: OPEN_ITEMS, problem: null } }) },
    { id: 'payment-take-back', label: 'Finance · Take an allocation back (with the reason)', model: record('finance', PAYMENT, { dialog: { kind: 'reverse', allocationId: PAYMENT.allocations[0]!.id }, draft: { note: 'Placed on the wrong invoice.' } }) },
    { id: 'payment-taken-back', label: 'Finance · Taken back: nothing placed now; Void opens', model: record('finance', PAYMENT_REVERSED, { notice: { tone: 'success', words: { key: 'notice.takenBack' } } }) },
    { id: 'payment-void', label: 'Finance · Void a payment typed by mistake', model: record('finance', PAYMENT_REVERSED, { dialog: { kind: 'void' } }) },
    { id: 'payment-voided', label: 'Finance · Voided', model: record('finance', { ...PAYMENT_REVERSED, status: 'VOIDED', voidedAt: '2026-10-25T10:00:00.000Z', voidReason: 'Typed twice.', unallocated: 0 }) },
    { id: 'payment-bank', label: 'Finance · Bank line: recorded by hand', model: record('finance', PAYMENT, { tab: 'bank' }) },
    { id: 'payment-sales', label: 'Sales · Payment record read-only', model: record('sales') },
    { id: 'payment-loading', label: 'Payment record: loading', model: record('finance', PAYMENT, { payment: { status: 'loading' } }) },
    { id: 'payment-not-found', label: 'Payment record: not found', model: record('finance', PAYMENT, { payment: { status: 'not_found' } }) },
    { id: 'payment-no-permission', label: 'Payment record: no permission', model: record('sales', PAYMENT, { payment: { status: 'forbidden' } }) },
    // B-W2a-80: refunds to make, the Refund dialog, Rows ▾ Refunds and a refund's moves, the credit balance on a payment.
    { id: 'w2a-refunds-tile', label: 'W2a · Finance · Tile "Refunds to make" and the band’s Refund', model: list('finance'), note: 'The tile opens Rows ▾ Refunds (what is to refund now).' },
    { id: 'w2a-refunds-open', label: 'W2a · Finance · Rows ▾ Refunds: a credit note to refund and a refund due', model: list('finance', { rows: 'refunds', refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'open', items: refundRowsFrom('open', OPEN_REFUNDS, null), problem: null, more: false } }) },
    { id: 'w2a-refunds-all', label: 'W2a · Finance · Every refund: due, made (with its reference), cancelled, a credit balance given back', model: list('finance', { rows: 'refunds', refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'all', items: refundRowsFrom('all', null, REFUNDS_ALL), problem: null, more: true, selected: [REFUND_PAID.id] } }) },
    { id: 'w2a-refunds-empty', label: 'W2a · Finance · Nothing to refund', model: list('finance', { rows: 'refunds', openRefunds: { ...OPEN_REFUNDS, counts: { refundsDue: 0, creditNotesToRefund: 0 }, refundsDue: [], creditNotesToRefund: [] }, refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'open', items: [], problem: null, more: false } }) },
    { id: 'w2a-refunds-error', label: 'W2a · Finance · The refunds could not be read (Try again)', model: list('finance', { rows: 'refunds', openRefunds: null, refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'open', items: null, problem: 'problem.read.unavailable', more: false } }) },
    { id: 'w2a-refund-dialog', label: 'W2a · Finance · Refund: the credit note it settles, capped at what is refundable; made already', model: list('finance', { refundDialog: { targets: OPEN_REFUNDS.creditNotesToRefund.map(targetOfNote), targetsProblem: null, start: OPEN_REFUNDS.creditNotesToRefund[0]!.creditNoteId, can: refundAbilitiesOf(permissionsOf('finance')), today: TODAY, busy: false, problem: null, draft: { reference: 'TRN-ESEMPIO-0099' } } }) },
    { id: 'w2a-refund-later', label: 'W2a · Finance · Refund to make by a day (recorded as due)', model: list('finance', { refundDialog: { targets: OPEN_REFUNDS.creditNotesToRefund.map(targetOfNote), targetsProblem: null, start: OPEN_REFUNDS.creditNotesToRefund[0]!.creditNoteId, can: refundAbilitiesOf(permissionsOf('finance')), today: TODAY, busy: false, problem: null, draft: { when: 'later', amount: '30,00', dueDate: '2026-11-05' } } }) },
    { id: 'w2a-refund-over', label: 'W2a · Finance · Refund above what is refundable: held with why', model: list('finance', { refundDialog: { targets: OPEN_REFUNDS.creditNotesToRefund.map(targetOfNote), targetsProblem: null, start: OPEN_REFUNDS.creditNotesToRefund[0]!.creditNoteId, can: refundAbilitiesOf(permissionsOf('finance')), today: TODAY, busy: false, problem: null, draft: { amount: '61,01', reference: 'TRN-ESEMPIO-0099' } } }) },
    { id: 'w2a-refund-pick', label: 'W2a · Finance · Refund from the band: choose the credit note', model: list('finance', { refundDialog: { targets: [...OPEN_REFUNDS.creditNotesToRefund.map(targetOfNote), targetOfNote({ ...OPEN_REFUNDS.creditNotesToRefund[0]!, creditNoteId: 'other', number: 'FT-2026-00036', refundableAmount: 2440 })], targetsProblem: null, start: null, can: refundAbilitiesOf(permissionsOf('finance')), today: TODAY, busy: false, problem: null } }) },
    { id: 'w2a-refund-refused', label: 'W2a · Finance · Refund refused: the bank reference was counted already', model: list('finance', { refundDialog: { targets: OPEN_REFUNDS.creditNotesToRefund.map(targetOfNote), targetsProblem: null, start: OPEN_REFUNDS.creditNotesToRefund[0]!.creditNoteId, can: refundAbilitiesOf(permissionsOf('finance')), today: TODAY, busy: false, problem: { key: 'problem.write.reference' }, draft: { reference: 'TRN-ESEMPIO-0002' } } }) },
    { id: 'w2a-refund-sales', label: 'W2a · Sales · Refund held: refunds are Finance’s', model: list('sales', { refundDialog: { targets: OPEN_REFUNDS.creditNotesToRefund.map(targetOfNote), targetsProblem: null, start: null, can: refundAbilitiesOf(permissionsOf('sales')), today: TODAY, busy: false, problem: null } }) },
    { id: 'w2a-refund-paid', label: 'W2a · Finance · A refund due marked made: value date and bank reference', model: list('finance', { rows: 'refunds', refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'open', items: refundRowsFrom('open', OPEN_REFUNDS, null), problem: null, more: false }, refundMove: { refund: REFUND_DUE, move: 'paid', busy: false, problem: null, start: { reference: 'TRN-ESEMPIO-0100' } } }) },
    { id: 'w2a-refund-cancel', label: 'W2a · Finance · Cancel a refund due: the customer keeps the credit', model: list('finance', { rows: 'refunds', refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'open', items: refundRowsFrom('open', OPEN_REFUNDS, null), problem: null, more: false }, refundMove: { refund: REFUND_DUE, move: 'cancel', busy: false, problem: null, start: { reason: 'The customer asked to keep the credit.' } } }) },
    { id: 'w2a-refund-void', label: 'W2a · Finance · Void a refund made by mistake', model: list('finance', { rows: 'refunds', refunds: { prefix: PREFIX, can: refundAbilitiesOf(permissionsOf('finance')), rows: 'all', items: refundRowsFrom('all', null, REFUNDS_ALL), problem: null, more: false }, refundMove: { refund: REFUND_PAID, move: 'void', busy: false, problem: null } }) },
    { id: 'w2a-balance', label: 'W2a · Finance · A payment with 500.00 not placed: the customer’s credit balance, Refund it', model: record('finance', PAYMENT), note: 'Design rec:Payment match: "Overpayment → customer credit balance".' },
    { id: 'w2a-balance-refund', label: 'W2a · Finance · Refund the credit balance of a payment', model: record('finance', PAYMENT, { dialog: { kind: 'refund' }, draft: { refund: { reference: 'TRN-ESEMPIO-0101' } } }) },
    { id: 'w2a-balance-refunds', label: 'W2a · Finance · A payment with a refund of its balance due (Mark made / Cancel)', model: record('finance', { ...PAYMENT, unallocated: 30000, refunded: 20000, refunds: [{ id: REFUND_OF_BALANCE.id, status: 'DUE', amount: 20000, dueDate: '2026-11-03', paidOn: null }] }, { refunds: { value: [REFUND_OF_BALANCE], problem: null } }) },
    { id: 'w2a-balance-place', label: 'W2a · Finance · Place the rest: what stays unplaced is the customer’s credit balance', model: record('finance', PAYMENT, { dialog: { kind: 'place' }, items: { value: OPEN_ITEMS.slice(0, 1), problem: null }, creditBalance: 50000, draft: { plan: { [OPEN_ITEMS[0]!.id]: '200,00' } } }) },
    { id: 'w2a-balance-none', label: 'W2a · Finance · Place the rest when the customer has nothing open: it becomes a credit balance', model: record('finance', PAYMENT, { dialog: { kind: 'place' }, items: { value: [], problem: null }, creditBalance: 50000 }) },
    { id: 'w2a-balance-sales', label: 'W2a · Sales · A payment with a credit balance: Refund held', model: record('sales', PAYMENT) },
  ],
})
