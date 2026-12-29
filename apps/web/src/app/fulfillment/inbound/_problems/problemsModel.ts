/**
 * ISR v2 IN-13 — Inbound › Problems (boards I34 Problems, I34P phone, I35 Acknowledged, I36 Disputed, I37 Closed). Pure:
 * no React, no fetch.
 *
 *   parseProblemsParams / serialize   the address is the state: `status` (open · new · ack · disputed · closed · all;
 *                                     open = New + Acknowledged, the one Open number of the board), reason, supplier, q,
 *                                     sort, page, pageSize. `tab` and `shipment` belong to the shipment window and are kept
 *   problemsApiQueries                the GET /fulfillment/inbound/discrepancies reads of a state: the server's `open` tab
 *                                     is REPORTED only, so Open reads `open` + `ack` and merges them here (NEED: one
 *                                     status filter for New + Acknowledged on the server)
 *   problemRow                        one row's words: what happened, expected → actual, product, shipment · supplier,
 *                                     € at stake (× the shipment's rate, the foreign amount in small text), status · since
 *   tilesOf / reasonBars / supplierBars   the tiles and the two bar lists (open problems only)
 *   moveChoices / bulkBody / skippedSentence / reopenBody   the status changes: every row goes with the status shown; a
 *                                     row someone moved meanwhile is skipped and named (N8). Single rows reuse the window's
 *                                     `statusBody` (PATCH, 409 STATUS_CHANGED).
 */
import { HIDDEN_HINT, HIDDEN_WORD, isHidden } from '../../../_shared/hidden/hiddenMoney'
import { centsWords } from '../../_lib/money'
import { dayWords, whenWords } from '../../_lib/whenWords'
import { actorWords } from '../_window/windowModel'
import { isOpen, moneyPair, reasonWords, statusPill, stepViews, toEuroCents, type ProblemMove, type ProblemStep, type StepView } from '../_window/problemsModel'

const WHEN = { timeZone: 'Europe/Rome' } as const

// ── The address ──

export const PROBLEM_STATUSES = ['open', 'new', 'ack', 'disputed', 'closed', 'all'] as const
export type ProblemStatusPick = (typeof PROBLEM_STATUSES)[number]
export const PROBLEM_SORTS = ['age', 'cost', 'qty', 'reported'] as const
export type ProblemSort = (typeof PROBLEM_SORTS)[number]
export const PROBLEM_PAGE_SIZES = [25, 50, 100, 200] as const

export interface ProblemsParams {
  status: ProblemStatusPick
  reason: string
  supplier: string
  q: string
  sort: ProblemSort
  page: number
  pageSize: number
}

export const DEFAULT_PROBLEMS: ProblemsParams = { status: 'open', reason: '', supplier: '', q: '', sort: 'age', page: 1, pageSize: 25 }
const OWN_KEYS = ['status', 'reason', 'supplier', 'q', 'sort', 'page', 'pageSize'] as const

const cleanId = (v: string | null) => (v && /^[\w.:-]{1,80}$/.test(v) ? v : '')

export function parseProblemsParams(search: string | URLSearchParams): ProblemsParams {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search
  const status = (p.get('status') ?? '').toLowerCase()
  const sort = (p.get('sort') ?? '').toLowerCase()
  const page = Math.floor(Number(p.get('page')))
  const size = Math.floor(Number(p.get('pageSize')))
  const reason = (p.get('reason') ?? '').toUpperCase()
  return {
    status: (PROBLEM_STATUSES as readonly string[]).includes(status) ? (status as ProblemStatusPick) : 'open',
    reason: /^[A-Z_]{2,30}$/.test(reason) ? reason : '',
    supplier: cleanId(p.get('supplier')),
    q: (p.get('q') ?? '').trim().slice(0, 100),
    sort: (PROBLEM_SORTS as readonly string[]).includes(sort) ? (sort as ProblemSort) : 'age',
    page: page >= 1 ? page : 1,
    pageSize: (PROBLEM_PAGE_SIZES as readonly number[]).includes(size) ? size : 25,
  }
}

/** Back to a query string: defaults left out; other keys (the shipment window's `shipment`, `tab`) kept as they are. */
export function serializeProblemsParams(s: ProblemsParams, current = ''): string {
  const p = new URLSearchParams(current)
  for (const k of OWN_KEYS) p.delete(k)
  if (s.status !== 'open') p.set('status', s.status)
  if (s.reason) p.set('reason', s.reason)
  if (s.supplier) p.set('supplier', s.supplier)
  if (s.q) p.set('q', s.q)
  if (s.sort !== 'age') p.set('sort', s.sort)
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== 25) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

export const hasProblemFilters = (s: ProblemsParams) => !!(s.reason || s.supplier || s.q)
export const clearProblemFilters = (s: ProblemsParams): ProblemsParams => ({ ...s, reason: '', supplier: '', q: '', page: 1 })

/** The board's tabs: Open (New + Acknowledged) · Disputed · Closed · All. New and Acknowledged are chips inside Open. */
export type ProblemTab = 'open' | 'disputed' | 'closed' | 'all'
export const tabOf = (s: Pick<ProblemsParams, 'status'>): ProblemTab => (s.status === 'new' || s.status === 'ack' ? 'open' : s.status)

const SERVER_TAB: Record<Exclude<ProblemStatusPick, 'open'>, string> = { new: 'open', ack: 'ack', disputed: 'disputed', closed: 'closed', all: 'all' }

/**
 * The reads of a state. One read pages on the server; Open (two server tabs) reads both whole (≤ 200 each) and pages
 * here. `merged` says which.
 */
export function problemsApiQueries(s: ProblemsParams): { queries: string[]; merged: boolean } {
  const base = new URLSearchParams()
  if (s.reason) base.set('reason', s.reason)
  if (s.supplier) base.set('supplierId', s.supplier)
  if (s.q) base.set('q', s.q)
  base.set('sort', s.sort)
  const one = (tab: string, page: number, size: number) => {
    const p = new URLSearchParams(base)
    p.set('tab', tab)
    p.set('page', String(page))
    p.set('pageSize', String(size))
    return p.toString()
  }
  if (s.status === 'open') return { queries: [one('open', 1, 200), one('ack', 1, 200)], merged: true }
  return { queries: [one(SERVER_TAB[s.status], s.page, s.pageSize)], merged: false }
}

/** The window's "All problems →": every status, searched by the shipment's PO number (else its reference). */
export function problemsPageHref(ship: { reference?: string | null; purchaseOrder?: { poNumber?: string | null } | null } | null): string {
  const q = ship?.purchaseOrder?.poNumber?.trim() || ship?.reference?.trim() || ''
  return `/fulfillment/inbound/problems?status=all${q ? `&q=${encodeURIComponent(q)}` : ''}`
}

// ── The answer ──

export interface ProblemItem {
  id: string
  inboundShipmentId: string
  inboundShipmentItemId: string | null
  reasonCode: string
  expectedValue?: string | null
  actualValue?: string | null
  quantityImpact?: number | null
  costImpactCents?: number | null
  description?: string | null
  photoUrls?: string[]
  status: string
  reportedAt: string
  reportedBy?: string | null
  reportedByName?: string | null
  acknowledgedAt?: string | null
  resolvedAt?: string | null
  resolutionNotes?: string | null
  ageDays?: number
  shipment: { id: string; reference?: string | null; status?: string; type?: string; warehouseId?: string | null; currencyCode?: string | null; exchangeRate?: string | null }
  purchaseOrder: { id: string; poNumber?: string | null } | null
  supplier: { id: string; name: string } | null
  line: { id: string; sku: string; product?: { title?: string | null; variant?: string | null; thumbnailUrl?: string | null } | null } | null
  /** A claim about several lines (Quality check); a problem of one line has `line` and none here. */
  lines?: Array<{ itemId: string; sku: string; quantity: number; costImpactCents?: number | null; product?: { title?: string | null; variant?: string | null; thumbnailUrl?: string | null } | null }>
  steps?: ProblemStep[]
}

export interface ProblemsAnswer {
  items: ProblemItem[]
  total: number
  page: number
  pageSize: number
  tabCounts?: { open: number; ack: number; disputed: number; closed: number; all: number }
}

export function answerOf(body: unknown): ProblemsAnswer | null {
  const b = body as Partial<ProblemsAnswer> | null
  if (!b || !Array.isArray(b.items) || typeof b.total !== 'number') return null
  return { items: b.items, total: b.total, page: b.page ?? 1, pageSize: b.pageSize ?? b.items.length, tabCounts: b.tabCounts }
}

const SORT_KEY: Record<ProblemSort, (p: ProblemItem) => number> = {
  age: (p) => Date.parse(p.reportedAt),
  cost: (p) => (p.costImpactCents == null ? Number.POSITIVE_INFINITY : -p.costImpactCents),
  qty: (p) => (p.quantityImpact == null ? Number.POSITIVE_INFINITY : -p.quantityImpact),
  reported: (p) => -Date.parse(p.reportedAt),
}

/** Open = the server's `open` and `ack` answers in one list, sorted as the server sorts, paged here. */
export function mergeOpen(answers: Array<ProblemsAnswer | null>, s: Pick<ProblemsParams, 'sort' | 'page' | 'pageSize'>): ProblemsAnswer | null {
  if (answers.some((a) => !a)) return null
  const seen = new Set<string>()
  const all = answers.flatMap((a) => a!.items).filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)))
  const key = SORT_KEY[s.sort]
  all.sort((a, b) => key(a) - key(b) || Date.parse(a.reportedAt) - Date.parse(b.reportedAt) || a.id.localeCompare(b.id))
  const total = answers.reduce((n, a) => n + a!.total, 0)
  const start = (s.page - 1) * s.pageSize
  return { items: all.slice(start, start + s.pageSize), total, page: s.page, pageSize: s.pageSize, tabCounts: answers[0]!.tabCounts }
}

// ── Money: the list sends the currency and (IB-6) the rate; an older answer without the rate reads it from the shipment ──

export type Rates = ReadonlyMap<string, string | null>

export const foreignShipments = (items: readonly ProblemItem[]): string[] =>
  Array.from(new Set(items.filter((p) => p.costImpactCents != null && p.shipment.exchangeRate === undefined && (p.shipment.currencyCode || 'EUR').toUpperCase() !== 'EUR').map((p) => p.shipment.id)))

const moneyShip = (p: ProblemItem, rates: Rates) => ({
  currencyCode: p.shipment.currencyCode ?? 'EUR',
  exchangeRate: p.shipment.exchangeRate !== undefined ? p.shipment.exchangeRate : rates.get(p.shipment.id) ?? null,
})

/** Euro cents at stake (always positive); null = no amount, or a foreign amount with no rate yet. */
export function euroCentsOf(p: ProblemItem, rates: Rates): number | null {
  // NaN: the server kept it back. Every sum with it is NaN too, and the words say "hidden".
  if (isHidden(p.costImpactCents)) return NaN
  return p.costImpactCents === null ? null : toEuroCents(Math.abs(p.costImpactCents), moneyShip(p, rates))
}

// ── One row ──

export interface ProblemRow {
  id: string
  status: string
  open: boolean
  item: ProblemItem
  reason: string
  /** "Closed short" when the problem came from Close short (its words start so). */
  source: string | null
  happened: string
  change: string | null
  product: { title: string; sku: string; variant: string | null; photo: string | null } | null
  /** Every SKU it is about (a claim can name several lines). */
  skus: string[]
  shipmentName: string
  poNumber: string | null
  supplier: string | null
  money: { main: string; original: string | null } | null
  euroCents: number | null
  pill: { word: string; tone: 'warning' | 'info' | 'danger' | 'success' | 'neutral' }
  /** "5 d open" (New) · "since 10 Dec" (the other statuses). */
  since: string
  reported: string
  note: string | null
  /** "Opened again: the credit note was for another order"; null: it never was closed. */
  again: string | null
  /** Every step with its note, the newest first. */
  steps: StepView[]
}

export const shipmentNameOf = (p: Pick<ProblemItem, 'shipment' | 'purchaseOrder'>) =>
  p.shipment.reference?.trim() || (p.purchaseOrder?.poNumber ? `Expected from ${p.purchaseOrder.poNumber}` : 'Shipment')

const QTY: Record<string, [string, string]> = {
  SHORT_SHIP: ['Expected', 'Received'], OVER_SHIP: ['Expected', 'Received'],
}

/** "Expected 8 → Received 6" from the two values the problem keeps; the bare quantity when it keeps none. */
export function changeWords(p: Pick<ProblemItem, 'reasonCode' | 'expectedValue' | 'actualValue' | 'quantityImpact'>): string | null {
  const e = p.expectedValue?.trim()
  const a = p.actualValue?.trim()
  if (e && a) {
    const words = QTY[p.reasonCode]
    return words && /^\d+$/.test(e) && /^\d+$/.test(a) ? `${words[0]} ${e} → ${words[1]} ${a}` : `${e} → ${a}`
  }
  if (p.quantityImpact) {
    const n = Math.abs(p.quantityImpact)
    if (p.reasonCode === 'SHORT_SHIP' || p.reasonCode === 'OVER_SHIP') return `${n} ${p.quantityImpact > 0 ? 'short' : 'over'}`
    return `${n} ${n === 1 ? 'unit' : 'units'}`
  }
  return null
}

export function problemRow(p: ProblemItem, rates: Rates, now: number = Date.now(), meId?: string | null): ProblemRow {
  const desc = (p.description ?? '').trim().replace(/\.$/, '')
  const source = /^closed short/i.test(desc) ? 'Close short' : null
  const photos = p.photoUrls?.length ?? 0
  const age = p.ageDays ?? Math.max(0, Math.floor((now - Date.parse(p.reportedAt)) / 86_400_000))
  const sinceAt = p.status === 'ACKNOWLEDGED' ? p.acknowledgedAt : p.status === 'REPORTED' ? null : p.resolvedAt ?? p.acknowledgedAt
  const many = p.line ? [] : p.lines ?? []
  const last = p.steps?.[0]
  const product = many.length ? {
    title: `${many.length} ${many.length === 1 ? 'product' : 'products'}`,
    sku: many.slice(0, 2).map((l) => l.sku).join(', ') + (many.length > 2 ? ` and ${many.length - 2} more` : ''),
    variant: null,
    photo: many.find((l) => l.product?.thumbnailUrl)?.product?.thumbnailUrl ?? null,
  } : p.line ? {
    title: p.line.product?.title?.trim() || p.line.sku,
    sku: p.line.sku,
    variant: p.line.product?.variant?.trim() || null,
    photo: p.line.product?.thumbnailUrl ?? null,
  } : null
  return {
    id: p.id,
    status: p.status,
    open: isOpen(p),
    item: p,
    reason: reasonWords(p.reasonCode),
    source,
    happened: (desc || 'No note') + (photos ? ` · ${photos} photo${photos === 1 ? '' : 's'}` : ''),
    change: changeWords(p),
    product,
    skus: many.length ? many.map((l) => l.sku) : p.line ? [p.line.sku] : [],
    shipmentName: shipmentNameOf(p),
    poNumber: p.purchaseOrder?.poNumber ?? null,
    supplier: p.supplier?.name ?? null,
    money: isHidden(p.costImpactCents) ? { main: HIDDEN_WORD, original: null } : p.costImpactCents === null ? null : moneyPair(p.costImpactCents, moneyShip(p, rates)),
    euroCents: euroCentsOf(p, rates),
    pill: statusPill(p.status),
    since: p.status === 'REPORTED' ? `${age} d open` : sinceAt ? `since ${dayWords(sinceAt, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, '')}` : '',
    reported: `${whenWords(p.reportedAt, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, '')} · ${actorWords(p.reportedBy, meId, p.reportedByName)}`,
    note: p.resolutionNotes?.trim() || null,
    again: p.status === 'REPORTED' && last?.to === 'REPORTED' && last.at !== null ? `Opened again${last.note ? `: ${last.note}` : ''}` : null,
    steps: stepViews(p, now, meId),
  }
}

/** "€1,231.40 at stake" over rows; "2 without an amount". */
export function stakeOf(rows: ReadonlyArray<Pick<ProblemRow, 'euroCents'>>): { cents: number; unpriced: number } {
  let cents = 0
  let unpriced = 0
  for (const r of rows) {
    if (r.euroCents == null) unpriced += 1
    else cents += r.euroCents
  }
  return { cents, unpriced }
}

export const euros = (cents: number) => (Number.isNaN(cents) ? HIDDEN_WORD : centsWords(cents, 'EUR'))
/** "€909.40 at stake", or that the sum is hidden. */
export const stakeSaid = (cents: number, after: string) => (Number.isNaN(cents) ? 'value hidden' : `${euros(cents)} ${after}`)

// ── Tiles and bars ──

export interface ProblemKpis {
  openProblems?: number
  atStake?: Array<{ currencyCode: string; cents: number }>
  unpricedProblems?: number
  oldestOpenDays?: number | null
  disputed?: number
}

export interface Tile { id: string; label: string; value: string; hint: string; status?: ProblemStatusPick }

/** The five tiles (I34): Open · At stake · Oldest open · Disputed · Closed 30 d. */
export function tilesOf(args: {
  counts: ProblemsAnswer['tabCounts'] | null
  kpis: ProblemKpis | null
  open: readonly ProblemRow[] | null
  disputed: readonly ProblemRow[] | null
  closed: readonly ProblemRow[] | null
  now?: number
}): Tile[] {
  const { counts, kpis, open, disputed, closed } = args
  const now = args.now ?? Date.now()
  const reading = 'Reading…'
  const openN = counts ? counts.open + counts.ack : null
  const stake = kpis?.atStake ?? null
  const stakeHidden = !!kpis && isHidden(kpis.atStake)
  const stakeWords = stakeHidden ? HIDDEN_WORD : stake ? (stake.length === 0 ? euros(0) : stake.map((m) => centsWords(m.cents, m.currencyCode)).join(' + ')) : null
  const oldest = open && open.length ? [...open].sort((a, b) => Date.parse(a.item.reportedAt) - Date.parse(b.item.reportedAt))[0] : null
  const dispStake = disputed ? stakeOf(disputed) : null
  const dispSuppliers = disputed ? Array.from(new Set(disputed.map((r) => r.supplier).filter(Boolean))) : []
  const recent = closed?.filter((r) => r.item.resolvedAt && now - Date.parse(r.item.resolvedAt) <= 30 * 86_400_000) ?? null
  const credited = recent ? stakeOf(recent.filter((r) => r.status === 'RESOLVED')) : null
  const waived = recent ? recent.filter((r) => r.status === 'WAIVED').length : 0
  return [
    { id: 'open', label: 'Open', status: 'open', value: openN == null ? '—' : String(openN), hint: counts ? `${counts.open} new · ${counts.ack} acknowledged` : reading },
    {
      id: 'stake', label: 'At stake', status: 'open', value: stakeWords ?? '—',
      hint: stakeHidden ? HIDDEN_HINT : kpis ? (kpis.unpricedProblems ? `${kpis.unpricedProblems} open without an amount` : 'every open problem has an amount') : reading,
    },
    {
      id: 'oldest', label: 'Oldest open', status: 'open', value: kpis?.oldestOpenDays == null ? (kpis ? 'None' : '—') : `${kpis.oldestOpenDays} d`,
      hint: oldest ? `${oldest.shipmentName} · ${oldest.reason.toLowerCase()}` : open ? 'nothing open' : reading,
    },
    {
      id: 'disputed', label: 'Disputed', status: 'disputed', value: counts ? String(counts.disputed) : '—',
      hint: dispStake ? (disputed!.length ? `${euros(dispStake.cents)}${dispSuppliers.length === 1 ? ` with ${dispSuppliers[0]}` : ''}` : 'none') : reading,
    },
    {
      id: 'closed', label: 'Closed · 30 d', status: 'closed', value: recent ? String(recent.length) : '—',
      hint: recent ? `${stakeSaid(credited!.cents, 'credited')} · ${waived} waived` : reading,
    },
  ]
}

export interface Bar { id: string; label: string; value: number; sub: string }

function barsBy(rows: readonly ProblemRow[], keyOf: (r: ProblemRow) => [string, string] | null): Bar[] {
  const map = new Map<string, { label: string; n: number }>()
  for (const r of rows) {
    const k = keyOf(r)
    if (!k) continue
    const e = map.get(k[0]) ?? { label: k[1], n: 0 }
    e.n += 1
    map.set(k[0], e)
  }
  const total = rows.length || 1
  return [...map].map(([id, e]) => ({ id, label: e.label, value: e.n, sub: `${Math.round((e.n / total) * 100)} %` }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label))
}

export const reasonBars = (rows: readonly ProblemRow[]) => barsBy(rows, (r) => [r.item.reasonCode, r.reason])
export const supplierBars = (rows: readonly ProblemRow[]) => barsBy(rows, (r) => (r.item.supplier ? [r.item.supplier.id, r.item.supplier.name] : null))

// ── Status changes ──

export type PageMove = ProblemMove | 'REPORTED'

export const PAGE_MOVE_WORDS: Record<PageMove, { verb: string; done: string; note: 'required' | 'optional' | 'none' }> = {
  ACKNOWLEDGED: { verb: 'Acknowledge', done: 'acknowledged', note: 'none' },
  RESOLVED: { verb: 'Resolve', done: 'resolved', note: 'optional' },
  WAIVED: { verb: 'Waive', done: 'waived', note: 'required' },
  DISPUTED: { verb: 'Mark disputed', done: 'marked disputed', note: 'required' },
  // The reason stands in the history of the problem; the note it was closed with stays on it.
  REPORTED: { verb: 'Reopen', done: 'reopened', note: 'optional' },
}

/** Which statuses a move starts from (I34: New → all four; Acknowledged → Resolve, Waive, Dispute; Disputed → Resolve, Waive; closed → Reopen). */
const FROM: Record<PageMove, readonly string[]> = {
  ACKNOWLEDGED: ['REPORTED'],
  RESOLVED: ['REPORTED', 'ACKNOWLEDGED', 'DISPUTED'],
  WAIVED: ['REPORTED', 'ACKNOWLEDGED', 'DISPUTED'],
  DISPUTED: ['REPORTED', 'ACKNOWLEDGED'],
  REPORTED: ['RESOLVED', 'WAIVED'],
}

export function movable<T extends Pick<ProblemRow, 'status'>>(rows: readonly T[], to: PageMove): T[] {
  return rows.filter((r) => FROM[to].includes(r.status))
}

/** The other steps a problem can take from here, for the row's ⋯ menu (the first one is its button). */
export function otherMoves(status: string): Array<{ to: PageMove; label: string }> {
  const first = rowMove(status)?.to
  return (['RESOLVED', 'DISPUTED', 'WAIVED'] as const)
    .filter((to) => to !== first && FROM[to].includes(status))
    .map((to) => ({ to, label: `${PAGE_MOVE_WORDS[to].verb}…` }))
}

/** The bulk bar's held reason for a move over the ticked rows (null = it can go). */
export function moveHeld(rows: ReadonlyArray<Pick<ProblemRow, 'status'>>, to: PageMove): string | null {
  if (rows.length === 0) return 'Tick problems first'
  if (movable(rows, to).length === 0) {
    if (to === 'ACKNOWLEDGED') return 'Only New problems can be acknowledged'
    if (to === 'REPORTED') return 'Only closed problems can be reopened'
    if (to === 'DISPUTED') return 'Only New or Acknowledged problems can be disputed'
    return 'These problems are closed already'
  }
  return null
}

/** The row's one action (I34 Action column): New → Acknowledge · Acknowledged/Disputed → Resolve… · closed → Reopen…. */
export function rowMove(status: string): { to: PageMove; label: string; asks: boolean } | null {
  if (status === 'REPORTED') return { to: 'ACKNOWLEDGED', label: 'Acknowledge', asks: false }
  if (status === 'ACKNOWLEDGED' || status === 'DISPUTED') return { to: 'RESOLVED', label: 'Resolve…', asks: true }
  if (status === 'RESOLVED' || status === 'WAIVED') return { to: 'REPORTED', label: 'Reopen…', asks: true }
  return null
}

/** POST …/discrepancies/bulk-status: every row with the status the screen showed. */
export function bulkBody(rows: ReadonlyArray<Pick<ProblemRow, 'id' | 'status'>>, to: PageMove, note: string) {
  const n = note.trim()
  return { status: to, ...(n ? { resolutionNotes: n } : {}), rows: rows.map((r) => ({ id: r.id, fromStatus: r.status })) }
}

/** The PATCH of a reopen (the window's statusBody covers the other moves): back to New, from the status shown. */
export function reopenBody(fromStatus: string, note = '') {
  const n = note.trim()
  return { status: 'REPORTED' as const, fromStatus, ...(n ? { resolutionNotes: n } : {}) }
}

/** "2 problems resolved." and, when some were skipped, who moved them meanwhile, by name. */
/** What someone did to a problem, as a past verb ("someone acknowledged it meanwhile"). */
const DID: Record<string, string> = { REPORTED: 'reopened', ACKNOWLEDGED: 'acknowledged', DISPUTED: 'disputed', RESOLVED: 'resolved', WAIVED: 'waived' }

/**
 * A bulk move's answer in words (I39 "409 · bulk partly done"): "MT-DDT-1102 was skipped: someone acknowledged it
 * meanwhile." + "Resolved 1 of 2; the other went through. Load the new numbers and resolve it from Acknowledged."
 */
export function bulkWords(answer: unknown, to: PageMove, names: ReadonlyMap<string, string>): { done: string; skipped: string | null } {
  const a = answer as { changed?: unknown; skipped?: unknown } | null
  const changed = Array.isArray(a?.changed) ? a!.changed.length : 0
  const skipped = Array.isArray(a?.skipped) ? (a!.skipped as Array<{ id: string; current: string | null; why?: string }>) : []
  const done = `${changed} ${changed === 1 ? 'problem' : 'problems'} ${PAGE_MOVE_WORDS[to].done}.`
  if (skipped.length === 0) return { done, skipped: null }
  const each = skipped.map((x) => `${names.get(x.id) ?? 'A problem'} was skipped: ${x.why ? x.why.replace(/\.$/, '') : x.current ? `someone ${DID[x.current] ?? 'moved'} it meanwhile` : 'it is gone'}.`).join(' ')
  const verb = PAGE_MOVE_WORDS[to].verb
  const total = changed + skipped.length
  const rest = total - changed
  const from = skipped.length === 1 && skipped[0].current ? ` from ${statusPill(skipped[0].current).word}` : ''
  const then = `${verb === 'Mark disputed' ? 'Disputed' : `${PAGE_MOVE_WORDS[to].done[0].toUpperCase()}${PAGE_MOVE_WORDS[to].done.slice(1)}`} ${changed} of ${total}; ${changed === 1 ? 'that one' : changed === 0 ? 'none' : 'those'} went through. Load the new numbers and ${verb.toLowerCase()} ${rest === 1 ? 'it' : 'them'}${from} if it still applies.`
  return { done, skipped: `${each} ${then}` }
}

/** What a selection is worth: "2 of 6 · €909.40". */
export function selectionWords(picked: readonly ProblemRow[], total: number | null): string {
  const st = stakeOf(picked)
  return `${picked.length} of ${total ?? picked.length} · ${Number.isNaN(st.cents) ? 'value hidden' : euros(st.cents)}`
}

/** The row's name in a dialog or a skipped list: "PO-2026-0412 · Short · Packing list says 8 · €85.00". */
export function rowLine(r: ProblemRow): string {
  return [r.shipmentName, r.reason, r.happened, r.money?.main].filter(Boolean).join(' · ')
}

/** The empty states (I39 is IN-14; these are the plain ones). */
export function emptyWords(s: ProblemsParams, filtered: boolean, tabTotal: number | null = null): { title: string; hint: string } {
  if (filtered) {
    const tab = s.status === 'all' ? '' : s.status === 'ack' ? 'acknowledged ' : s.status === 'new' ? 'new ' : `${tabOf(s)} `
    return { title: 'No problem matches these filters', hint: tabTotal ? `Clear them to see all ${tabTotal} ${tab}problems.` : 'Clear them to see every problem of this tab.' }
  }
  if (s.status === 'disputed') return { title: 'Nothing disputed', hint: 'A problem you dispute with the supplier waits here until it is resolved or waived.' }
  if (s.status === 'closed') return { title: 'Nothing closed yet', hint: 'Resolved and waived problems show here, with their notes.' }
  if (s.status === 'all') return { title: 'No problems', hint: 'A short, damaged, wrong, late or over-cost delivery shows here once it is reported.' }
  return { title: 'No open problems', hint: 'Every problem is acknowledged, disputed or closed. New ones come from Receive, Quality check and Close short.' }
}

/** The tab's own total (the tabs' counts): "Clear them to see all 6 open problems". */
export function tabTotalOf(s: Pick<ProblemsParams, 'status'>, counts: ProblemsAnswer['tabCounts'] | null | undefined): number | null {
  if (!counts) return null
  switch (s.status) {
    case 'open': return counts.open + counts.ack
    case 'new': return counts.open
    case 'ack': return counts.ack
    case 'disputed': return counts.disputed
    case 'closed': return counts.closed
    default: return counts.all
  }
}

/** I39 "Live · a new problem arrived": the open problems a re-read brought that the page did not have (null = first read). */
export function arrivedProblems(before: ReadonlySet<string> | null, now: readonly ProblemRow[]): ProblemRow[] {
  if (!before) return []
  return now.filter((r) => !before.has(r.id) && r.status === 'REPORTED')
}

export const CSV_COLUMNS = [
  { key: 'reason', header: 'Reason', value: (r: ProblemRow) => r.reason },
  { key: 'happened', header: 'What happened', value: (r: ProblemRow) => r.happened },
  { key: 'change', header: 'Expected → actual', value: (r: ProblemRow) => r.change ?? '' },
  { key: 'sku', header: 'SKU', value: (r: ProblemRow) => r.skus.join(' ') },
  { key: 'shipment', header: 'Shipment', value: (r: ProblemRow) => r.shipmentName },
  { key: 'po', header: 'PO', value: (r: ProblemRow) => r.poNumber ?? '' },
  { key: 'supplier', header: 'Supplier', value: (r: ProblemRow) => r.supplier ?? '' },
  { key: 'eur', header: 'At stake (EUR)', value: (r: ProblemRow) => (r.euroCents == null ? '' : Number.isNaN(r.euroCents) ? HIDDEN_WORD : (r.euroCents / 100).toFixed(2)) },
  { key: 'status', header: 'Status', value: (r: ProblemRow) => r.pill.word },
  { key: 'reported', header: 'Reported', value: (r: ProblemRow) => r.item.reportedAt },
  { key: 'note', header: 'Resolution note', value: (r: ProblemRow) => r.note ?? '' },
] as const
