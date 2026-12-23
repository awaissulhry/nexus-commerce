import { KIND_RULES, taskWords, type PartnerTaskKind } from '@nexus/factory-domain/portal/tasks/kinds'
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { formatDate } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { noticesOf } from '../../shell/model'
import { portalNavFor } from '../../shell/nav/portal-nav'
import type { PortalShellViewModel } from '../../shell/view/PortalShellView'
import type { TasksViewModel } from '../../shell/view/TasksView'
import type { Ask } from '../answers/model'
import type { ApprovalRead, HomeOrder, HomeOrdersRead } from './api'
import { homeBandOf } from './band'
import { homeWaitsOf, NS, orderCountsOf, taskWaitsOf, tilesOf, newestOf, workOf } from './model'
import type { ApproveDialogModel } from './view/ApproveDialog'
import type { CustomerHomeViewModel } from './view/CustomerHomeView'
import { HomeCase, type HomeCaseBuilder } from './view/HomeCase'

/**
 * SCR-183 — the customer's Home (owb-po-lm1: the look of the prototype's `portalHome()`; design portal.customer.home), every state
 * with MADE-UP data only (no real customer, person or number): an invented brand (Brand Alpha S.r.l., its buyer Anna Esempio) and an
 * invented maker (Pelletteria Esempio). What waits first (five things that need a yes with their pictures, prices, a deposit), three tiles and
 * the orders in work; the window with one yes for all; nothing at all; the task list in Waiting for you; a draft and a sent order (no number before Confirm); a role without New order, one without orders; loading, a
 * failed read; the Approve pop-up (a sample with its photos, a revised order with and without prices, a photo open, the checks,
 * held, sending, the end, loading, failed, gone); an office preview and offline.
 */

const HOUR = 3_600_000
// One clock for the server render and the first client render.
const NOW = Math.floor(Date.now() / HOUR) * HOUR
const at = (hours: number) => new Date(NOW + hours * HOUR).toISOString()
const dayAt = (days: number) => at(days * 24).slice(0, 10)
const PREFIX = '/p/BRAND-ALPHA'
const words = (locale: Locale, namespace = NS) => createTranslator(locale, CATALOGUE[locale][namespace] ?? {})
const id = (n: number) => `0190f0e2-1830-7000-8000-${String(n).padStart(12, '0')}`

const LEGAL = {
  it: { name: 'Pelletteria Esempio S.r.l.', lines: ['Sede legale: Via dei Conciatori Finti 1, 50100 Firenze (FI)', 'P. IVA IT00000000000 · C.F. 00000000000'] },
  en: { name: 'Pelletteria Esempio S.r.l.', lines: ['Registered office: Via dei Conciatori Finti 1, 50100 Firenze (FI)', 'VAT IT00000000000 · Tax code 00000000000'] },
} as const

/** A buyer: orders, drafts, approvals, ordering — no payments. */
const BUYER = (permission: string) => (permission.startsWith('portal.') && !permission.startsWith('portal.payments') ? true : permission === 'threads.read')
// owb-b7: the Designer reads its orders (no price, no Send, no draft of its own here).
const DESIGNER = (permission: string) => ['portal.home.view', 'portal.search', 'portal.approve', 'portal.approvals.view', 'portal.comment', 'portal.salesOrders.view'].includes(permission) || permission === 'threads.read'
/** A colleague who answers approvals and sees no order (no tiles, no orders card). */
const APPROVER = (permission: string) => ['portal.home.view', 'portal.approve', 'portal.approvals.view'].includes(permission)

function shell(locale: Locale, over: Partial<PortalShellViewModel> = {}, can = BUYER): PortalShellViewModel {
  return {
    brand: { name: 'Pelletteria Esempio', logoUrl: null, logoDarkUrl: null, accent: '#7a1f3d' },
    companyName: 'Pelletteria Esempio',
    partyName: 'Brand Alpha S.r.l.',
    person: { displayName: 'Anna Esempio', email: 'anna@brand-alpha.example' },
    nav: portalNavFor({ can, kinds: ['CUSTOMER'] }),
    path: '/',
    prefix: PREFIX,
    bell: { unread: 2, complete: true },
    notice: null,
    band: null,
    live: 'live',
    legal: LEGAL[locale],
    privacyHref: '/privacy/00000000-0000-7000-8000-000000000001',
    termsHref: `${PREFIX}/terms`,
    freeForSuppliers: false,
    preview: false,
    canSearch: true,
    ...over,
  }
}

// ── the frame's task list (Waiting for you) ─────────────────────────────────────────────────────────────────────────────────────────────────
interface FixtureTask {
  id: string
  kind: PartnerTaskKind
  /** fix-portal-numbers-1 (B-TH-303): the record as the API's partner label names it (tasks/partner-label.ts), per language. */
  record: string | Readonly<Record<Locale, string>>
  recordType: string
  recordId: string
  due: 'overdue' | 'today' | 'soon' | 'later'
  dueIn: number
  askedBy: string | null
  inline: boolean
  /** owr-s2-36 step 6 (owr-s3-21 § 4): the customer's own number the label names and the words after it, as GET /portal/tasks sends them. */
  yours?: { kind: 'ORDER' | 'QUOTE' | 'REQUEST'; seq: number; words: Readonly<Record<Locale, string>> } | null
  detail?: Readonly<Record<Locale, string>> | null
}

const SAMPLE_ID = id(101)
const REVISED_ID = id(102)
const TASKS: readonly FixtureTask[] = [
  // fix-portal-numbers-1 (B-TH-303): the customer's own numbers ("#42"), as GET /portal/tasks relabels them — never the office's SO-….
  // owr-s2-36 step 6: + owr-s3-21's fields — the revised order names the customer's own order 42 ("revision 2" after it); the sample none.
  { id: id(1), kind: 'RECONFIRM_ORDER', record: { it: 'Ordine modificato · #42 · revisione 2', en: 'Revised order · #42 · revision 2' }, recordType: 'ApprovalRequest', recordId: REVISED_ID, due: 'today', dueIn: 5, askedBy: 'Marta Verdi', inline: false, yours: { kind: 'ORDER', seq: 42, words: { it: 'Il vostro ordine 42', en: 'Your order 42' } }, detail: { it: 'revisione 2', en: 'revision 2' } },
  { id: id(2), kind: 'APPROVE', record: { it: 'Campione · JKT-ESEMPIO-01', en: 'Sample · JKT-ESEMPIO-01' }, recordType: 'ApprovalRequest', recordId: SAMPLE_ID, due: 'soon', dueIn: 52, askedBy: 'Marta Verdi', inline: false, yours: null, detail: null },
  { id: id(3), kind: 'UPLOAD_DOCUMENT', record: '#40', recordType: 'SalesOrder', recordId: id(40), due: 'overdue', dueIn: -30, askedBy: 'Marta Verdi', inline: true, yours: { kind: 'ORDER', seq: 40, words: { it: 'Il vostro ordine 40', en: 'Your order 40' } }, detail: null },
  { id: id(4), kind: 'ANSWER_MESSAGE', record: '#38', recordType: 'SalesOrder', recordId: id(38), due: 'later', dueIn: 24 * 6, askedBy: null, inline: false, yours: { kind: 'ORDER', seq: 38, words: { it: 'Il vostro ordine 38', en: 'Your order 38' } }, detail: null },
  // owb-po-lm1c: a quote with no number of its own — the API's record word is "—" ("Accept quote —"): the row says "Accept quote".
  { id: id(6), kind: 'ACCEPT_QUOTE', record: '—', recordType: 'Quote', recordId: id(70), due: 'overdue', dueIn: -24 * 15, askedBy: 'Marta Verdi', inline: false, yours: null, detail: null },
]

function tasksOf(locale: Locale, list: readonly FixtureTask[] = TASKS, state: TasksViewModel['state'] = 'ready', held: string | null = null): TasksViewModel {
  const groups = new Map<string, TasksViewModel['groups'][number]['rows'][number][]>()
  for (const task of list) {
    const rows = groups.get(task.kind) ?? []
    const record = typeof task.record === 'string' ? task.record : task.record[locale] // fix-portal-numbers-1
    rows.push({
      id: task.id,
      kind: task.kind,
      title: taskWords(task.kind, record, locale),
      verb: KIND_RULES[task.kind].verb[locale],
      record,
      askedBy: task.askedBy,
      due: { at: at(task.dueIn), state: task.due, text: formatDate(at(task.dueIn), { locale }) },
      act: task.inline ? 'inline' : 'link',
      href: `${PREFIX}/open/${task.recordType}/${task.recordId}#task:${task.id}`,
      held,
      ...(task.yours !== undefined ? { yours: task.yours } : {}), // owr-s2-36 step 6: as the frame passes them through
      ...(task.detail !== undefined ? { detail: task.detail } : {}),
    })
    groups.set(task.kind, rows)
  }
  return { state, now: NOW, groups: [...groups.entries()].map(([kind, rows]) => ({ kind, rows })) }
}

/** The upload request just marked done here, Undo still offered. */
function doneTasks(locale: Locale): TasksViewModel {
  const model = tasksOf(locale)
  return { ...model, groups: model.groups.map((group) => ({ ...group, rows: group.rows.map((row) => (row.kind === 'UPLOAD_DOCUMENT' ? { ...row, done: { canUndo: true } } : row)) })) }
}

// ── the customer's own orders (GET /portal/sales-orders/sheet, as Home reads it) ────────────────────────────────────────
const line = (n: number, what: string | null, over: Partial<NonNullable<HomeOrder['lines']>[number]> = {}): NonNullable<HomeOrder['lines']>[number] => ({
  id: id(900 + n),
  seq: n,
  model: { kind: 'NEW', words: what },
  material: 'Pelle nera 1,2 mm',
  sizes: '48 × 2 · 50 × 3',
  ...over,
})
const order = (n: number, life: NonNullable<HomeOrder['life']>, over: Partial<HomeOrder> = {}): HomeOrder => ({
  kind: 'ORDER',
  id: id(200 + n),
  customerRef: `PO-BA-${880 + n}`,
  subject: null,
  yourNumber: customerNumberOf('ORDER', n),
  status: life === 'IN_PRODUCTION' ? 'IN_PRODUCTION' : life === 'DELIVERED' ? 'DELIVERED' : life === 'SHIPPED' ? 'SHIPPED' : 'CONFIRMED',
  page: { kind: 'order', id: id(200 + n) },
  life,
  lines: [line(1, 'Race suit')],
  waits: [],
  ...over,
})

/** owb-po-lm1b: a route by the departments' numbers (the seed's: 1 Pattern … 9 Assembly) and where the work is (-1: not started). */
const SUIT_ROUTE = [1, 2, 3, 4, 5, 6]
const SLIDER_ROUTE = [7, 8, 9, 5, 6]
const route = (numbers: readonly number[], now: number): NonNullable<HomeOrder['departments']> => numbers.map((no, index) => ({ no, state: now < 0 || index > now ? 'TO_COME' : index < now ? 'DONE' : 'NOW' }))

/** The prototype's three in work (14 Confirmed with a line whose leather is open, 13 In production and late, 10 In production) and one delivered. */
const ORDERS: HomeOrdersRead = {
  asOf: at(0),
  chips: [
    { chip: 'CONFIRMED', count: 1 },
    { chip: 'IN_PRODUCTION', count: 2 },
    { chip: 'DELIVERED', count: 1 },
    { chip: 'ALL', count: 4 },
  ],
  count: 4,
  items: [
    order(14, 'CONFIRMED', { subject: 'Race suits 2027', lines: [line(1, 'Race suit'), line(2, 'Race suit'), line(3, 'Race suit', { material: null })], departments: route(SUIT_ROUTE, -1) }),
    order(13, 'IN_PRODUCTION', { subject: 'Team suit — rider 19', waits: [{ kind: 'LATE', count: null }], departments: route(SUIT_ROUTE, 2) }),
    order(10, 'IN_PRODUCTION', { subject: 'Knee sliders 2027', lines: [line(1, 'Knee slider')], departments: route(SLIDER_ROUTE, 1) }),
    order(8, 'AT_OUR_WAREHOUSE', { subject: 'Rain covers', status: 'SHIPPED', waits: [{ kind: 'SEND_LABEL', count: null }], lines: [line(1, 'Rain cover')], departments: route(SUIT_ROUTE, SUIT_ROUTE.length) }),
  ],
  live: { events: ['sales_order.updated'] },
}
// The prototype counts one delivered order: the warehouse one above is Shipped (on its way to the customer, via our warehouse).
const ORDERS_WITH_DELIVERED: HomeOrdersRead = { ...ORDERS, count: 5, items: [...ORDERS.items, order(6, 'DELIVERED', { subject: 'Gloves 2026', lines: [line(1, 'Gloves', { material: null })] })] }

/** Before Confirm: a draft (not sent: "Draft", D7) and a sent order with no number of its own yet ("Your order") — owr-s2-31: the Sheet's rule. */
const BEFORE_CONFIRM: HomeOrdersRead = {
  ...ORDERS_WITH_DELIVERED,
  count: 6,
  items: [
    { kind: 'DRAFT', id: id(301), customerRef: null, subject: 'Winter jackets', yourNumber: null, status: null, page: { kind: 'request', id: id(301) }, life: 'DRAFT', lines: [line(1, 'Jacket', { material: null, sizes: null })], waits: [{ kind: 'OPEN_DETAILS', count: 2 }] },
    { kind: 'REQUEST', id: id(302), customerRef: 'PO-BA-901', subject: 'Club vests', yourNumber: null, status: 'REQUESTED', page: { kind: 'request', id: id(302) }, life: 'SENT', lines: [line(1, 'Vest', { sizes: null })], waits: [] },
    ...ORDERS_WITH_DELIVERED.items,
  ],
}

const NO_ORDERS: HomeOrdersRead = { asOf: at(0), chips: [{ chip: 'ALL', count: 0 }], count: 0, items: [], live: { events: [] } }

/** N14 (owner round 2026-12-17): orders whose window lists more than Home's own rows — 10: a payment and a file to check; 8: the label and one more. */
const ORDER_WAITS: HomeOrdersRead = {
  ...ORDERS_WITH_DELIVERED,
  items: ORDERS_WITH_DELIVERED.items.map((row) => (row.id === id(210) ? { ...row, waitCounts: { forYou: 2, onOther: 1 } } : row.id === id(208) ? { ...row, waitCounts: { forYou: 2, onOther: 0 } } : row)),
}

// ── the Approve pop-up ─────────────────────────────────────────────────────────────────────────────────────────────────
const PICTURE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420"><rect width="640" height="420" fill="#2b2b2b"/><path d="M200 90h240l60 80-40 30v170H180V200l-40-30z" fill="#7a1f3d"/><text x="320" y="400" fill="#ddd" font-family="sans-serif" font-size="20" text-anchor="middle">JKT-ESEMPIO-01</text></svg>')}`

function samplePage(locale: Locale, over: Partial<ApprovalRead> = {}): ApprovalRead {
  return {
    request: {
      id: SAMPLE_ID,
      kind: 'SAMPLE',
      label: 'JKT-ESEMPIO-01',
      question: locale === 'it' ? 'Approvate le cuciture e il colore del campione? Se va bene, partiamo con la produzione.' : 'Do you approve the stitching and the colour of the sample? If so, we start production.',
      from: { companyName: 'Pelletteria Esempio' },
      dueAt: at(52),
      status: 'OPEN',
      answer: null,
      version: 1,
    },
    content: { facts: [{ label: locale === 'it' ? 'Modello' : 'Style', value: 'JKT-ESEMPIO-01 Giacca demo' }], revisedOrder: null },
    files: [
      { id: id(801), originalName: 'campione-fronte.jpg', contentType: 'image/jpeg', sizeBytes: 420_000 },
      { id: id(802), originalName: 'scheda-campione.pdf', contentType: 'application/pdf', sizeBytes: 96_000 },
    ],
    may: { answer: true, withChanges: true },
    locale,
    ...over,
  }
}

function revisedPage(locale: Locale, priced = true): ApprovalRead {
  return {
    request: {
      id: REVISED_ID,
      kind: 'REVISED_ORDER',
      label: 'SO-2026-0042 · revision 2',
      question: locale === 'it' ? "Confermate l'ordine con le nuove quantità?" : 'Please confirm the order with the new quantities.',
      from: { companyName: 'Pelletteria Esempio' },
      dueAt: at(5),
      status: 'OPEN',
      answer: null,
      version: 2,
    },
    content: {
      facts: [],
      revisedOrder: {
        orderNumber: 'SO-2026-0042',
        revision: 2,
        currency: 'EUR',
        header: [{ field: 'requestedDate', before: dayAt(20), after: dayAt(27) }],
        lines: [
          { change: 'CHANGED', lineId: id(901), seq: 1, style: { code: 'JKT-ESEMPIO-01', name: 'Giacca demo' }, colour: { code: 'NER', name: 'Nero' }, piecesBefore: 40, piecesAfter: 50, sizes: [{ size: 'M', before: 15, after: 20 }, { size: 'L', before: 10, after: 15 }, { size: 'S', before: 15, after: 15 }] },
          { change: 'ADDED', lineId: id(902), seq: 3, style: { code: 'PNT-ESEMPIO-02', name: 'Pantalone demo' }, colour: { code: 'NER', name: 'Nero' }, piecesBefore: 0, piecesAfter: 12, sizes: [{ size: 'M', before: 0, after: 12 }] },
        ],
        ...(priced
          ? {
              prices: [
                { lineId: id(901), unitPrice: { before: '189.0000', after: '189.0000' }, netBefore: 756_000, netAfter: 945_000 },
                { lineId: id(902), unitPrice: { before: null, after: '149.0000' }, netBefore: 0, netAfter: 178_800 },
              ],
              netAmountBefore: 756_000,
              netAmountAfter: 1_123_800,
              grossAmountBefore: 922_320,
              grossAmountAfter: 1_371_036,
            }
          : {}),
      },
    },
    files: [],
    may: { answer: true, withChanges: false },
    locale,
  }
}

function approveDialog(locale: Locale, over: Partial<ApproveDialogModel> = {}): ApproveDialogModel {
  return { requestId: SAMPLE_ID, state: 'ready', page: samplePage(locale), position: { index: 2, count: 2 }, decision: null, comment: '', answer: 'idle', problem: null, field: null, held: null, file: null, now: NOW, ...over }
}

// ── what needs a yes ───────────────────────────────────────────────────────────────────────────────────────────────────
const drawn = (body: string, arm: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240"><rect width="240" height="240" fill="#eef1f5"/><path d="M78 40h84l30 24-16 74-18-6v78H82v-78l-18 6-16-74z" fill="${body}"/><path d="M48 64l30-24v60l-14 38zM192 64l-30-24v60l14 38z" fill="${arm}"/></svg>`)}`
const askOf = (n: number, name: string, orderNo: number, over: Partial<Ask> = {}): Ask => ({ id: id(600 + n), version: 1, kind: 'ARTWORK', name, about: `#${orderNo}`, question: '', files: [{ id: id(650 + n), originalName: `seed-${n}.png`, contentType: 'image/png' }], order: { kind: 'order', id: id(200 + orderNo) }, withChanges: true, ...over })
const LOOKS: readonly Ask[] = [askOf(1, 'Race suit 1', 14), askOf(2, 'Race suit 2', 14), askOf(3, 'Race suit 3', 14), askOf(4, 'Club jacket', 10), askOf(5, 'Team gloves', 10)]
const LOOK_PICTURES: Readonly<Record<string, string>> = { [id(651)]: drawn('#23272e', '#c62828'), [id(652)]: drawn('#23272e', '#f2b705'), [id(653)]: drawn('#f7f7f7', '#1c4fd6'), [id(654)]: drawn('#e7ebf2', '#2b4aa0'), [id(655)]: drawn('#2b2b2b', '#444c58') }
const QUESTION: Ask = askOf(6, 'Knee slider', 10, { kind: 'REPROMISE', files: [], question: 'Seed: 12 January in place of 8 January.' })

// ── the cases ──────────────────────────────────────────────────────────────────────────────────────────────────────────
interface CaseInput {
  can?: (permission: string) => boolean
  /** The orders read (null: not read yet); `ordersState` its state. */
  orders?: HomeOrdersRead | null
  ordersState?: 'loading' | 'error' | 'ready'
  tasks?: TasksViewModel
  shell?: Partial<PortalShellViewModel>
  /** No order ever: the first day's doors. */
  firstDay?: boolean
  /** An office preview: no New order. */
  preview?: boolean
  approve?: ApproveDialogModel | null
  /** What needs a yes; new prices; a deposit; and what the open window shows. */
  asks?: readonly Ask[]
  prices?: { count: number; year: number } | null
  deposit?: boolean
  open?: readonly Ask[]
  change?: string
}

/** The view model as the live page builds it (CustomerHome), from made-up reads. */
function homeModel(locale: Locale, input: CaseInput): CustomerHomeViewModel {
  const can = input.can ?? BUYER
  const seesOrders = can('portal.salesOrders.view')
  const read = input.orders === undefined ? ORDERS_WITH_DELIVERED : input.orders
  const state = input.ordersState ?? 'ready'
  const tasks = input.tasks ?? tasksOf(locale, [])
  const { looks, rows, count } = homeWaitsOf({
    orders: seesOrders ? read : null,
    tasks: tasks.state === 'loading' ? [] : taskWaitsOf(tasks.groups, can('portal.approvals.view')),
    ...(input.asks ? { asks: input.asks } : {}),
    prices: input.prices ?? null,
    deposits: input.deposit ? [{ depositRequestId: id(701), orderId: id(213), dueDate: dayAt(6), daysLate: 0 }] : [],
    prefix: PREFIX,
    locale,
  })
  const work = workOf(read, PREFIX, locale)
  const waitingState = tasks.state === 'loading' || (seesOrders && state === 'loading') ? 'loading' : tasks.state === 'error' || (seesOrders && state === 'error') ? 'error' : 'ready'
  const mayOrder = can('portal.orderRequests.manage') || can('portal.orderDrafts.edit')
  return {
    prefix: PREFIX,
    start: input.firstDay ? { newOrderHref: mayOrder ? `${PREFIX}/orders/new` : null, peopleHref: `${PREFIX}/people` } : null,
    tiles: seesOrders ? { state: state === 'loading' || tasks.state === 'loading' ? 'loading' : state, items: tilesOf({ counts: orderCountsOf(read), ordersHref: `${PREFIX}/orders` }) } : null,
    newest: seesOrders ? newestOf(read, PREFIX, locale) : null,
    work: seesOrders ? { state, items: work.cards, all: work.all, drafts: work.drafts, ordersHref: `${PREFIX}/orders` } : null,
    waiting: { state: waitingState, looks, items: rows, count, inWork: seesOrders ? orderCountsOf(read).work : null },
    pictures: null,
    slow: false,
    approve: input.approve ?? null,
  }
}

function homeCase(build: (locale: Locale) => CaseInput = () => ({})): HomeCaseBuilder {
  return (locale) => {
    const t = words(locale)
    const input = build(locale)
    const can = input.can ?? BUYER
    return {
      shell: shell(locale, { band: homeBandOf({ t, name: 'Anna', hour: 9, ordersKey: can('portal.salesOrders.view'), newOrder: (can('portal.orderRequests.manage') || can('portal.orderDrafts.edit')) && !input.preview && !input.firstDay ? { href: `${PREFIX}/orders/new`, icon: null } : null }), preview: input.preview ?? false, ...input.shell }, can),
      home: homeModel(locale, input),
      answers: { pictures: LOOK_PICTURES, open: input.open ?? null, ...(input.change ? { change: input.change } : {}) },
    }
  }
}

export const designScreen = defineDesignScreen<HomeCaseBuilder>({
  screen: 'SCR-183',
  title: 'Customer Home (portal.customer.home)',
  view: HomeCase,
  cases: [
    {
      id: 'lm-home',
      label: 'What waits first, three tiles, the orders in work',
      model: homeCase(),
      note: '“Good morning, Anna” with New order; Waiting for you 1 — “Send the shipping label”, and under “Can wait” (not counted) “Race suit: which leather?”; In work 3 · Shipped 1 · Delivered 1, each opens Orders on its tab; the orders in work, the late one first.',
    },
    { id: 'asks', label: 'Five things need a yes, new prices, a deposit, a question', model: homeCase(() => ({ asks: [...LOOKS, QUESTION], prices: { count: 3, year: 2027 }, deposit: true })), note: 'The pictures together with one button; each other thing one row with its button.' },
    { id: 'asks-window', label: 'The window: one yes for all, the tick taken off one', model: homeCase(() => ({ asks: LOOKS, open: LOOKS, change: LOOKS[3]!.id })), note: 'All ticked; without its tick one stays open, or asks for a change in the customer’s words. Signed with the signed-in name.' },
    { id: 'asks-one', label: 'The window with one design, big', model: homeCase(() => ({ asks: [LOOKS[0]!], open: [LOOKS[0]!] })) },
    { id: 'drafts', label: 'Drafts are one link', model: homeCase(() => ({ orders: BEFORE_CONFIRM })), note: 'No card for a draft; the link opens the drafts.' },
    { id: 'lm-order-waits', label: 'Orders with more that waits (a payment, a file to check)', model: homeCase(() => ({ orders: ORDER_WAITS })), note: 'The label keeps its row; order 10 “2 things wait for you” and order 8 “1 more thing waits for you” open the order with its window; the number says 4, as the orders’ buttons and the lists’ chips.' },
    { id: 'first-day', label: 'The first day: what to do first', model: homeCase(() => ({ orders: NO_ORDERS, firstDay: true })), note: 'No order ever and nothing waits: three doors in place of tiles that say 0; each only where it opens for the person.' },
    { id: 'lm-empty', label: 'Nothing yet: no order in work, nothing waits', model: homeCase(() => ({ orders: NO_ORDERS })), note: 'One line “Nothing waits for you.”; the tiles say 0; “No order in work.”; New order stays.' },
    {
      id: 'lm-tasks',
      label: 'Waiting for you with the task list',
      model: homeCase((locale) => ({ tasks: tasksOf(locale) })),
      note: 'The frame’s requests in the same row look: Review and Approve open the Approve pop-up (⌘-click keeps the link); “Upload the document” is marked done here; due words, never who asked.',
    },
    { id: 'lm-task-done', label: 'A request just marked done (Undo)', model: homeCase((locale) => ({ tasks: doneTasks(locale) })), note: 'The row stays where it is with “Done. We are told.” and Undo; it counts no more in the pill and the tile.' },
    { id: 'lm-before-confirm', label: 'A draft and a sent order: “Your order”, no number', model: homeCase(() => ({ orders: BEFORE_CONFIRM })), note: 'Before Confirm the card says “Your order” (the request’s number is not the order’s); the draft’s open items stay in its own window; the sent order’s missing sizes wait here.' },
    { id: 'lm-designer', label: 'A designer: its orders, no New order', model: homeCase(() => ({ can: DESIGNER })), note: 'No dead button: a role that may not order or keep drafts has no New order.' },
    { id: 'lm-no-orders', label: 'A colleague who sees no order: only what waits', model: homeCase((locale) => ({ can: APPROVER, tasks: tasksOf(locale, [TASKS[1]!]) })), note: 'No tiles and no orders card (fails closed); the approval waits.' },
    { id: 'loading', label: 'Loading', model: homeCase((locale) => ({ orders: null, ordersState: 'loading', tasks: tasksOf(locale, [], 'loading') })) },
    { id: 'error', label: 'Nothing could be read', model: homeCase((locale) => ({ orders: null, ordersState: 'error', tasks: tasksOf(locale, [], 'error') })), note: 'Each card says its problem in our words with Try again; the tiles a dash; a failed read is never drawn as an empty list.' },
    { id: 'approve', label: 'Pop-up: Approve a sample', model: homeCase((locale) => ({ tasks: tasksOf(locale), approve: approveDialog(locale) })), note: 'What we ask with the countdown, the facts in your language, the files (opened here), Approve · Approve with changes · Refuse, the comment, the typed name signs (Enter). J / K: the next waiting approval.' },
    { id: 'approve-photo', label: 'Pop-up: a photo open', model: homeCase((locale) => ({ approve: approveDialog(locale, { file: { id: id(801), name: 'campione-fronte.jpg', state: 'ready', src: PICTURE, pdf: false }, decision: 'APPROVED_WITH_CHANGES', comment: locale === 'it' ? 'Cuciture del colletto più strette.' : 'Tighter stitching on the collar.' }) })) },
    { id: 'approve-revised', label: 'Pop-up: Review a revised order', model: homeCase((locale) => ({ approve: approveDialog(locale, { requestId: REVISED_ID, page: revisedPage(locale), position: { index: 1, count: 2 } }) })), note: 'Line by line old → new, the sizes that moved, prices and totals old → new with the price grain, and what a changed value means.' },
    { id: 'approve-revised-noprices', label: 'Pop-up: a revised order without prices', model: homeCase((locale) => ({ approve: approveDialog(locale, { requestId: REVISED_ID, page: revisedPage(locale, false), position: null }) })) },
    { id: 'approve-check', label: 'Pop-up: refuse without words', model: homeCase((locale) => ({ approve: approveDialog(locale, { decision: 'REFUSED', problem: 'approve.problem.why', field: 'comment' }) })) },
    { id: 'approve-held', label: 'Pop-up: may not approve', model: homeCase((locale) => ({ approve: approveDialog(locale, { held: words(locale)('held.mayApproveAsk', { admins: 'Paolo Esempio' }) }) })), note: 'Readable; the choices and the signature held with the reason and whom to ask.' },
    { id: 'approve-sending', label: 'Pop-up: sending', model: homeCase((locale) => ({ approve: approveDialog(locale, { decision: 'APPROVED', answer: 'busy', held: words(locale)('held.busy') }) })) },
    {
      id: 'approve-done',
      label: 'Pop-up: answered',
      model: homeCase((locale) => ({
        tasks: tasksOf(locale, TASKS.filter((task) => task.kind !== 'APPROVE')),
        approve: approveDialog(locale, { answer: 'done', page: samplePage(locale, { request: { ...samplePage(locale).request, status: 'APPROVED', answer: { at: at(0), typedName: 'Anna Esempio', words: null } }, receipt: 'SENT' }) }),
      })),
      note: 'The end in our words with the signed facts; the row leaves Waiting for you; Next waiting approval.',
    },
    { id: 'approve-loading', label: 'Pop-up: reading', model: homeCase((locale) => ({ approve: approveDialog(locale, { state: 'loading', page: null }) })) },
    { id: 'approve-error', label: 'Pop-up: could not be read', model: homeCase((locale) => ({ approve: approveDialog(locale, { state: 'error', page: null }) })) },
    { id: 'approve-gone', label: 'Pop-up: no longer waits', model: homeCase((locale) => ({ approve: approveDialog(locale, { state: 'gone', page: null, position: null }) })) },
    {
      id: 'preview',
      label: 'An office preview',
      model: homeCase((locale) => ({ preview: true, shell: { notice: noticesOf({ preview: { viewer: 'Marta Verdi', company: 'Pelletteria Esempio', party: 'Brand Alpha S.r.l.' } })[0] ?? null }, tasks: tasksOf(locale, TASKS, 'ready', words(locale, 'portal')('preview.held')) })),
      note: 'Read only: no New order; a request’s own verb held with the reason.',
    },
    { id: 'offline', label: 'Offline', model: homeCase((locale) => ({ shell: { live: 'offline', notice: noticesOf({ offlineSince: formatDate(at(-1), { locale }) })[0] ?? null } })), note: 'What was loaded stays.' },
  ],
})
