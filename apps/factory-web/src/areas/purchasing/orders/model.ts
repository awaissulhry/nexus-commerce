import type { NumberFieldActions, NumberFieldModel } from '../../admin/documents/override/model'
import type { Tone } from '@nexus/ui/primitives'
import { decimalValue, phrase, quantity, type BuyingCan, type Loaded, type Part, type Phrase } from '../../_shared/buying/model'
import type { Locale } from '../../../lib/i18n/locales'
import { asTyped } from '../buying/model'
import type { MaterialDetail, MaterialOption, SiteOption, SupplierOption } from '../../_shared/buying/api'
import type { LiveState } from '../../_shared/buying/hooks'
import type { DocumentSendModel } from '../../_shared/document-send/model'
import type { OrderReceipt, OrderReminders, OrderRevisions, OrderRow, OrderSummary, PoLine, PoStatus, PurchaseOrder, SendCard, SendCheck, SendCheckAnswer, SendOutcome, SupplierAnswer, SupplierView } from './api'
import type { DailyDialog, SendExtra } from './daily-model'
// B-W2b-333: purchase orders in depth on screen (the depth parts of the studio).
import { DOCUMENT_CODES, depthFixOf, type ChaseActions, type ChaseModel, type DepthCan, type OrderDepthActions, type OrderDepthModel, type WorklistPart } from './depth/model'
import type { OrderApproval, WorklistRow } from './depth/api'
// B-TH-240: Supplier replies and the New messages column.
import type { RepliesPart } from './list/supplier-replies'
import type { UnreadMap } from '../../../lib/last-message-cell/model'
// N33: the filter bar above the list.
import { PURCHASE_ORDER_FILTERS } from '@nexus/factory-domain/views/filters/lists/purchasing'
import { addressBar, termOfAddress } from '../../../list-frame/filters/model'
import { readQuantity, twoWaysPhrase } from '../../../lib/typed-quantity'

/**
 * Purchase orders (SCR-058) and the PO studio (SCR-059) — the screens' rules, pure: the saved views (the tiles are
 * some of them), a state's pill tone and the order's journey (drafted → sent → confirmed → received), the next step
 * with the reason it is held, a leather line's specs in words, the send checks as the shared send dialog's items, the
 * supplier's answer per line, and how much of each line has come.
 */

export const STATUS_TONE: Readonly<Record<PoStatus, Tone>> = Object.freeze({
  DRAFT: 'neutral',
  // W2b-5 (B-W2b-285): waiting for a yes before it is sent; B-W2b-305 moves orders there and draws it.
  PENDING_APPROVAL: 'warning',
  SENT: 'info',
  CHANGES_PROPOSED: 'warning',
  CONFIRMED: 'success',
  DECLINED: 'danger',
  PARTLY_RECEIVED: 'info',
  RECEIVED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'danger',
})

// ---- the list ---------------------------------------------------------------------------------------------------------------

// B-W2a-69: Rows ▾ Expected this week · Late (the API's `?due=`) and Past the confirm-by (`?pastConfirmBy=true`).
// B-W2b-333: Confirmed later than needed (the tile's saved view: the expediting worklist's lines, reason CONFIRMED_LATE).
// B-TH-240: Supplier replies (the supplier wrote last on the order's conversation: the buying side of the one office inbox, B-TH-047).
export const ORDER_VIEWS = ['all', 'drafts', 'waiting', 'late', 'pastConfirmBy', 'proposed', 'confirmed', 'dueThisWeek', 'deliveryLate', 'confirmedLate', 'supplierReplies', 'partly', 'received', 'declined', 'cancelled'] as const
export type OrderView = (typeof ORDER_VIEWS)[number]

const VIEW_STATUS: Readonly<Partial<Record<OrderView, PoStatus>>> = Object.freeze({
  drafts: 'DRAFT',
  waiting: 'SENT',
  late: 'SENT',
  proposed: 'CHANGES_PROPOSED',
  confirmed: 'CONFIRMED',
  partly: 'PARTLY_RECEIVED',
  received: 'RECEIVED',
  declined: 'DECLINED',
  cancelled: 'CANCELLED',
})

/** The view from the address: `?view=`, or the API's own filters (`?status=SENT` from Today, `?waitingOver48h=true`). */
export function orderViewOf(params: { get(name: string): string | null } | null): OrderView {
  const view = params?.get('view') ?? ''
  if ((ORDER_VIEWS as readonly string[]).includes(view)) return view as OrderView
  if (params?.get('waitingOver48h') === 'true') return 'late'
  if (params?.get('pastConfirmBy') === 'true') return 'pastConfirmBy'
  if (params?.get('due') === 'THIS_WEEK') return 'dueThisWeek'
  if (params?.get('due') === 'LATE') return 'deliveryLate'
  if (params?.get('supplierReplies') === 'true') return 'supplierReplies' // B-TH-240
  const status = params?.get('status')
  const found = (Object.entries(VIEW_STATUS) as [OrderView, PoStatus][]).find(([name, value]) => value === status && name !== 'late')
  return found?.[0] ?? 'all'
}

export function orderQuery(view: OrderView, q: string, cursor: string | null = null, /* N33 */ f = '') {
  const due = view === 'dueThisWeek' ? ('THIS_WEEK' as const) : view === 'deliveryLate' ? ('LATE' as const) : null
  return { status: VIEW_STATUS[view] ?? null, waitingOver48h: view === 'late', q, cursor, ...(f ? { f } : {}), ...(due ? { due } : {}), ...(view === 'pastConfirmBy' ? { pastConfirmBy: true } : {}), ...(view === 'supplierReplies' ? { supplierReplies: true } : {}) /* B-TH-240 */ }
}

// ---- N33: the list's address with the filter bar ------------------------------------------------------------------------------
export interface OrdersAddress {
  view: OrderView
  q: string
  /** The filter bar's term (`?f=`). */
  f: string
}

export const ordersAddressOf = (params: { get(name: string): string | null } | null): OrdersAddress => ({ view: orderViewOf(params), q: params?.get('q') ?? '', f: termOfAddress(params) })

export function ordersAddressText({ view, q, f }: OrdersAddress): string {
  const query = new URLSearchParams()
  if (view !== 'all') query.set('view', view)
  if (q.trim()) query.set('q', q.trim())
  if (f) query.set('f', f)
  const text = query.toString()
  return text ? `?${text}` : ''
}

/** Only an order that went to the supplier and waits for goods has an expected line. */
const NOTHING_EXPECTED: readonly PoStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'DECLINED', 'RECEIVED', 'CLOSED', 'CANCELLED']
const NOT_SENT: readonly PoStatus[] = [...NOTHING_EXPECTED, 'CHANGES_PROPOSED', 'CONFIRMED', 'PARTLY_RECEIVED']
/** The bar beside the saved rows: ONE status is its own saved row (its tile is pressed); late, due and the replies stand beside it. */
export const ORDERS_BAR = addressBar<typeof PURCHASE_ORDER_FILTERS, OrdersAddress>(PURCHASE_ORDER_FILTERS, {
  views: {
    key: 'view',
    field: 'status',
    states: { drafts: 'DRAFT', waiting: 'SENT', proposed: 'CHANGES_PROPOSED', confirmed: 'CONFIRMED', partly: 'PARTLY_RECEIVED', received: 'RECEIVED', declined: 'DECLINED', cancelled: 'CANCELLED' },
    all: 'all',
    base: 'all',
    excludes: { late: NOT_SENT, pastConfirmBy: NOT_SENT, dueThisWeek: NOTHING_EXPECTED, deliveryLate: NOTHING_EXPECTED, confirmedLate: NOTHING_EXPECTED },
  },
})
/** The saved rows that are not one status: the Rows menu's (a status is the bar's). */
export const ROW_VIEWS: readonly OrderView[] = ['all', 'late', 'pastConfirmBy', 'dueThisWeek', 'deliveryLate', 'confirmedLate', 'supplierReplies']
// ---- end N33

/** "Where POs stand": saved views with the API's counts (null: not known, drawn '—', never 0). */
export const ORDER_TILES: readonly { id: string; view: OrderView; count: (summary: OrderSummary) => number | null }[] = Object.freeze([
  { id: 'drafts', view: 'drafts', count: (summary) => summary.drafts },
  { id: 'waiting', view: 'waiting', count: (summary) => summary.waiting },
  { id: 'late', view: 'late', count: (summary) => summary.notConfirmedAfter48h },
  { id: 'proposed', view: 'proposed', count: (summary) => summary.changesProposed },
  { id: 'declined', view: 'declined', count: (summary) => summary.declined },
  // B-W2a-69 (SCM-067): an open line expected from today to Sunday; expected before today.
  { id: 'dueThisWeek', view: 'dueThisWeek', count: (summary) => summary.dueThisWeek ?? null },
  { id: 'deliveryLate', view: 'deliveryLate', count: (summary) => summary.late ?? null },
  // B-TH-240: the supplier wrote last and nobody answered yet (only for a reader of threads: list/supplier-replies.ts showsReplies).
  { id: 'supplierReplies', view: 'supplierReplies', count: (summary) => summary.supplierReplies ?? null },
])

/** The confirmation column in words: sent n days ago, confirmed by link or in the portal by a name, changes proposed, declined. */
export function confirmationPhrase(row: Pick<OrderRow, 'status' | 'sentAt' | 'confirmedAt' | 'confirmedVia' | 'confirmedByName' | 'declinedAt'>, now: Date = new Date()): Phrase {
  switch (row.status) {
    case 'DRAFT':
      return phrase('po.confirm.notSent')
    case 'SENT': {
      const days = row.sentAt ? Math.floor((now.getTime() - Date.parse(row.sentAt)) / 86_400_000) : 0
      return days >= 1 ? phrase('po.confirm.sentDays', { count: days }) : phrase('po.confirm.sentToday')
    }
    case 'CHANGES_PROPOSED':
      return phrase('po.confirm.proposed')
    case 'DECLINED':
      return phrase('po.confirm.declined')
    case 'CANCELLED':
      return phrase('po.confirm.cancelled')
    default:
      if (!row.confirmedAt) return phrase('po.confirm.none')
      if (row.confirmedVia === 'LINK') return row.confirmedByName ? phrase('po.confirm.byLinkName', { name: row.confirmedByName }) : phrase('po.confirm.byLink')
      if (row.confirmedVia === 'PORTAL') return row.confirmedByName ? phrase('po.confirm.byPortalName', { name: row.confirmedByName }) : phrase('po.confirm.byPortal')
      return phrase('po.confirm.byOffice')
  }
}

// ---- the record -------------------------------------------------------------------------------------------------------------

// B-W2a-81: Invoices (the supplier invoices with a line on this order, Finance's; design order lines, answer, receipts, invoices).
// B-W2b-333: Delivery schedule (design rec tab `schedule`, W2b) after Lines.
// ---- B-TH-263 (threads plan TH-6; 08-tabs O-PUR-PO; the rule of picture 38): tabs 7 → 5. Documents goes — its frozen PDFs are files
// of the order (FISCAL_ARCHIVE on the PurchaseOrder record) and show in the docked thread's Files view, the draft's sample PDF is the
// band's ⋯ "Preview PDF", each mail's delivery shows on its thread card (R1-G02), a revision's PDF stays on Supplier's answer ›
// Revisions —; Activity goes (R-ACT: its tools are in the thread's "⋯").
export const RECORD_TABS = ['lines', 'schedule', 'answer', 'receipts', 'invoices'] as const
export type OrderTab = (typeof RECORD_TABS)[number]
/** Every old `?tab=` keeps working (R-8): Documents → Lines (its PDFs: the thread's Files view); Activity → Lines with the thread opened (RecordFrame reads it). */
export const MERGED_TABS: Readonly<Record<string, OrderTab>> = Object.freeze({ documents: 'lines', activity: 'lines' })
export const tabOf = (value: string | null | undefined): OrderTab => {
  const asked = value ?? ''
  if ((RECORD_TABS as readonly string[]).includes(asked)) return asked as OrderTab
  return Object.hasOwn(MERGED_TABS, asked) ? MERGED_TABS[asked]! : 'lines'
}
/** A tab whose body is a wide grid (the lines): the docked thread takes one third under 1600 px (PL1, R-18). */
export const isWideTab = (tab: OrderTab): boolean => tab === 'lines'
/**
 * The band's ⋯ "Preview PDF" (what the Documents tab held for a draft): the draft's sample PDF in a new tab, as the order stands
 * now — only with the cost grain (it prints prices), else held with why; null for a sent order (its PDF was frozen at the send: a
 * file of the order, in the docked thread's Files view).
 */
export function previewPdf(status: PoStatus, previewHref: string | null | undefined): { readonly href: string } | { readonly held: string } | null {
  if (status !== 'DRAFT') return null
  return previewHref ? { href: previewHref } : { held: 'po.send.previewNeedsCost' }
}
// ---- end B-TH-263

/** The journey under the title: drafted → sent → confirmed → received (Stepper's current index; a closed order is past the end). */
export function journeyIndex(status: PoStatus): number {
  switch (status) {
    case 'DRAFT':
    // W2b-5 (B-W2b-285): not sent yet while the yes is awaited.
    case 'PENDING_APPROVAL':
      return 0
    case 'SENT':
    case 'CHANGES_PROPOSED':
    case 'DECLINED':
      return 1
    case 'CONFIRMED':
      return 2
    case 'PARTLY_RECEIVED':
      return 3
    case 'RECEIVED':
    case 'CLOSED':
      return 4
    case 'CANCELLED':
      return 0
  }
}

export type NextStep = { kind: 'send' | 'review' | 'newLink' | 'receive' | null; held: Phrase | null }

/**
 * The band's primary by state, held with its reason. B-W2b-333: `depth` adds the checks the record's own `send` leaves out
 * (the compliance gate's) and the send's approval: an order waiting for its yes is held until it comes (its yes sends it).
 */
export function nextStep(order: PurchaseOrder, can: Pick<BuyingCan, 'poSend' | 'receive'>, depth?: { checks?: readonly SendCheck[]; approval?: OrderApproval['state'] | null }): NextStep {
  switch (order.status) {
    case 'DRAFT': {
      if (!can.poSend) return { kind: 'send', held: phrase('held.noSend') }
      // owr-ov-f1 (the override kit): a stop this person may pass with a reason does not hold Send (Send asks why).
      const blocking = (depth?.checks ?? order.send?.checks ?? []).find((check) => check.severity === 'BLOCKS' && !check.overridable)
      return { kind: 'send', held: blocking ? phrase(`po.check.${blocking.code}`) : null }
    }
    case 'PENDING_APPROVAL':
      if (!can.poSend) return { kind: 'send', held: phrase('held.noSend') }
      return { kind: 'send', held: depth?.approval === 'APPROVED' ? null : phrase('purchasing-orders-depth:held.waitingForYes') }
    case 'CHANGES_PROPOSED':
      return { kind: 'review', held: can.poSend ? null : phrase('held.noSend') }
    case 'SENT':
    case 'DECLINED':
      return { kind: 'newLink', held: can.poSend ? null : phrase('held.noSend') }
    case 'CONFIRMED':
    case 'PARTLY_RECEIVED':
      return { kind: 'receive', held: can.receive ? null : phrase('held.noReceive') }
    default:
      return { kind: null, held: null }
  }
}

/**
 * Why cancelling is held: never once goods came (closed, never cancelled: close the rest short) or while the supplier's
 * proposal waits; sent ones need the send right. W2a (B-W2a-52): a confirmed order may be cancelled — the dialog says a
 * contract ends and the supplier is told.
 */
export function cancelHeld(order: Pick<PurchaseOrder, 'status'>, can: Pick<BuyingCan, 'poManage' | 'poSend'>): Phrase | null {
  if (!can.poManage) return phrase('held.noManage')
  if (order.status === 'PARTLY_RECEIVED' || order.status === 'RECEIVED' || order.status === 'CLOSED') return phrase('po.cancelHeld.received')
  if (order.status === 'CHANGES_PROPOSED') return phrase('po.cancelHeld.proposed')
  if (order.status === 'CANCELLED') return phrase('po.cancelHeld.cancelled')
  if (order.status !== 'DRAFT' && !can.poSend) return phrase('held.noSend')
  return null
}

export const isDraft = (order: Pick<PurchaseOrder, 'status'>) => order.status === 'DRAFT'

/** How much of a line has come, from 0 to 1 (null when nothing is expected). */
export function receivedShare(line: PoLine): number | null {
  const expected = decimalValue(line.expectedBaseQuantity ?? line.baseQuantity)
  const received = decimalValue(line.receivedBaseQuantity) ?? 0
  if (!expected || expected <= 0) return null
  return Math.min(1, received / expected)
}

/** What a confirmed line has other than asked, in the words of a proposal: more or less of it, earlier or later. Empty: as asked. */
export function confirmedOtherwise(asked: { readonly quantity: string; readonly needDate: string }, confirmed: { readonly quantity: string | null; readonly date: string | null }): ('MORE' | 'LESS' | 'EARLIER' | 'LATER')[] {
  const [was, is] = [decimalValue(asked.quantity), decimalValue(confirmed.quantity)]
  return [
    ...(was === null || is === null || was === is ? [] : [is > was ? ('MORE' as const) : ('LESS' as const)]),
    ...(confirmed.date === null || confirmed.date === asked.needDate ? [] : [confirmed.date < asked.needDate ? ('EARLIER' as const) : ('LATER' as const)]),
  ]
}

/** A leather line's specs, one phrase each: grade, thickness, one dye batch, tolerance, chromium VI test. */
export function leatherSpecs(line: PoLine, locale: Locale): Phrase[] {
  const specs: Phrase[] = []
  if (line.item.kind !== 'LEATHER') return line.requiresCrViTest ? [phrase('po.spec.crVi')] : []
  if (line.grade) specs.push(phrase('po.spec.grade', { grade: line.grade }))
  if (line.thicknessMinMm || line.thicknessMaxMm) {
    specs.push(line.thicknessMinMm && line.thicknessMaxMm && line.thicknessMinMm !== line.thicknessMaxMm ? phrase('po.spec.thicknessRange', { min: quantity(line.thicknessMinMm, locale), max: quantity(line.thicknessMaxMm, locale) }) : phrase('po.spec.thickness', { mm: quantity(line.thicknessMinMm ?? line.thicknessMaxMm ?? '', locale) }))
  }
  if (line.oneDyeBatch) specs.push(phrase('po.spec.oneDyeBatch'))
  if (line.areaTolerancePct) specs.push(phrase('po.spec.tolerance', { pct: quantity(line.areaTolerancePct, locale) }))
  if (line.requiresCrViTest) specs.push(phrase('po.spec.crVi'))
  return specs
}

/** The send checks as the shared send dialog's items: each in words, with its Fix link to the tab that fixes it. */
export function sendItems(checks: readonly SendCheck[], words: (key: string) => string, recordHref: string, depthWords?: (key: string) => string): DocumentSendModel['checks'] {
  const fixOf = (code: SendCheck['code']): { label: string; href: string } | null => {
    if (['NO_LINES', 'LINE_NOT_PRICED', 'NEED_DATE_PAST', 'BELOW_MINIMUM', 'NOT_A_MULTIPLE', 'LATE_FOR_LEAD_TIME'].includes(code)) return { label: words('po.fix.lines'), href: `${recordHref}?tab=lines` }
    if (['REQUESTED_DATE_PAST', 'NO_CONTACT', 'CONTACT_NOT_ORDERS', 'NO_CONTACT_EMAIL'].includes(code)) return { label: words('po.fix.details'), href: `${recordHref}?tab=lines&edit=details` }
    // B-W2b-333: the depth checks are fixed on the Delivery schedule, the totals' rate, or the Lines (kinds, documents).
    const depth = depthWords ? depthFixOf(code, recordHref) : null
    if (depth && depthWords) return { label: depthWords(depth.tab === 'schedule' ? 'send.fixSchedule' : code === 'NO_RATE_AT_ORDER' ? 'send.fixRate' : 'send.fixLines'), href: depth.href }
    return null
  }
  // owr-ov-f1 (the override kit): a stop this person may pass with a reason is a warning here (Send then asks why).
  const items = checks.map((check, index) => ({ id: `${check.code}-${index}`, state: check.severity === 'BLOCKS' && !check.overridable ? ('blocks' as const) : ('warning' as const), label: words(`po.check.${check.code}`), fix: fixOf(check.code) }))
  const passing = ['supplierActive', 'linesPriced', 'datesFuture'].map((id) => ({ id: `pass-${id}`, state: 'passes' as const, label: words(`po.check.pass.${id}`), fix: null }))
  const failedCodes = new Set(checks.map((check) => check.code))
  const shownPasses = passing.filter((item) => {
    if (item.id === 'pass-supplierActive') return !failedCodes.has('SUPPLIER_NOT_ACTIVE') && !failedCodes.has('NOT_A_SUPPLIER')
    if (item.id === 'pass-linesPriced') return !failedCodes.has('LINE_NOT_PRICED') && !failedCodes.has('NO_LINES')
    return !failedCodes.has('NEED_DATE_PAST') && !failedCodes.has('REQUESTED_DATE_PAST')
  })
  // B-W2b-333 (design pop:send "documents valid (W2b gate)"): passes unless the gate (or a protector's certificate) holds it.
  const documents = depthWords && ![...failedCodes].some((code) => DOCUMENT_CODES.has(code)) ? [{ id: 'pass-documents', state: 'passes' as const, label: depthWords('send.passDocuments'), fix: null }] : []
  return { status: 'ready', items: [...items, ...shownPasses, ...documents] }
}

/** What the send dialog shows while its checks are read (send-check), failed, or there. */
export type SendCheckState = { status: 'loading' } | { status: 'error'; problem: string } | { status: 'ready'; value: SendCheckAnswer }

/** The shared send dialog's model (SCR-037) for a purchase order: the host's words, the checks, the confirm link. */
export function sendModelOf(
  input: {
    order: PurchaseOrder
    check: SendCheckState
    fields: DocumentSendModel['fields']
    sending: boolean
    problem: string | null
    /** B-TH-202: what the recipient rule held back, and the person's recorded tick. */
    outside?: DocumentSendModel['outside']
    result: DocumentSendModel['result']
    canSend: boolean
    recordHref: string
    timeZone: string
    /** The PDF as it would leave (the preview route, with the cost grain), its new-tab address, or why it is not shown. */
    preview: { src: DocumentSendModel['preview']['src']; openHref: string | null; problem: string | null }
    /** B-W2b-333: this step's words (the documents check, the depth checks' Fix links). */
    depthWords?: (key: string) => string
  },
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
): DocumentSendModel {
  const { order, check } = input
  const ready = check.status === 'ready' ? check.value : null
  return {
    title: t('po.send.title', { number: order.number, supplier: order.supplier.name }),
    documentLabel: t('po.send.document', { number: ready?.documentNumber ?? order.documentNumber }),
    recipient: ready?.recipient ? { name: ready.recipient.name, email: ready.recipient.email } : order.contact ? { name: order.contact.name, email: order.contact.email } : null,
    language: ready?.language ?? 'it',
    how: { kind: 'acceptLink', until: ready?.linkExpiresAt ?? null },
    freezeNote: t('po.send.freeze', { number: order.documentNumber }),
    recipientCan: [t('po.send.can.confirm'), t('po.send.can.propose'), t('po.send.can.decline'), t('po.send.can.noAccount')],
    fields: input.fields,
    checks: ready ? sendItems(ready.checks, t, input.recordHref, input.depthWords) : check.status === 'error' ? { status: 'error', problem: check.problem } : { status: 'loading' },
    preview: { ...input.preview, fileName: `${order.documentNumber}.pdf` },
    sending: input.sending,
    problem: input.problem,
    result: input.result,
    canSend: input.canSend,
    timeZone: input.timeZone,
    // B-TH-202
    outside: input.outside ?? null,
  }
}

// ---- the page models --------------------------------------------------------------------------------------------------------

export interface NewOrderModel {
  query: string
  suppliers: SupplierOption[] | null
  suppliersProblem: string | null
  supplier: SupplierOption | null
  siteId: string | null
  requestedDate: string
  busy: boolean
  problem: Phrase | null
  /** B-W2b-24 (PLT-125): the number it will get (not reserved), or the old system's number typed for a migrated order. */
  number?: NumberFieldModel
}

export const NO_NEW_ORDER: NewOrderModel = Object.freeze({ query: '', suppliers: null, suppliersProblem: null, supplier: null, siteId: null, requestedDate: '', busy: false, problem: null }) as NewOrderModel

export interface OrdersListModel {
  prefix: string
  can: BuyingCan
  view: OrderView
  q: string
  /** N33: what the filter bar shows. */
  filter?: string
  rows: { items: OrderRow[] | null; more: boolean; problem: string | null }
  summary: OrderSummary | null
  sites: SiteOption[]
  asOf: string | null
  live: LiveState
  updates: number
  notice: { tone: 'success' | 'danger' | 'info'; words: Phrase } | null
  newOrder: NewOrderModel | null
  /** B-W2a-69: Send n (one card per supplier) while it is open. */
  sendMany?: SendManyModel | null
  /** B-W2b-333: the expediting worklist's lines at risk ("What it blocks", the Confirmed later than needed tile). */
  worklist?: WorklistPart | null
  /** N33: the Confirmed later than needed tile, under the search and the bar (absent: the worklist's own count). */
  lateTile?: WorklistPart | null
  /** B-W2b-333: the Confirmed later than needed view's lines. */
  confirmedLate?: { rows: WorklistRow[] | null; more: boolean; problem: string | null } | null
  /** B-W2b-333: the chase dialog while it is open, and the rights it needs. */
  chase?: ChaseModel | null
  depthCan?: DepthCan
  // ---- B-TH-240: the conversations that wait on us per order on the page (the Supplier replies view's Supplier wrote and Waiting
  // cells), and the reader's own new messages per order (the New messages column; null/absent: no threads.read, no column).
  replies?: RepliesPart | null
  unread?: UnreadMap | null
  // ---- end B-TH-240
  /** Design cases. */
  selected?: readonly string[]
  focusRow?: number
  helpOpen?: boolean
  timeZone?: string
  now?: string
}

export interface OrdersListActions {
  onView?: (view: OrderView) => void
  onSearch?: (q: string) => void
  /** N33: the filter bar changed; search, rows and bar off in one step. */
  onFilter?: (term: string) => void
  onClear?: () => void
  onMore?: () => void
  onRetry?: () => void
  onShowUpdates?: () => void
  onExport?: (ids: string[]) => void
  onOpen?: (id: string) => void
  onNew?: (open: boolean) => void
  onDismissNotice?: () => void
  /** B-W2a-69: Send n — open with these orders, or close (null). */
  onSendMany?: (orderIds: string[] | null) => void
  /** B-W2b-333: chase a sent order (row verb), the Confirmed later than needed view's own. */
  chase?: Omit<ChaseActions, 'onOpen'> & { onOpen?: (order: { orderId: string; number: string; supplier: string }) => void }
  late?: { onMore?: () => void; onRetry?: () => void; onExport?: (rows: WorklistRow[]) => void }
  sendMany?: {
    onConfirmBy?: (orderId: string, confirmBy: string) => void
    onMessage?: (message: string) => void
    onSend?: () => void
    onRetry?: () => void
  }
  newOrder?: {
    onQuery?: (q: string) => void
    onSupplier?: (supplier: SupplierOption | null) => void
    onSite?: (siteId: string) => void
    onRequestedDate?: (day: string) => void
    onCreate?: () => void
    /** B-W2b-24: the number line and the popup "Type a number for a migrated document". */
    number?: NumberFieldActions
  }
}

/** A line being added or changed (the line dialog). */
export interface LineDraft {
  lineId: string | null
  materialQuery: string
  materials: MaterialOption[] | null
  material: MaterialDetail | null
  materialProblem: string | null
  itemColourId: string
  quantity: string
  uom: string
  unitPrice: string
  needDate: string
  grade: string
  thicknessMinMm: string
  thicknessMaxMm: string
  oneDyeBatch: boolean
  areaTolerancePct: string
  supplierArticleCode: string
  supplierColourCode: string
  note: string
}

export interface DetailsDraft {
  requestedDate: string
  incoterms: string
  paymentTerms: string
  note: string
  internalNote: string
}

/** Send n (B-W2a-69): the cards read by send-checks, the confirm-by chosen per order, one message, the outcomes after. */
export interface SendManyModel {
  orderIds: string[]
  cards: { status: 'loading' } | { status: 'error'; problem: string } | { status: 'ready'; value: SendCard[] }
  confirmBy: Readonly<Record<string, string>>
  message: string
  sending: boolean
  outcomes: SendOutcome[] | null
  problem: Phrase | null
}

/**
 * owr-ov-f1 (BLOCKS F6): sent and waiting, but marked sent outside the app — its send made no confirm link (a mailed send makes
 * its link in the same command, at the send's own time). The page says so instead of "no link is open: send a new one".
 */
export const placedOutside = (order: Pick<PurchaseOrder, 'status' | 'sentAt' | 'confirmLinks'>): boolean =>
  order.status === 'SENT' && order.sentAt !== null && !order.confirmLinks.some((link) => link.createdAt >= order.sentAt!)

/** owr-ov-f1 (the override kit, BLOCKS F6–F9): the send's stops this page says in its own words (`po.override.<CODE>`). */
export const SEND_OVERRIDE_CODES: readonly string[] = Object.freeze(['LINE_NOT_PRICED', 'REQUESTED_DATE_PAST', 'NEED_DATE_PAST', 'DELIVERY_DATE_PAST', 'SUPPLIER_NOT_ACTIVE', 'SENT_OUTSIDE'])

/** The warnings of a refused send in the reader's language (a code this page does not know keeps the API's words). */
/** owr-ov-fweb (BLOCKS F12): Change once goods came, in this app's words (`po.override.CHANGE_AFTER_GOODS`). */
export const CHANGE_OVERRIDE_CODES: readonly string[] = Object.freeze(['CHANGE_AFTER_GOODS'])

/** The change's warnings in this app's words; a code it does not know keeps the API's words. */
export function changeWarningsInWords<Warning extends { readonly code: string; readonly words: string }>(warnings: readonly Warning[], words: (key: string) => string): Warning[] {
  return warnings.map((warning) => (CHANGE_OVERRIDE_CODES.includes(warning.code) ? { ...warning, words: words(`po.override.${warning.code}`) } : warning))
}

export function sendWarningsInWords<Warning extends { readonly code: string; readonly words: string }>(warnings: readonly Warning[], words: (key: string) => string): Warning[] {
  return warnings.map((warning) => (SEND_OVERRIDE_CODES.includes(warning.code) ? { ...warning, words: words(`po.override.${warning.code}`) } : warning))
}

/**
 * owr-ov-f1 (BLOCKS F15): "Record the supplier's confirmation" — what the supplier said by e-mail, on its PDF or by phone: who
 * confirmed, its reference, a note, and per open line its quantity and date (as asked until changed).
 */
export interface ConfirmationDraft {
  byName: string
  supplierRef: string
  note: string
  lines: Record<string, { quantity: string; date: string }>
}

/** The open lines the supplier confirms (a cancelled or closed-short line is not answered). */
export const confirmableLines = (order: Pick<PurchaseOrder, 'lines'>): PoLine[] => order.lines.filter((line) => !line.ended)

/** A new draft: every open line as asked, its quantity as a person writes it (`comma`: in Italian). */
export function confirmationDraftOf(order: Pick<PurchaseOrder, 'lines'>, comma: boolean): ConfirmationDraft {
  return { byName: '', supplierRef: '', note: '', lines: Object.fromEntries(confirmableLines(order).map((line) => [line.id, { quantity: asTyped(line.quantity, comma), date: line.needDate }])) }
}

const sameQuantity = (a: string, b: string): boolean => {
  const x = readQuantity(a)
  return x !== null && Number(x) === Number(b)
}

/** Why what the supplier wrote cannot go yet: a quantity that is none, or could be two; null: it can. */
export function confirmationHeld(order: Pick<PurchaseOrder, 'lines'>, draft: ConfirmationDraft): Phrase | null {
  const wrong = confirmableLines(order).find((line) => !(Number(readQuantity(draft.lines[line.id]?.quantity ?? line.quantity)) > 0))
  return wrong ? (twoWaysPhrase(draft.lines[wrong.id]!.quantity) ?? phrase('po.lineForm.quantityNeeded')) : null
}

/** What the draft sends: every line as asked, or line by line with the supplier's own quantity or date where it changed. */
export function confirmationBodyOf(order: Pick<PurchaseOrder, 'lines' | 'version'>, draft: ConfirmationDraft) {
  const text = (value: string) => (value.trim() ? value.trim() : null)
  const lines = confirmableLines(order).map((line) => {
    const given = draft.lines[line.id] ?? { quantity: line.quantity, date: line.needDate }
    const quantityChanged = !sameQuantity(given.quantity, line.quantity)
    const dateChanged = given.date !== line.needDate
    return quantityChanged || dateChanged
      ? { lineId: line.id, answer: 'OTHER' as const, ...(quantityChanged ? { quantity: readQuantity(given.quantity) ?? given.quantity.trim() } : {}), ...(dateChanged ? { date: given.date } : {}) }
      : { lineId: line.id, answer: 'AS_ASKED' as const }
  })
  const asAsked = lines.every((line) => line.answer === 'AS_ASKED')
  return { version: order.version, mode: asAsked ? ('ALL_AS_ASKED' as const) : ('BY_LINE' as const), ...(asAsked ? {} : { lines }), byName: text(draft.byName), supplierRef: text(draft.supplierRef), note: text(draft.note) }
}

export type OrderDialog =
  | { kind: 'send' }
  | { kind: 'confirmation'; draft: ConfirmationDraft }
  | { kind: 'newLink'; message: string }
  | DailyDialog
  | { kind: 'line'; draft: LineDraft }
  | { kind: 'removeLines'; lineIds: string[] }
  | { kind: 'details'; draft: DetailsDraft }
  | { kind: 'review' }
  | { kind: 'accept'; message: string }
  | { kind: 'refuse'; note: string }
  | { kind: 'supplierView'; view: Loaded<SupplierView> }

export interface OrderRecordModel {
  prefix: string
  can: BuyingCan
  tab: OrderTab
  order: Loaded<PurchaseOrder>
  answer: Part<SupplierAnswer>
  receipts: Part<OrderReceipt[]> | null
  /** B-W2a-69: every revision with its diff and answer, the draft's changes so far; the reminders and the confirm-by. */
  revisions: Part<OrderRevisions>
  reminders: Part<OrderReminders>
  /** The send dialog's own PO fields (confirm-by, a later revision's change note) while it is open. */
  sendExtra?: SendExtra | null
  /** What send-check said of this send: the default confirm-by and a later revision's changes (the supplier's words). */
  sendFacts?: { confirmBy: string | null; changes: string[] | null } | null
  /** Now (design cases: a fixed instant), for the confirm-by's "passed". */
  now?: string
  /** The send dialog's model while it is open (built by the container from send-check and the person's fields). */
  send: DocumentSendModel | null
  /** A draft's sample PDF for a new tab (the preview route; only with the cost grain), else null. */
  previewHref?: string | null
  live: LiveState
  /** B-TH-263: who reads (the docked thread's width is remembered per person and record type); design cases: none. */
  personId?: string | null
  changed: { at: string } | null
  notice: { tone: 'success' | 'danger' | 'info'; words: Phrase } | null
  busy: boolean
  dialog: OrderDialog | null
  dialogProblem: Phrase | null
  /** B-W2b-333: the depth parts (schedule, kinds, compliance, demand, approval, chase); absent in older design cases. */
  depth?: OrderDepthModel | null
  /** Design cases. */
  selected?: readonly string[]
  timeZone?: string
  today?: string
}

export interface OrderRecordActions {
  onRetry?: () => void
  onReload?: () => void
  onDialog?: (dialog: OrderDialog | null) => void
  onDismissNotice?: () => void
  onSend?: {
    onField?: (field: 'cc' | 'subject' | 'message', value: string) => void
    onSend?: () => void
    onRetryChecks?: () => void
    onNewLink?: () => void
    /** B-TH-202: the person ticks "Send outside this customer". */
    onSendOutside?: (checked: boolean) => void
    /** owr-ov-f1 (BLOCKS F6): "Mark as sent (outside the app)": placed by phone, WhatsApp or the supplier's own PDF. */
    onMarkOutside?: () => void
  }
  /** owr-ov-f1 (BLOCKS F15): records the supplier's confirmation of the open dialog. */
  onRecordConfirmation?: () => void
  onNewLink?: () => void
  onAccept?: () => void
  onRefuse?: () => void
  onSaveDetails?: () => void
  onDetails?: (draft: DetailsDraft) => void
  line?: {
    onChange?: (draft: LineDraft) => void
    onMaterialQuery?: (q: string) => void
    onMaterial?: (id: string | null) => void
    onSave?: () => void
  }
  onRemoveLines?: () => void
  onEditLine?: (lineId: string) => void
  onAddLine?: () => void
  onSupplierView?: () => void
  onRetryPart?: (part: 'answer' | 'receipts' | 'revisions' | 'reminders') => void
  /** B-W2a-69: the changes after the send. */
  daily?: {
    onSendExtra?: (extra: SendExtra) => void
    onChange?: () => void
    onCounter?: () => void
    /** Open the cancel dialog (reads the reach first). */
    onCancelOrder?: () => void
    onConfirmCancel?: () => void
    /** Open cancel lines / close short for these lines (reads the reach first). */
    onEndLines?: (action: 'CANCEL_LINES' | 'CLOSE_SHORT', lineIds: string[]) => void
    onConfirmEnd?: () => void
    onConfirmBy?: () => void
    onRemind?: () => void
    onOpenRevision?: (fileId: string) => void
  }
  /** B-W2b-333: the depth parts' actions. */
  depth?: OrderDepthActions
}
