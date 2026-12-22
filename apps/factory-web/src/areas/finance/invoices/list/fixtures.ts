import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { canOf, inShell, LIST_ROWS, PREFIX, TODAY, withoutPrices, type Role } from '../../_demo/fixtures'
import { RETURN_CREDIT, RETURN_CREDITED, RETURN_ID } from '../daily/demo/fixtures'
import type { InvoicesListModel } from './list-model'
import { InvoicesListView } from './view/InvoicesListView'

/**
 * SCR-080 — the list of invoices (design finance.invoices, tabs Not paid, Paid and All) with made-up data only: every invoice with its tax
 * office and payment state, the filter bar from the address (N33), Export N, the credit notes of a return, the states (loading, error,
 * empty, a filter that matches nothing) and the roles: Owner, Finance, Sales (read-only, prices but no actions). What waits for a person:
 * ../desk/demo/fixtures.
 */

interface ListCase {
  role: Role
  list: InvoicesListModel
}

const base = (role: Role, over: Partial<InvoicesListModel> = {}): ListCase => {
  const can = canOf(role)
  return {
    role,
    list: {
      prefix: PREFIX,
      can,
      today: TODAY,
      list: { items: can.price ? LIST_ROWS : withoutPrices(LIST_ROWS), more: false, problem: null },
      asOf: '2026-10-29T09:42:00.000Z',
      live: 'live',
      updates: 0,
      notice: null,
      dialog: null,
      dialogProblem: null,
      busy: false,
      ...over,
    },
  }
}

function InvoicesDesign({ model }: { model: ListCase }) {
  return inShell('/finance/invoices', createElement(InvoicesListView, { model: model.list }), model.role)
}

export const designScreen = defineDesignScreen<ListCase>({
  screen: 'SCR-080',
  title: 'Invoices: every invoice with its tax office and payment state',
  view: InvoicesDesign,
  cases: [
    { id: 'finance', label: 'Finance · The list of invoices', model: base('finance') },
    { id: 'owner', label: 'Owner · the same page', model: base('owner') },
    { id: 'sales-read-only', label: 'Sales · Prices shown, nothing to change', model: base('sales') },
    { id: 'all-selected', label: 'Finance · Rows chosen: Export N (CSV)', model: base('finance', { selected: LIST_ROWS.slice(1, 4).map((row) => row.id) }) },
    { id: 'rows-rejected', label: 'Finance · The bar: Rejected (from Home › Today: ?status=REJECTED)', model: base('finance', { filter: 'status:REJECTED', list: { items: LIST_ROWS.filter((row) => row.status === 'REJECTED'), more: false, problem: null } }) },
    { id: 'rows-drafts', label: 'Finance · The bar: Drafts', model: base('finance', { filter: 'status:DRAFT', list: { items: LIST_ROWS.filter((row) => row.status === 'DRAFT'), more: false, problem: null } }) },
    { id: 'rows-credit', label: 'Finance · The bar: Credit notes', model: base('finance', { filter: 'type:TD04', list: { items: LIST_ROWS.filter((row) => row.docType === 'TD04'), more: false, problem: null } }) },
    { id: 'no-match', label: 'Finance · No invoice with these filters (the frame says so)', model: base('finance', { filter: 'status:NOT_DELIVERABLE', list: { items: [], more: false, problem: null } }) },
    { id: 'updates', label: 'Finance · Live: 2 updates wait behind Show', model: base('finance', { updates: 2 }) },
    { id: 'more', label: 'Finance · More than one page: Show more', model: base('finance', { list: { items: LIST_ROWS, more: true, problem: null } }) },
    { id: 'notice', label: 'Finance · After a write: a notice', model: base('finance', { notice: { tone: 'success', words: { key: 'notice.created' } } }) },
    { id: 'empty', label: 'Finance · No invoice yet', model: base('finance', { list: { items: [], more: false, problem: null } }) },
    { id: 'loading', label: 'Loading', model: base('finance', { list: { items: null, more: false, problem: null }, asOf: null, live: 'connecting' }) },
    { id: 'error', label: 'The read failed (in words, Try again)', model: base('finance', { list: { items: null, more: false, problem: 'problem.read.unavailable' } }) },
    { id: 'keys', label: 'Finance · The keys panel (?)', model: base('finance', { helpOpen: true }) },
    // B-W2a-80: invoices every day — the deferred invoices due, the countdown by the customer's preset, freight, a return's credit notes.
    { id: 'w2a-return-credit', label: 'W2a · Finance · Credit notes of a return (from its inspection: ?return=…): one per invoice, a line left out', model: base('finance', { dialog: { kind: 'returnCredit', returnId: RETURN_ID }, returnCredit: { value: RETURN_CREDIT, problem: null } }), note: 'Opened from Sales › Returns at /finance/invoices?return=<id>.' },
    { id: 'w2a-return-credited', label: 'W2a · Finance · The return’s credit note is drafted already: nothing left (held with why)', model: base('finance', { dialog: { kind: 'returnCredit', returnId: RETURN_ID }, returnCredit: { value: RETURN_CREDITED, problem: null } }) },
    { id: 'w2a-return-loading', label: 'W2a · Finance · Credit notes of a return: reading', model: base('finance', { dialog: { kind: 'returnCredit', returnId: RETURN_ID }, returnCredit: { value: null, problem: null } }) },
    { id: 'w2a-return-error', label: 'W2a · Finance · Credit notes of a return: the read failed', model: base('finance', { dialog: { kind: 'returnCredit', returnId: RETURN_ID }, returnCredit: { value: null, problem: 'problem.read.unavailable' } }) },
    { id: 'w2a-return-sales', label: 'W2a · Sales · Credit notes of a return: read-only, held', model: base('sales', { dialog: { kind: 'returnCredit', returnId: RETURN_ID }, returnCredit: { value: RETURN_CREDIT, problem: null } }) },
    { id: 'no-permission', label: 'No permission (invoices.view over this company)', model: base('sales', { list: { items: null, more: false, problem: 'problem.read.forbidden' } }) },
  ],
})

