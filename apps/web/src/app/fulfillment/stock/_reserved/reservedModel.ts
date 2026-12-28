/**
 * ISR v2 ST-5 — Stock › Reserved as pure functions (boards S05Holds, S05HoldsPhone, S14States). No React: the tests
 * import it in Node. Words: "Reserved" here; "On hold" stays Inbound's QC hold (RULING L2).
 *
 *   parseReservedParams / serializeReservedParams   ?kind=active|expired|consumed|released|all (the tabs), ?q= ?type=
 *                                  ?location= ?source= ?page= ?pageSize= (defaults left out; the window's keys kept)
 *   reservedRow(api, now)          one reservation in words: kind, source, for (order + link / transfer / FBA plan),
 *                                  product, where, units, ends (ticks: amber under 1 h, red when past), state, and what
 *                                  may be done here (Release a person's hold, Write off damaged or quarantined units)
 *   reservedTiles(rows)            the five tiles over the open reservations (active + expired, read whole)
 *   refusalWords(code, error)      a refused release / write-off in the server's words (pool_hold 409, ALREADY_SETTLED …)
 *
 * The open reservations (Active, Expired) are read whole (every page of the API, cursor paging past 200 — ST-1 §6.3), so
 * their filters, tiles and tab counts are exact. Consumed / Released / All are paged by the server, and filtered there by the
 * same four: kind, location, source and search.
 */
import { toParams, type SearchInput } from '../../_area/window/windowParam'
import { variantTitle } from '../../_lib/variantTitle'
import { actorWords } from '../_window/productWindowModel'

export const RESERVED_TABS = ['active', 'expired', 'consumed', 'released', 'all'] as const
export type ReservedTab = (typeof RESERVED_TABS)[number]
export const OPEN_TABS: readonly ReservedTab[] = ['active', 'expired']

export const TAB_WORDS: Record<ReservedTab, string> = { active: 'Active', expired: 'Expired', consumed: 'Consumed', released: 'Released', all: 'All' }

// ── Kinds ──

export type KindId = 'order' | 'manual' | 'promotion' | 'damaged' | 'quarantine' | 'fbaSend' | 'transfer' | 'cart' | 'qc' | 'other'

const KIND_OF_REASON: Record<string, KindId> = {
  PENDING_ORDER: 'order', OPEN_ORDER: 'order', MANUAL_HOLD: 'manual', PROMOTION: 'promotion', DAMAGED: 'damaged',
  QUARANTINE: 'quarantine', FBA_SEND: 'fbaSend', TRANSFER: 'transfer', CART_HOLD: 'cart', QC_HOLD: 'qc',
}

export const KIND_WORDS: Record<KindId, string> = {
  order: 'Order', manual: 'Manual', promotion: 'Promotion', damaged: 'Damaged', quarantine: 'Quarantine', fbaSend: 'FBA send',
  transfer: 'Transfer', cart: 'Cart', qc: 'Inbound QC', other: 'Other',
}

/** The Kind chip, in the board's order. */
export const KIND_IDS: readonly KindId[] = ['order', 'manual', 'promotion', 'damaged', 'quarantine', 'fbaSend', 'transfer', 'cart', 'qc', 'other']

export function kindOf(reason: string, orderId: string | null): KindId {
  if (orderId) return 'order'
  return KIND_OF_REASON[reason] ?? 'other'
}

/** A person's own hold (the API's PERSON_HOLD_REASONS, minus Inbound's QC hold, released on Inbound). */
const RELEASABLE: readonly KindId[] = ['manual', 'promotion', 'damaged', 'quarantine']
/** The hold a person made for an order (New reservation › For an order). An order's own hold is OPEN_ORDER: the order settles it. */
export const HAND_MADE_ORDER_HOLD = 'PENDING_ORDER'
/** Units kept off sale on the shelf: they may leave stock as a write-off (POST /stock/holds/:id/write-off). */
const WRITE_OFF: readonly KindId[] = ['damaged', 'quarantine']

// ── Sources ──

/** Where a reservation comes from: the channel of its order, a person, or the flow that made it. */
export type SourceId = 'AMAZON' | 'EBAY' | 'SHOPIFY' | 'ETSY' | 'HAND' | 'TRANSFER' | 'OUTBOUND' | 'INBOUND'
export const SOURCE_WORDS: Record<SourceId, string> = {
  AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', HAND: 'By hand', TRANSFER: 'Transfer', OUTBOUND: 'Outbound (to Amazon FBA)', INBOUND: 'Inbound',
}
export const SOURCE_IDS = Object.keys(SOURCE_WORDS) as readonly SourceId[]
const SOURCE_OF_KIND: Partial<Record<KindId, SourceId>> = {
  manual: 'HAND', promotion: 'HAND', damaged: 'HAND', quarantine: 'HAND', transfer: 'TRANSFER', fbaSend: 'OUTBOUND', qc: 'INBOUND',
}

// ── The address ──

export const RESERVED_PAGE_SIZES = [25, 50, 100, 200] as const
export const DEFAULT_RESERVED_PAGE_SIZE = 50

export interface ReservedParams {
  kind: ReservedTab
  q: string
  type: KindId[]
  location: string[]
  source: SourceId[]
  page: number
  pageSize: number
}

export const DEFAULT_RESERVED_PARAMS: ReservedParams = { kind: 'active', q: '', type: [], location: [], source: [], page: 1, pageSize: DEFAULT_RESERVED_PAGE_SIZE }

const list = (v: string | null) => [...new Set((v ?? '').split(',').map((x) => x.trim()).filter(Boolean))]
function positive(value: string | null, fallback: number): number {
  const n = Number(value)
  return Number.isInteger(n) && n >= 1 ? n : fallback
}

export function parseReservedParams(search: SearchInput): ReservedParams {
  const p = toParams(search)
  const kind = (p.get('kind') ?? '').trim().toLowerCase()
  const pageSize = positive(p.get('pageSize'), DEFAULT_RESERVED_PAGE_SIZE)
  const type = list(p.get('type')).map((t) => KIND_IDS.find((k) => k.toLowerCase() === t.toLowerCase())).filter((k): k is KindId => !!k)
  return {
    kind: (RESERVED_TABS as readonly string[]).includes(kind) ? (kind as ReservedTab) : 'active',
    q: (p.get('q') ?? '').trim(),
    type: KIND_IDS.filter((k) => type.includes(k)),
    location: list(p.get('location')),
    source: SOURCE_IDS.filter((id) => list(p.get('source')?.toUpperCase() ?? null).includes(id)),
    page: positive(p.get('page'), 1),
    pageSize: (RESERVED_PAGE_SIZES as readonly number[]).includes(pageSize) ? pageSize : DEFAULT_RESERVED_PAGE_SIZE,
  }
}

const OWN_KEYS = ['kind', 'q', 'type', 'location', 'source', 'page', 'pageSize'] as const

export function serializeReservedParams(s: ReservedParams, keep: SearchInput = ''): string {
  const p = toParams(keep)
  for (const key of OWN_KEYS) p.delete(key)
  if (s.kind !== 'active') p.set('kind', s.kind)
  if (s.q) p.set('q', s.q)
  if (s.type.length) p.set('type', s.type.join(','))
  if (s.location.length) p.set('location', s.location.join(','))
  if (s.source.length) p.set('source', s.source.join(','))
  if (s.page > 1) p.set('page', String(s.page))
  if (s.pageSize !== DEFAULT_RESERVED_PAGE_SIZE) p.set('pageSize', String(s.pageSize))
  return p.toString()
}

export function reservedFiltersOn(s: ReservedParams): number {
  return [s.q, s.type.length, s.location.length, s.source.length].filter(Boolean).length
}

export function clearedReserved(s: ReservedParams): ReservedParams {
  return { ...s, q: '', type: [], location: [], source: [], page: 1 }
}

type Filters = Pick<ReservedParams, 'q' | 'type' | 'location' | 'source'>

/** GET /api/stock/reservations: the open set (active, expired inside) or one settled tab, that one with the filters. */
export function reservationsQuery(tab: ReservedTab, limit: number, cursor: string | null, filters?: Filters): string {
  const p = new URLSearchParams({ status: OPEN_TABS.includes(tab) ? 'active' : tab, limit: String(limit) })
  if (filters?.type.length) p.set('kind', filters.type.join(','))
  if (filters?.location.length) p.set('location', filters.location.join(','))
  if (filters?.source.length) p.set('source', filters.source.join(','))
  if (filters?.q) p.set('q', filters.q)
  if (cursor) p.set('cursor', cursor)
  return p.toString()
}

// ── Rows ──

export interface ApiReservation {
  id: string
  quantity: number
  reason: string
  orderId: string | null
  createdAt: string
  expiresAt: string
  releasedAt: string | null
  consumedAt: string | null
  status: 'active' | 'expired' | 'consumed' | 'released'
  location: { id: string; code: string; name?: string; type: string }
  product: { id: string; sku: string; name: string; thumbnailUrl: string | null } | null
  variant: string | null
  order: { channel: string; channelLabel: string; marketplace: string | null; number: string | null } | null
  source:
    | { kind: 'transfer'; transferId: string; number: string; status: string }
    | { kind: 'fbaSend'; planId: string; shipments: Array<{ id: string; shipmentId: string; status: string }> }
    | null
  /** Who made it by hand and the note they wrote (absent from an older API). */
  madeBy?: { actor: string | null; name: string | null; note: string | null } | null
}

export interface ReservationsAnswer { reservations: ApiReservation[]; count: number; total?: number; nextCursor: string | null }

export type EndsTone = 'danger' | 'warning' | 'neutral'

export interface ReservedRow {
  id: string
  kind: KindId
  kindWord: string
  /** Who or which channel: "Amazon IT", "Outbound", "Transfer", "By hand". */
  source: string
  sourceId: SourceId | null
  /** What it is for: the order number, the transfer, the FBA shipment; else the kind in words. */
  forWords: string
  forLine: string | null
  orderId: string | null
  transferNumber: string | null
  productId: string
  sku: string
  title: string
  thumbnailUrl: string | null
  where: string
  locationCode: string
  units: number
  expiresAt: string
  state: ApiReservation['status']
  stateWord: string
  /** Release here (a person's hold, open). */
  canRelease: boolean
  /** Write off here (damaged / quarantined units, open). */
  canWriteOff: boolean
  /** Why there is no Release ("ends by itself", "released with the transfer"); null when there is one or it is settled. */
  settlesBy: string | null
}

const STATE_WORDS: Record<ApiReservation['status'], string> = { active: 'Active', expired: 'Expired', consumed: 'Consumed', released: 'Released' }

const MARKET = (m: string | null) => (m && m.length <= 3 ? ` ${m.toUpperCase()}` : '')

export function reservedRow(r: ApiReservation): ReservedRow {
  const kind = kindOf(r.reason, r.orderId)
  const open = r.status === 'active' || r.status === 'expired'
  let source = '—'
  let forWords: string = KIND_WORDS[kind]
  let forLine: string | null = null
  let settlesBy: string | null = null
  let transferNumber: string | null = null
  // An old hold made by hand kept no person: then only its note is said, never "by System".
  const who = r.madeBy ? actorWords(r.madeBy.name ?? r.madeBy.actor) : 'System'
  const byHand = [who === 'System' ? null : `by ${who}`, r.madeBy?.note].filter(Boolean).join(' · ') || null
  if (r.order) {
    source = `${r.order.channelLabel}${MARKET(r.order.marketplace)}`
    forWords = r.order.number ?? 'Order'
    settlesBy = 'Ends by itself: consumed when it ships, released if cancelled'
  } else if (r.orderId) {
    source = 'Order'
    forWords = 'Order'
    settlesBy = 'Ends by itself: consumed when it ships, released if cancelled'
  }
  if (r.source?.kind === 'transfer') {
    source = 'Transfer'
    transferNumber = r.source.number
    forWords = r.source.number
    forLine = r.source.status.toLowerCase().replace(/_/g, ' ')
    settlesBy = 'Ends by itself: released when the transfer ships'
  } else if (r.source?.kind === 'fbaSend') {
    source = 'Outbound'
    const first = r.source.shipments[0]
    forWords = first ? first.shipmentId : 'FBA send plan'
    forLine = r.source.shipments.length > 1 ? `+${r.source.shipments.length - 1} more` : null
    settlesBy = 'Ends by itself: released when the FBA shipment leaves'
  } else if (kind === 'fbaSend') {
    source = 'Outbound'
    settlesBy = 'Ends by itself: released when the FBA shipment leaves'
  } else if (kind === 'qc') {
    source = 'Inbound'
    settlesBy = 'Released on Inbound › QC'
  } else if (kind === 'cart') {
    settlesBy = 'Ends by itself'
  } else if (SOURCE_OF_KIND[kind] === 'HAND') {
    source = 'By hand'
  }
  forLine ??= byHand
  const canRelease = open && !r.source && (r.reason === HAND_MADE_ORDER_HOLD || (RELEASABLE.includes(kind) && !r.orderId))
  const title = r.product ? variantTitle(r.product.name, r.variant) : 'Product no longer in the catalog'
  return {
    id: r.id,
    kind,
    kindWord: KIND_WORDS[kind],
    source,
    sourceId: r.order ? SOURCE_IDS.find((id) => id === r.order!.channel) ?? null : r.orderId ? null : SOURCE_OF_KIND[kind] ?? null,
    forWords,
    forLine,
    orderId: r.orderId,
    transferNumber,
    productId: r.product?.id ?? '',
    sku: r.product?.sku ?? '—',
    title,
    thumbnailUrl: r.product?.thumbnailUrl ?? null,
    where: r.location.code,
    locationCode: r.location.code,
    units: r.quantity,
    expiresAt: r.expiresAt,
    state: r.status,
    stateWord: STATE_WORDS[r.status],
    canRelease,
    canWriteOff: open && WRITE_OFF.includes(kind) && !r.orderId && !r.source,
    settlesBy: open && !canRelease ? settlesBy : null,
  }
}

const HOUR = 3600_000
const DAY = 24 * HOUR
/** A hold made to last a year (damaged, quarantine): it has no end a person set. */
const NO_END_AFTER = 300 * DAY

/** The Ends cell (it ticks): "in 47 min" (amber under 1 h), "ended 2 h ago" (red), "no end", "until it ships". */
export function endsOf(row: Pick<ReservedRow, 'kind' | 'state' | 'expiresAt'>, now: number): { words: string; tone: EndsTone; sub: string | null } {
  if (row.state === 'consumed') return { words: 'Consumed', tone: 'neutral', sub: null }
  if (row.state === 'released') return { words: 'Released', tone: 'neutral', sub: null }
  if (row.kind === 'fbaSend') return { words: 'until it ships', tone: 'neutral', sub: 'ends by itself' }
  if (row.kind === 'transfer') return { words: 'until shipped', tone: 'neutral', sub: 'ends by itself' }
  const at = new Date(row.expiresAt).getTime()
  if (Number.isNaN(at)) return { words: '—', tone: 'neutral', sub: null }
  const ms = at - now
  if (ms > NO_END_AFTER) return row.kind === 'order' ? { words: 'until it ships', tone: 'neutral', sub: 'ends by itself' } : { words: 'no end', tone: 'neutral', sub: null }
  const abs = Math.abs(ms)
  const span = abs < HOUR ? `${Math.max(1, Math.round(abs / 60_000))} min` : abs < DAY ? `${Math.round(abs / HOUR)} h` : `${Math.round(abs / DAY)} d`
  const sub = row.kind === 'order' ? 'ends by itself' : null
  if (ms < 0) return { words: `ended ${span} ago`, tone: 'danger', sub }
  return { words: `in ${span}`, tone: ms < HOUR ? 'warning' : 'neutral', sub }
}

/** The open rows of a tab, filtered (exact: the open set is read whole). */
export function openRows(rows: readonly ReservedRow[], s: ReservedParams): ReservedRow[] {
  const q = s.q.toLowerCase()
  return rows.filter((r) => (s.kind === 'expired' ? r.state === 'expired' : r.state === 'active')
    && (!s.type.length || s.type.includes(r.kind))
    && (!s.location.length || s.location.includes(r.locationCode))
    && (!s.source.length || (r.sourceId != null && s.source.includes(r.sourceId)))
    && (!q || r.sku.toLowerCase().includes(q) || r.title.toLowerCase().includes(q) || r.forWords.toLowerCase().includes(q)))
}

export interface ReservedTiles {
  units: number
  forOrders: { units: number; orders: number; rows: number }
  manual: { units: number; rows: number }
  damaged: number
  expired: number
}

/** The five tiles over the open reservations (active and expired). */
export function reservedTiles(rows: readonly ReservedRow[]): ReservedTiles {
  const orders = new Set<string>()
  const t: ReservedTiles = { units: 0, forOrders: { units: 0, orders: 0, rows: 0 }, manual: { units: 0, rows: 0 }, damaged: 0, expired: 0 }
  for (const r of rows) {
    if (r.state !== 'active' && r.state !== 'expired') continue
    t.units += r.units
    if (r.kind === 'order') { t.forOrders.units += r.units; t.forOrders.rows += 1; if (r.orderId) orders.add(r.orderId) }
    if (r.kind === 'manual' || r.kind === 'promotion') { t.manual.units += r.units; t.manual.rows += 1 }
    if (r.kind === 'damaged' || r.kind === 'quarantine') t.damaged += r.units
    if (r.state === 'expired') t.expired += 1
  }
  t.forOrders.orders = orders.size
  return t
}

// ── Refusals ──

export interface Refusal { title: string; line: string }

/** A refused release or write-off, in the server's words; the line says nothing changed (S14). */
export function refusalWords(action: 'release' | 'writeOff', code: string | null, error: string | null): Refusal {
  const nothing = action === 'release' ? 'Nothing was released.' : 'Nothing was written off.'
  const said = (error ?? '').trim()
  if (code === 'ALREADY_SETTLED') return { title: 'Already done', line: `${said || 'This reservation was already settled.'} ${action === 'release' ? 'Nothing to release.' : 'Nothing to write off.'}` }
  if (code === 'pool_hold') return { title: said || 'These units are kept for another business in the shared pool.', line: `Ask them, or wait for it to end. ${nothing}` }
  return { title: said || (action === 'release' ? 'Not released' : 'Not written off'), line: nothing }
}

/** The units of a row in words: "1 unit" / "5 units". */
export const unitsWords = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'unit' : 'units'}`
