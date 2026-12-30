import { createElement, type ReactNode } from 'react'
import { READY_LOOKS, readyDesign } from '@nexus/factory-domain/documents/look/design'
import { orderVatWords } from '@nexus/factory-domain/invoicing/order-vat'
import { WithMessages } from '../../../../../record-panels/i18n'
import type { OrderVat } from '../../../../_shared/vat-check/api'
import { VatCheckView } from '../../../../_shared/vat-check/view/VatCheckView'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { basics, DOCUMENT } from '../../../../admin/documents/looks/fixtures'
import { canOf, COMPANY, inShell, LIST_ROWS, PARTIES, PREFIX, TODAY, withoutPrices, type Role } from '../../../_demo/fixtures'
import type { MoneyNumbers } from '../../../_shared/numbers/api'
import type { Reminder } from '../../../receivables/api'
import { ROWS as OWING } from '../../../receivables/demo/fixtures'
import { InvoicesListView } from '../../list/view/InvoicesListView'
import type { DraftRow, Found, GoodsRow, LateRow, NotSentRow, Look, MailState, PaperFrame, Press, SaidRow, Work } from '../api'
import { beforeOf, groupsOf, mayTick, picksOf, rowOf, waitingCount, type DeskTab, type Row } from '../model'
import type { NoPrices } from '../../../../../lib/no-prices/model'
import { DeskView, type DeskModel } from '../view/DeskView'
import { InvoicePanel } from '../view/InvoicePanel'
import { LatePanel, NoPricePanel, NotSentPanel, RefusedPanel, SaidPanel, UnsentPanel, FreePanel, VatPanel, WaitsForFinance } from '../view/OtherPanels'
import { OwingList } from '../view/OwingList'
import { PapersView, type PapersModel } from '../view/PapersView'

/**
 * Finance › Invoices, made-up data only: what waits on one morning (goods of three customers, one without a price, a file the tax office
 * refused, a customer who says "I paid", two late invoices, a draft), the side of each, several picked, a press on its way, a mail that did
 * not go, who has not paid by customer, the papers of an order, nothing waiting, and the roles.
 */
const uid = (block: string, n: number) => `0190f0e2-${block}-7000-8000-${String(n).padStart(12, '0')}`
const party = (index: 0 | 1 | 2) => ({ id: PARTIES[index]!.id, name: PARTIES[index]!.name })
const goods = (n: number, over: Partial<GoodsRow>): GoodsRow => ({ key: `ddt|${uid('d001', n)}`, ddtId: uid('d001', n), shipmentId: null, salesOrderId: null, companyId: COMPANY, party: party(0), orders: [{ id: uid('0a01', n), number: `SO-2026-01${n}` }], pieces: '7', what: 'Demo jacket', leftOn: '2026-10-28', terms: 'net-30', amount: 204000, currency: 'EUR', noPrice: false, until: '2026-11-09', daysLeft: 11, monthly: false, ...over })
const late: LateRow = { id: uid('1a7e', 1), number: 'FT-2026-00018', companyId: COMPANY, party: party(1), order: { id: uid('0a01', 90), number: 'SO-2026-0090' }, open: 105000, lateOpen: 35000, currency: 'EUR', dueDate: '2026-09-28', daysLate: 31, reminded: 2, remindedAt: '2026-10-14T08:00:00.000Z', reminder: { id: uid('4e11', 1), version: 3, action: 'EMAIL', status: 'PREPARED' } }
const said: SaidRow = { id: uid('5a1d', 1), version: 1, companyId: COMPANY, party: party(2), order: { id: uid('0a01', 91), number: 'SO-2026-0091' }, amount: 60000, currency: 'EUR', paidOn: '2026-10-27', method: 'Bank transfer', note: 'We paid on Tuesday.', hasFile: true, at: '2026-10-28T10:00:00.000Z' }
const draft: DraftRow = { id: uid('d4af', 1), version: 2, docType: 'TD01', companyId: COMPANY, party: party(2), orders: [], pieces: '2', gross: 102000, currency: 'EUR', startedAt: '2026-10-28T15:00:00.000Z', startedBy: 'Fiona Conti', until: '2026-11-03', daysLeft: 5 }
const NOT_SENT: NotSentRow = { id: uid('7a40', 1), number: 'FT-2026-00031', companyId: COMPANY, party: party(1), docType: 'TD01', gross: 128100, currency: 'EUR', issueDate: '2026-10-26', why: 'NOT_SENT', problem: 'PAUSED', until: '2026-11-07', daysLeft: 9 }
const VAT: OrderVat = { order: { id: uid('4e10', 1), number: 'SO-2026-00118' }, companyId: COMPANY, party: { id: uid('4e11', 1), name: 'Demo Motorrad GmbH' }, stand: 'NOT_CHECKED', words: orderVatWords('NOT_CHECKED', { party: 'Demo Motorrad GmbH', number: 'DE136695976' }), zero: true, number: 'DE136695976', vies: { state: 'UNCHECKED', checkedAt: null, validUntil: null }, waiting: [{ depositRequestId: uid('4e12', 1), amount: 27000, currency: 'EUR' }], may: { check: true, invoice: true } }
const FREE = { count: 1, rows: [{ depositRequestId: uid('f4ee', 1), companyId: COMPANY, party: party(0), order: { id: uid('0a01', 12), number: 'SO-2026-0012' }, amount: 50000, currency: 'EUR', mayFree: true }] }
export const WORK: Work = {
  asOf: TODAY,
  goods: { count: 3, rows: [goods(4, {}), goods(9, { party: party(1), pieces: '2', amount: 42000, until: '2026-10-31', daysLeft: 2 }), goods(5, { party: party(2), pieces: '48', amount: 0, noPrice: true, leftOn: '2026-10-25', terms: 'net-30', until: '2026-10-30', daysLeft: 1 })] },
  deposits: null,
  free: null,
  vat: { count: 1, rows: [VAT] },
  refused: { count: 1, rows: [{ id: uid('4e00', 1), number: 'FT-2026-00030', companyId: COMPANY, party: party(2), gross: 84000, currency: 'EUR', state: 'REJECTED', code: '00305', words: null, until: '2026-11-05' }] },
  notSent: { count: 0, rows: [] },
  said: { count: 1, rows: [said] },
  late: { count: 2, rows: [late, { ...late, id: uid('1a7e', 2), number: 'FT-2026-00024', party: party(0), order: null, open: 80000, lateOpen: 80000, dueDate: '2026-10-17', daysLate: 12, reminded: 0, remindedAt: null, reminder: null }] },
  remindersOn: [COMPANY],
  drafts: { count: 1, rows: [draft] },
}
export const NUMBERS: MoneyNumbers = { asOf: TODAY, owed: { sums: [{ currency: 'EUR', amount: 942000 }], late: [{ currency: 'EUR', amount: 185000 }], invoices: 7, lateCustomers: 2 }, cameIn: { month: '2026-10', sums: [{ currency: 'EUR', amount: 380000 }], payments: 4 }, toPay: { by: '2026-11-01', sums: [{ currency: 'EUR', amount: 64000 }], invoices: 2 }, waiting: { cameIn: 1, bank: 3, toPay: 4 } }

const FRAME: PaperFrame = { basics: basics({ logoFileId: null }), design: readyDesign(READY_LOOKS[0]) }
export const LOOK: Look = { companyId: COMPANY, party: party(0), docType: 'TD01', currency: 'EUR', netTotal: 204000, vatTotal: 44880, grossTotal: 248880, issueDate: TODAY, dueDate: '2026-11-28', numberPreview: 'FT-2026-00046', depositsFirst: [], paidBefore: 0, orders: [{ id: uid('0a01', 4), number: 'SO-2026-014' }], problems: [], ready: true, mail: { contacts: [{ id: uid('c0a7', 1), name: 'Bianca Acquisti', email: 'bianca@example.com' }, { id: uid('c0a7', 2), name: 'Ugo Conti', email: 'ugo@example.com' }], problem: null }, taxOffice: 'linked', paper: { document: DOCUMENT, language: 'en', lookId: null } }
export const PRESS: Press = { id: uid('94e5', 1), kind: 'INVOICE_SEND', recordId: uid('d4af', 9), companyId: COMPANY, party: party(0), status: 'WAITING', goesAt: '2026-10-29T10:00:12.000Z', askedAt: '2026-10-29T10:00:00.000Z', askedBy: { id: uid('0005', 1), name: 'Fiona Conti' }, madeRecord: true, number: 'FT-2026-00046', mail: { state: null, problem: null, to: [] }, taxOffice: { state: 'NOT_ASKED', problem: null }, problems: [], late: false, mayUndo: true }
export const UNSENT: Press = { ...PRESS, id: uid('94e5', 2), status: 'DONE', number: 'FT-2026-00045', mail: { state: 'NOT_SENT', problem: 'NO_MAILBOX', to: [] }, mayUndo: false }
const MAIL: MailState = { contacts: LOOK.mail.contacts, problem: 'NO_MAILBOX', phone: '+39 000 0000000', sent: [], maySend: false }
const REMINDER = { id: late.reminder!.id, action: 'EMAIL', status: 'PREPARED', held: [], text: { subject: 'Invoice FT-2026-00018', body: 'Dear Anna,\n€ 350.00 of invoice FT-2026-00018 is still open. It was due on 28 September 2026. Did you pay already? Then please send us the day.' }, version: 3 } as unknown as Reminder
/** Nobody agreed on a day: the customer reads none. */
const NO_DAY_TEXT = 'Dear Anna,\n€ 350.00 of invoice FT-2026-00018 is still open. Did you pay already? Then please send us the day.'
const FOUND: Found = { orders: [{ id: uid('0a01', 4), number: 'SO-2026-014', customerRef: 'PO-1207', companyId: COMPANY, party: party(0), foundBy: 'ORDER', found: null }], invoices: [], more: false }
const PAPERS: PapersModel = {
  q: '014',
  found: FOUND,
  problem: null,
  order: FOUND.orders[0]!,
  papers: [
    { id: uid('f11e', 1), name: 'Order confirmation SO-2026-014.pdf', at: '2026-10-05T09:00:00.000Z', group: 'The order', invoiceId: null },
    { id: uid('f11e', 2), name: 'DDT 152-2026.pdf', at: '2026-10-28T09:00:00.000Z', group: 'Shipments', invoiceId: null },
    { id: uid('f11e', 3), name: 'FT-2026-00046.pdf', at: '2026-10-29T09:00:00.000Z', group: 'Money', invoiceId: uid('d4af', 9) },
  ],
  papersProblem: null,
  busy: null,
}

type Show = 'goods' | 'noPrice' | 'vat' | 'free' | 'refused' | 'notSent' | 'said' | 'late' | 'lateNone' | 'draft' | 'unsent'
interface DeskCase {
  readonly role: Role
  readonly tab: DeskTab
  readonly work: Work | null
  readonly presses: readonly Press[]
  readonly show: Show | null
  readonly ticked?: readonly string[]
  readonly look?: Partial<Look>
  readonly byCustomer?: boolean
  readonly papers?: PapersModel
  readonly remindersOff?: number
  readonly problem?: string
  readonly notice?: DeskModel['notice']
  /** Some were stopped by the link to the tax office. */
  readonly customerOnly?: boolean
  readonly mail?: MailState
  /** Somebody of the customer sees no prices; `chosen`: that person was named by hand. */
  readonly noPrices?: { readonly chosen: boolean }
}
/** Made-up: one person of the customer with a login that shows no prices. */
export const NO_PRICES: NoPrices = { people: [{ contactId: uid('c0a7', 77), name: 'Paolo Esempio', email: 'paolo@example.com' }], loginsHref: '#?tab=people' }
const base = (over: Partial<DeskCase> = {}): DeskCase => ({ role: 'finance', tab: 'todo', work: WORK, presses: [], show: 'goods', ...over })

const pickOf = (rows: readonly Row[], show: Show | null): Row | null => {
  switch (show) {
    case null:
      return null
    case 'noPrice':
      return rows.find((row) => row.kind === 'goods' && row.row.noPrice) ?? null
    case 'lateNone':
      return rows.find((row) => row.kind === 'late' && row.row.reminder === null) ?? null
    default:
      return rows.find((row) => row.kind === show) ?? null
  }
}
function sideOf(row: Row | null, model: DeskCase): ReactNode {
  if (!row) return null
  const may = model.role !== 'sales'
  const nowhere = '#'
  switch (row.kind) {
    case 'goods':
    case 'draft': {
      if (row.kind === 'goods' && row.row.noPrice) return createElement(NoPricePanel, { row: row.row, href: nowhere })
      if (!may) return createElement(WaitsForFinance, { name: row.row.party.name, href: null })
      const look = { ...LOOK, party: row.row.party, ...model.look }
      return createElement(InvoicePanel, { model: { look, frame: FRAME, problem: null, before: { ...beforeOf(look), ...(model.noPrices?.chosen ? { contactId: NO_PRICES.people[0]!.contactId } : {}) } }, noPrices: model.noPrices ? NO_PRICES : null, busy: false, mayIssue: may, problem: null, openHref: row.kind === 'draft' ? nowhere : null, more: [{ id: 'order', label: 'Open order SO-2026-014', href: nowhere }], linkOf: () => ({ href: nowhere, key: 'fix.party' }) })
    }
    case 'late':
      return createElement(LatePanel, { row: row.row, reminder: row.row.reminder ? REMINDER : null, reading: false, text: row.row.reminder ? { subject: REMINDER.text!.subject!, body: row.row.dueDateKnown === false ? NO_DAY_TEXT : REMINDER.text!.body! } : null, busy: false, problem: null, mayRemind: may, mayWrite: may, asOf: WORK.asOf, off: (model.remindersOff ?? 0) > 0, invoiceHref: nowhere, onMoney: () => undefined, more: [{ id: 'list', label: 'Send a list…', href: nowhere }] })
    case 'said':
      return createElement(SaidPanel, { row: row.row, busy: false, problem: null, mayAnswer: may, onMoney: () => undefined, orderHref: nowhere })
    case 'free':
      return createElement(FreePanel, { row: row.row, busy: false, problem: null, href: '#', onFree: row.row.mayFree ? () => undefined : null })
    case 'vat': {
      const vat = may ? row.row : { ...row.row, waiting: row.row.waiting.map(({ amount: _unseen, ...money }) => money), may: { check: false, invoice: false } }
      return createElement(VatPanel, { row: vat, href: nowhere }, createElement(WithMessages, { namespaces: ['vat-check'] }, createElement(VatCheckView, { model: { vat, busy: null, said: null, customerHref: nowhere } })))
    }
    case 'refused':
      return createElement(RefusedPanel, { row: row.row, href: nowhere })
    case 'notSent':
      return createElement(NotSentPanel, { row: row.row, others: row.row.why === 'NO_LINK' ? 1 : 0, busy: false, problem: null, mayIssue: may, mayManage: may, href: nowhere })
    case 'unsent':
      return createElement(UnsentPanel, { press: row.row, mail: model.mail ?? MAIL, link: null, busy: null, problem: null, invoiceHref: nowhere, whatsApp: () => undefined })
    case 'press':
      return null
  }
}

function DeskDesign({ model }: { model: DeskCase }) {
  const can = canOf(model.role)
  const groups = model.work ? groupsOf(model.work, model.presses) : null
  const rows = (groups ?? []).flatMap((group) => group.rows)
  const tickable = (row: Row) => mayTick(row, { ...can, remind: model.role !== 'sales' })
  const ticked = new Set(model.ticked ?? [])
  const picked = pickOf(rows, model.show)
  const picks = picksOf(rows.filter((row) => ticked.has(row.key)))
  const list = createElement(InvoicesListView, { model: { prefix: PREFIX, can, today: TODAY, filter: '', list: { items: can.price ? LIST_ROWS : withoutPrices(LIST_ROWS), more: false, problem: null }, asOf: null, live: 'live', updates: 0, notice: null, dialog: null, dialogProblem: null, busy: false } })
  return inShell(
    '/finance/invoices',
    createElement(DeskView, {
      model: { prefix: PREFIX, numbers: model.role === 'sales' ? { ...NUMBERS, owed: null, toPay: null } : NUMBERS, tab: model.tab, byCustomer: model.byCustomer ?? false, groups, problem: model.problem ?? null, waiting: waitingCount(groups ?? []), notPaid: 7, pick: rowOf(groups ?? [], picked?.key ?? null)?.key ?? null, ticked, picks: { invoices: picks.invoices.length, reminders: picks.reminders.length }, mayPrice: can.price, mayManage: can.manageInvoices, remindersOff: model.remindersOff ?? null, remindHref: model.role === 'owner' ? '#' : null, busy: false, q: model.papers?.q ?? '', notice: model.notice ?? null, undoing: null },
      tickable,
      side: sideOf(picked, model),
      ...(model.customerOnly ? { actions: { onCustomerOnly: () => undefined } } : {}),
      list: model.byCustomer ? createElement(OwingList, { rows: OWING, problem: null, mayPrice: can.price, menuOf: () => [{ id: 'stop', label: 'Stop reminders until a day…', href: '#' }] }) : list,
      papers: model.papers ? createElement(PapersView, { model: model.papers, mayMail: true, invoiceHref: () => '#' }) : null,
      more: [{ id: 'run', label: 'Monthly invoice run', href: '#' }],
    }),
    model.role,
  )
}

export const designScreen = defineDesignScreen<DeskCase>({
  screen: 'SCR-080D',
  title: 'Invoices: what waits, the paper beside it, one press that sends it',
  view: DeskDesign,
  cases: [
    { id: 'todo', label: 'Finance · A morning: goods picked, the paper beside, "Invoice and send"', model: base() },
    { id: 'list', label: 'Finance · What waits, nothing opened: on a phone the list stands alone', model: base({ show: null }) },
    { id: 'list-ticked', label: 'Finance · The same with two goods ticked', model: base({ show: null, ticked: [WORK.goods!.rows[0]!.key, WORK.goods!.rows[1]!.key] }) },
    { id: 'todo-owner', label: 'Owner · The same page', model: base({ role: 'owner' }) },
    { id: 'todo-sales', label: 'Sales · What waits, nothing to press: who does it', model: base({ role: 'sales', work: { ...WORK, late: null, said: null } }) },
    { id: 'deposit-first', label: 'Finance · Nobody sent the deposit’s invoice to the tax office yet: it goes there first', model: base({ look: { depositsUnsent: ['FT-2026-00044'] } }) },
    { id: 'deposit-refused', label: 'Finance · The tax office said no to the deposit’s invoice: that one first', model: base({ look: { depositsRefused: ['FT-2026-00044'] } }) },
    { id: 'no-link', label: 'Finance · No connection to the tax office: who sends the file is said, no tick', model: base({ look: { taxOffice: 'none' } }) },
    { id: 'link-paused', label: 'Finance · The link to the tax office is paused: switch it on, or to the customer only', model: base({ look: { taxOffice: 'paused' } }) },
    { id: 'link-several', label: 'Finance · Two links to the tax office: nobody can say which', model: base({ look: { taxOffice: 'several' } }) },
    { id: 'several-paused', label: 'Finance · Several picked, the link is paused: nothing went, and what a person may do', model: base({ customerOnly: true, notice: { tone: 'warning', words: { key: 'notice.some', params: { count: 2 } }, list: ['Moto Demo S.r.l.: the link to the tax office is paused'] } }) },
    { id: 'abroad', label: 'Finance · A company outside Italy: no tax office at all', model: base({ look: { taxOffice: null } }) },
    { id: 'no-mailbox', label: 'Finance · No mailbox yet: said before the press', model: base({ look: { mail: { ...LOOK.mail, problem: 'NO_MAILBOX' } } }) },
    { id: 'no-contact', label: 'Finance · The customer has no address', model: base({ look: { mail: { contacts: [], problem: 'NO_CONTACT' } } }) },
    { id: 'sees-no-prices', label: 'Finance · A person named by hand who sees no prices: said before the press, the others one press', model: base({ noPrices: { chosen: true } }) },
    { id: 'nobody-sees-prices', label: 'Finance · Nobody of the customer sees prices: why, and where it is changed', model: base({ noPrices: { chosen: false }, look: { mail: { contacts: [], problem: 'NO_PRICES' } } }) },
    { id: 'stopped', label: 'Finance · Something is missing first: said with the place that repairs it', model: base({ look: { ready: false, problems: [{ code: 'BUYER', path: 'party/taxIdentity', message: 'x' }, { code: 'SELLER', path: 'company/reaNumber', message: 'x' }] } }) },
    { id: 'no-price', label: 'Finance · Goods without a price', model: base({ show: 'noPrice' }) },
    { id: 'picked', label: 'Finance · Two goods and a reminder picked', model: base({ ticked: [WORK.goods!.rows[0]!.key, WORK.goods!.rows[1]!.key, `late|${late.id}`] }) },
    { id: 'on-its-way', label: 'Finance · A press on its way, with Undo', model: base({ presses: [PRESS] }) },
    { id: 'not-sent', label: 'Finance · It has its number, the mail did not go: link, download, WhatsApp', model: base({ presses: [UNSENT], show: 'unsent' }) },
    { id: 'not-sent-can', label: 'Finance · The mail can go now', model: base({ presses: [UNSENT], show: 'unsent', mail: { ...MAIL, problem: null, maySend: true } }) },
    { id: 'late', label: 'Finance · A late invoice: the reminder to read and send', model: base({ show: 'late' }) },
    { id: 'late-by-law', label: 'Finance · Nobody agreed on a day: it counts from 30 days, and why is said', model: base({ show: 'late', work: { ...WORK, late: { count: 1, rows: [{ ...late, open: 35000, dueDateKnown: false }] } } }) },
    { id: 'late-none', label: 'Finance · Late, reminders are off: write one by hand', model: base({ show: 'lateNone', remindersOff: 2 }) },
    { id: 'said', label: 'Finance · A customer says "I paid"', model: base({ show: 'said' }) },
    { id: 'vat', label: 'Finance · The deposit is paid, the order says VAT 0 and nobody checked the number', model: base({ show: 'vat' }) },
    { id: 'vat-sales', label: 'Sales · The same: whom to ask', model: base({ role: 'sales', show: 'vat', work: { ...WORK, late: null, said: null } }) },
    { id: 'free', label: 'Finance · Paid too much on a deposit: free the money', model: base({ show: 'free', work: { ...WORK, free: FREE } }) },
    { id: 'free-ask', label: 'Sales · The same: whom to ask', model: base({ role: 'sales', show: 'free', work: { ...WORK, free: { count: 1, rows: [{ ...FREE.rows[0]!, amount: undefined, mayFree: false }] } } }) },
    { id: 'refused', label: 'Finance · The tax office said no', model: base({ show: 'refused' }) },
    { id: 'not-at-tax-office', label: 'Finance · It has its number, the tax office did not get it: send it now', model: base({ show: 'notSent', work: { ...WORK, notSent: { count: 2, rows: [NOT_SENT, { ...NOT_SENT, id: uid('7a40', 2), number: 'FT-2026-00032', party: party(2), why: 'NOT_ASKED', problem: null, until: '2026-10-27', daysLeft: -2 }] } } }) },
    { id: 'for-the-bookkeeper', label: 'Finance · No connection: the bookkeeper sends the file, and a person says so', model: base({ show: 'notSent', look: { taxOffice: 'none' }, work: { ...WORK, notSent: { count: 2, rows: [{ ...NOT_SENT, why: 'NO_LINK', problem: null }, { ...NOT_SENT, id: uid('7a40', 2), number: 'FT-2026-00032', why: 'NO_LINK', problem: null }] } } }) },
    { id: 'draft', label: 'Finance · A draft', model: base({ show: 'draft' }) },
    { id: 'some-refused', label: 'Finance · One of several could not go', model: base({ notice: { tone: 'warning', words: { key: 'notice.some', params: { count: 1 } }, list: ['Moto Demo S.r.l.: a line has no price yet'] } }) },
    { id: 'nothing', label: 'Finance · Nothing waits', model: base({ tab: 'todo', show: null, work: { ...WORK, goods: { count: 0, rows: [] }, refused: { count: 0, rows: [] }, said: { count: 0, rows: [] }, late: { count: 0, rows: [] }, drafts: { count: 0, rows: [] } } }) },
    { id: 'unpaid', label: 'Finance · Not paid, by invoice', model: base({ tab: 'unpaid', show: null }) },
    { id: 'by-customer', label: 'Finance · Not paid, by customer', model: base({ tab: 'unpaid', show: null, byCustomer: true }) },
    { id: 'papers', label: 'Finance · The papers of an order, found by its number', model: base({ show: null, papers: PAPERS }) },
    { id: 'papers-none', label: 'Finance · Nothing found', model: base({ show: null, papers: { ...PAPERS, q: 'zzz', found: { orders: [], invoices: [], more: false }, order: null, papers: null } }) },
    { id: 'loading', label: 'Loading', model: base({ show: null, work: null }) },
    { id: 'failed', label: 'The read failed', model: base({ show: null, work: null, problem: 'problem.read.unavailable' }) },
  ],
})
