/**
 * ISR v2 IN-2 — Inbound › Arrivals, the words and numbers of the sheet (boards I01 Expected, I02 Receiving, I03 In transit,
 * I04 Done, I05 All, I07 Late). Pure: no React, no fetch; the Node tests read it.
 *
 *   ArrivalRow / ArrivalsAnswer   GET /api/fulfillment/inbound (apps/api services/supply/inbound-shipment.service.ts)
 *   kpisFrom(body)                GET /api/fulfillment/inbound/kpis → the Arriving and Today bars + type / status counts
 *   shipmentTitle / shipmentSub   the Shipment cell: reference (or PO / FBA id / work order) over supplier · warehouse
 *   typeTag / statusWords         the type tag and the status Pill (board tones)
 *   itemsView                     first product, "+n more", SKU, "3 lines · 60 units"
 *   lineRows / lineView           a shipment's product lines as child rows of the sheet (look/TABLE-RULES.md, rule 4)
 *   receivedView                  the Received meter: passed / held / failed / scrapped of expected, its words
 *   etaView                       the ETA (When) cell: late / today / in n d, arrived, done; the Rome day
 *   trackingView                  carrier name, tracking number, link (the shipment's own link wins, tagged "Own link")
 *   flagsView                     open problems, units in QC, files; "No flags"
 *   rowAction                     Receive / Open / Decide QC
 *   arrivingSegments / todayView  the two bars under the strip (IB-3, N11)
 *   trashSplit                    Move to trash: a shipment that received stock cannot go (fix of B9)
 *   ARRIVALS_CSV_COLUMNS, liveNoteWords, countWords, emptyWords, ARRIVALS_SORT_OPTIONS
 */
import type { StageSegment } from '@/design-system/charts/stage-bar'
import { dayWords, clockWords, whenWords } from '../../_lib/whenWords'
import type { ArrivalsParams, ArrivalsSort, ArrivalsStage, EtaPart, InboundTypeFilter } from '../_lib/inboundParams'
import type { UrgentReadNote, UrgentSkus } from '../_lib/urgentModel'

// ── The API rows ──

export interface ArrivalLine {
  id: string
  sku: string
  quantityExpected: number
  quantityReceived: number
  quantityPassed?: number
  quantityHeld?: number
  quantityFailed?: number
  quantityScrapped?: number
  product?: { title: string | null; variant: string | null; thumbnailUrl: string | null } | null
}

export interface ArrivalRow {
  id: string
  type: InboundTypeFilter | string
  status: string
  /** The state of this row when it was read: a change says it, and is refused when somebody changed the shipment meanwhile. */
  version?: number
  reference: string | null
  fbaShipmentId?: string | null
  asnNumber?: string | null
  expectedAt: string | null
  arrivedAt?: string | null
  closedAt?: string | null
  carrierCode?: string | null
  trackingNumber?: string | null
  trackingUrl?: string | null
  createdAt?: string
  updatedAt: string
  deletedAt?: string | null
  warehouse?: { code: string; name: string } | null
  purchaseOrder?: { poNumber: string; supplierId?: string | null; supplier?: { id: string; name: string } | null } | null
  /** The PO's supplier, or the one a shipment without a PO names itself. */
  supplier?: { id: string; name: string } | null
  workOrder?: { id: string; productId?: string | null; quantity: number } | null
  _count?: { attachments: number; discrepancies: number }
  flags?: { openProblems: number; qcUnits: number }
  /** X07 (lane F FB-3c): the line SKUs that are Out / Critical; null when the supply status is off or failed. */
  urgentSkus?: UrgentSkus | null
  items: ArrivalLine[]
}

export interface ArrivalsAnswer {
  items: ArrivalRow[]
  /** X07: why urgentSkus is null and ?urgent=1 / sortBy=urgent were ignored; null when the supply status was read. */
  urgentRead?: UrgentReadNote | null
  total: number
  page: number
  pageSize: number
  totalPages: number
}

// ── The kpis read (the bars) ──

export interface ArrivalsKpis {
  arriving: { shipments: number; units: number; parts: Record<EtaPart, number> } | null
  today: { due: number; arrived: number; notHere: number; unitsIn: number } | null
  typeCounts: Record<string, number>
  statusCounts: Record<string, number>
}

const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0
const ETA_KEYS: readonly EtaPart[] = ['late', 'today', 'week', 'later', 'none']

function countsOf(v: unknown): Record<string, number> {
  if (!v || typeof v !== 'object') return {}
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, n]) => whole(n))) as Record<string, number>
}

/** The bars' block of GET /fulfillment/inbound/kpis; a part that is missing or broken is null (drawn "—", never 0). */
export function kpisFrom(body: unknown): ArrivalsKpis {
  const b = (body ?? {}) as Record<string, any>
  const a = b.arriving
  const arriving = a && whole(a.shipments) && whole(a.units) && a.parts && ETA_KEYS.every((k) => whole(a.parts[k]))
    ? { shipments: a.shipments, units: a.units, parts: Object.fromEntries(ETA_KEYS.map((k) => [k, a.parts[k]])) as Record<EtaPart, number> }
    : null
  const t = b.today
  const today = t && ['due', 'arrived', 'notHere', 'unitsIn'].every((k) => whole(t[k]))
    ? { due: t.due, arrived: t.arrived, notHere: t.notHere, unitsIn: t.unitsIn }
    : null
  return { arriving, today, typeCounts: countsOf(b.typeCounts), statusCounts: countsOf(b.statusCounts) }
}

// ── Small words ──

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const sum = (lines: readonly ArrivalLine[], pick: (l: ArrivalLine) => number | undefined) =>
  lines.reduce((n, l) => n + Math.max(0, pick(l) ?? 0), 0)

/** The Rome day of an instant as days since 1970 (the API's `dayStart` is the Rome day too). */
const ROME = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit' })
export function romeDay(at: string | number | Date): number | null {
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at)
  if (!Number.isFinite(ms)) return null
  const [y, m, d] = ROME.format(ms).split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}

/** Whole Rome days from `from` to `to` (a later `to` → positive). */
export function romeDaysBetween(from: string | number | Date, to: string | number | Date): number | null {
  const a = romeDay(from)
  const b = romeDay(to)
  return a === null || b === null ? null : b - a
}

const WHEN = { timeZone: 'Europe/Rome' } as const
/** "Wed 9 Dec" in the Rome day. */
export const romeDayWords = (at: string | null | undefined, now?: number) => dayWords(at, { ...WHEN, now })

/** "9 Dec" / "Today" (the short form after a verb: "Arrived 9 Dec", "Arrived today"). */
export function shortDay(at: string, now: number): string {
  const gap = romeDaysBetween(at, now)
  if (gap === 0) return 'today'
  if (gap === 1) return 'yesterday'
  return romeDayWords(at, now).replace(/^\w{3} /, '')
}

// ── Type and status ──

export const TYPE_WORDS: Record<string, string> = {
  SUPPLIER: 'Supplier', MANUFACTURING: 'Manufacturing', FBA: 'Old FBA', TRANSFER: 'Old transfer',
}
export type TagToneName = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** The type tag beside the shipment (I01, I05): old FBA and transfer rows say so (read only, they live elsewhere now). */
export function typeTag(type: string): { label: string; tone: TagToneName } {
  if (type === 'MANUFACTURING') return { label: TYPE_WORDS.MANUFACTURING, tone: 'info' }
  if (type === 'FBA' || type === 'TRANSFER') return { label: TYPE_WORDS[type], tone: 'warning' }
  return { label: TYPE_WORDS[type] ?? type, tone: 'neutral' }
}

/** The 10 statuses as the boards say them, with the board's Pill tone. */
export const STATUS_WORDS: Record<string, { label: string; tone: TagToneName }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  SUBMITTED: { label: 'Expected', tone: 'info' },
  IN_TRANSIT: { label: 'In transit', tone: 'info' },
  ARRIVED: { label: 'Arrived', tone: 'warning' },
  RECEIVING: { label: 'Receiving', tone: 'warning' },
  PARTIALLY_RECEIVED: { label: 'Part received', tone: 'warning' },
  RECEIVED: { label: 'Received', tone: 'info' },
  RECONCILED: { label: 'Reconciled', tone: 'info' },
  CLOSED: { label: 'Closed', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
}

export function statusWords(status: string): { label: string; tone: TagToneName } {
  return STATUS_WORDS[status] ?? { label: status, tone: 'neutral' }
}

const ON_THE_WAY = new Set(['DRAFT', 'SUBMITTED', 'IN_TRANSIT'])
const RECEIVING = new Set(['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'])
const DONE = new Set(['RECEIVED', 'RECONCILED', 'CLOSED', 'CANCELLED'])
const isOld = (row: Pick<ArrivalRow, 'type'>) => row.type === 'FBA' || row.type === 'TRANSFER'

/** Under the status: "not started" on an arrived shipment nothing was received from yet (I02). */
export function statusSub(row: ArrivalRow): string | null {
  return row.status === 'ARRIVED' && sum(row.items, (l) => l.quantityReceived) === 0 ? 'not started' : null
}

/** "Closed short −2" (I04): closed with fewer units than expected. */
export function closedShort(row: ArrivalRow): number {
  if (row.status !== 'CLOSED') return 0
  return Math.max(0, sum(row.items, (l) => l.quantityExpected) - sum(row.items, (l) => l.quantityReceived))
}

// ── Shipment cell ──

/** The shipment's name (board I01): its PO number when it has one; else its reference, FBA id or work order; never empty. */
export function shipmentTitle(row: ArrivalRow): string {
  if (row.purchaseOrder?.poNumber) return row.purchaseOrder.poNumber
  if (row.reference?.trim()) return row.reference.trim()
  if (row.fbaShipmentId) return row.fbaShipmentId
  if (row.workOrder) return `Work order × ${row.workOrder.quantity}`
  return `Shipment ${row.id.slice(-6)}`
}

/** Who sends it: the supplier, "Own manufacturing", or nothing known. */
export function senderWords(row: ArrivalRow): string | null {
  const supplier = row.purchaseOrder?.supplier?.name ?? row.supplier?.name
  if (supplier) return supplier
  if (row.type === 'MANUFACTURING') return 'Own manufacturing'
  return null
}

/**
 * The line under the name: the supplier's own reference (an invoice or transport number; not when it only repeats the
 * PO, as "Expected from PO-…" does) · sender · warehouse; old rows say they are read only.
 */
export function shipmentSub(row: ArrivalRow): string {
  const parts: string[] = []
  const title = shipmentTitle(row)
  const ref = row.reference?.trim()
  const po = row.purchaseOrder?.poNumber
  if (ref && ref !== title && !(po && ref.includes(po))) parts.push(ref)
  if (row.type === 'FBA') parts.push('To Amazon, read only')
  else if (row.type === 'TRANSFER') parts.push('Now a Stock transfer')
  else {
    const sender = senderWords(row)
    if (sender) parts.push(sender)
  }
  if (row.warehouse?.code) parts.push(row.warehouse.code)
  return parts.join(' · ') || 'No supplier or warehouse yet'
}

// ── Items ──

export interface ItemsView {
  title: string
  more: number
  sku: string
  photo: string | null
  /** "3 lines · 60 units" */
  words: string
  /** Every line, for the cell's title. */
  all: string
}

export function itemsView(row: ArrivalRow): ItemsView {
  const first = row.items[0]
  const units = sum(row.items, (l) => l.quantityExpected)
  const words = `${plural(row.items.length, 'line')} · ${plural(units, 'unit')}`
  if (!first) return { title: 'No lines yet', more: 0, sku: '', photo: null, words, all: 'No lines yet' }
  const title = first.product?.title?.trim() || first.sku
  return {
    title,
    more: Math.max(0, row.items.length - 1),
    sku: first.sku,
    photo: first.product?.thumbnailUrl ?? null,
    words,
    all: row.items.map((l) => `${l.sku} × ${l.quantityExpected}${l.product?.title ? ` · ${l.product.title}` : ''}`).join('\n'),
  }
}

// ── Lines: the child rows under an open shipment ──

/** One product line of a shipment, a row of its own right under it. */
export interface ArrivalLineRow {
  id: string
  line: ArrivalLine
  shipment: ArrivalRow
}
export type ArrivalSheetRow = ArrivalRow | ArrivalLineRow

export const isLineRow = (row: ArrivalSheetRow): row is ArrivalLineRow => 'line' in row
/** The shipment a row belongs to: itself, or its line's. */
export const shipmentOf = (row: ArrivalSheetRow): ArrivalRow => (isLineRow(row) ? row.shipment : row)
export const hasLines = (row: ArrivalSheetRow): boolean => !isLineRow(row) && row.items.length > 0

const LINES = new WeakMap<ArrivalRow, ArrivalLineRow[]>()
/** The lines of a shipment, in its own order. The same objects for the same read, so the grid redraws only what changed. */
export function lineRows(row: ArrivalSheetRow): readonly ArrivalLineRow[] {
  if (isLineRow(row)) return []
  let lines = LINES.get(row)
  if (!lines) LINES.set(row, (lines = row.items.map((line) => ({ id: `${row.id}~${line.id}`, line, shipment: row }))))
  return lines
}

/** "3 lines" */
export const linesWords = (row: ArrivalSheetRow): string => plural(shipmentOf(row).items.length, 'line')

export interface LineView {
  title: string
  sku: string
  variant: string | null
  photo: string | null
  /** "12 expected" */
  expected: string
  held: number
  failed: number
  received: ReceivedView
}

export function lineView({ line, shipment }: ArrivalLineRow): LineView {
  return {
    title: line.product?.title?.trim() || line.sku,
    sku: line.sku,
    variant: line.product?.variant ?? null,
    photo: line.product?.thumbnailUrl ?? null,
    expected: `${line.quantityExpected} expected`,
    held: line.quantityHeld ?? 0,
    failed: line.quantityFailed ?? 0,
    received: receivedView({ ...shipment, items: [line] }),
  }
}

// ── Received ──

export interface ReceivedView {
  expected: number
  received: number
  passed: number
  held: number
  failed: number
  scrapped: number
  /** "56 of 60 · 6 in QC", "42 of 40 · +2 over", "58 of 60 · 2 short", "Cancelled · 0 of 80" */
  words: string
  /** The bold part of the words ("56"), the rest after it. */
  lead: string
  rest: string
}

export function receivedView(row: ArrivalRow): ReceivedView {
  const expected = sum(row.items, (l) => l.quantityExpected)
  const received = sum(row.items, (l) => l.quantityReceived)
  const held = sum(row.items, (l) => l.quantityHeld)
  const failed = sum(row.items, (l) => l.quantityFailed)
  const scrapped = sum(row.items, (l) => l.quantityScrapped)
  const passed = Math.max(0, received - held - failed - scrapped)
  const inQc = held + failed
  const extra: string[] = []
  if (received > expected) extra.push(`+${received - expected} over`)
  else if (row.status === 'CLOSED' && received < expected) extra.push(`${expected - received} short`)
  if (inQc > 0) extra.push(`${inQc} in QC`)
  const cancelled = row.status === 'CANCELLED'
  const lead = String(received)
  const rest = `of ${expected}${extra.length ? ` · ${extra.join(' · ')}` : ''}`
  return {
    expected, received, passed, held, failed, scrapped, lead, rest,
    words: `${cancelled ? 'Cancelled · ' : ''}${lead} ${rest}`,
  }
}

/** The meter's parts (StageBar meter): passed good, held warn, failed bad, scrapped neutral. */
export function receivedSegments(v: ReceivedView): StageSegment[] {
  return [
    { id: 'passed', label: 'passed', value: v.passed, tone: 'good' },
    { id: 'held', label: 'on hold', value: v.held, tone: 'warn' },
    { id: 'failed', label: 'failed', value: v.failed, tone: 'bad' },
    { id: 'scrapped', label: 'scrapped', value: v.scrapped, tone: 'neutral' },
  ]
}

// ── ETA / When ──

export type EtaView =
  | { kind: 'late'; days: number; words: string; sub: string; fill: number }
  | { kind: 'today'; words: string; sub: string }
  | { kind: 'plain'; words: string; sub: string | null; muted?: boolean }

/** The late bar fills over 7 days, then stays full (I07). */
export const LATE_CAP_DAYS = 7

/** "5 d late" (I07: days, not hours). */
export const daysLateWords = (days: number) => `${days} d late`

export function etaView(row: ArrivalRow, now: number = Date.now()): EtaView {
  if (row.type === 'FBA') return { kind: 'plain', words: `${DONE.has(row.status) ? `${statusWords(row.status).label} ` : ''}${row.closedAt ? shortDay(row.closedAt, now) : ''}`.trim() || 'Old FBA', sub: 'Read only · Outbound owns FBA' }
  if (row.type === 'TRANSFER') return { kind: 'plain', words: 'Moved to Stock', sub: 'Now a Stock transfer order' }
  const eta = row.expectedAt
  if (ON_THE_WAY.has(row.status)) {
    if (!eta) return { kind: 'plain', words: 'No ETA', sub: null, muted: true }
    const gap = romeDaysBetween(now, eta) ?? 0
    const day = romeDayWords(eta, now)
    if (gap < 0) return { kind: 'late', days: -gap, words: daysLateWords(-gap), sub: day, fill: Math.min(1, -gap / LATE_CAP_DAYS) }
    if (gap === 0) return { kind: 'today', words: 'Today', sub: day }
    return { kind: 'plain', words: gap === 1 ? 'Tomorrow' : `In ${gap} d`, sub: day }
  }
  if (RECEIVING.has(row.status)) {
    const arrived = row.arrivedAt ?? null
    const words = arrived ? `Arrived ${shortDay(arrived, now)}` : 'Arrived'
    const notStarted = statusSub(row) !== null
    if (arrived && romeDaysBetween(arrived, now) === 0 && notStarted) {
      return { kind: 'plain', words, sub: `Arrived ${clockWords(arrived, WHEN)} · not started` }
    }
    if (!eta) return { kind: 'plain', words, sub: notStarted ? 'not started' : null }
    const late = arrived ? romeDaysBetween(eta, arrived) ?? 0 : 0
    return { kind: 'plain', words, sub: `ETA was ${shortDay(eta, now)} · ${late > 0 ? daysLateWords(late) : 'on time'}` }
  }
  if (DONE.has(row.status)) {
    const at = row.closedAt ?? row.updatedAt
    const words = `${statusWords(row.status).label} ${shortDay(at, now)}`
    const v = receivedView(row)
    const sub = v.received > v.expected ? `${v.received - v.expected} more than ordered` : null
    return { kind: 'plain', words, sub }
  }
  return { kind: 'plain', words: eta ? romeDayWords(eta, now) : 'No ETA', sub: null, muted: !eta }
}

// ── Carrier · tracking ──

/** The 9 carrier tracking pages the old page knew (IW:128-138); the number is URL-encoded. */
export const CARRIER_TRACKING: Record<string, { name: string; url: (n: string) => string }> = {
  BRT: { name: 'BRT', url: (n) => `https://www.brt.it/it/myBRT/Home/SpedizioniInArrivo?numericSearch=${encodeURIComponent(n)}` },
  POSTE: { name: 'Poste', url: (n) => `https://www.poste.it/cerca/index.html#/risultati-spedizioni/${encodeURIComponent(n)}` },
  GLS: { name: 'GLS', url: (n) => `https://www.gls-italy.com/it/per-il-destinatario/segui-la-tua-spedizione?match=${encodeURIComponent(n)}` },
  SDA: { name: 'SDA', url: (n) => `https://www.sda.it/wps/portal/Servizi_online/RicercaSpedizioni?locale=it&tracing.letteraVettura=${encodeURIComponent(n)}` },
  TNT: { name: 'TNT', url: (n) => `https://www.tnt.com/express/it_it/site/shipping-tools/tracking.html?searchType=con&cons=${encodeURIComponent(n)}` },
  DHL: { name: 'DHL Express', url: (n) => `https://www.dhl.com/it-it/home/tracking/tracking-express.html?submit=1&tracking-id=${encodeURIComponent(n)}` },
  UPS: { name: 'UPS', url: (n) => `https://www.ups.com/track?tracknum=${encodeURIComponent(n)}` },
  FEDEX: { name: 'FedEx', url: (n) => `https://www.fedex.com/fedextrack/?trknbr=${encodeURIComponent(n)}` },
  DSV: { name: 'DSV', url: (n) => `https://www.dsv.com/en/tracking?ref=${encodeURIComponent(n)}` },
}

export interface TrackingView {
  carrier: string | null
  number: string | null
  href: string | null
  /** The shipment's own tracking link is used (it wins over the template). */
  ownLink: boolean
}

const safeLink = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null)

export function trackingView(row: Pick<ArrivalRow, 'carrierCode' | 'trackingNumber' | 'trackingUrl'>): TrackingView {
  const code = row.carrierCode?.trim().toUpperCase() || null
  const known = code ? CARRIER_TRACKING[code] : undefined
  const carrier = known?.name ?? row.carrierCode?.trim() ?? null
  const number = row.trackingNumber?.trim() || null
  const own = safeLink(row.trackingUrl)
  if (!number) return { carrier, number: null, href: own, ownLink: !!own }
  if (own) return { carrier, number, href: own, ownLink: true }
  return { carrier, number, href: known ? known.url(number) : null, ownLink: false }
}

// ── Flags · updated ──

export interface FlagsView {
  problems: number
  qcUnits: number
  files: number
  none: boolean
  updated: string
}

export function flagsView(row: ArrivalRow, now: number = Date.now()): FlagsView {
  const problems = row.flags?.openProblems ?? 0
  const qcUnits = row.flags?.qcUnits ?? 0
  const files = row._count?.attachments ?? 0
  // "9 Dec 18:02", "Today 08:12" (board I01: no weekday in this narrow column).
  const updated = whenWords(row.updatedAt, { ...WHEN, now }).replace(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) /, '')
  return { problems, qcUnits, files, none: problems + qcUnits + files === 0, updated }
}

// ── Action ──

export type RowAction = { kind: 'receive' | 'open' | 'decide-qc'; label: string } | null

/** The row's one button (I01–I05): Receive while goods can still come in, Open on a draft, Decide QC on a done row with units in QC. Without the right to receive
 *  the button says what it does for that person: Open. */
export function rowAction(row: ArrivalRow, trash = false, mayReceive = true): RowAction {
  if (trash || isOld(row)) return null
  if (row.status === 'DRAFT') return { kind: 'open', label: 'Open' }
  if (ON_THE_WAY.has(row.status) || RECEIVING.has(row.status)) return mayReceive ? { kind: 'receive', label: 'Receive' } : { kind: 'open', label: 'Open' }
  if ((row.flags?.qcUnits ?? 0) > 0) return { kind: 'decide-qc', label: 'Decide QC' }
  return null
}

// ── The bars (IB-3, N11) ──

export const ETA_PART_WORDS: Record<EtaPart, { label: string; tone: StageSegment['tone']; none: string }> = {
  late: { label: 'Late', tone: 'bad', none: 'No shipment is late' },
  today: { label: 'Today', tone: 'warn', none: 'Nothing is due today' },
  week: { label: 'This week', tone: 'cat-1', none: 'Nothing is due this week' },
  later: { label: 'Later', tone: 'seq-2', none: 'Nothing is due later' },
  none: { label: 'No ETA', tone: 'neutral', none: 'Every shipment has an ETA' },
}

export function arrivingSegments(k: ArrivalsKpis['arriving']): StageSegment[] {
  return ETA_KEYS.map((id) => ({ id, label: ETA_PART_WORDS[id].label, tone: ETA_PART_WORDS[id].tone, value: k ? k.parts[id] : 0, heldReason: ETA_PART_WORDS[id].none }))
}

/** The Arriving bar's pressed chips: Late (the strip's Late filter) and the ETA parts. */
export function arrivingSelected(state: Pick<ArrivalsParams, 'late' | 'eta'>): string[] {
  return [...(state.late ? ['late'] : []), ...state.eta.filter((e) => e !== 'late')]
}

/** A press on an Arriving chip: Late toggles the Late filter (I07); another part toggles that ETA part; null clears both. */
export function pressArriving(state: ArrivalsParams, id: string | null): ArrivalsParams {
  if (id === null) return { ...state, late: false, eta: [], page: 1 }
  if (id === 'late') return { ...state, late: !state.late, eta: state.eta.filter((e) => e !== 'late'), page: 1 }
  const part = id as EtaPart
  const eta = state.eta.includes(part) ? state.eta.filter((e) => e !== part) : ETA_KEYS.filter((e) => e === part || state.eta.includes(e))
  return { ...state, eta, page: 1 }
}

export function todaySegments(t: NonNullable<ArrivalsKpis['today']>): StageSegment[] {
  return [
    { id: 'arrived', label: 'Arrived', value: t.arrived, tone: 'good', heldReason: 'Nothing due today has arrived yet' },
    { id: 'notHere', label: 'Not here yet', value: t.notHere, tone: 'neutral', heldReason: 'Everything due today is here' },
  ]
}

// ── The page's words ──

export const ARRIVALS_SORT_OPTIONS: { value: ArrivalsSort; label: string; short: string }[] = [
  { value: 'eta', label: 'ETA, soonest', short: 'ETA, soonest' },
  { value: 'urgent', label: 'Urgent first, then ETA', short: 'Urgent first' },
  { value: 'newest', label: 'Newest first', short: 'Newest' },
  { value: 'updated', label: 'Last updated', short: 'Last updated' },
]

/** "Updated 10:42 · live"; "Updated 10:42" when the server stream is not connected (the page lives on the poll). */
export function liveNoteWords(updatedAt: number | null, live: boolean): string {
  if (updatedAt == null) return 'Reading…'
  return `Updated ${clockWords(updatedAt)}${live ? ' · live' : ''}`
}

export function countWords(total: number, trash: boolean): string {
  return trash ? `${plural(total, 'shipment')} in trash` : plural(total, 'shipment')
}

const STAGE_EMPTY: Record<ArrivalsStage, { title: string; hint: string }> = {
  expected: { title: 'Nothing expected right now', hint: 'A purchase order shows here as soon as it is sent. Shipments without a PO: New inbound.' },
  'in-transit': { title: 'Nothing in transit', hint: 'Shipments marked in transit show here until they arrive.' },
  receiving: { title: 'Nothing is being counted', hint: 'Arrived shipments wait here until every unit is counted.' },
  done: { title: 'Nothing done yet', hint: 'Received and closed shipments show here.' },
  all: { title: 'No shipments yet', hint: 'Use New inbound, or send a purchase order, to expect goods.' },
}

/** The empty grid: the stage's own words; with a search or filter on, "No shipments match"; trash its own. */
export function emptyWords(state: Pick<ArrivalsParams, 'stage' | 'trash' | 'late'>, filtered: boolean): { title: string; hint: string } {
  if (filtered) return { title: 'No shipments match', hint: 'Clear a filter or the search to see more.' }
  if (state.trash) return { title: 'Trash is empty', hint: 'Shipments moved to trash stay here until you delete them for good.' }
  if (state.late) return { title: 'Nothing is late', hint: 'Every shipment on the way is on time.' }
  return STAGE_EMPTY[state.stage]
}

/** Something filters the list beyond the stage (search, chips, the Arriving parts). */
export function hasArrivalsFilters(s: ArrivalsParams): boolean {
  return !!s.q || s.urgent || s.warehouse.length > 0 || s.supplier.length > 0 || s.eta.length > 0 || s.type.length > 0 || s.statuses.length > 0
}

export function clearArrivalsFilters(s: ArrivalsParams): ArrivalsParams {
  return { ...s, q: '', urgent: false, warehouse: [], supplier: [], eta: [], type: [], statuses: [], page: 1 }
}

// ── Move to trash (I02) ──

/** A shipment that received stock cannot go to trash (fix of B9): close it short instead. */
export function trashSplit(rows: readonly ArrivalRow[]): { movable: ArrivalRow[]; kept: ArrivalRow[] } {
  const movable: ArrivalRow[] = []
  const kept: ArrivalRow[] = []
  for (const r of rows) (sum(r.items, (l) => l.quantityReceived) > 0 ? kept : movable).push(r)
  return { movable, kept }
}

export function trashKeptWords(row: ArrivalRow): string {
  const received = sum(row.items, (l) => l.quantityReceived)
  return `${shipmentTitle(row)} received ${plural(received, 'unit')}. Close it short instead.`
}

// ── Keys and CSV ──

export const ARRIVALS_CSV_COLUMNS: ReadonlyArray<{ header: string; value: (r: ArrivalRow) => unknown }> = [
  { header: 'Shipment id', value: (r) => r.id },
  { header: 'Shipment', value: (r) => shipmentTitle(r) },
  { header: 'Type', value: (r) => TYPE_WORDS[r.type] ?? r.type },
  { header: 'Status', value: (r) => statusWords(r.status).label },
  { header: 'PO', value: (r) => r.purchaseOrder?.poNumber ?? '' },
  { header: 'Supplier', value: (r) => senderWords(r) ?? '' },
  { header: 'Warehouse', value: (r) => r.warehouse?.code ?? '' },
  { header: 'Lines', value: (r) => r.items.length },
  { header: 'Units expected', value: (r) => receivedView(r).expected },
  { header: 'Units received', value: (r) => receivedView(r).received },
  { header: 'Units in QC', value: (r) => r.flags?.qcUnits ?? 0 },
  { header: 'ETA', value: (r) => r.expectedAt ?? '' },
  { header: 'Arrived', value: (r) => r.arrivedAt ?? '' },
  { header: 'Carrier', value: (r) => trackingView(r).carrier ?? '' },
  { header: 'Tracking', value: (r) => r.trackingNumber ?? '' },
  { header: 'Open problems', value: (r) => r.flags?.openProblems ?? 0 },
  { header: 'Updated', value: (r) => r.updatedAt },
]

/** The keys the "?" lists (R-7: letters lower case). */
export function arrivalsKeyHints(hints: ReadonlyArray<{ keyLabel: string; label: string; disabled?: boolean | string }>): Array<{ keyLabel: string; label: string }> {
  return hints.filter((h) => !h.disabled).map((h) => ({ keyLabel: /^[A-Za-z]$/.test(h.keyLabel) ? h.keyLabel.toLowerCase() : h.keyLabel, label: h.label }))
}
