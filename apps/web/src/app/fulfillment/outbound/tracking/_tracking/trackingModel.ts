/**
 * Outbound › Tracking to channels (plan U8, boards O23TrackingFailed · O24TrackingMissing · O23bTrackingStates; visual
 * pass 12-14) — the pure part of the list: the four channel cards, tabs, the address, the API queries, the row words
 * (tries as dots + the next try), what may be ticked, the confirm and result words, the notices and the key hint.
 * Framework-free: the tests read it in Node.
 *
 * Reads (apps/api/src/services/fulfillment/tracking-upload-read.service.ts):
 *   GET  /api/fulfillment/outbound/tracking-uploads          upload rows of a tab, `counts` for every tab, `mode` per channel
 *   GET  /api/fulfillment/outbound/tracking-uploads/missing  shipments that left with tracking and have no upload row
 * Writes: POST …/retry { ids } → { requeued, skipped } · POST …/send-missing { shipmentIds } → { queued, results }.
 */
import { whenInSentence, whenWords } from '../../../_lib/whenWords'
import { tonedWords } from '../../../_ui/statusTone'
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

/** One channel's uploads per status and its missing uploads (visual pass B2 `countsByChannel`). */
export type ChannelCounts = Omit<UploadCounts, 'sentToday'>

export interface UploadsAnswer {
  items: UploadRow[]
  total: number
  page: number
  pageSize: number
  counts: UploadCounts
  /**
   * Per channel the job serves, under the list's filters WITHOUT the channel (a card stays filled when another channel is
   * chosen). Absent on an older API: the cards then show the mode only, never a bar built from page rows.
   */
  countsByChannel?: Record<string, ChannelCounts>
  /** Per channel (AMAZON, EBAY, SHOPIFY, ETSY): `live`, `dry run (…)` or `off: nothing is sent (…)`. */
  mode: Record<string, string>
  /** The job's next run (its own schedule); null when its cron is off; absent on an older API. */
  nextRunAt?: string | null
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
  { id: 'pending', label: 'Waiting', key: '2', statuses: ['PENDING', 'IN_FLIGHT'] },
  { id: 'sent', label: 'Sent', key: '3', statuses: ['SUCCESS'] },
  { id: 'missing', label: 'Missing', key: '4', statuses: [] },
]

export const TRACKING_PAGE_SIZES = [50, 100, 200] as const
export const DEFAULT_PAGE_SIZE = 50
/** The channels the tracking job serves, in the board's order. */
export const TRACKING_CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY'] as const
/** How often the list reads itself again (the job runs every 2 minutes). */
export const POLL_MS = 120_000

export interface TrackingParams {
  tab: TrackingTab
  channel: string[]
  /** yyyy-mm-dd, '' = none. Queued from (upload tabs) or shipped from (Missing). */
  from: string
  to: string
  q: string
  page: number
  pageSize: number
  /** The upload whose detail is open (`?upload=`). */
  upload: string | null
}

export const DEFAULT_PARAMS: TrackingParams = {
  tab: 'failed', channel: [], from: '', to: '', q: '', page: 1, pageSize: DEFAULT_PAGE_SIZE, upload: null,
}

const OWN_KEYS = ['tab', 'channel', 'from', 'to', 'q', 'page', 'pageSize', 'upload'] as const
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
  if (state.upload) p.set('upload', state.upload)
  const qs = p.toString()
  return qs ? `?${qs}` : ''
}

/** Another tab: page 1, nothing open. */
export function switchTab(state: TrackingParams, tab: TrackingTab): TrackingParams {
  return { ...state, tab, page: 1, upload: null }
}

/** Clear: the channel, the dates and the search go; the tab stays. */
export function clearFilters(state: TrackingParams): TrackingParams {
  return { ...state, channel: [], from: '', to: '', q: '', page: 1 }
}

/** How many filters are on (Clear is held at 0). */
export function filtersOn(state: TrackingParams): number {
  return state.channel.length + (state.from ? 1 : 0) + (state.to ? 1 : 0) + (state.q ? 1 : 0)
}

/** A channel card's press: only that channel; pressed again, every channel. */
export function pressChannel(state: TrackingParams, channel: string): TrackingParams {
  const only = state.channel.length === 1 && state.channel[0] === channel
  return { ...state, channel: only ? [] : [channel], page: 1, upload: null }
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
 * `counts`, `countsByChannel` and `mode` are what the page needs from it there).
 */
export function uploadsQuery(state: TrackingParams): string {
  const p = common(state)
  if (state.tab === 'missing') {
    p.set('pageSize', '1')
    return p.toString()
  }
  p.set('status', tabDef(state.tab).statuses.join(','))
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

// ── Counts: tabs ─────────────────────────────────────────────────────────────────────────────────────────────────────────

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

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const STATUS_WORDS = tonedWords<UploadStatus | 'MISSING'>({
  FAILED: 'Failed', DEAD_LETTER: 'Stopped', PENDING: 'Waiting', IN_FLIGHT: 'Sending', SUCCESS: 'Sent', MISSING: 'Not sent',
})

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
export const ETSY_ONCE = { label: 'Final once sent', tip: 'Etsy keeps the first tracking number it gets. It cannot be changed after that.' } as const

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
  /** An upload's tries as dots (CountMeter) and its next try; null on a missing shipment (a status tag there). */
  tries: TriesView | null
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

/** A next try sooner than this is a live countdown ("next try in 4 min"); later, its time in words. */
export const NEXT_TRY_COUNTDOWN_MS = 60 * 60_000

/**
 * Board O23 Status cell: tries as dots (used = filled) and the next try. Stopped (DEAD_LETTER) = "Gave up" in danger
 * words, "8 of 8 tries, no more"; sent = green dots, no next try. The last try sits in the tooltip.
 */
export interface TriesView {
  used: number
  max: number
  gaveUp: boolean
  tone: 'good' | 'neutral' | 'bad'
  /** "3 of 8 tries" / "8 of 8 tries · gave up" — the meter's spoken value. */
  text: string
  /** The next try as an instant for a Countdown (within the hour). */
  countdownTo: string | null
  /** The next try in words, when it is not a countdown ("next try Tue 15 Dec 09:00", "8 of 8 tries, no more"). */
  sub: string | null
  /** "Last try Today 10:00" / "No try yet". */
  tip: string
}

/** The words for a channel switched off on this server, where a row or the detail would name its next try. */
export const OFF_NO_TRY = 'Off · nothing sent here'

/** True when the API reads the channel's switch as off on this server (`mode` "off …"). */
export function channelOff(mode: Record<string, string> | null | undefined, channel: string): boolean {
  return !!mode?.[channel]?.startsWith('off')
}

/** Why nothing leaves for this channel now, for a window that sends; null = its switch is on, or nobody said. */
export function notLiveWords(mode: Record<string, string> | null | undefined, channel: string): string | null {
  const name = channelWords(channel, null)
  if (channelOff(mode, channel)) return `Sending to ${name} is switched off on this server: the upload waits, and nothing leaves until it is on.`
  return mode?.[channel]?.startsWith('dry run') ? `Sending to ${name} is a dry run on this server: nothing reaches ${name}.` : null
}

/**
 * `off`: the channel's switch is off on this server (audit V, honest UI): no next try is named, the row says nothing is
 * sent (the card above says "Not sent on this server").
 */
export function triesView(r: Pick<UploadRow, 'status' | 'attemptCount' | 'maxAttempts' | 'nextAttemptAt' | 'lastAttemptedAt'>, now: number, off = false): TriesView {
  const gaveUp = r.status === 'DEAD_LETTER'
  const sent = r.status === 'SUCCESS'
  const used = Math.max(0, Math.min(r.attemptCount, r.maxAttempts))
  const nextAt = !sent && !gaveUp && !off && r.nextAttemptAt ? Date.parse(r.nextAttemptAt) : NaN
  const soon = Number.isFinite(nextAt) && nextAt - now <= NEXT_TRY_COUNTDOWN_MS
  return {
    used,
    max: r.maxAttempts,
    gaveUp,
    tone: gaveUp ? 'bad' : sent ? 'good' : 'neutral',
    text: gaveUp ? `${r.attemptCount} of ${r.maxAttempts} tries · gave up` : `${r.attemptCount} of ${r.maxAttempts} tries`,
    countdownTo: soon ? new Date(nextAt).toISOString() : null,
    sub: gaveUp
      ? `${r.attemptCount} of ${r.maxAttempts} tries, no more`
      : off && !sent ? OFF_NO_TRY
        : Number.isFinite(nextAt) && !soon ? `next try ${whenWords(r.nextAttemptAt, { now })}` : null,
    tip: r.lastAttemptedAt ? `Last try ${whenWords(r.lastAttemptedAt, { now })}` : 'No try yet',
  }
}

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

export function uploadRowView(r: UploadRow, tab: TrackingTab, now: number, mode?: Record<string, string> | null): TrackingRowView {
  const w = STATUS_WORDS[r.status]
  const carrier = carrierWords(r)
  const chmk = channelWords(r.channel, r.marketplace)
  // Board O23: the next try moved into the Status cell (dots + countdown); this column keeps the error and the last try.
  const a = tab === 'sent'
    ? { text: whenWords(r.sentAt, { now }), sub: `queued ${whenWords(r.createdAt, { now })}` }
    : { text: r.lastError || '—', sub: r.lastAttemptedAt ? `last try ${whenWords(r.lastAttemptedAt, { now })}` : 'no try yet' }
  return {
    id: r.id,
    kind: 'upload',
    orderId: r.orderId,
    orderNumber: r.channelOrderId ?? 'No order number',
    orderSub: orderSubOf(r.channel, r.marketplace, r.customerName),
    channel: r.channel,
    market: r.marketplace,
    chmk,
    fulfilment: r.fulfilment,
    prime: r.isPrime,
    business: r.isBusinessOrder,
    etsy: r.channel === 'ETSY',
    lines: linesOf(r.items),
    carrier,
    tracking: r.trackingNumber ?? 'No tracking number',
    status: { label: w.label, tone: w.tone, sub: `${r.attemptCount} of ${r.maxAttempts} tries` },
    tries: triesView(r, now, channelOff(mode, r.channel)),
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
    fulfilment: r.fulfilment ?? null,
    prime: !!r.isPrime,
    business: !!r.isBusinessOrder,
    etsy: r.channel === 'ETSY',
    lines: linesOf(r.items),
    carrier,
    tracking: r.trackingNumber ?? 'No tracking number',
    status: { label: w.label, tone: w.tone, sub: `${SHIP_WORDS[r.shipmentStatus] ?? r.shipmentStatus} · ${r.trackingNumber ? 'no upload' : 'type its number in the order'}` },
    tries: null,
    a: { text: whenWords(r.shippedAt ?? r.createdAt, { now }), sub: 'no upload yet' },
    canRetry: false,
    // Without a number there is nothing to send: the order's Parcels tab takes it, also now, and sends it.
    canSend: !!r.trackingNumber,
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

/** "2 uploads" / "2 shipments". */
export function countWords(tab: TrackingTab, total: number): string {
  return tab === 'missing' ? plural(total, 'shipment', 'shipments') : plural(total, 'upload', 'uploads')
}

/** The pager's muted count ("2 uploads"). */
export function footWords(tab: TrackingTab, total: number): string {
  return tab === 'missing' ? plural(total, 'shipment', 'shipments') : plural(total, 'upload', 'uploads')
}

/** The empty card per tab (board O23 `emptyTitle` / `emptyMsg`). `counts`: "all arrived" is said only when nothing waits and nothing is missing on the other tabs. */
export function emptyWords(tab: TrackingTab, counts?: UploadCounts | null): { title: string; message: string } {
  const title = tab === 'failed' ? 'No failed uploads' : tab === 'missing' ? 'Nothing missing' : tab === 'pending' ? 'Nothing waiting' : 'Nothing sent in this window'
  if (tab === 'missing') return { title, message: 'Every shipped parcel with a tracking number has an upload.' }
  const [missing, waiting, failed] = (['missing', 'pending', 'failed'] as const).map((other) => (other === tab ? 0 : tabCount(counts, other) ?? 0))
  const open = [missing ? `${plural(missing, 'parcel was', 'parcels were')} never sent: open Missing.` : null, failed ? `${plural(failed, 'number', 'numbers')} did not arrive: open Failed.` : null, waiting ? `${plural(waiting, 'number still waits', 'numbers still wait')}: open Waiting.` : null]
  return { title, message: open.filter(Boolean).join(' ') || 'Every tracking number reached its channel.' }
}

/** The date chip: "Queued" on the upload tabs, "Shipped" on Missing (a from–to window). */
export function dateLabel(tab: TrackingTab): string {
  return tab === 'missing' ? 'Shipped' : 'Queued'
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
    subtitle: 'Nexus sends each one to its channel again, within 2 minutes.',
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
    subtitle: 'Nexus sends each one to its channel within 2 minutes.',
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
  const d = `Nexus sends ${ok === 1 ? 'it' : 'them'} within 2 minutes. Many go one after the other. The tries count again from 0.`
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
  const d = 'They show in Waiting until the channel accepts them.'
  return {
    tone: 'success',
    title: `${plural(ok, 'tracking number', 'tracking numbers')} queued for the channel`,
    description: skipped.length ? `${d} ${skippedWords(skipped)}` : d,
  }
}

/** Refresh's notice (board O23 `refresh`). */
export function refreshedNotice(now: number): Notice {
  return { tone: 'neutral', title: 'List read again', description: `Counts and rows are as of ${whenWords(now, { now })}.` }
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
      description: `Nothing was sent and no try was counted.${next ? ` The next try is at ${whenInSentence(next, { now })};` : ''} the job keeps to each account's limit.`,
    }
  })
}

// ── The four channel cards (board O23, states O23b) ───────────────────────────────────────────────────────────────

export type ChannelSegId = 'sent' | 'waiting' | 'failed' | 'missing'

export interface ChannelSeg { id: ChannelSegId; label: string; value: number; tone: 'good' | 'neutral' | 'bad' | 'warn' }

export interface ChannelCardView {
  channel: string
  name: string
  mode: { label: string; tone: Tone }
  /** Dry run or off: a warning edge, and the switch's words in the info icon. */
  warn: boolean
  tip: string | null
  /** Off: nothing is sent on this server (no "next run"). */
  off: boolean
  pressed: boolean
  /** The press's name: "eBay, live: 1 sent, 2 failed, 1 missing. Show only eBay". */
  pressLabel: string
  /** `bar` (the counts), `empty` (none in the window), `loading`, `unread` (counts not read: the mode only). */
  state: 'bar' | 'empty' | 'loading' | 'unread'
  /** The parts with something (the legend lists only those, as drawn). */
  segments: ChannelSeg[]
  /** The bar's name: "eBay uploads since 1 Dec: 1 sent, 2 failed". */
  barLabel: string
  /** "Nothing queued since 1 Dec". */
  emptyWords: string
}

const SEGS: readonly { id: ChannelSegId; label: string; tone: ChannelSeg['tone']; of: (c: ChannelCounts) => number }[] = [
  { id: 'sent', label: 'Sent', tone: 'good', of: (c) => c.sent },
  { id: 'waiting', label: 'Waiting', tone: 'neutral', of: (c) => c.pending + c.inFlight },
  { id: 'failed', label: 'Failed', tone: 'bad', of: (c) => c.failed + c.dead },
  { id: 'missing', label: 'Missing', tone: 'warn', of: (c) => c.missing },
]

/** The loading legend (board O23b "Loading": Sent … · Failed …). */
export const LOADING_SEGS: readonly ChannelSeg[] = [
  { id: 'sent', label: 'Sent', value: 0, tone: 'good' },
  { id: 'failed', label: 'Failed', value: 0, tone: 'bad' },
]

/** "since 1 Dec" from the Queued-from day; '' without one. */
function sinceWords(from: string): string {
  if (!from) return ''
  const [y, m, d] = from.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d))
  return ` since ${day.getUTCDate()} ${day.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`
}

/** A channel's mode from the API's own reading of its switch. */
function modeOf(raw: string | undefined, name: string): { label: string; tone: Tone; warn: boolean; off: boolean; tip: string | null } {
  if (raw === 'live') return { label: 'Live', tone: 'success', warn: false, off: false, tip: null }
  if (raw?.startsWith('dry run')) {
    return { label: 'Dry run', tone: 'warning', warn: true, off: false, tip: `${name}: dry run on this server. Each upload is built and logged, nothing reaches ${name}.` }
  }
  if (raw?.startsWith('off')) {
    // R-V4: plain words only, never the switch's code name.
    return {
      label: 'Off', tone: 'neutral', warn: true, off: true,
      tip: `${name}: nothing is sent on this server. Sending ship confirmations to ${name} is switched off here. Each ${name} try fails with “Nothing was sent” and waits longer, until the switch is on or the tries run out.`,
    }
  }
  return { label: raw ?? 'Not read', tone: 'neutral', warn: !!raw, off: false, tip: raw ?? null }
}

/**
 * The four cards, one per channel the job serves: its mode (Live / Dry run / Off) and its uploads per status in the
 * list's window as a bar. `status`: the upload read's state; a read that answered without `countsByChannel` (an older
 * API) is `unread` — the mode only, never a bar built from the rows on the page.
 */
export function channelCards(
  answer: Pick<UploadsAnswer, 'countsByChannel' | 'mode'> | null,
  state: Pick<TrackingParams, 'channel' | 'from'>,
  status: 'loading' | 'ready' | 'failed',
): ChannelCardView[] {
  const since = sinceWords(state.from)
  return TRACKING_CHANNELS.map((c) => {
    const name = channelWords(c, null)
    const mode = modeOf(answer?.mode?.[c], name)
    const counts = status === 'ready' ? answer?.countsByChannel?.[c] : undefined
    const segments = counts ? SEGS.map((g) => ({ id: g.id, label: g.label, tone: g.tone, value: g.of(counts) })).filter((g) => g.value > 0) : []
    const cardState: ChannelCardView['state'] = status === 'loading' ? 'loading' : !counts ? 'unread' : segments.length ? 'bar' : 'empty'
    const words = segments.map((g) => `${g.value} ${g.label.toLowerCase()}`).join(', ')
    const pressed = state.channel.length === 1 && state.channel[0] === c
    const what = cardState === 'loading' ? 'loading' : cardState === 'unread' ? 'counts not read' : words || `nothing queued${since}`
    return {
      channel: c,
      name,
      mode: { label: mode.label, tone: mode.tone },
      warn: mode.warn,
      tip: mode.tip,
      off: mode.off,
      pressed,
      pressLabel: `${name}, ${mode.label.toLowerCase()}: ${what}. ${pressed ? 'Show every channel' : `Show only ${name}`}`,
      state: cardState,
      segments,
      barLabel: `${name} uploads${since}: ${words || 'none'}`,
      emptyWords: `Nothing queued${since}`,
    }
  })
}

/** Board O23b "Counts not read": the card's one line. */
export const COUNTS_NOT_READ = 'Counts not read · the list still works'

// ── Phone cards (board O23TrackingFailedPhone) ───────────────────────────────────────────────────────────────────────

/** A card's text line: the tab's own column ("eBay refused the carrier name…"); the tries follow as dots. */
export function cardLastLine(row: TrackingRowView): string {
  return row.a.text
}

// ── The upload's detail (board O24bTrackingDetail) ──────────────────────────────────────────────────────────────────

export type DetailTab = 'overview' | 'items' | 'payload'

export interface DetailTabDef { id: DetailTab; label: string }

/** Overview · Items · Request and answer (a read of its own, trackingAnswer.ts). */
export const DETAIL_TABS: readonly DetailTabDef[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'items', label: 'Items' },
  { id: 'payload', label: 'Request and answer' },
]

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
  /** Failed or stopped: "Send another carrier name" shows. */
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
}

/** "live" / "dry run" / "off" for one channel, from the answer's `mode`. */
export function sendingToWords(mode: Record<string, string> | null | undefined, channel: string): { label: string; value: string; tone: Tone } | null {
  const tag = modeTags(mode).find((t) => t.channel === channel)
  if (!tag) return null
  const name = channelWords(channel, null)
  // The card pills' case ("Live" / "Dry run" / "Off"), audit V.
  const value = tag.label.slice(name.length + 3)
  return { label: `Sending to ${name}`, value: value.charAt(0).toUpperCase() + value.slice(1), tone: tag.tone }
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
    lastTry: r.lastAttemptedAt ? whenWords(r.lastAttemptedAt, { now }) : 'No try yet',
    nextTry: channelOff(mode, r.channel) && r.status !== 'SUCCESS' && r.status !== 'DEAD_LETTER' ? OFF_NO_TRY : whenWords(r.nextAttemptAt, { now }),
    accepted: whenWords(r.sentAt, { now }),
    queued: whenWords(r.createdAt, { now }),
    orderHint: [chmk, r.customerName || null].filter(Boolean).join(' · '),
    carrier: carrierWords(r),
    tracking: r.trackingNumber ?? 'No tracking number',
    shipped: whenWords(r.shippedAt, { now }),
    backoff: `Each failed try waits longer: 5 minutes, then twice as long each time, at most 12 hours. After ${r.maxAttempts} tries the upload stops until a person retries it.`,
    chmk,
    lines: r.items.map((it) => ({
      heading: [it.title || it.sku, it.variant].filter(Boolean).join(' · '),
      sku: it.sku,
      qty: `× ${it.quantity}`,
      image: it.thumbnailUrl,
    })),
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
