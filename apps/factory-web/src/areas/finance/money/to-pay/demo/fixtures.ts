import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../lib/design/design-screen'
import { WithMessages } from '../../../../../record-panels/i18n'
import { STEP_UP_CLOSED } from '../../../_shared/hooks'
import { COMPANY, inShell, PREFIX, TODAY, uid } from '../../../_demo/fixtures'
import type { InvoiceMatch, SupplierInvoice } from '../../../payables/api'
import { PAGE_TOP } from '../../came-in/demo/fixtures'
import type { KeptRow, PaidRow, ToPay, ToPayRow } from '../api'
import { sumsOf } from '../model'
import { ToPayPanel } from '../view/ToPayPanel'
import { ToPayView, type ToPayModel } from '../view/ToPayView'
import { AloneView } from '../../../../../lib/alone/view/AloneView'

/** What we must pay. Every name, number and amount is made up. */
const base = (n: number, supplier: string, number: string, what: string, order: string | null, amount: number, dueDate: string | null) => ({ id: uid('6161', n), companyId: COMPANY, supplier: { id: uid('6262', n), name: supplier }, number, issueDate: '2026-10-02', what, orders: order ? [{ kind: 'PURCHASE' as const, id: uid('6363', n), number: order }] : [], amount, transfer: amount, creditNotes: [] as ToPayRow['creditNotes'], claims: [] as ToPayRow['claims'], currency: 'EUR', dueDate, version: 2 })
const account = { id: uid('6464', 1), masked: 'IT** **** **** 0001', holder: 'Demo Leather S.p.A.' }
export const ROWS: ToPayRow[] = [
  { ...base(1, 'Demo Leather S.p.A.', '2231', 'Kangaroo leather', 'PO-0018', 41000, '2026-10-30'), state: 'RIGHT', part: 'WEEK', difference: null, yes: { id: uid('6565', 1), name: 'Otto Verdi' }, mine: false, account, inList: null, creditNotes: [{ id: uid('6767', 1), number: 'NC-14', amount: 5000, hasYes: true }], transfer: 36000 },
  { ...base(2, 'Demo Express S.r.l.', '88-120', '4 parcels in October', null, 23000, '2026-10-26'), state: 'RIGHT', part: 'WEEK', difference: null, yes: { id: uid('6565', 1), name: 'Otto Verdi' }, mine: false, account: null, inList: { id: uid('6666', 1), weekStart: '2026-10-26', approved: false } },
  { ...base(3, 'Demo Zips S.n.c.', '771', 'Zips, 40 cm', 'PO-0021', 9600, '2026-11-02'), state: 'DIFFERENT', part: 'LOOK', difference: 1200, yes: null, mine: false, account, inList: null },
  { ...base(4, 'Demo Print', '19', 'Labels', null, 14000, '2026-10-20'), state: 'SAY_YES', part: 'LOOK', difference: null, yes: null, mine: false, account, inList: null },
  { ...base(5, 'Demo Machines GmbH', 'R-501', 'A sewing machine', null, 1450000, '2026-11-20'), state: 'SECOND_YES', part: 'LOOK', difference: null, yes: { id: uid('6565', 2), name: 'Fiona Conti' }, mine: true, account, inList: null },
  { ...base(6, 'Demo Leather S.p.A.', '2240', 'Cowhide', 'PO-0022', 143400, '2026-11-20'), state: 'RIGHT', part: 'LATER', difference: null, yes: null, mine: false, account, inList: null },
]
/** The same leather, broken: one claim the supplier said yes to, one they have not answered. */
const CLAIM = { id: uid('6868', 1), number: 'CLM-0009', status: 'ACCEPTED' as const, net: 5000, gross: 6100, keep: true, creditHere: null }
const CLAIMED: ToPayRow[] = ROWS.map((row, at) => (at === 0 ? { ...row, creditNotes: [], transfer: row.amount, claims: [CLAIM] } : at === 3 ? { ...row, claims: [{ ...CLAIM, id: uid('6868', 2), number: 'CLM-0011', status: 'SENT' as const, net: null, gross: null, keep: false }] } : row))
/** Kept back for claims when their invoices were paid. */
const kept = (n: number, state: KeptRow['state'], open: number, credit: string | null): KeptRow => ({ claim: { id: uid('6969', n), number: `CLM-000${n}` }, invoice: { id: uid('7070', n), number: `219${n}`, version: 3 }, supplier: { id: uid('6262', n), name: ['Demo Leather S.p.A.', 'Demo Zips S.n.c.', 'Demo Thread', 'Demo Print'][n - 1]! }, companyId: COMPANY, state, amount: 6100, open, currency: 'EUR', since: '2026-10-09', credit: credit ? { id: uid('6767', 10 + n), number: credit } : null })
const KEPT: KeptRow[] = [kept(1, 'NO_CREDIT', 6100, null), kept(2, 'REST', 1300, 'NC-30'), kept(3, 'MORE', 900, 'NC-31'), kept(4, 'WAITS', 6100, null)]
const PAID: PaidRow[] = [{ ...base(7, 'Demo Thread', '3300', 'Thread', 'PO-0011', 4200, '2026-10-12'), paidOn: '2026-10-12', words: 'CRO-0000-ESEMPIO-51' }]
const LIST: ToPay = { kept: [], rows: ROWS, paid: PAID, credits: 1, weekEnds: '2026-11-01', nextDue: '2026-11-20', more: false, readAt: '2026-10-29T10:00:00.000Z' }
const CAN = { view: true, manage: true, accept: true, approve: true, pay: true, cost: true, upload: true, purchasing: true, account: true, closeMonth: true }
const match = (over: Partial<InvoiceMatch>): InvoiceMatch => ({ id: uid('6767', 1), invoiceLineId: uid('6868', 1), lineSeq: 1, purchaseOrderLineId: uid('6969', 1), subcontractOrderId: null, order: null, receipt: null, unit: 'PCS', orderedQuantity: '10', orderedUnitPrice: '8.40', receivedQuantity: '10', invoicedQuantity: '10', invoicedUnitPrice: '9.60', differenceAmount: 1200, quantityTolerancePct: '0', priceTolerancePct: '0', withinTolerance: false, verdict: 'DIFFERENCE', words: { en: '', it: '' }, stale: false, accepted: null, version: 1, ...over })
const detail = (row: ToPayRow, over: Partial<SupplierInvoice> = {}): SupplierInvoice =>
  ({
    id: row.id,
    supplier: { id: row.supplier.id, code: 'S-01', name: row.supplier.name, country: 'IT' },
    number: row.number,
    currency: 'EUR',
    dueDate: row.dueDate,
    status: 'RECEIVED',
    version: 2,
    lines: [{ id: uid('6868', 1), seq: 1, kind: 'GOODS', description: row.what ?? '', itemCode: null, quantity: '10', uom: 'PCS', unitPrice: '9.60', discountPct: null, netAmount: 9600, vatRatePct: '22', vatNature: null, siteId: null, purchaseOrderLine: { id: uid('6969', 1), orderId: uid('6363', 3), orderNumber: 'PO-0021', seq: 1, item: { code: 'Z-40', name: 'Zip' }, quantity: '10', uom: 'PCS' }, subcontractOrder: null, version: 1 }],
    matches: [match({})],
    files: { xml: null, pdf: null },
    registeredBy: null,
    approval: { approvedAt: null, approvedBy: null, note: null, ready: false, problems: [{ code: 'DIFFERENCES', message: '' }] },
    dispute: null,
    ...over,
  }) as unknown as SupplierInvoice

interface Case {
  readonly model: Partial<ToPayModel>
  readonly panel?: { readonly row: number; readonly detail: Partial<SupplierInvoice> | null; readonly can?: Partial<typeof CAN>; readonly problem?: boolean; /** Nobody else in the company could say yes. */ readonly alone?: 'MAY' | 'SWITCH' }
}
const modelOf = (over: Partial<ToPayModel>): ToPayModel => {
  const model = { prefix: PREFIX, can: CAN, today: TODAY, list: { value: LIST, problem: null }, pick: null, ticked: new Set<string>(), day: TODAY, words: '', whole: null, lock: { asked: false, reason: '' }, busy: null, refused: null, sums: null, back: null, stepUp: STEP_UP_CLOSED, ...over }
  return { ...model, sums: over.sums ?? sumsOf(ROWS.filter((row) => model.ticked.has(row.id))) }
}
function ToPayDesign({ model: item }: { model: Case }) {
  const row = item.panel ? (item.model.list?.value?.rows ?? ROWS)[item.panel.row]! : null
  const side = item.panel && row
    ? createElement(WithMessages, { namespaces: ['finance-money', 'finance', 'finance-payables', 'stock', 'alone'], children: createElement(ToPayPanel, { prefix: PREFIX, can: { ...CAN, ...item.panel.can }, row, detail: { value: item.panel.detail ? detail(row, item.panel.detail) : null, problem: null }, problem: item.panel.problem ? [{ key: 'problem.write.moved' }] : null, busy: null, me: null, alone: item.panel.alone ? createElement(AloneView, { model: { says: item.panel.alone, busy: false, problem: null, code: { open: false, busy: false, problem: null } } }) : null }) })
    : null
  return inShell('/finance/payables', createElement(ToPayView, { model: modelOf({ ...item.model, pick: row?.id ?? null }), top: PAGE_TOP('pay'), side }))
}
const BANK_SAYS = { matchId: uid('7171', 1), lineId: uid('7272', 1), day: '2026-10-27', amount: 41000, accepted: false, fits: true, may: true, together: [] as string[], less: [] as string[] }
const NEWCOMERS = {
  may: true,
  who: [],
  rows: [
    { itemId: uid('7373', 1), version: 1, receivedOn: '2026-10-26', fileName: 'demo-1.xml', sender: { name: 'Demo Needles S.r.l.', taxNumber: 'IT00000006064' }, known: null, invoices: [{ number: '2026/88', day: '2026-10-24', kind: 'INVOICE' as const, amount: 6100, currency: 'EUR', dueDate: null }] },
    { itemId: uid('7373', 2), version: 1, receivedOn: '2026-10-27', fileName: 'demo-2.xml', sender: { name: 'Demo Leather Goods S.r.l.', taxNumber: 'IT00000007070' }, known: { id: uid('7474', 1), name: 'Demo Leather Goods' }, invoices: [{ number: '14', day: '2026-10-27', kind: 'INVOICE' as const, amount: 1464, currency: 'EUR', dueDate: null }] },
    { itemId: uid('7373', 3), version: 1, receivedOn: '2026-10-27', fileName: 'demo-3.xml', sender: { name: 'DEMO FABRICS S.R.L.', taxNumber: 'IT00000008086' }, known: null, maybe: { id: uid('7474', 2), code: 'DEMO-FABRICS', name: 'Demo Fabrics', by: 'ORDER' as const, sure: true, order: 'PO-2026-00012', may: true }, invoices: [{ number: 'A/31', day: '2026-10-26', kind: 'INVOICE' as const, amount: 24400, currency: 'EUR', dueDate: null }] },
  ],
}
const two = new Set([ROWS[0]!.id, ROWS[1]!.id])

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-153B',
  title: 'What we must pay: this week, look at it first, later; pay several with one press',
  view: ToPayDesign,
  cases: [
    { id: 'list', label: 'Finance · What waits', model: { model: {} } },
    { id: 'claim', label: 'Finance · Broken goods: the claim beside the full invoice', model: { model: { list: { value: { ...LIST, rows: CLAIMED }, problem: null } }, panel: { row: 0, detail: {} } } },
    { id: 'claim-less', label: 'Finance · Picked: pay it less the claim', model: { model: { list: { value: { ...LIST, rows: CLAIMED }, problem: null }, ticked: new Set([ROWS[0]!.id]), lessClaims: { on: true, sums: [{ currency: 'EUR', amount: 6100 }], numbers: ['CLM-0009'] }, sums: [{ currency: 'EUR', amount: 34900 }] } } },
    { id: 'claim-credit-here', label: 'Finance · A credit note is here that names no claim', model: { model: { list: { value: { ...LIST, rows: CLAIMED.map((row, at) => (at === 0 ? { ...row, claims: [{ ...CLAIM, keep: false, creditHere: { id: uid('6767', 9), number: 'NC-21' } }] } : row)) }, problem: null } } } },
    { id: 'kept', label: 'Finance · Kept back for broken goods, and still open', model: { model: { list: { value: { ...LIST, kept: KEPT }, problem: null } } } },
    { id: 'picked', label: 'Finance · Two picked: copy the bank data, I paid these 2', model: { model: { ticked: two } } },
    { id: 'bank', label: 'Finance · The bank paid one of them already: is it this one?', model: { model: { list: { value: { ...LIST, rows: [{ ...ROWS[0]!, creditNotes: [], bankSays: BANK_SAYS }, { ...ROWS[1]!, bankSays: { ...BANK_SAYS, matchId: uid('7171', 2), day: '2026-10-26', amount: 20000, fits: false } }, ...ROWS.slice(2)] }, problem: null } } } },
    { id: 'tax-office', label: 'Finance · From a file, and the tax office says another sum: that one counts', model: { model: { list: { value: { ...LIST, rows: [{ ...ROWS[0]!, taxOffice: { why: 'OTHER_SUM', amount: 4_880, currency: 'EUR' } }, { ...ROWS[1]!, taxOffice: { why: 'OTHER_ACCOUNT', amount: 23_000, currency: 'EUR' } }, ...ROWS.slice(2)] }, problem: null } } } },
    { id: 'bank-together', label: 'Finance · One transfer of the bank for two invoices', model: { model: { list: { value: { ...LIST, rows: [{ ...ROWS[0]!, creditNotes: [], bankSays: { ...BANK_SAYS, together: [ROWS[1]!.number] } }, { ...ROWS[1]!, bankSays: { ...BANK_SAYS, together: [ROWS[0]!.number] } }, ...ROWS.slice(2)] }, problem: null } } } },
    { id: 'bank-less', label: 'Finance · The bank paid an invoice less a claim', model: { model: { list: { value: { ...LIST, rows: CLAIMED.map((row, at) => (at === 0 ? { ...row, bankSays: { ...BANK_SAYS, amount: (row.amount ?? 0) - CLAIM.gross, fits: false, less: [CLAIM.id] } } : row)) }, problem: null } } } },
    { id: 'bank-less-written', label: 'Finance · The same, said in Bank already: it is not written here', model: { model: { list: { value: { ...LIST, rows: CLAIMED.map((row, at) => (at === 0 ? { ...row, bankSays: { ...BANK_SAYS, amount: (row.amount ?? 0) - CLAIM.gross, fits: false, accepted: true, less: [CLAIM.id] } } : row)) }, problem: null } } } },
    { id: 'bank-lock', label: 'Finance · The same in a month that is closed: why it goes in all the same', model: { model: { bankLock: { id: ROWS[0]!.id, reason: '' }, list: { value: { ...LIST, rows: [{ ...ROWS[0]!, creditNotes: [], bankSays: BANK_SAYS }, ...ROWS.slice(1)] }, problem: null } } } },
    { id: 'newcomer', label: 'Finance · The first invoice of a supplier nobody typed in yet: who is this?', model: { model: { newcomers: NEWCOMERS } } },
    { id: 'newcomer-ask', label: 'A person who may not add a supplier reads whom to ask', model: { model: { newcomers: { ...NEWCOMERS, may: false, who: ['Lucia Demo', 'Olga Demo'] } } } },
    { id: 'lock', label: 'Finance · The month is closed: why it goes in anyway', model: { model: { ticked: two, lock: { asked: true, reason: '' } } } },
    { id: 'refused', label: 'Finance · One of them did not go, with why', model: { model: { refused: [{ number: '771', supplier: 'Demo Zips S.n.c.', code: 'NOT_APPROVED' }] } } },
    { id: 'look', label: 'Finance · A difference beside its order', model: { model: {}, panel: { row: 2, detail: {} } } },
    { id: 'yes', label: 'Finance · Say yes', model: { model: {}, panel: { row: 3, detail: { matches: [match({ invoicedUnitPrice: '8.40', differenceAmount: 0, withinTolerance: true, verdict: 'WITHIN' })], approval: { approvedAt: null, approvedBy: null, note: null, ready: true, problems: [] } } } } },
    { id: 'mine', label: 'Finance · You typed it in: somebody else says yes', model: { model: {}, panel: { row: 3, detail: { approval: { approvedAt: null, approvedBy: null, note: null, ready: false, problems: [{ code: 'OWN_INVOICE', message: '' }], whose: ['Lucia Demo', 'Olga Demo'] } } } } },
    { id: 'alone', label: 'Finance · You typed it in, and nobody else is there: this yes is yours', model: { model: {}, panel: { row: 3, alone: 'MAY', detail: { approval: { approvedAt: null, approvedBy: null, note: null, ready: true, problems: [], whose: [], alone: 'MAY' } } } } },
    { id: 'alone-switch', label: 'Finance · You typed it in, and nobody else is there: switch it on', model: { model: {}, panel: { row: 3, alone: 'SWITCH', detail: { approval: { approvedAt: null, approvedBy: null, note: null, ready: false, problems: [{ code: 'OWN_INVOICE', message: '' }], whose: [], alone: 'SWITCH' } } } } },
    { id: 'new-supplier-other', label: 'Finance · You added this supplier: somebody else says yes to the first invoice', model: { model: {}, panel: { row: 3, detail: { approval: { approvedAt: null, approvedBy: null, note: null, ready: false, problems: [{ code: 'OWN_SUPPLIER', message: '' }], whose: ['Lucia Demo', 'Olga Demo'] } } } } },
    { id: 'new-supplier-me', label: 'Finance · You added this supplier, and nobody else may say yes: say that you know them', model: { model: {}, panel: { row: 3, detail: { approval: { approvedAt: null, approvedBy: null, note: null, ready: false, problems: [{ code: 'KNOW_SUPPLIER', message: '' }], whose: ['Franco Demo'] } } } } },
    { id: 'reading', label: 'Finance · The invoice is read', model: { model: {}, panel: { row: 3, detail: null } } },
    { id: 'moved', label: 'Finance · It changed meanwhile', model: { model: {}, panel: { row: 2, detail: {}, problem: true } } },
    { id: 'empty', label: 'Finance · Nothing to pay this week', model: { model: { list: { value: { ...LIST, rows: ROWS.slice(5), credits: 0 }, problem: null } } } },
    { id: 'back', label: 'Finance · A wrong "paid" taken back', model: { model: { back: { row: PAID[0]!, lock: false } } } },
    { id: 'no-price', label: 'A person without the cost right: no amount', model: { model: { can: { ...CAN, cost: false, pay: false, approve: false, accept: false, account: false }, list: { value: { ...LIST, rows: ROWS.map(({ amount: _amount, transfer: _transfer, difference: _difference, ...row }) => row), paid: PAID.map(({ amount: _amount, ...row }) => row) }, problem: null } } } },
    { id: 'reading-list', label: 'The list is read', model: { model: { list: { value: null, problem: null } } } },
    { id: 'no-right', label: 'A person who may not see them', model: { model: { can: { ...CAN, view: false } } } },
  ],
})
