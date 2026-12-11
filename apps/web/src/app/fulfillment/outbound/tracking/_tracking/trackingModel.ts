/**
 * Outbound › Tracking to channels (plan U8, boards O23TrackingFailed · O24TrackingMissing · O23bTrackingStates) — the
 * pure part of the list: tabs, tiles, the address, the API queries, the row words, what may be ticked, the confirm and
 * result words, the notices and the key hint. Framework-free: the tests read it in Node.
 *
 * Reads (apps/api/src/services/fulfillment/tracking-upload-read.service.ts):
 *   GET  /api/fulfillment/outbound/tracking-uploads          upload rows of a tab, `counts` for every tab, `mode` per channel
 *   GET  /api/fulfillment/outbound/tracking-uploads/missing  shipments that left with tracking and have no upload row
 * Writes: POST …/retry { ids } → { requeued, skipped } · POST …/send-missing { shipmentIds } → { queued, results }.
 */
import { comingLater } from '../../_lib/heldWords'
import type { OrderLineItem } from '../../_lib/orderLineModel'
import { channelWords, fulfilmentWord, type FulfilmentLabel } from '../../_lib/outboundWords'

// ── API answers ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type UploadStatus = 'PENDING' | 'IN_FLIGHT' | 'FAILED' | 'DEAD_LETTER' | 'SUCCESS'
export type FulfilmentWord = 'FBA' | 'MCF' | 'FBM' | 'Shopify' | 'Own warehouse'

export interface UploadItem {
  sku: string
  quantity: number
  title: string | null
  variant: string | null
  thumbnailUrl: string | null
}

export interface UploadRow {
  id: string
  shipmentId: string
  orderId: string | null
  channelOrderId: string | null
  channel: string
  marketplace: string | null
  status: UploadStatus
  attemptCount: number
  maxAttempts: number
  nextAttemptAt: string | null
  lastAttemptedAt: string | null
  lastError: string | null
  lastErrorCode: string | null
  trackingNumber: string | null
  trackingCarrier: string | null
  carrierCode: string | null
  serviceName: string | null
  shippedAt: string | null
  createdAt: string
  sentAt: string | null
  customerName: string | null
  items: UploadItem[]
  fulfilment: FulfilmentWord | null
  isBusinessOrder: boolean
  isPrime: boolean
}

export interface UploadCounts {
  pending: number
  inFlight: number
  failed: number
  dead: number
  sent: number
  missing: number
  /** Uploads the channel accepted since 00:00 (Europe/Rome), channel + search filters only. Absent on an older API. */
  sentToday?: number
}

export interface UploadsAnswer {
  items: UploadRow[]
  total: number
  page: number
  pageSize: number
  counts: UploadCounts
  /** Per channel (AMAZON, EBAY, SHOPIFY, ETSY): `live`, `dry run (…)` or `off: nothing is sent (…)`. */
  mode: Record<string, string>
}

export interface MissingRow {
  shipmentId: string
  orderId: string | null
  channelOrderId: string | null
  channel: string | null
  marketplace: string | null
  shipmentStatus: string
  trackingNumber: string | null
  trackingCarrier: string | null
  carrierCode: string | null
  serviceName: string | null
  shippedAt: string | null
  createdAt: string
  // ov2/api-tracking-reads: the buyer, the parcel's lines and the order's tags, like an upload row. Optional: an older API
  // answers without them, and the row then shows no buyer, no line and no tags (never a guess).
  customerName?: string | null
  items?: UploadItem[]
  fulfilment?: FulfilmentWord | null
  isBusinessOrder?: boolean
  isPrime?: boolean
}

export interface MissingAnswer {
  items: MissingRow[]
  total: number
  page: number
  pageSize: number
  window: { from: string; to: string | null }
  mode: Record<string, string>
}

export interface RetryAnswer { requeued: number; skipped: { id: string; reason: string }[] }
export interface SendMissingAnswer { queued: number; results: ({ shipmentId: string; queued: boolean; reason?: string; logId?: string })[] }

// ── Tabs and the address ─────────────────────────────────────────────────────────────────────────────────────────────

export type TrackingTab = 'failed' | 'pending' | 'sent' | 'missing'

export interface TabDef {
  id: TrackingTab
  label: string
  /** The number key that opens it. */
  key: string
  /** The upload statuses the tab lists (Missing reads another endpoint). */
  statuses: readonly UploadStatus[]
}

export const TRACKING_TABS: readonly TabDef[] = [
  { id: 'failed', label: 'Failed', key: '1', statuses: ['FAILED', 'DEAD_LETTER'] },
  { id: 'pending', label: 'Pending', key: '2', statuses: ['PENDING', 'IN_FLIGHT'] },
  { id: 'sent', label: 'Sent', key: '3', statuses: ['SUCCESS'] },
  { id: 'missing', label: 'Missing', key: '4', statuses: [] },
]

export const TRACKING_PAGE_SIZES = [50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50
/** The channels the tracking job serves, in the board's order. */
export const TRACKING_CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const
/** How often the list reads itself again (the job runs every 2 minutes). */
export const POLL_MS = 120_000
/** "Pending > 24 h": queued before now − 24 h. */
export const OLD_PENDING_MS = 24 * 3_600_000

export interface TrackingParams {
  tab: TrackingTab
  channel: string[]
  /** yyyy-mm-dd, '' = none. Queued from (upload tabs) or shipped from (Missing). */
  from: string
  to: string
  q: string
  page: number
  pageSize: number
  /** The "Pending > 24 h" tile is pressed (Pending tab, queued more than 24 h ago). */
  old: boolean
  /** The "Sent today" tile is pressed (Sent tab, accepted since 00:00 Europe/Rome: `sentFrom=today`). */
  today: boolean
  /** The upload whose detail is open (`?upload=`). */
  upload: string | null
}

export const DEFAULT_PARAMS: TrackingParams = {
  tab: 'failed', channel: [], from: '', to: '', q: '', page: 1, pageSize: DEFAULT_PAGE_SIZE, old: false, today: false, upload: null,
}

const OWN_KEYS = ['tab', 'channel', 'from', 'to', 'q', 'page', 'pageSize', 'old', 'today', 'upload'] as const
const DAY = /^\d{4}-\d{2}-\d{2}$/

const isTab = (v: string | null): v is TrackingTab => TRACKING_TABS.some((t) => t.id === v)

export function tabDef(tab: TrackingTab): TabDef {
  return TRACKING_TABS.find((t) => t.id === tab) ?? TRACKING_TABS[0]
}

function toParams(query: string | URLSearchParams): URLSearchParams {
  if (query instanceof URLSearchParams) return new URLSearchParams(query)
  return new URLSearchParams(query.startsWith('?') ? query.slice(1) : query)
}

/** The page's state from its address; anything unknown or malformed falls back to the default. */
export function parseTrackingParams(query: string | URLSearchParams): TrackingParams {
  const p = toParams(query)
  const tab = p.get('tab')
  const page = Number(p.get('page'))
  const size = Number(p.get('pageSize'))
  const day = (key: string) => { const v = p.get(key) ?? ''; return DAY.test(v) ? v : '' }
  const channel = (p.get('channel') ?? '').split(',').map((c) => c.trim().toUpperCase())
    .filter((c): c is (typeof TRACKING_CHANNELS)[number] => (TRACKING_CHANNELS as readonly string[]).includes(c))
  const parsedTab = isTab(tab) ? tab : DEFAULT_PARAMS.tab
  return {
    tab: parsedTab,
    channel: [...new Set(channel)].sort(),
    from: day('from'),
    to: day('to'),
    q: (p.get('q') ?? '').trim(),
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: (TRACKING_PAGE_SIZES as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE,
    // The tile belongs to the Pending tab; on another tab it is off.
    old: p.get('old') === '1' && parsedTab === 'pending',
    today: p.get('today') === '1' && parsedTab === 'sent',
    upload: (p.get('upload') ?? '').trim() || null,
  }
}

/**
 * The query with this page's keys set from `state` (defaults left out); every other key (`order`, `parcel`) stays where
 * it was. Returns it with a leading '?', or '' when empty.
 */
export function withTrackingParams(query: string | URLSearchParams, state: TrackingParams): string {
  const p = toParams(query)
  for (const key of OWN_KEYS) p.delete(key)
  if (state.tab !== DEFAULT_PARAMS.tab) p.set('tab', state.tab)
  if (state.channel.length) p.set('channel', [...state.channel].sort().join(','))
  if (state.from) p.set('from', state.from)
  if (state.to) p.set('to', state.to)
  if (state.q) p.set('q', state.q)
  if (state.page > 1) p.set('page', String(state.page))
  if (state.pageSize !== DEFAULT_PAGE_SIZE) p.set('pageSize', String(state.pageSize))
  if (state.old && state.tab === 'pending') p.set('old', '1')
  if (state.today && state.tab === 'sent') p.set('today', '1')
  if (state.upload) p.set('upload', state.upload)
  const qs = p.toString()
  return qs ? `?${qs}` : ''
}

/** Another tab: page 1, no tile, nothing open. */
export function switchTab(state: TrackingParams, tab: TrackingTab): TrackingParams {
  return { ...state, tab, page: 1, old: false, today: false, upload: null }
}

/** Clear: the channel, the dates, the search and the tile go; the tab stays. */
export function clearFilters(state: TrackingParams): TrackingParams {
  return { ...state, channel: [], from: '', to: '', q: '', page: 1, old: false, today: false }
}

/** How many filters are on (Clear is held at 0). */
export function filtersOn(state: TrackingParams): number {
  return state.channel.length + (state.from ? 1 : 0) + (state.to ? 1 : 0) + (state.q ? 1 : 0) + (state.old ? 1 : 0) + (state.today ? 1 : 0)
}

// ── API queries ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** yyyy-mm-dd (a local day) → the ISO instant it starts or ends at. */
function dayBound(day: string, end: boolean): string {
  const [y, m, d] = day.split('-').map(Number)
  const at = end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d, 0, 0, 0, 0)
  return at.toISOString()
}

function common(state: TrackingParams): URLSearchParams {
  const p = new URLSearchParams()
  if (state.channel.length) p.set('channel', state.channel.join(','))
  if (state.from) p.set('from', dayBound(state.from, false))
  if (state.to) p.set('to', dayBound(state.to, true))
  if (state.q) p.set('search', state.q)
  return p
}

/**
 * The upload list's query. On an upload tab: that tab's statuses and page. On Missing: one row only (the answer's
 * `counts` and `mode` are what the page needs from it there). `oldBefore` (ISO) narrows Pending to "queued before".
 */
export function uploadsQuery(state: TrackingParams, oldBefore: string | null): string {
  const p = common(state)
  if (state.tab === 'missing') {
    p.set('pageSize', '1')
    return p.toString()
  }
  p.set('status', tabDef(state.tab).statuses.join(','))
  if (state.old && oldBefore) {
    const userTo = p.get('to')
    p.set('to', userTo && userTo < oldBefore ? userTo : oldBefore)
  }
  // Sent today: the rows its number counts (accepted since 00:00 Europe/Rome, the API's own midnight).
  if (state.today && state.tab === 'sent') p.set('sentFrom', 'today')
  p.set('page', String(state.page))
  p.set('pageSize', String(state.pageSize))
  return p.toString()
}

/** The Missing list's query (shipped from / to). */
export function missingQuery(state: TrackingParams): string {
  const p = common(state)
  p.set('page', String(state.page))
  p.set('pageSize', String(state.pageSize))
  return p.toString()
}

/**
 * The "Pending > 24 h" tile's count: the very query of the list its press opens (Pending, the same channel, dates and
 * search, queued before `oldBefore`), one row; its `total` is the number. So the number and the list always agree.
 */
export function oldPendingQuery(state: TrackingParams, oldBefore: string): string {
  const p = new URLSearchParams(uploadsQuery({ ...state, tab: 'pending', old: true, page: 1 }, oldBefore))
  p.set('pageSize', '1')
  return p.toString()
}

/** now − 24 h, to the minute (a stable read key within a minute). */
export function oldBeforeOf(now: number): string {
  return new Date(Math.floor((now - OLD_PENDING_MS) / 60_000) * 60_000).toISOString()
}

// ── Counts: tabs and tiles ───────────────────────────────────────────────────────────────────────────────────────────

/** A tab's count from the answer; null (no pill) while it is not read. */
export function tabCount(counts: UploadCounts | null | undefined, tab: TrackingTab): number | null {
  if (!counts) return null
  switch (tab) {
    case 'failed': return counts.failed + counts.dead
    case 'pending': return counts.pending + counts.inFlight
    case 'sent': return counts.sent
    case 'missing': return counts.missing
  }
}

export interface TileDef {
  id: 'failed' | 'old' | 'today'
  label: string
  /** The label's dot (none on Sent today, as drawn). */
  accent?: string
  /** The phone board draws two tiles: Failed and Pending > 24 h. */
  phone: boolean
}

/** The tiles (board O23: Failed · Pending > 24 h · Sent today; O23 phone: the first two). */
export const TILES: readonly TileDef[] = [
  { id: 'failed', label: 'Failed', accent: 'var(--nds-danger)', phone: true },
  { id: 'old', label: 'Pending > 24 h', accent: 'var(--nds-warning)', phone: true },
  { id: 'today', label: 'Sent today', phone: false },
]

export function tilesFor(phone: boolean): readonly TileDef[] {
  return phone ? TILES.filter((t) => t.phone) : TILES
}

/** A tile's number; null (no number) while unread, or when the API does not serve it (`sentToday` on an older API). */
export function tileValue(tile: TileDef['id'], counts: UploadCounts | null | undefined, oldCount: number | null): number | null {
  if (tile === 'failed') return tabCount(counts, 'failed')
  if (tile === 'old') return oldCount
  return typeof counts?.sentToday === 'number' ? counts.sentToday : null
}

/** Pressed = the rows it counts are shown (Failed: the plain Failed tab; Pending > 24 h and Sent today: their filter is on). */
export function tilePressed(tile: TileDef['id'], state: TrackingParams): boolean {
  if (tile === 'today') return state.today
  return tile === 'old' ? state.old : state.tab === 'failed' && !state.old
}

/** A press: Failed opens the Failed tab; Pending > 24 h and Sent today toggle their filter on their own tab. */
export function pressTile(tile: TileDef['id'], state: TrackingParams): TrackingParams {
  if (tile === 'failed') return switchTab(state, 'failed')
  if (tile === 'today') return { ...switchTab(state, 'sent'), today: !state.today }
  return { ...switchTab(state, 'pending'), old: !state.old }
}

/** The tile's tip. */
export function tileTitle(tile: TileDef['id'], pressed: boolean): string {
  if (tile === 'failed') return 'Show the failed uploads'
  if (tile === 'today') return pressed ? 'Show every sent upload' : 'Show the uploads the channels accepted today'
  return pressed ? 'Show every pending upload' : 'Show the uploads waiting more than 24 hours'
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const pad = (n: number) => String(n).padStart(2, '0')
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Today 10:36" or "Mon 7 Dec 19:10" (the board's words), '' when there is no time. */
export function whenWords(iso: string | null | undefined, now: number): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (sameDay(d, new Date(now))) return `Today ${hm(d)}`
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} ${hm(d)}`
}

/** "10:40" today, else "Tue 8 Dec 10:40". */
export function clockWords(iso: string, now: number): string {
  const d = new Date(iso)
  return sameDay(d, new Date(now)) ? hm(d) : whenWords(iso, now)
}

const STATUS_WORDS: Record<UploadStatus | 'MISSING', { label: string; tone: Tone }> = {
  FAILED: { label: 'Failed', tone: 'danger' },
  DEAD_LETTER: { label: 'Stopped', tone: 'danger' },
  PENDING: { label: 'Waiting', tone: 'warning' },
  IN_FLIGHT: { label: 'Sending', tone: 'info' },
  SUCCESS: { label: 'Sent', tone: 'success' },
  MISSING: { label: 'Not sent', tone: 'warning' },
}

const SHIP_WORDS: Record<string, string> = { DELIVERED: 'Delivered', IN_TRANSIT: 'In transit', SHIPPED: 'Shipped' }

const CARRIER_WORDS: Record<string, string> = {
  SENDCLOUD: 'Sendcloud', AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', MANUAL: 'Manual carrier',
}

type CarrierFields = { carrierCode: string | null; trackingCarrier: string | null; serviceName: string | null }

/** The carrier and its service, the parts Nexus knows. */
function carrierParts(r: CarrierFields): string[] {
  const carrier = r.carrierCode ? CARRIER_WORDS[r.carrierCode] ?? r.carrierCode : r.trackingCarrier
  const service = r.serviceName ?? (r.carrierCode && r.trackingCarrier && r.trackingCarrier !== carrier ? r.trackingCarrier : null)
  return [carrier, service].filter((x): x is string => !!x)
}

/** "Sendcloud · BRT Express"; the parts Nexus knows. */
export function carrierWords(r: CarrierFields): string {
  return carrierParts(r).join(' · ') || 'No carrier'
}

/** Tracking's own tag on Etsy rows, after OrderTags: Etsy takes one tracking number per order. */
export const ETSY_ONCE = { label: 'Cannot change once sent', tip: 'Etsy keeps the first tracking number it gets' } as const

/** A parcel's lines in the shared OrderLine's shape (`_ui/OrderLine.tsx`). */
export function linesOf(items: readonly UploadItem[] | undefined): OrderLineItem[] {
  return (items ?? []).map((it) => ({ sku: it.sku, title: it.title, variant: it.variant, qty: it.quantity, image: it.thumbnailUrl }))
}

/** One row of the grid, whichever tab: an upload row or a missing shipment. */
export interface TrackingRowView {
  /** The upload id, or the shipment id on Missing. */
  id: string
  kind: 'upload' | 'missing'
  orderId: string | null
  orderNumber: string
  /** "eBay IT · Carla Esposito". */
  orderSub: string
  /** The order's channel and market (OrderTags); null on a shipment with no order. */
  channel: string | null
  market: string | null
  /** "eBay IT" (a phone card's tag line). */
  chmk: string
  /** "3 / 8" (a phone card's last line); '' on a missing shipment. */
  attempts: string
  fulfilment: FulfilmentWord | null
  prime: boolean
  business: boolean
  /** Etsy keeps the first tracking number it gets. */
  etsy: boolean
  /** The parcel's lines (OrderLine). */
  lines: OrderLineItem[]
  carrier: string
  tracking: string
  status: { label: string; tone: Tone; sub: string }
  /** The tab's own column: Last error · Note · Sent at · Shipped. */
  a: { text: string; sub: string }
  canRetry: boolean
  canSend: boolean
  hasDetails: boolean
  /** "13-11901-88730 · eBay IT · Sendcloud · BRT Express · 00009921447233" (a confirm's list). */
  confirmLine: string
  /** The status the row is in (a missing shipment: MISSING). */
  raw: UploadStatus | 'MISSING'
}

const RETRYABLE: readonly UploadStatus[] = ['FAILED', 'DEAD_LETTER']

/** The tab column's heading (board `hA`). */
export function tabColumnHeader(tab: TrackingTab): string {
  return tab === 'failed' ? 'Last error' : tab === 'pending' ? 'Note' : tab === 'sent' ? 'Sent at' : 'Shipped'
}

/** The status column's heading (board `hStatus`). */
export function statusHeader(tab: TrackingTab): string {
  return tab === 'missing' ? 'Upload' : 'Status'
}

function orderSubOf(channel: string | null, market: string | null, buyer: string | null | undefined): string {
  return [channel ? channelWords(channel, market) : null, buyer || null].filter(Boolean).join(' · ')
}

export function uploadRowView(r: UploadRow, tab: TrackingTab, now: number): TrackingRowView {
  const w = STATUS_WORDS[r.status]
  const carrier = carrierWords(r)
  const chmk = channelWords(r.channel, r.marketplace)
  const next = whenWords(r.nextAttemptAt, now)
  const last = whenWords(r.lastAttemptedAt, now)
  const a = tab === 'sent'
    ? { text: whenWords(r.sentAt, now) || '—', sub: `queued ${whenWords(r.createdAt, now)}` }
    : {
      text: r.lastError || '—',
      sub: (next ? `next try ${next}` : r.status === 'DEAD_LETTER' ? 'no more tries' : 'no next try') + (last ? ` · last ${last}` : ''),
    }
  return {
    id: r.id,
    kind: 'upload',
    orderId: r.orderId,
    orderNumber: r.channelOrderId ?? 'No order number',
    orderSub: orderSubOf(r.channel, r.marketplace, r.customerName),
    channel: r.channel,
    market: r.marketplace,
    chmk,
    attempts: `${r.attemptCount} / ${r.maxAttempts}`,
    fulfilment: r.fulfilment,
    prime: r.isPrime,
    business: r.isBusinessOrder,
    etsy: r.channel === 'ETSY',
    lines: linesOf(r.items),
    carrier,
    tracking: r.trackingNumber ?? 'No tracking number',
    status: { label: w.label, tone: w.tone, sub: `${r.attemptCount} of ${r.maxAttempts} tries` },
    a,
    canRetry: RETRYABLE.includes(r.status),
    canSend: false,
    hasDetails: true,
    confirmLine: [r.channelOrderId ?? 'No order number', chmk, carrier, r.trackingNumber ?? 'no tracking number'].join(' · '),
    raw: r.status,
  }
}

export function missingRowView(r: MissingRow, now: number): TrackingRowView {
  const w = STATUS_WORDS.MISSING
  const carrier = carrierWords(r)
  const chmk = r.channel ? channelWords(r.channel, r.marketplace) : 'No channel'
  return {
    id: r.shipmentId,
    kind: 'missing',
    orderId: r.orderId,
    orderNumber: r.channelOrderId ?? 'No order number',
    orderSub: orderSubOf(r.channel, r.marketplace, r.customerName),
    channel: r.channel,
    market: r.marketplace,
    chmk,
    attempts: '',
    fulfilment: r.fulfilment ?? null,
    prime: !!r.isPrime,
    business: !!r.isBusinessOrder,
    etsy: r.channel === 'ETSY',
    lines: linesOf(r.items),
    carrier,
    tracking: r.trackingNumber ?? 'No tracking number',
    status: { label: w.label, tone: w.tone, sub: `${SHIP_WORDS[r.shipmentStatus] ?? r.shipmentStatus} · no upload` },
    a: { text: whenWords(r.shippedAt ?? r.createdAt, now) || '—', sub: 'shipped, no upload row' },
    canRetry: false,
    canSend: true,
    hasDetails: false,
    confirmLine: [r.channelOrderId ?? 'No order number', chmk, carrier, r.trackingNumber ?? 'no tracking number'].join(' · '),
    raw: 'MISSING',
  }
}

// ── Selection ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Rows can be ticked on Failed (Retry) and Missing (Send); Pending and Sent have no bulk verb. */
export function canTick(tab: TrackingTab): boolean {
  return tab === 'failed' || tab === 'missing'
}

/** A row's box: on Failed only a row a retry takes (Failed or Stopped); on Missing every row. */
export function rowTickable(row: TrackingRowView, tab: TrackingTab): boolean {
  return tab === 'failed' ? row.canRetry : tab === 'missing' ? row.canSend : false
}

// ── Toolbar, footer, empty ───────────────────────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, other: string) => `${n} ${n === 1 ? one : other}`

/** "2 uploads" / "2 shipments" (+ " · pending more than 24 h" / " · accepted today"). */
export function countWords(tab: TrackingTab, total: number, old: boolean, today = false): string {
  const noun = tab === 'missing' ? plural(total, 'shipment', 'shipments') : plural(total, 'upload', 'uploads')
  return old ? `${noun} · pending more than 24 h` : today ? `${noun} · accepted today` : noun
}

/** The pager's muted count ("2 uploads"). */
export function footWords(tab: TrackingTab, total: number): string {
  return tab === 'missing' ? plural(total, 'shipment', 'shipments') : plural(total, 'upload', 'uploads')
}

/** The empty card per tab (board O23 `emptyTitle` / `emptyMsg`). */
export function emptyWords(tab: TrackingTab): { title: string; message: string } {
  const title = tab === 'failed' ? 'No failed uploads' : tab === 'missing' ? 'Nothing missing' : tab === 'pending' ? 'Nothing waiting' : 'Nothing sent in this window'
  const message = tab === 'missing' ? 'Every shipped parcel with a tracking number has an upload.' : 'Every tracking number reached its channel.'
  return { title, message }
}

/** "Queued from" on the upload tabs, "Shipped from" on Missing. */
export function fromLabel(tab: TrackingTab): string {
  return tab === 'missing' ? 'Shipped from' : 'Queued from'
}

// ── Confirms and results ─────────────────────────────────────────────────────────────────────────────────────────────

export interface ConfirmWords {
  title: string
  subtitle: string
  lines: string[]
  asides: string[]
  confirm: string
}

export function retryConfirm(rows: readonly TrackingRowView[]): ConfirmWords {
  const n = rows.length
  return {
    title: `Retry ${n} ${n === 1 ? 'upload' : 'uploads'}?`,
    subtitle: 'Each goes back into the queue; the paced job sends it to its channel within 2 minutes.',
    lines: rows.map((r) => r.confirmLine),
    asides: [
      ...(rows.some((r) => r.etsy) ? ['Etsy keeps the first tracking number it gets: check the number before you send.'] : []),
      'The same tracking number and carrier name are sent again. The last error stays on the row until the next try.',
    ],
    confirm: `Retry ${n}`,
  }
}

export function sendConfirm(rows: readonly TrackingRowView[]): ConfirmWords {
  const n = rows.length
  return {
    title: `Send tracking for ${n} ${n === 1 ? 'shipment' : 'shipments'}?`,
    subtitle: 'Each goes into the queue; the paced job sends it to its channel within 2 minutes.',
    lines: rows.map((r) => r.confirmLine),
    asides: ['A shipment that already has an upload, or that Amazon ships, is skipped with its reason.'],
    confirm: `Send ${n}`,
  }
}

export interface Notice { tone: Tone; title: string; description: string }

const RETRY_SKIP_WORDS: Record<string, string> = {
  NOT_FOUND: 'not found',
  ALREADY_SENT: 'already sent',
  ALREADY_QUEUED: 'another upload of the parcel is already queued',
  CHANGED_MEANWHILE: 'the job took it meanwhile',
}

function skipReason(reason: string): string {
  if (RETRY_SKIP_WORDS[reason]) return RETRY_SKIP_WORDS[reason]
  if (reason.startsWith('NOT_RETRYABLE_')) return 'not failed or stopped'
  return reason
}

/** "k: reason a; reason b" — each distinct reason once, with how many rows it took. */
function skippedWords(reasons: readonly string[]): string {
  const byReason = new Map<string, number>()
  for (const r of reasons) byReason.set(r, (byReason.get(r) ?? 0) + 1)
  const parts = [...byReason].map(([r, n]) => (byReason.size > 1 ? `${r} (${n})` : r))
  return `Skipped ${reasons.length}: ${parts.join('; ')}.`
}

export function retryResult(answer: RetryAnswer): Notice {
  const ok = answer.requeued
  const skipped = answer.skipped.map((s) => skipReason(s.reason))
  if (ok === 0) {
    return { tone: 'warning', title: 'No upload was queued again', description: skipped.length ? skippedWords(skipped) : 'Nothing was sent.' }
  }
  const d = `The paced job sends ${ok === 1 ? 'it' : 'them'} within 2 minutes, a few per channel account at a time. Tries count again from 0.`
  return {
    tone: 'success',
    title: `${plural(ok, 'upload', 'uploads')} queued again`,
    description: skipped.length ? `${d} ${skippedWords(skipped)}` : d,
  }
}

export function sendMissingResult(answer: SendMissingAnswer): Notice {
  const ok = answer.queued
  const skipped = answer.results.filter((r) => !r.queued).map((r) => r.reason ?? 'no reason given')
  if (ok === 0) {
    return { tone: 'warning', title: 'No tracking number was queued', description: skipped.length ? skippedWords(skipped) : 'Nothing was sent.' }
  }
  const d = 'They show in Pending until the channel accepts them.'
  return {
    tone: 'success',
    title: `${plural(ok, 'tracking number', 'tracking numbers')} queued for the channel`,
    description: skipped.length ? `${d} ${skippedWords(skipped)}` : d,
  }
}

/** Refresh's notice (board O23 `refresh`). */
export function refreshedNotice(now: number): Notice {
  return { tone: 'neutral', title: 'List read again', description: `Counts and rows are as of ${whenWords(new Date(now).toISOString(), now)}.` }
}

// ── "Sending to", rate limit, switch off ─────────────────────────────────────────────────────────────────────────────

export interface ModeTag { channel: string; label: string; tone: Tone; title: string }

/**
 * "Amazon · live" per channel the job serves, from the API's own reading of the switches. A dry run and a switched-off
 * channel say so (the board draws all four live; the words for the other two are the API's).
 */
export function modeTags(mode: Record<string, string> | null | undefined): ModeTag[] {
  if (!mode) return []
  return TRACKING_CHANNELS.filter((c) => typeof mode[c] === 'string').map((c) => {
    const m = mode[c]
    const name = channelWords(c, null)
    if (m === 'live') return { channel: c, label: `${name} · live`, tone: 'success', title: `${name} gets every tracking number` }
    if (m.startsWith('dry run')) return { channel: c, label: `${name} · dry run`, tone: 'warning', title: `${name}: a dry run, nothing reaches ${name}` }
    if (m.startsWith('off')) return { channel: c, label: `${name} · off`, tone: 'warning', title: `${name}: nothing is sent on this server` }
    return { channel: c, label: `${name} · ${m}`, tone: 'neutral', title: m }
  })
}

export const MODE_NOTE = '· the job runs every 2 minutes, a few per account at a time'

/** O23b "Channel off": one notice per channel whose switch is off on this server. */
export function switchOffNotices(mode: Record<string, string> | null | undefined, phone = false): Notice[] {
  if (!mode) return []
  return TRACKING_CHANNELS.filter((c) => typeof mode[c] === 'string' && mode[c].startsWith('off')).map((c) => {
    const name = channelWords(c, null)
    // The switch's name is for whoever runs the server: a phone keeps the notice short, so the list stays near the top.
    const flag = phone ? undefined : /\((NEXUS_[A-Z_]+)\)/.exec(mode[c])?.[1]
    return {
      tone: 'warning' as const,
      title: `${name}: nothing is sent on this server`,
      description: phone
        ? `The ${name} ship confirmation switch is off. ${name} tries wait until it is on or the tries run out.`
        : `The ${name} ship confirmation switch is off${flag ? ` (${flag})` : ''}. Each ${name} try fails with “Nothing was sent” and waits longer, until the switch is on or the tries run out.`,
    }
  })
}

/** The gateway's own rate-limit refusal (the job puts the row back to Pending; nothing was sent). */
export const RATE_LIMITED_CODE = 'RATE_LIMITED_LOCAL'

/**
 * O23b "Rate limited": the rows on screen that the job put back for a channel's rate limit, one notice per channel with
 * its earliest next try.
 */
export function rateLimitNotices(rows: readonly UploadRow[], now: number): Notice[] {
  const byChannel = new Map<string, string | null>()
  for (const r of rows) {
    if (r.status !== 'PENDING' || r.lastErrorCode !== RATE_LIMITED_CODE) continue
    const prev = byChannel.get(r.channel)
    const next = r.nextAttemptAt
    byChannel.set(r.channel, prev == null ? next : next == null ? prev : next < prev ? next : prev)
  }
  return [...byChannel].map(([channel, next]) => {
    const name = channelWords(channel, null)
    return {
      tone: 'warning' as const,
      title: `Nexus kept to the ${name} rate limit`,
      description: `Nothing was sent and no try was counted.${next ? ` The next try is at ${clockWords(next, now)};` : ''} the job keeps to each account's limit.`,
    }
  })
}

// ── Phone cards (board O23TrackingFailedPhone) ───────────────────────────────────────────────────────────────────────

/** A card's last line: "eBay refused the carrier name… · 3 / 8" (the tab's own column, then the tries). */
export function cardLastLine(row: TrackingRowView): string {
  return [row.a.text, row.attempts].filter(Boolean).join(' · ')
}

// ── The upload's detail (board O24bTrackingDetail) ──────────────────────────────────────────────────────────────────

export type DetailTab = 'overview' | 'items' | 'payload'

export interface DetailTabDef { id: DetailTab; label: string; later: boolean }

/** Overview · Items · Request and answer (Coming later: no read serves what was sent and answered). */
export const DETAIL_TABS: readonly DetailTabDef[] = [
  { id: 'overview', label: 'Overview', later: false },
  { id: 'items', label: 'Items', later: false },
  { id: 'payload', label: 'Request and answer', later: true },
]

/** "Send another carrier name" is held: the reason, as drawn. */
export const FIX_CARRIER_HELD = comingLater('a shipped parcel keeps its carrier. Settings › Carriers maps carrier names per channel')

export interface DetailLine {
  /** "GALE Touring Jacket · Black · M". */
  heading: string
  sku: string
  /** "× 1". */
  qty: string
  image: string | null
}

export interface UploadDetailView {
  id: string
  orderId: string | null
  orderNumber: string
  /** "Tracking upload · 13-11901-88730". */
  title: string
  /** "eBay IT · Sendcloud BRT Express". */
  subtitle: string
  status: { label: string; tone: Tone }
  /** The fulfilment Tag's words (FBM is Amazon's; other channels "Own warehouse"). */
  fulfilment: FulfilmentLabel | null
  etsy: boolean
  canRetry: boolean
  /** Failed or stopped: the held "Send another carrier name" shows. */
  canFix: boolean
  /** "eBay". */
  channelName: string
  /** "Last error from eBay" + the error (and its code) — on a failed or stopped upload with an error. */
  error: { title: string; text: string } | null
  /** "Stopped after 8 tries". */
  stopped: { title: string; text: string } | null
  /** Upload card. */
  attempts: string
  /** "Sending to eBay": the API's own reading of the channel's switch; null when the answer has none. */
  sendingTo: { label: string; value: string; tone: Tone } | null
  lastTry: string
  nextTry: string
  accepted: string
  queued: string
  /** Parcel card. */
  orderHint: string
  carrier: string
  tracking: string
  shipped: string
  /** The backoff sentence (the job's real numbers: 5 minutes × 2ⁿ, at most 12 hours, `maxAttempts` tries). */
  backoff: string
  /** Items tab. */
  chmk: string
  lines: DetailLine[]
  /** Request and answer tab (Coming later). */
  payloadNote: string
}

/** "live" / "dry run" / "off" for one channel, from the answer's `mode`. */
export function sendingToWords(mode: Record<string, string> | null | undefined, channel: string): { label: string; value: string; tone: Tone } | null {
  const tag = modeTags(mode).find((t) => t.channel === channel)
  if (!tag) return null
  const name = channelWords(channel, null)
  return { label: `Sending to ${name}`, value: tag.label.slice(name.length + 3), tone: tag.tone }
}

export function uploadDetailView(r: UploadRow, mode: Record<string, string> | null | undefined, now: number): UploadDetailView {
  const w = STATUS_WORDS[r.status]
  const chmk = channelWords(r.channel, r.marketplace)
  const name = channelWords(r.channel, null)
  const order = r.channelOrderId ?? 'No order number'
  const failedOrStopped = RETRYABLE.includes(r.status)
  return {
    id: r.id,
    orderId: r.orderId,
    orderNumber: order,
    title: `Tracking upload · ${order}`,
    subtitle: [chmk, carrierParts(r).join(' ') || 'No carrier'].join(' · '),
    status: { label: w.label, tone: w.tone },
    fulfilment: fulfilmentWord(r.channel, r.fulfilment),
    etsy: r.channel === 'ETSY',
    canRetry: failedOrStopped,
    canFix: failedOrStopped,
    channelName: name,
    error: failedOrStopped && r.lastError
      ? { title: `Last error from ${name}`, text: r.lastError + (r.lastErrorCode ? ` (code ${r.lastErrorCode})` : '') }
      : null,
    stopped: r.status === 'DEAD_LETTER'
      ? { title: `Stopped after ${r.attemptCount} ${r.attemptCount === 1 ? 'try' : 'tries'}`, text: 'The job no longer tries this upload. Retry puts it back in the queue and counts the tries again from 0.' }
      : null,
    attempts: `${r.attemptCount} of ${r.maxAttempts}`,
    sendingTo: sendingToWords(mode, r.channel),
    lastTry: whenWords(r.lastAttemptedAt, now) || 'No try yet',
    nextTry: whenWords(r.nextAttemptAt, now) || '—',
    accepted: whenWords(r.sentAt, now) || '—',
    queued: whenWords(r.createdAt, now) || '—',
    orderHint: [chmk, r.customerName || null].filter(Boolean).join(' · '),
    carrier: carrierWords(r),
    tracking: r.trackingNumber ?? 'No tracking number',
    shipped: whenWords(r.shippedAt, now) || '—',
    backoff: `Each failed try waits longer: 5 minutes, then twice as long each time, at most 12 hours. After ${r.maxAttempts} tries the upload stops until a person retries it.`,
    chmk,
    lines: r.items.map((it) => ({
      heading: [it.title || it.sku, it.variant].filter(Boolean).join(' · '),
      sku: it.sku,
      qty: `× ${it.quantity}`,
      image: it.thumbnailUrl,
    })),
    payloadNote: `Nexus stores what it sent and what ${name} answered for each try, but no read serves it to this screen yet.`,
  }
}

/** The rows J / K walk in the detail: the tab's rows on screen that have a detail, in the list's order. */
export function detailIds(rows: readonly TrackingRowView[]): string[] {
  return rows.filter((r) => r.hasDetails).map((r) => r.id)
}

/** Why the detail has nothing to show for `?upload=` (the row is not in the list on screen). */
export const DETAIL_NOT_HERE = 'This upload is not in the list on screen: it may have moved to another tab or page.'

// ── Keys ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface KeyHintLine { keyLabel: string; label: string; disabled?: boolean }

/**
 * The ONE key hint (pager InfoTip), board O23: "Keys: / Search · j Next row · k Previous row · x Tick the row · Enter Open
 * the details · r Retry · 1–4 Tabs · Esc Clear the ticks". A key that does nothing on this tab is left out.
 */
export function keyHints(tab: TrackingTab): KeyHintLine[] {
  return [
    { keyLabel: '/', label: 'Search' },
    { keyLabel: 'j', label: 'Next row' },
    { keyLabel: 'k', label: 'Previous row' },
    { keyLabel: 'x', label: 'Tick the row', disabled: !canTick(tab) },
    { keyLabel: 'Enter', label: tab === 'missing' ? 'Open the order' : 'Open the details' },
    { keyLabel: 'r', label: 'Retry', disabled: tab !== 'failed' },
    { keyLabel: '1–4', label: 'Tabs' },
    { keyLabel: 'Esc', label: 'Clear the ticks', disabled: !canTick(tab) },
  ]
}
