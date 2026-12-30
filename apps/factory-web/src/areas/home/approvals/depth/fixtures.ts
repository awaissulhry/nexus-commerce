import { phrase } from '@nexus/factory-domain/insights/words'
import { approvalRow, CAN, GRAINS, PEOPLE, PREFIX, pending } from '../../../sales/quotes/record/fixtures'
import type { TodayItem } from '../../today/model'
import type { TaskDetail, TaskRow } from '../api'
import { rowsOf, type InboxRow } from '../inbox'
import type { BulkLine, InboxViewModel, ReviewTab } from '../model'
import type { HistoryLine } from '../../../../shell/panels/approvals/api'
import { designAlone } from '../../../../lib/alone/fixtures'

/**
 * SCR-030 — Home › Approvals in depth (B-W2b-307) — the cases the screen's `../fixtures.ts` draws (this file exports no
 * design screen of its own) — made-up data only (PLAN §3.1): invented people, records and numbers.
 * Finance's inbox with every kind in one list: three price changes of the approval engine (Approve 3), a purchase order
 * whose rule signs "Released" with a fresh code, a quote under the margin floor (W1), and the approvals decided on their
 * own page (a change order, an SMV change, an inspection plan version).
 */

const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 10, day, hour, minute)).toISOString()
const NOW = at(12, 10, 42)
const COMPANY = '0190f0e2-1111-7000-8000-000000000001'
const id = (n: number) => `0190f0e2-3070-7000-8000-${String(n).padStart(12, '0')}`
const BRUNO = { kind: 'PERSON' as const, id: id(901), name: 'Bruno Esempio', me: false }
const ME = { kind: 'PERSON' as const, id: PEOPLE.finance, name: 'Fiona Conti', me: true }
const words = (en: string, it: string) => ({ en, it })

const task = (n: number, overrides: Partial<TaskRow> = {}): TaskRow => ({
  id: id(n),
  kind: 'PRICE_CHANGE',
  kindLabel: words('Price change', 'Cambio di prezzo'),
  status: 'PENDING',
  summary: `PRICE-DEMO-00${n} · Giacca Demo ${n}: list price 249.00 → 269.00`,
  // B-W2b-382: the record in words as its kind reads it (codes only): the row says "{kind}: {record}", never `summary`.
  record: { type: 'PriceListLine', id: id(100 + n), label: `PRICE-DEMO-00${n} · Giacca Demo ${n}` },
  companyId: COMPANY,
  siteId: null,
  requester: { ...BRUNO },
  approver: { kind: 'ROLE', id: id(950), name: 'Finance', me: false },
  rule: { id: id(960), name: 'Price rises over 5 %', sentence: words("Price change: rise over 5 → Finance", "Cambio di prezzo: aumento oltre 5 → Finanza") },
  signatureMeaning: null,
  requireStepUp: false,
  changeSize: words('1 field', '1 campo'),
  facts: [
    { field: 'rise', label: words('rise', 'aumento'), value: '8.0', grain: null },
    { field: 'newPrice', label: words('new price', 'nuovo prezzo'), value: '269.00', grain: 'price' },
    { field: 'currency', label: words('currency', 'valuta'), value: 'EUR', grain: null },
  ],
  requestedAt: at(11, 9 + n),
  dueAt: at(13, 9),
  overdue: false,
  decidedAt: null,
  recheck: 'CURRENT',
  approve: { allowed: true, why: null },
  version: 1,
  ...overrides,
})

const PRICE_1 = task(1)
const PRICE_2 = task(2)
const PRICE_3 = task(3)
const PO = task(4, {
  kind: 'PURCHASE_ORDER',
  kindLabel: words('Purchase order', "Ordine d'acquisto"),
  summary: 'PO-DEMO-0042 to Conceria Esempio: 3 lines, to be sent',
  record: { type: 'PurchaseOrder', id: id(140), label: 'PO-DEMO-0042 · rev 1' },
  rule: { id: id(961), name: 'Orders over 5,000', sentence: words("Purchase order: order value over 5000 → Finance, signed 'Released'", "Ordine d'acquisto: valore dell'ordine oltre 5000 → Finanza, firmato 'Rilasciato'") },
  signatureMeaning: 'RELEASED',
  requireStepUp: true,
  changeSize: words('2 fields', '2 campi'),
  facts: [
    { field: 'orderValue', label: words('order value', "valore dell'ordine"), value: '6120', grain: 'cost' },
    { field: 'currency', label: words('currency', 'valuta'), value: 'EUR', grain: null },
    { field: 'lineCount', label: words('lines', 'righe'), value: 3, grain: null },
    { field: 'supplierStatus', label: words('supplier status', 'stato del fornitore'), value: 'ACTIVE', grain: null },
  ],
  requestedAt: at(10, 15, 30),
  dueAt: at(11, 15, 30),
  overdue: true,
})
// B-W2b-382: a credit hold of the approval engine; its subject (a credit check) has no page: its parent, the held order, does.
const CREDIT = task(6, { kind: 'CREDIT_OVERRIDE', kindLabel: words('Credit override', 'Sblocco del fido'), summary: 'Credit check of SO-DEMO-0170: over the limit', record: { type: 'CreditCheck', id: id(160), label: 'SO-DEMO-0170 · Moto Club Esempio', parent: { type: 'SalesOrder', id: id(170) } }, facts: [], requestedAt: at(12, 8) })
const CHANGED = task(5, { summary: 'PRICE-DEMO-005 · Pantalone Demo: list price 189.00 → 199.00', recheck: 'CHANGED', approve: { allowed: false, why: 'It changed since you looked.' }, requestedAt: at(9, 11) })

const HISTORY: HistoryLine[] = [
  { id: id(301), source: 'ApprovalEvent', action: 'REQUESTED', at: at(10, 15, 30), by: BRUNO, words: 'Lines updated after the call with the tannery.', reasonCode: null, meaning: null, taskId: PO.id },
  { id: id(300), source: 'ApprovalEvent', action: 'STALE', at: at(10, 14, 2), by: { kind: 'SYSTEM', id: null, name: 'System', me: false }, words: null, reasonCode: null, meaning: null, taskId: id(399) },
  { id: id(299), source: 'ApprovalEvent', action: 'REQUESTED', at: at(10, 9, 10), by: BRUNO, words: null, reasonCode: null, meaning: null, taskId: id(399) },
  // B-TH-270 (R1-G05): an earlier decision on the record with its signature's meaning — Context & history keeps both.
  { id: id(298), source: 'ApprovalEvent', action: 'APPROVED', at: at(9, 11, 40), by: { kind: 'PERSON', id: id(902), name: 'Marco Demo', me: false }, words: 'Prices checked against the tannery list.', reasonCode: null, meaning: 'REVIEWED', taskId: id(398) },
]

export const PO_DETAIL: TaskDetail = {
  ...PO,
  changes: [
    { field: 'status', label: words('status', 'stato'), from: 'DRAFT', to: 'SENT', grain: null },
    { field: 'line2Quantity', label: words('line 2 quantity', 'quantità riga 2'), from: '120', to: '140', grain: null },
  ],
  fingerprint: '9f2c4a7be01d55aa31c0e9f4d2b7a611',
  recheckLine: { checkedAt: NOW, words: 'Still current', changed: [] },
  rules: [PO.rule!],
  deciders: [
    { id: PEOPLE.finance, name: 'Fiona Conti' },
    { id: id(902), name: 'Marco Demo' },
  ],
  decided: null,
  withdrawn: null,
  staleAt: null,
  history: HISTORY,
  reject: { allowed: true, why: null },
  withdraw: { allowed: false, why: 'Only the person who asked for this request takes it back.' },
}

const item = (n: number, kind: string, state: string, record: TodayItem['record'], said: { key: string; params: Record<string, string | number | string[]> }, why: string, due: TodayItem['due'] = null): TodayItem => ({
  key: `${kind}:${record.id}`,
  kind,
  state,
  category: 'APPROVAL',
  severity: 'MEDIUM',
  severityWord: 'Medium',
  group: 'TODAY',
  record,
  companyId: COMPANY,
  siteId: null,
  partyId: null,
  sentence: '',
  why: '',
  blocks: null,
  words: { sentence: said, why: { key: why, params: {} }, blocks: null },
  sentenceFigure: null,
  due,
  since: at(11, 8 + n),
  ageDays: 1,
  decide: 'OPEN',
  figures: null,
  condition: `c${n}`,
  actions: { version: 0, verbs: [], assigned: null, acknowledged: null },
})
const ref = (value: ReturnType<typeof phrase>) => ({ key: value.key, params: value.params as Record<string, string | number | string[]> })
const CHANGE_ORDER = item(1, 'CHANGE_ORDER', 'SUBMITTED', { type: 'ChangeOrder', id: id(201), label: 'ECO-DEMO-0007' }, ref(phrase('CHANGE_ORDER.SUBMITTED', { number: 'ECO-DEMO-0007', style: 'GIACCA-DEMO', title: 'Collar 2 mm higher' })), 'why.CHANGE_ORDER.product_changes_approve', { date: '2026-11-14', days: 2, word: 'SOON' })
const SMV = item(2, 'SMV_CHANGE', 'PROPOSED', { type: 'OperationTimeVersion', id: id(202), label: 'CUT v3' }, ref(phrase('SMV_CHANGE.PROPOSED', { code: 'CUT', minutes: '4.25', effectiveDate: '2026-11-16' })), 'why.SMV_CHANGE.product_smv_approve')
const PLAN = item(3, 'PLAN_VERSION', 'SUBMITTED', { type: 'InspectionPlan', id: id(203), label: 'IP-DEMO-003' }, ref(phrase('PLAN_VERSION.SUBMITTED', { code: 'IP-DEMO-003', number: '4' })), 'why.PLAN_VERSION.quality_plans_approve')
const QUOTE = approvalRow({ askedAt: at(11, 16) })

const withHref = (row: InboxRow): InboxRow => ({
  ...row,
  href: row.task ? `${PREFIX}/records/${row.task.record.type}/${row.task.record.id}` : row.quote ? `${PREFIX}/sales/quotes/${row.quote.quoteId}?tab=approval` : row.kind === 'CHANGE_ORDER' ? `${PREFIX}/products/changes?tile=MINE_TO_APPROVE&decide=order:${row.item!.record.id}` : row.kind === 'SMV_CHANGE' ? `${PREFIX}/products/changes?decide=smv:${row.item!.record.id}` : `${PREFIX}/quality/plans/${row.item!.record.id}`,
})
const WAITING_ROWS = rowsOf('waiting', { tasks: [PRICE_1, PRICE_2, PRICE_3, PO, CHANGED], quotes: [QUOTE], items: [CHANGE_ORDER, SMV, PLAN] }).map(withHref)

export function depthModel(overrides: Partial<InboxViewModel> = {}): InboxViewModel {
  return {
    prefix: PREFIX,
    me: PEOPLE.finance,
    grains: GRAINS.finance,
    can: { quotes: CAN.finance, tasks: true, decide: true, today: true, rules: true },
    controls: { view: 'waiting', f: '', q: '', changed: false, open: null },
    rows: { items: WAITING_ROWS, problem: null },
    counts: { waiting: 9, overdue: 1, mine: 2, decided: 6 },
    changedSinceAsked: 1,
    capped: false,
    companies: { [COMPANY]: 'Demo Pelletteria S.r.l.' },
    asOf: NOW,
    offline: false,
    busy: false,
    notice: null,
    quoteReview: null,
    quoteRejecting: false,
    taskReview: null,
    dialog: null,
    ...overrides,
  }
}

/** The second yes to an answer in the name of a customer, about a changed order: for a person who reads no prices, and for one who does. */
const FOR_CUSTOMER = task(7, {
  kind: 'BRAND_OVERRIDE',
  kindLabel: words('Decision for a customer', 'Decisione per conto di un cliente'),
  summary: 'Revised order · SO-DEMO-0170: decide it for the customer',
  record: { type: 'ApprovalRequest', id: id(170), label: 'Revised order · SO-DEMO-0170 · version 2' },
  changeSize: words('2 fields', '2 campi'),
  facts: [],
  approve: { allowed: false, why: 'This question speaks of money. Who reads prices answers it: Lucia Conti.' },
})
const forCustomer = (reads: boolean): TaskDetail => ({
  ...PO_DETAIL,
  ...FOR_CUSTOMER,
  approve: reads ? { allowed: true, why: null } : FOR_CUSTOMER.approve,
  changes: [{ field: 'status', label: null, from: 'OPEN', to: 'APPROVED', grain: null, fromWords: words('Waiting', 'In attesa'), toWords: words('Approved', 'Approvato') }],
  rules: [],
  history: [],
  deciders: [{ id: id(903), name: 'Lucia Conti' }],
  asked: { question: reads ? 'Two jackets more: the order is 12,400.00 € now. Is that right?' : null },
  approveHeld: reads ? null : words('This question speaks of money. Who reads prices answers it: Lucia Conti.', 'Questa domanda parla di soldi. Risponde chi legge i prezzi: Lucia Conti.'),
})

const review = (tab: ReviewTab = 'change', detail: TaskDetail = PO_DETAIL): InboxViewModel['taskReview'] => ({
  id: detail.id,
  detail: { status: 'ready', value: detail },
  history: { allowed: true, now: Date.parse(NOW), read: { status: 'ready', lines: HISTORY, more: false } },
  tab,
})

const PRICE_KEYS = [PRICE_1, PRICE_2, PRICE_3].map((row) => `task:${row.id}`)
const BULK_LINES: BulkLine[] = [
  { key: PRICE_KEYS[0]!, id: PRICE_1.id, version: 1, request: { kindLabel: PRICE_1.kindLabel, record: PRICE_1.record }, leftOut: null },
  { key: PRICE_KEYS[1]!, id: PRICE_2.id, version: 1, request: { kindLabel: PRICE_2.kindLabel, record: PRICE_2.record }, leftOut: null },
  { key: PRICE_KEYS[2]!, id: PRICE_3.id, version: 2, request: { kindLabel: PRICE_3.kindLabel, record: PRICE_3.record }, leftOut: 'inbox.held.changed' },
]

const mineRows = rowsOf('mine', {
  tasks: [
    task(11, { requester: { ...ME }, approver: { kind: 'ROLE', id: id(951), name: 'Purchasing manager', me: false }, approve: { allowed: false, why: 'You asked for this.' } }),
    task(12, { status: 'REJECTED', requester: { ...ME }, decidedAt: at(10, 12), approve: { allowed: false, why: 'Decided.' } }),
  ],
  quotes: [],
  items: [],
}).map(withHref)
const decidedRows = rowsOf('decided', {
  tasks: [task(21, { status: 'APPROVED', decidedAt: at(11, 10), approver: { kind: 'ROLE', id: id(950), name: 'Finance', me: true } }), task(22, { kind: 'PURCHASE_ORDER', kindLabel: words('Purchase order', "Ordine d'acquisto"), summary: 'PO-DEMO-0039 to Conceria Esempio: 1 line, to be sent', status: 'APPROVED', signatureMeaning: 'RELEASED', decidedAt: at(10, 9) })],
  quotes: [approvalRow({ status: 'APPROVED', decidedBy: { id: PEOPLE.finance, name: 'Fiona Conti', you: true }, decidedAt: at(9, 10, 12), mayDecide: false, held: 'NOT_WAITING' })],
  items: [],
}).map(withHref)

export const DEPTH_CASES: readonly { id: string; label: string; model: InboxViewModel; note?: string }[] = [
  { id: 'w2b-307-inbox', label: 'B-W2b-307 · Finance · every request in one inbox', model: depthModel(), note: 'Price changes and a purchase order of the approval engine, a quote (W1), a change order, an SMV change and an inspection plan version (each decided on its own page). The notice: 1 request changed since it was asked.' },
  { id: 'w2b-307-selected', label: 'B-W2b-307 · three price changes ticked: Approve 3', model: depthModel({ selected: PRICE_KEYS, focusRow: 0 }), note: 'Only requests of one kind with no signature may be ticked; the signed purchase order and the rows decided on their own page say why their box is held.' },
  { id: 'w2b-307-bulk', label: 'B-W2b-307 · Approve 3 price changes: each re-read, one left out', model: depthModel({ selected: PRICE_KEYS, dialog: { kind: 'bulk', keys: PRICE_KEYS, lines: BULK_LINES, state: { phase: 'ready' } } }), note: 'Two still current are approved together; the third changed since it was asked and is left out with the reason.' },
  { id: 'w2b-307-bulk-done', label: 'B-W2b-307 · Approve 2: what became of each', model: depthModel({ dialog: { kind: 'bulk', keys: PRICE_KEYS, lines: BULK_LINES, state: { phase: 'done', results: { [PRICE_KEYS[0]!]: { ok: true, words: 'approved' }, [PRICE_KEYS[1]!]: { ok: false, words: 'refusal.STALE' } } } } }) },
  { id: 'w2b-307-review', label: 'B-W2b-307 · the review of a purchase order (Change)', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review('change') }), note: "Still current · checked 10:42; status DRAFT → SENT and a quantity; the rule that asked; who can decide; Approve as 'Released' (A) and Reject (R)." },
  { id: 'for-customer-money', label: 'A second yes about money, for a person who reads no prices: who says it stands there; the no is theirs', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: FOR_CUSTOMER.id }, taskReview: review('change', forCustomer(false)) }) },
  { id: 'for-customer-reads', label: 'The same for a person who reads prices: what the customer was asked', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: FOR_CUSTOMER.id }, taskReview: review('change', forCustomer(true)) }) },
  // ---- B-TH-270 (PL6, picture 40): the window's tabs 4 → 2 (Change · Context & history), the request's thread docked in its right column.
  {
    id: 'w2b-307-review-context',
    label: 'B-TH-270 · the review: Context & history (the approval history with its signature meanings)',
    model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review('context') }),
    note: 'The record’s facts and Open full page, then every approval of its record: who did what and when, the meaning of each signature ("Marco Demo approved as ‘Reviewed’"), the words of a no. Its own read, never the thread’s Changes view.',
  },
  {
    id: 'th-270-review-thread',
    label: 'B-TH-270 · the review window: the request’s thread docked on the right (PL6)',
    model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review('change') }),
    note: 'The old Conversation tab is the thread docked in the window’s right column (~40 % of the 1160 px window), beside Change and Context & history. Office notes only (an approval has no party): no "Reply to", no customer files. Its "⋯" holds Activity’s tools (Add task, Ask a partner to approve, Share with a partner, Followers, Remind me). A / R stay the window’s keys outside the thread.',
  },
  // ---- end B-TH-270
  { id: 'w2b-307-sign', label: "B-W2b-307 · Approve as 'Released' (a fresh code)", model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review(), dialog: { kind: 'sign', busy: false, problem: null } }), note: 'The meaning, the version it binds to, a fresh authenticator code.' },
  { id: 'w2b-307-sign-wrong', label: 'B-W2b-307 · the signature: a wrong code', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review(), dialog: { kind: 'sign', busy: false, problem: 'sign.codeWrong' } }) },
  { id: 'w2b-307-reject', label: 'B-W2b-307 · Reject — a reason and words', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review(), dialog: { kind: 'reject', busy: false, reasons: { status: 'ready', value: [{ code: 'OVER_BUDGET', labelEn: 'Over budget', labelIt: 'Oltre il budget', needsDetail: false }, { code: 'WRONG_SUPPLIER', labelEn: 'Wrong supplier', labelIt: 'Fornitore sbagliato', needsDetail: false }] } } }) },
  {
    id: 'w2b-307-own',
    label: 'B-W2b-307 · my own request (four eyes, the Owner included)',
    model: depthModel({ controls: { view: 'mine', f: '', q: '', changed: false, open: PO.id }, rows: { items: mineRows, problem: null }, taskReview: review('change', { ...PO_DETAIL, requester: { ...ME }, approve: { allowed: false, why: 'You asked for this.' }, reject: { allowed: false, why: 'You asked for this.' }, deciders: [{ id: id(902), name: 'Marco Demo' }, { id: id(903), name: 'Lucia Prova' }] }) }),
    note: 'Approve and Reject are held: "You asked for this; Marco Demo or Lucia Prova can approve it."',
  },
  { id: 'own-alone', label: 'My own request, and nobody else could say yes: the company may switch it on', model: depthModel({ controls: { view: 'mine', f: '', q: '', changed: false, open: PO.id }, rows: { items: mineRows, problem: null }, taskReview: { ...review('change', { ...PO_DETAIL, requester: { ...ME }, approve: { allowed: false, why: 'You asked for this.' }, reject: { allowed: false, why: 'You asked for this.' }, deciders: [] })!, alone: designAlone() } }) },
  { id: 'own-alone-code', label: 'The same: its code', model: depthModel({ controls: { view: 'mine', f: '', q: '', changed: false, open: PO.id }, rows: { items: mineRows, problem: null }, taskReview: { ...review('change', { ...PO_DETAIL, requester: { ...ME }, approve: { allowed: false, why: 'You asked for this.' }, reject: { allowed: false, why: 'You asked for this.' }, deciders: [] })!, alone: designAlone({ code: { open: true, busy: false, problem: null } }) } }) },
  { id: 'own-alone-on', label: 'Switched on: the yes is mine, and the history says that one person did both', model: depthModel({ controls: { view: 'mine', f: '', q: '', changed: false, open: PO.id }, rows: { items: mineRows, problem: null }, taskReview: { ...review('change', { ...PO_DETAIL, requester: { ...ME }, approve: { allowed: true, why: null }, reject: { allowed: false, why: 'You asked for this.' }, deciders: [] })!, alone: designAlone({ says: 'MAY' }) } }) },
  {
    id: 'w2b-307-changed',
    label: 'B-W2b-307 · changed since asked (held)',
    model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: CHANGED.id }, taskReview: { id: CHANGED.id, detail: { status: 'ready', value: { ...PO_DETAIL, ...CHANGED, recheckLine: { checkedAt: NOW, words: 'Changed', changed: [{ field: 'newPrice', label: words('new price', 'nuovo prezzo'), was: '199.00', now: '209.00', grain: 'price' }] }, rules: [CHANGED.rule!] } }, history: null, tab: 'change' } }),
    note: 'The re-check line names what moved; Approve is held until someone asks again.',
  },
  { id: 'w2b-307-filtered', label: 'B-W2b-307 · filtered to one kind', model: depthModel({ controls: { view: 'waiting', f: 'kind:PRICE_CHANGE', q: '', changed: false, open: null } }) },
  { id: 'w2b-307-changed-filter', label: 'B-W2b-307 · the notice’s link: only the changed ones', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: true, open: null } }) },
  { id: 'w2b-307-mine', label: 'B-W2b-307 · Asked by me', model: depthModel({ controls: { view: 'mine', f: '', q: '', changed: false, open: null }, rows: { items: mineRows, problem: null }, changedSinceAsked: 0 }), note: 'With the approver and the state.' },
  { id: 'w2b-307-decided', label: 'B-W2b-307 · Decided in the last 7 days', model: depthModel({ controls: { view: 'decided', f: '', q: '', changed: false, open: null }, rows: { items: decidedRows, problem: null }, changedSinceAsked: 0 }) },
  { id: 'w2b-307-empty', label: 'B-W2b-307 · nothing waits for my yes', model: depthModel({ rows: { items: [], problem: null }, counts: { waiting: 0, overdue: 0, mine: 2, decided: 6 }, changedSinceAsked: 0 }), note: '"Asked by me: 2 waiting · Show".' },
  { id: 'w2b-307-loading', label: 'B-W2b-307 · loading', model: depthModel({ rows: { items: null, problem: null }, counts: { waiting: null, overdue: null, mine: null, decided: null }, asOf: null, changedSinceAsked: 0 }) },
  { id: 'w2b-307-error', label: 'B-W2b-307 · error', model: depthModel({ rows: { items: null, problem: 'problem.read.unavailable' }, counts: { waiting: null, overdue: null, mine: null, decided: null }, changedSinceAsked: 0 }) },
  { id: 'w2b-307-offline', label: 'B-W2b-307 · offline (decisions held)', model: depthModel({ offline: true, controls: { view: 'waiting', f: '', q: '', changed: false, open: PO.id }, taskReview: review() }), note: '"Offline — decide when back online."' },
  {
    id: 'w2b-307-no-permission',
    label: 'B-W2b-307 · a planner without approvals.view or quotes',
    model: depthModel({ can: { quotes: { view: false, manage: false, approve: false, send: false }, tasks: false, decide: false, today: true, rules: false }, grains: GRAINS.priceOnly, rows: { items: rowsOf('waiting', { tasks: [], quotes: [], items: [CHANGE_ORDER] }).map(withHref), problem: null }, counts: { waiting: 1, overdue: 0, mine: 0, decided: 0 }, changedSinceAsked: 0 }),
    note: 'Only Today’s approvals (decided on their own page); no tick boxes, no Amount; Approval rules is held in ⋯.',
  },
  // B-W2b-382 (XF7:01, XF7:02): the notice after a decision says the request in words; a review opened alone (its row not in
  // the list: from the bell or Today) still opens its record's page — for a credit hold, the held order (its parent).
  { id: 'w2b-382-notice', label: 'B-W2b-382 · after a yes: the notice says the request in words', model: depthModel({ notice: { key: 'notice.signed', tone: 'success', request: { kindLabel: PO.kindLabel, record: PO.record } } }), note: '"Signed and approved: Purchase order: PO-DEMO-0042 · rev 1" (Italian: "Firmata e approvata: Ordine d\'acquisto: …"), never the API\'s English sentence.' },
  {
    id: 'w2b-382-review-alone',
    label: 'B-W2b-382 · a credit hold opened alone: Context opens the held order',
    model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: CREDIT.id }, taskReview: { id: CREDIT.id, detail: { status: 'ready', value: { ...PO_DETAIL, ...CREDIT, rules: [] } }, history: null, tab: 'context', recordHref: `${PREFIX}/sales/orders/${id(170)}` } }),
    note: 'The request is not a row of this view (asked from the bell): "Open full page" opens the held sales order (the request\'s parent), not the credit check\'s record panels.',
  },
  { id: 'w2b-307-quote', label: 'B-W2b-307 · a quote opens its W1 review here', model: depthModel({ controls: { view: 'waiting', f: '', q: '', changed: false, open: QUOTE.id }, quoteReview: { id: QUOTE.id, quote: { status: 'ready', value: pending() } } }) },
]

/** The rows of the depth cases (tests read them). */
const inboxRow = (key: string): InboxRow => WAITING_ROWS.find((entry) => entry.key === key)!
export const DEPTH_ROWS = { WAITING_ROWS, PRICE_KEYS, PO: inboxRow(`task:${PO.id}`), CHANGED: inboxRow(`task:${CHANGED.id}`), QUOTE: inboxRow(`quote:${QUOTE.id}`), CHANGE_ORDER: inboxRow(CHANGE_ORDER.key) }
