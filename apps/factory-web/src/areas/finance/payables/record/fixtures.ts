import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import type { SupplierInvoice } from '../api'
import { asSeenBy, canAs, CANDIDATES, DETAIL_0350, DETAIL_0398, DETAIL_0412, DETAIL_0420, DETAIL_0501, DETAIL_DE77, DETAIL_LAB14, inShell, PREFIX, TODAY, type Role } from '../demo/fixtures'
import type { RecordTab } from '../model'
import { WithMessages } from '../../../../record-panels/i18n'
import type { BillNeed } from '../self-invoices/need-api'
import { BillNeedView } from '../self-invoices/view/BillNeedView'
import type { SupplierInvoiceModel } from './record-model'
import { SupplierInvoiceView } from './view/SupplierInvoiceView'
// B-TH-268: the docked thread of a design case, in the invoice's own supplier's words.
import { designDockedThread } from '../../../_shared/record-frame/fixtures'

/**
 * SCR-153 record — a supplier invoice (design finance.payables "Record: Supplier invoice") with made-up data only: Lines
 * (mapped with the Combobox, autosave per cell; an SDI invoice's figures never change; a typed one's line dialog; a line
 * not mapped yet; a refused mapping in words), Match (the MatchPanel: a price difference to accept with its reason, goods
 * not arrived, stale → Match again, no PO linked, a credit note), Approval (ready; "You entered this invoice, so someone
 * else approves it"; approved; reject with reason), Payment (due, terms with the IBAN masked, Mark paid with its checks,
 * paid), and the states (loading, error, not found, no permission, changed meanwhile) and roles: Finance, Buyer, Read-only (no
 * cost grain). B-TH-268: on RecordFrame — three tabs (Approval & payment holds both halves), the supplier's thread docked beside
 * every tab; a role without threads.read has none.
 */

interface RecordCase {
  role: Role
  record: SupplierInvoiceModel
  /** B-TH-268: false — a role without threads.read (no thread on the page). */
  thread?: boolean
  /** A bill from abroad: whether it still needs our own Italian document. */
  need?: BillNeed
}

const base = (role: Role, value: SupplierInvoice, tab: RecordTab, over: Partial<SupplierInvoiceModel> = {}): RecordCase => {
  const can = canAs(role)
  const open = value.status === 'RECEIVED' || value.status === 'DISPUTED'
  return {
    role,
    record: {
      prefix: PREFIX,
      can,
      today: TODAY,
      tab,
      invoice: { status: 'ready', value: asSeenBy(value, can) },
      candidates: can.manage && open ? { value: CANDIDATES, problem: null } : null,
      savingLine: null,
      lineProblem: null,
      changed: null,
      notice: null,
      busy: false,
      dialog: null,
      dialogProblem: null,
      ...over,
    },
  }
}

function RecordDesign({ model }: { model: RecordCase }) {
  const value = model.record.invoice.status === 'ready' && model.record.can.view ? model.record.invoice.value : null
  // B-TH-268: the made-up thread of this invoice's own supplier (the API's thread party); none while it is read or without the right.
  const thread = value && model.thread !== false ? designDockedThread({ recordType: 'SupplierInvoice', record: value.number, party: { name: value.supplier.name, role: 'supplier' } }) : null
  return inShell('/finance/payables', createElement(SupplierInvoiceView, { model: model.record, thread, depth: model.need && { need: createElement(WithMessages, { namespaces: ['self-invoice-need', 'finance-invoices-depth', 'finance'], children: createElement(BillNeedView, { model: { value: model.need, prefix: PREFIX, busy: false, problem: null } }) }) } }), model.role)
}

const state = (status: SupplierInvoiceModel['invoice']): Partial<SupplierInvoiceModel> => ({ invoice: status })
const DE77_LINE = DETAIL_DE77.lines[0]!
/** The German supplier's bill (made up): nothing of ours is made for it yet; the 15th of the month after it came is the last day. */
const ABROAD: BillNeed = { need: { kind: 'TD17', eu: true, viaCustoms: false, stands: 'NONE', invoiceId: null, deadline: '2026-11-15', state: 'OPEN', daysLeft: 16 }, madeBy: null, customs: false, may: { make: true, say: true } }

/** The workshop's credit note, with its yes (made up). */
const CREDIT_NOTE: SupplierInvoice = { ...DETAIL_LAB14, id: '0190f0e2-9d9d-7000-8000-000000000033', number: 'NC-DEMO-33', kind: 'CREDIT_NOTE', creditOf: null, credits: [], transfer: null, settled: null, grossTotal: 28_280, netTotal: 23_180, vatTotal: 5_100, matches: [], matchStatus: 'NO_PO', payment: { ...DETAIL_LAB14.payment, dueDate: null } }

export const designScreen = defineDesignScreen<RecordCase>({
  screen: 'SCR-153-record',
  title: 'Supplier invoice record: lines, match, approval & payment',
  view: RecordDesign,
  cases: [
    {
      id: 'lines',
      label: 'Lines · from SDI, each mapped to its PO line (Combobox, saved at once); figures never change',
      model: base('finance', DETAIL_0412, 'lines'),
      note: 'Net 451.50 + 15.00 = 466.50; VAT 22 % = 102.63; total 569.13.',
    },
    { id: 'lines-unmapped', label: 'Lines · a goods line with no order yet: "Mark it as an invoice without PO"', model: base('finance', DETAIL_0420, 'lines') },
    { id: 'lines-saving', label: 'Lines · a mapping being saved', model: base('finance', DETAIL_0420, 'lines', { savingLine: DETAIL_0420.lines[0]!.id }) },
    {
      id: 'lines-refused',
      label: 'Lines · a refused mapping in words (another currency or an order not sent)',
      model: base('finance', DETAIL_0420, 'lines', { lineProblem: { lineId: DETAIL_0420.lines[0]!.id, phrases: [{ key: 'problem.write.mapping' }] } }),
    },
    { id: 'lines-typed', label: 'Lines · a typed foreign invoice: change, add, remove a line', model: base('finance', DETAIL_DE77, 'lines') },
    { id: 'abroad', label: 'A bill from abroad: it needs a document of our own, by which day, and who makes it', model: { ...base('finance', DETAIL_DE77, 'lines'), need: ABROAD } },
    { id: 'abroad-late', label: 'The same, late, with goods and a service on one bill: a person picks which', model: { ...base('finance', DETAIL_DE77, 'lines'), need: { ...ABROAD, need: { ...ABROAD.need!, kind: null, deadline: '2026-10-15', state: 'LATE', daysLeft: -15 } } } },
    { id: 'abroad-customs', label: 'From outside the EU, and nobody said yet if it is goods: did they come through customs?', model: { ...base('finance', DETAIL_DE77, 'lines'), need: { ...ABROAD, need: { ...ABROAD.need!, kind: null, eu: false } } } },
    { id: 'abroad-theirs', label: 'The same: the accountant makes them, one quiet line', model: { ...base('finance', DETAIL_DE77, 'lines'), need: { ...ABROAD, madeBy: 'ACCOUNTANT' } } },
    {
      id: 'line-dialog',
      label: 'Lines · the typed line dialog',
      model: base('finance', DETAIL_DE77, 'lines', {
        dialog: { kind: 'line', lineId: DE77_LINE.id, draft: { description: DE77_LINE.description, quantity: '1', uom: 'PZ', unitPrice: '1200', net: '1200.00', vatRate: '0', vatNature: 'N2.1' } },
      }),
    },
    { id: 'without-order', label: 'Lines · "Mark it as an invoice without PO" asks first', model: base('finance', DETAIL_0420, 'lines', { dialog: { kind: 'withoutOrder' } }) },
    { id: 'lines-readonly', label: 'Lines · Read-only (no cost grain): no price or net column, no mapping', model: base('readonly', DETAIL_0412, 'lines') },
    { id: 'match', label: 'Match · price differs +0.10/FT2 → +10.50, to accept in words; Send to buyer', model: base('finance', DETAIL_0412, 'match') },
    {
      id: 'match-accept',
      label: 'Match · Accept difference with reason (the dialog)',
      model: base('finance', DETAIL_0412, 'match', { dialog: { kind: 'accept', matchId: DETAIL_0412.matches[0]!.id, note: 'Prezzo concordato al telefono (demo)' } }),
    },
    { id: 'match-buyer', label: 'Match · Send to buyer (the dialog)', model: base('finance', DETAIL_0412, 'match', { dialog: { kind: 'sendToBuyer', message: '' } }) },
    { id: 'match-waiting', label: 'Match · waiting for goods: 0 PZ of 24 received', model: base('finance', DETAIL_0501, 'match') },
    { id: 'match-stale', label: 'Match · the goods changed since: Match again', model: base('finance', DETAIL_0398, 'match') },
    { id: 'match-empty', label: 'Match · no PO linked: choose the PO or mark it without PO', model: base('finance', DETAIL_0420, 'match') },
    { id: 'match-subcontract', label: 'Match · a workshop invoice on its subcontract order (60 pieces back good)', model: base('finance', DETAIL_LAB14, 'match') },
    { id: 'match-nocost', label: 'Match · Read-only: quantities and words, no price', model: base('readonly', DETAIL_0412, 'match') },
    { id: 'match-buyer-role', label: 'Match · Buyer: accepts the difference, cannot approve', model: base('buyer', DETAIL_0412, 'match') },
    { id: 'approval-ready', label: 'Approval · ready: matched, nothing left to accept (a approves)', model: base('finance', DETAIL_0398, 'approval') },
    { id: 'approval-own', label: 'Approval · "You entered this invoice, so someone else approves it" (held)', model: base('finance', DETAIL_DE77, 'approval') },
    { id: 'approval-differences', label: 'Approval · a difference waits to be accepted', model: base('finance', DETAIL_0412, 'approval') },
    { id: 'approval-dialog', label: 'Approval · Approve (the dialog)', model: base('finance', DETAIL_0398, 'approval', { dialog: { kind: 'approve', note: '' } }) },
    { id: 'approval-reject', label: 'Approval · Reject with reason (the dialog)', model: base('finance', DETAIL_0412, 'approval', { dialog: { kind: 'dispute', reason: '' } }) },
    {
      id: 'approval-refused',
      label: 'Approval · the API refused (someone accepted meanwhile? a difference left) in words',
      model: base('finance', DETAIL_0398, 'approval', { dialog: { kind: 'approve', note: '' }, dialogProblem: [{ key: 'refusal.DIFFERENCES' }] }),
    },
    { id: 'approval-approved', label: 'Approval & payment · approved by a colleague (Withdraw approval), due 1 Nov: Mark paid; IBAN masked', model: base('finance', DETAIL_LAB14, 'approval') },
    { id: 'credit-names-none', label: 'A credit note with its yes: never "Mark paid"; the one job is to say which invoice it comes off', model: base('finance', CREDIT_NOTE, 'approval') },
    { id: 'credit-named', label: 'A credit note that comes off its invoice', model: base('finance', { ...CREDIT_NOTE, creditOf: { id: DETAIL_LAB14.id, number: DETAIL_LAB14.number, issueDate: DETAIL_LAB14.issueDate } }, 'approval') },
    { id: 'credit-alone', label: 'A credit note that somebody marked settled by itself: the way back', model: base('finance', { ...CREDIT_NOTE, status: 'PAID', settled: 'ALONE', payment: { ...CREDIT_NOTE.payment, paidOn: TODAY, paymentRef: 'CRO-DEMO-9' } }, 'approval') },
    { id: 'credit-money-back', label: 'The supplier sent its money back: the day it came in', model: base('finance', CREDIT_NOTE, 'approval', { dialog: { kind: 'moneyBack', paidOn: TODAY, paymentRef: '' } }) },
    { id: 'payment-less', label: 'An invoice less its credit note: what goes to the bank', model: base('finance', { ...DETAIL_LAB14, transfer: (DETAIL_LAB14.grossTotal ?? 0) - 28_280, credits: [{ id: CREDIT_NOTE.id, number: CREDIT_NOTE.number, issueDate: CREDIT_NOTE.issueDate, status: 'APPROVED', amount: 28_280, wentWith: false }] }, 'approval') },
    { id: 'payment-dialog-waits', label: 'Mark paid while its credit note has no yes yet: said before the money goes', model: base('finance', { ...DETAIL_LAB14, credits: [{ id: CREDIT_NOTE.id, number: CREDIT_NOTE.number, issueDate: CREDIT_NOTE.issueDate, status: 'RECEIVED', amount: 28_280, wentWith: false }] }, 'approval', { dialog: { kind: 'pay', paidOn: TODAY, paymentRef: 'CRO-DEMO-9' } }) },
    {
      id: 'payment-dialog',
      label: 'Approval & payment · Mark paid (the dialog, the reference still missing)',
      model: base('finance', DETAIL_LAB14, 'approval', { dialog: { kind: 'pay', paidOn: TODAY, paymentRef: '' } }),
    },
    { id: 'payment-held', label: 'Approval & payment · not approved yet: Mark paid held with the reason', model: base('finance', DETAIL_0412, 'approval') },
    { id: 'payment-paid', label: 'Approval & payment · paid on 15 Oct with the bank reference', model: base('finance', DETAIL_0350, 'approval') },
    // B-TH-268: the supplier's thread docked beside every tab (Activity's tools in its "⋯"); none without threads.read.
    { id: 'thread-docked', label: 'TH-6 · The supplier’s thread docked beside Match (⌘J hides it)', model: base('finance', DETAIL_0412, 'match'), note: 'Reply to the supplier only; this invoice’s files only; Add task, Ask a partner to approve and Share with a partner in the thread’s ⋯.' },
    { id: 'thread-none', label: 'TH-6 · A role without threads.read: no thread, no Thread button', model: { ...base('finance', DETAIL_0412, 'match'), thread: false } },
    { id: 'notice', label: 'A write done: Approved', model: base('finance', DETAIL_LAB14, 'approval', { notice: { tone: 'success', phrases: [{ key: 'notice.approved' }] } }) },
    { id: 'changed', label: 'Changed by someone else while a dialog was open: Read again', model: base('finance', DETAIL_0412, 'match', { changed: { at: '2026-10-30T08:45:00.000Z' } }) },
    { id: 'loading', label: 'Loading', model: base('finance', DETAIL_0412, 'lines', state({ status: 'loading' })) },
    { id: 'error', label: "Couldn't load the invoice: Try again", model: base('finance', DETAIL_0412, 'lines', state({ status: 'error', problem: 'problem.read.unavailable' })) },
    { id: 'not-found', label: 'Not found (or another company or supplier)', model: base('finance', DETAIL_0412, 'lines', state({ status: 'not_found' })) },
    { id: 'no-permission', label: 'Warehouse · no payables.view', model: base('warehouse', DETAIL_0412, 'lines') },
  ],
})
