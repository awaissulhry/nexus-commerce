/**
 * ISR v2 ST-9 — Stock › Lots & recalls (boards S08, S08b, S08P, S08s): the pure part. Node tests import it.
 *
 *   Address   `?view=lots|recalls|serials` (the product window's "Open the recall" sends `view=recalls&recall=<id>`),
 *             lots: `q`, `expires` (30 · 90 · expired · none), `sku` (`product` is the product window's key), `received`
 *             (7 · 30 · 90 days), `all=1` (Active only off); recalls: `status` (open · closed · all), `recall`; serials:
 *             `q`, `state`; the trace: `trace=<lot, supplier lot or SKU>`; `page`, `rows`.
 *   Rows      lotRows(lots, open recalls, now): a lot with an open recall is ALWAYS listed (ST-1 §6.3: recalled lots used
 *             up were hidden by "Active only"), recalled first, then FEFO (soonest expiry, then oldest receipt)
 *   Tiles     lotTiles: within 30 d · within 90 d · recalled · active lots
 *   Trace     traceSplit(lot, forward): where the units of a lot are (with buyers · returned · on our shelf · other)
 */

export type LotsView = 'lots' | 'recalls' | 'serials'
export const LOTS_VIEWS: readonly LotsView[] = ['lots', 'recalls', 'serials']
export const VIEW_WORDS: Record<LotsView, string> = { lots: 'Lots', recalls: 'Recalls', serials: 'Serials' }

export type ExpiresChoice = '30' | '90' | 'expired' | 'none'
export const EXPIRES_CHOICES: readonly ExpiresChoice[] = ['30', '90', 'expired', 'none']
export const EXPIRES_WORDS: Record<ExpiresChoice, string> = { '30': 'Within 30 days', '90': 'Within 90 days', expired: 'Expired', none: 'No expiry' }
export type ReceivedChoice = '7' | '30' | '90'
export const RECEIVED_CHOICES: readonly ReceivedChoice[] = ['7', '30', '90']
export type RecallStatus = 'open' | 'closed' | 'all'
export const RECALL_STATUSES: readonly RecallStatus[] = ['open', 'closed', 'all']
export const SERIAL_STATES = ['AVAILABLE', 'RESERVED', 'SHIPPED', 'RETURNED', 'DISPOSED'] as const
export type SerialState = (typeof SERIAL_STATES)[number]
export const SERIAL_WORDS: Record<SerialState, string> = { AVAILABLE: 'Available', RESERVED: 'Reserved', SHIPPED: 'Shipped', RETURNED: 'Returned', DISPOSED: 'Disposed' }
export const LOTS_PAGE_SIZES = [25, 50, 100, 200] as const

export interface LotsParams {
  view: LotsView
  q: string
  expires: ExpiresChoice | ''
  sku: string[]
  received: ReceivedChoice | ''
  all: boolean
  status: RecallStatus
  recall: string
  state: SerialState[]
  trace: string
  page: number
  pageSize: number
}

export const DEFAULT_LOTS_PARAMS: LotsParams = {
  view: 'lots', q: '', expires: '', sku: [], received: '', all: false, status: 'open', recall: '', state: [], trace: '', page: 1, pageSize: 50,
}

const OWN_KEYS = ['view', 'q', 'expires', 'sku', 'received', 'all', 'status', 'recall', 'state', 'trace', 'page', 'rows']

const list = (v: string | null) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : [])

export function parseLotsParams(search: string | URLSearchParams): LotsParams {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search
  const pick = <T extends string>(v: string | null, from: readonly T[], or: T): T => ((from as readonly string[]).includes(v ?? '') ? (v as T) : or)
  const size = Number(p.get('rows'))
  const page = Math.floor(Number(p.get('page')))
  return {
    view: pick(p.get('view'), LOTS_VIEWS, 'lots'),
    q: (p.get('q') ?? '').trim(),
    expires: pick<ExpiresChoice | ''>(p.get('expires'), EXPIRES_CHOICES, ''),
    sku: list(p.get('sku')),
    received: pick<ReceivedChoice | ''>(p.get('received'), RECEIVED_CHOICES, ''),
    all: p.get('all') === '1',
    status: pick(p.get('status'), RECALL_STATUSES, 'open'),
    recall: (p.get('recall') ?? '').trim(),
    state: list(p.get('state')).filter((s): s is SerialState => (SERIAL_STATES as readonly string[]).includes(s)),
    trace: (p.get('trace') ?? '').trim(),
    page: page >= 1 ? page : 1,
    pageSize: (LOTS_PAGE_SIZES as readonly number[]).includes(size) ? size : 50,
  }
}

/** The address of `state`; every key not ours (the product window's `product`, `tab`) is kept as it was. */
export function serializeLotsParams(state: LotsParams, keep: string = ''): string {
  const p = new URLSearchParams(keep)
  for (const k of OWN_KEYS) p.delete(k)
  const d = DEFAULT_LOTS_PARAMS
  if (state.view !== d.view) p.set('view', state.view)
  if (state.q) p.set('q', state.q)
  if (state.expires) p.set('expires', state.expires)
  if (state.sku.length) p.set('sku', state.sku.join(','))
  if (state.received) p.set('received', state.received)
  if (state.all) p.set('all', '1')
  if (state.status !== d.status) p.set('status', state.status)
  if (state.recall) p.set('recall', state.recall)
  if (state.state.length) p.set('state', state.state.join(','))
  if (state.trace) p.set('trace', state.trace)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== d.pageSize) p.set('rows', String(state.pageSize))
  return p.toString()
}

/** The lot filters on now (the Active only switch is not a filter: it is the list's default). */
export function lotFiltersOn(s: LotsParams): number {
  return (s.q ? 1 : 0) + (s.expires ? 1 : 0) + (s.sku.length ? 1 : 0) + (s.received ? 1 : 0)
}

export function clearedLots(s: LotsParams): LotsParams {
  return { ...s, q: '', expires: '', sku: [], received: '', state: [], page: 1 }
}

// ── API shapes ──

type Photos = { images?: Array<{ url: string }> | null }
export interface ApiProductLite extends Photos { id: string; sku: string; name: string; parent?: Photos | null }
/** The product's first photo, else its family's. */
const photoOf = (p: ApiProductLite | null | undefined): string | null => p?.images?.[0]?.url ?? p?.parent?.images?.[0]?.url ?? null

export interface ApiLot {
  id: string
  lotNumber: string
  receivedAt: string
  expiresAt: string | null
  unitsReceived: number
  unitsRemaining: number
  supplierLotRef: string | null
  originPoId?: string | null
  originInboundShipmentId?: string | null
  product: ApiProductLite
  variation?: { id: string; sku: string } | null
}

export interface ApiRecall {
  id: string
  lotId: string
  reason: string
  status: 'OPEN' | 'CLOSED'
  openedAt: string
  openedBy: string | null
  closedAt: string | null
  closedBy: string | null
  notes: string | null
  lot: ApiLot
}

export interface ApiSerial {
  id: string
  serialNumber: string
  status: string
  receivedAt: string
  shippedAt: string | null
  returnedAt: string | null
  disposedAt: string | null
  currentOrderId: string | null
  lastReturnId: string | null
  product: ApiProductLite
  lot: { id: string; lotNumber: string } | null
  location: { id: string; code: string; name: string } | null
}

export interface TraceMovement {
  id: string
  createdAt: string
  change: number
  reason: string
  orderId: string | null
  shipmentId: string | null
  returnId: string | null
  actor: string | null
}

export interface LotTrace {
  lotId: string
  forward?: { lot: ApiLot; movements: TraceMovement[]; affected: { orderIds: string[]; shipmentIds: string[]; returnIds: string[] } } | null
  backward?: {
    lot: ApiLot
    originReceiveMovement: { id: string; createdAt: string; change: number; reason: string; actor: string | null } | null
    originPoId: string | null
    originInboundShipmentId: string | null
    supplierLotRef: string | null
  } | null
}

// ── Words ──

const DAY = 86_400_000
const n = (v: number) => v.toLocaleString('en-GB')
export const unitsWords = (v: number) => `${n(v)} ${v === 1 ? 'unit' : 'units'}`

/** "26 Dec" this year, "8 Jan 2027" another year. */
export function dayWords(iso: string | null, now: number): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const sameYear = d.getFullYear() === new Date(now).getFullYear()
  return d.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}

/** Whole days from now to `iso` (negative: past). */
export function daysTo(iso: string | null, now: number): number | null {
  if (!iso) return null
  const t = new Date(iso).getTime()
  return Number.isNaN(t) ? null : Math.ceil((t - now) / DAY)
}

/**
 * A recall's short reference. The data keeps no recall number (NEED BE), so the page shows the last four letters of
 * its id, "RC-" first, the same everywhere on the page.
 */
export function recallRef(id: string): string {
  return `RC-${id.replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase()}`
}

// ── Lot rows ──

export type LotStatus = 'recalled' | 'expired' | 'active' | 'used'
export type ExpiryTone = 'danger' | 'warning' | 'neutral'

export interface LotRow {
  id: string
  lotNumber: string
  supplierLot: string | null
  productId: string
  sku: string
  title: string
  image: string | null
  left: number
  of: number
  receivedAt: string
  expiresAt: string | null
  days: number | null
  expiryTone: ExpiryTone
  status: LotStatus
  recallId: string | null
  originPoId: string | null
  originInboundShipmentId: string | null
}

export const STATUS_WORDS: Record<LotStatus, string> = { recalled: 'Recalled', expired: 'Expired', active: 'Active', used: 'Used up' }

export function lotRow(l: ApiLot, recallId: string | null, now: number): LotRow {
  const days = daysTo(l.expiresAt, now)
  const status: LotStatus = recallId ? 'recalled' : days != null && days < 0 ? 'expired' : l.unitsRemaining > 0 ? 'active' : 'used'
  return {
    id: l.id, lotNumber: l.lotNumber, supplierLot: l.supplierLotRef, productId: l.product.id, sku: l.variation?.sku ?? l.product.sku,
    title: l.product.name, image: photoOf(l.product), left: l.unitsRemaining, of: l.unitsReceived, receivedAt: l.receivedAt, expiresAt: l.expiresAt, days,
    expiryTone: days == null ? 'neutral' : days < 0 ? 'danger' : days <= 30 ? 'warning' : 'neutral',
    status, recallId, originPoId: l.originPoId ?? null, originInboundShipmentId: l.originInboundShipmentId ?? null,
  }
}

/** Recalled first, then FEFO: soonest expiry (none last), then the oldest receipt. */
export function compareLots(a: LotRow, b: LotRow): number {
  if ((a.status === 'recalled') !== (b.status === 'recalled')) return a.status === 'recalled' ? -1 : 1
  const ea = a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity
  const eb = b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity
  if (ea !== eb) return ea < eb ? -1 : 1
  return a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : a.lotNumber.localeCompare(b.lotNumber)
}

/** The lots read + every open recall's lot (listed even when used up), one row per lot, in page order. */
export function lotRows(lots: readonly ApiLot[], openRecalls: readonly ApiRecall[], now: number): LotRow[] {
  const recallOf = new Map<string, string>()
  for (const r of openRecalls) if (r.status === 'OPEN' && !recallOf.has(r.lotId)) recallOf.set(r.lotId, r.id)
  const byId = new Map<string, ApiLot>()
  for (const l of lots) byId.set(l.id, l)
  for (const r of openRecalls) if (r.status === 'OPEN' && !byId.has(r.lotId) && r.lot) byId.set(r.lotId, r.lot)
  return [...byId.values()].map((l) => lotRow(l, recallOf.get(l.id) ?? null, now)).sort(compareLots)
}

export function filterLots(rows: readonly LotRow[], s: LotsParams, now: number): LotRow[] {
  const q = s.q.toLowerCase()
  return rows.filter((r) => {
    if (!s.all && r.left <= 0 && r.status !== 'recalled') return false
    if (q && ![r.lotNumber, r.supplierLot ?? '', r.sku, r.title].some((v) => v.toLowerCase().includes(q))) return false
    if (s.sku.length && !s.sku.includes(r.sku)) return false
    if (s.expires === '30' && !(r.days != null && r.days >= 0 && r.days <= 30)) return false
    if (s.expires === '90' && !(r.days != null && r.days >= 0 && r.days <= 90)) return false
    if (s.expires === 'expired' && !(r.days != null && r.days < 0)) return false
    if (s.expires === 'none' && r.expiresAt) return false
    if (s.received && now - new Date(r.receivedAt).getTime() > Number(s.received) * DAY) return false
    return true
  })
}

export interface LotTiles {
  within30: { lots: number; units: number[] }
  within90: { lots: number; units: number }
  recalled: { lots: number; first: LotRow | null }
  active: { lots: number; units: number; noExpiryProducts: number }
}

/** The four tiles over every lot with units (and recalled lots), whatever the filters. */
export function lotTiles(rows: readonly LotRow[]): LotTiles {
  const live = rows.filter((r) => r.left > 0)
  const soon = (max: number) => live.filter((r) => r.status !== 'recalled' && r.days != null && r.days >= 0 && r.days <= max)
  const recalled = rows.filter((r) => r.status === 'recalled')
  return {
    within30: { lots: soon(30).length, units: soon(30).map((r) => r.left) },
    within90: { lots: soon(90).length, units: soon(90).reduce((t, r) => t + r.left, 0) },
    recalled: { lots: recalled.length, first: recalled[0] ?? null },
    active: { lots: live.length, units: live.reduce((t, r) => t + r.left, 0), noExpiryProducts: new Set(live.filter((r) => !r.expiresAt).map((r) => r.productId)).size },
  }
}

/** The lots a trace term names: the lot number, a supplier lot or a SKU (exact, case ignored), FEFO order. */
export function findLots(rows: readonly LotRow[], term: string): LotRow[] {
  const t = term.trim().toLowerCase()
  if (!t) return []
  const lot = rows.filter((r) => r.lotNumber.toLowerCase() === t)
  if (lot.length) return lot
  const sup = rows.filter((r) => (r.supplierLot ?? '').toLowerCase() === t)
  if (sup.length) return sup
  return rows.filter((r) => r.sku.toLowerCase() === t)
}

// ── Trace ──

export interface TraceOrder { orderId: string; units: number; at: string; returned: number }

export interface TraceSplit {
  received: number
  withBuyers: number
  returned: number
  onShelf: number
  other: number
  orders: TraceOrder[]
  returnIds: string[]
}

/** Where the units of a lot went: out to buyers (minus what came back), returned, on our shelf, other (counts, write-offs). */
export function traceSplit(lot: { unitsReceived: number; unitsRemaining: number }, movements: readonly TraceMovement[]): TraceSplit {
  const orders = new Map<string, TraceOrder>()
  let out = 0
  let returned = 0
  const returnIds = new Set<string>()
  for (const m of movements) {
    if (m.change < 0 && (m.orderId || m.shipmentId)) {
      out += -m.change
      if (m.orderId) {
        const o = orders.get(m.orderId) ?? { orderId: m.orderId, units: 0, at: m.createdAt, returned: 0 }
        o.units += -m.change
        if (m.createdAt > o.at) o.at = m.createdAt
        orders.set(m.orderId, o)
      }
    }
    if (m.change > 0 && m.returnId) {
      returned += m.change
      returnIds.add(m.returnId)
      if (m.orderId && orders.has(m.orderId)) orders.get(m.orderId)!.returned += m.change
    }
  }
  const withBuyers = Math.max(0, out - returned)
  const onShelf = Math.max(0, lot.unitsRemaining)
  const other = Math.max(0, lot.unitsReceived - withBuyers - returned - onShelf)
  return { received: lot.unitsReceived, withBuyers, returned, onShelf, other, orders: [...orders.values()].sort((a, b) => (a.at < b.at ? 1 : -1)), returnIds: [...returnIds] }
}

/** "50 %" of the parts' sum (never of a number the parts do not add up to). */
export function shareWords(part: number, split: TraceSplit): string {
  const sum = split.withBuyers + split.returned + split.onShelf + split.other
  return sum > 0 ? `${Math.round((part / sum) * 100)} %` : '—'
}

export const ORDER_LINE_WORDS: Record<string, string> = {
  ORDER_PLACED: 'Taken by the order', RESERVATION_CONSUMED: 'Shipped', FBA_TRANSFER_OUT: 'Sent to Amazon',
}

// ── Recall rows ──

export interface RecallRow {
  id: string
  ref: string
  lotId: string
  lotNumber: string
  productId: string
  sku: string
  title: string
  image: string | null
  reason: string
  open: boolean
  openedAt: string
  openedBy: string | null
  closedAt: string | null
  closedBy: string | null
}

export function recallRow(r: ApiRecall): RecallRow {
  return {
    id: r.id, ref: recallRef(r.id), lotId: r.lotId, lotNumber: r.lot?.lotNumber ?? '—', productId: r.lot?.product.id ?? '',
    sku: r.lot?.product.sku ?? '—', title: r.lot?.product.name ?? 'Unknown product', image: photoOf(r.lot?.product), reason: r.reason, open: r.status === 'OPEN',
    openedAt: r.openedAt, openedBy: r.openedBy, closedAt: r.closedAt, closedBy: r.closedBy,
  }
}

/** "13 Dec · Luca" or "2 Sept · Marco · closed 30 Sept by Luca". */
export function openedWords(r: RecallRow, now: number): string {
  const opened = `${dayWords(r.openedAt, now)}${r.openedBy ? ` · ${r.openedBy}` : ''}`
  return r.open ? opened : `${opened} · closed ${dayWords(r.closedAt, now)}${r.closedBy ? ` by ${r.closedBy}` : ''}`
}

// ── Serial rows ──

export interface SerialRow {
  id: string
  serial: string
  productId: string
  sku: string
  title: string
  image: string | null
  lotNumber: string | null
  state: SerialState | string
  stateWord: string
  where: string
}

export function serialRow(s: ApiSerial, now: number): SerialRow {
  const state = s.status as SerialState
  const word = SERIAL_WORDS[state] ?? s.status
  const where = state === 'SHIPPED' ? `${s.currentOrderId ? `#${s.currentOrderId}` : 'Shipped'}${s.shippedAt ? ` · ${dayWords(s.shippedAt, now)}` : ''}`
    : state === 'RESERVED' ? (s.currentOrderId ? `#${s.currentOrderId}` : s.location?.code ?? '—')
      : state === 'RETURNED' ? (s.lastReturnId ?? 'Returned')
        : state === 'DISPOSED' ? `Scrap${s.disposedAt ? ` · ${dayWords(s.disposedAt, now)}` : ''}`
          : s.location?.code ?? '—'
  return { id: s.id, serial: s.serialNumber, productId: s.product.id, sku: s.product.sku, title: s.product.name, image: photoOf(s.product), lotNumber: s.lot?.lotNumber ?? null, state, stateWord: word, where }
}

// ── New lot ──

export interface NewLotForm { productId: string; lotNumber: string; supplierLot: string; units: string; expires: string }

/** Why Save lot cannot run yet (null: it can). */
export function newLotHeld(f: NewLotForm): string | null {
  if (!f.productId) return 'Pick the product first.'
  if (!f.lotNumber.trim()) return 'Type the lot number.'
  const u = Number(f.units)
  if (!Number.isInteger(u) || u < 1) return 'Units must be a whole number above 0.'
  if (f.expires && Number.isNaN(new Date(f.expires).getTime())) return 'The expiry is not a date.'
  return null
}

export function newLotBody(f: NewLotForm): Record<string, unknown> {
  return {
    productId: f.productId, lotNumber: f.lotNumber.trim(), unitsReceived: Number(f.units),
    expiresAt: f.expires ? new Date(`${f.expires}T12:00:00Z`).toISOString() : null, supplierLotRef: f.supplierLot.trim() || null,
  }
}
