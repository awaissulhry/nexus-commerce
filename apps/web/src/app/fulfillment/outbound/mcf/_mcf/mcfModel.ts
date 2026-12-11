/**
 * Outbound › MCF orders — the pure model (boards O27McfOrders, O27McfOrdersPhone). Framework-free: the tests import it in
 * Node. The screen is `McfClient.tsx`; the API is `GET /api/stock/mcf?status=` (apps/api stock.routes.ts), and per row a
 * Sync (a read of the order at Amazon) and a Cancel (Amazon cancels; the order goes back to the warehouse, IT-MAIN).
 *
 *   tabs        All · Active · Complete · Cancelled, keys 1–4, `?tab=` (Active when the address names none)
 *   rows        mcfRowView: the order, the channel, Amazon's status in words, the lines, the Amazon ref and tracking
 *   asks        cancelWords: "Cancel 2 MCF orders at Amazon?" once for the ticked rows, with a line per order
 *   answers     syncNotice / cancelNotice: what Amazon said, per Amazon ref; an unknown outcome is said so
 */
import type { OrderLineItem } from '../../_lib/orderLineModel'
import { channelWords } from '../../_lib/outboundWords'

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'
export interface Notice { tone: Tone; title: string; description: string }

/** The list read polls as often as Tracking's: Amazon itself is read by the cron every 15 minutes. */
export const POLL_MS = 120_000
/** The API answers at most this many rows (stock.routes.ts caps `limit` at 500). */
export const READ_LIMIT = 500
export const READ_EVERY = 'Amazon is read every 15 minutes'

// ── Tabs ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type McfTab = 'all' | 'active' | 'complete' | 'cancelled'
export interface McfTabDef { id: McfTab; label: string; key: string; status: string }

export const MCF_TABS: readonly McfTabDef[] = [
  { id: 'all', label: 'All', key: '1', status: 'all' },
  { id: 'active', label: 'Active', key: '2', status: 'active' },
  { id: 'complete', label: 'Complete', key: '3', status: 'COMPLETE' },
  { id: 'cancelled', label: 'Cancelled', key: '4', status: 'CANCELLED' },
]
export const DEFAULT_TAB: McfTab = 'active'

/** The tab the address names (`?tab=`); Active when it names none or an unknown one. */
export function parseMcfTab(query: string): McfTab {
  const t = new URLSearchParams(query).get('tab')
  return MCF_TABS.some((d) => d.id === t) ? (t as McfTab) : DEFAULT_TAB
}

/** The address's query with `tab` set (left out for Active, the default); other keys (`order`) kept. */
export function withMcfTab(query: string, tab: McfTab): string {
  const p = new URLSearchParams(query)
  if (tab === DEFAULT_TAB) p.delete('tab')
  else p.set('tab', tab)
  const qs = p.toString()
  return qs ? `?${qs}` : ''
}

export function listQuery(tab: McfTab): string {
  const def = MCF_TABS.find((d) => d.id === tab) ?? MCF_TABS[1]
  return `status=${encodeURIComponent(def.status)}&limit=${READ_LIMIT}`
}

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One row of `GET /api/stock/mcf` (amazon-mcf.service.ts listMCFShipments), dates as JSON strings. */
export interface McfAnswerRow {
  id: string
  orderId: string
  channelOrderId: string
  channel: string
  amazonFulfillmentOrderId: string
  status: string
  trackingNumber: string | null
  carrier: string | null
  requestedAt: string
  lastSyncedAt: string | null
  lastError: string | null
  order?: { marketplace: string | null; customerName: string | null; isPrime?: boolean; isBusinessOrder?: boolean } | null
  items?: Array<{ sku: string; quantity: number; title: string | null; variant: string | null; thumbnailUrl: string | null }>
}
export interface McfAnswer { shipments: McfAnswerRow[] }

/** Amazon's fulfilment-order states, in the board's words and tones. */
const STATUS_WORDS: Record<string, { label: string; tone: Tone }> = {
  NEW: { label: 'New', tone: 'warning' },
  RECEIVED: { label: 'Received', tone: 'warning' },
  PLANNING: { label: 'Planning', tone: 'info' },
  PROCESSING: { label: 'Processing', tone: 'info' },
  COMPLETE: { label: 'Complete', tone: 'success' },
  COMPLETE_PARTIALLED: { label: 'Partly complete', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  UNFULFILLABLE: { label: 'Unfulfillable', tone: 'danger' },
  INVALID: { label: 'Invalid', tone: 'danger' },
}
const TERMINAL = new Set(['COMPLETE', 'COMPLETE_PARTIALLED', 'CANCELLED', 'UNFULFILLABLE', 'INVALID'])

export function statusWords(status: string): { label: string; tone: Tone } {
  return STATUS_WORDS[status] ?? { label: status, tone: 'neutral' }
}

/** Amazon may still cancel it: not finished, not cancelled. */
export const canCancel = (status: string): boolean => !TERMINAL.has(status)

const pad = (n: number) => String(n).padStart(2, '0')
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Today 10:30" or "Tue 8 Dec 18:07" (the board's words), '' when there is no time. */
export function whenWords(iso: string | null | undefined, now: number): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (sameDay(d, new Date(now))) return `Today ${hm(d)}`
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })} ${hm(d)}`
}

export interface McfRowView {
  id: string
  orderId: string
  orderNumber: string
  channel: string
  market: string | null
  /** "Shopify" · "eBay IT". */
  chmk: string
  buyer: string
  prime: boolean
  business: boolean
  lines: OrderLineItem[]
  status: { label: string; tone: Tone; code: string; sub: string }
  created: string
  ref: string
  trackingText: string
  canCancel: boolean
  /** "MCF-4460 · #4460 · GALE-JKT-BLK-L × 1 · Processing" (the confirm's line). */
  confirmLine: string
}

export function mcfRowView(r: McfAnswerRow, now: number): McfRowView {
  const st = statusWords(r.status)
  const read = whenWords(r.lastSyncedAt, now)
  const lines: OrderLineItem[] = (r.items ?? []).map((it) => ({ sku: it.sku, qty: it.quantity, title: it.title, variant: it.variant, image: it.thumbnailUrl }))
  const first = lines[0]
  const items = first ? `${first.sku} × ${first.qty}${lines.length > 1 ? ` +${lines.length - 1} more` : ''}` : 'no lines'
  return {
    id: r.id,
    orderId: r.orderId,
    orderNumber: r.channelOrderId,
    channel: r.channel,
    market: r.order?.marketplace ?? null,
    chmk: channelWords(r.channel, r.order?.marketplace),
    buyer: r.order?.customerName?.trim() || 'No buyer name',
    prime: !!r.order?.isPrime,
    business: !!r.order?.isBusinessOrder,
    lines,
    status: { ...st, code: r.status, sub: r.lastError || (read ? `Read ${read}` : 'Not read from Amazon yet') },
    created: whenWords(r.requestedAt, now),
    ref: r.amazonFulfillmentOrderId,
    trackingText: r.trackingNumber ? `${r.carrier ? `${r.carrier} · ` : ''}${r.trackingNumber}` : 'No tracking yet',
    canCancel: canCancel(r.status),
    confirmLine: `${r.amazonFulfillmentOrderId} · ${r.channelOrderId} · ${items} · ${st.label}`,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
export const mcfCount = (n: number) => plural(n, 'MCF order', 'MCF orders')

/** The toolbar's count; a full read says it shows the newest only. */
export function countWords(n: number): string {
  return n >= READ_LIMIT ? `The newest ${READ_LIMIT} MCF orders` : mcfCount(n)
}

export function emptyWords(tab: McfTab): { title: string; message: string } {
  return {
    title: 'No MCF orders here',
    message: tab === 'active' || tab === 'all'
      ? 'Orders Amazon ships from FBA stock for Shopify, eBay or Etsy show here.'
      : `No MCF order is ${tab === 'complete' ? 'complete' : 'cancelled'} yet.`,
  }
}

export interface KeyHintLine { keyLabel: string; label: string; disabled?: boolean }

/** The board's key line: "j Next row · k Previous row · x Tick the row · s Sync · 1–4 Tabs · Esc Clear the ticks". */
export function keyHints(canWrite: boolean): KeyHintLine[] {
  return [
    { keyLabel: 'j', label: 'Next row' },
    { keyLabel: 'k', label: 'Previous row' },
    { keyLabel: 'x', label: 'Tick the row' },
    { keyLabel: 's', label: 'Sync', disabled: !canWrite },
    { keyLabel: '1–4', label: 'Tabs' },
    { keyLabel: 'Esc', label: 'Clear the ticks' },
  ]
}

// ── Cancel at Amazon ─────────────────────────────────────────────────────────────────────────────────────────────────

export interface CancelWords { title: string; subtitle: string; lines: string[]; asides: string[]; confirm: string }

/** The one ask for the ticked rows (or a row's own Cancel…). Only rows Amazon may still cancel are asked about. */
export function cancelWords(rows: readonly McfRowView[]): CancelWords {
  const channels = [...new Set(rows.map((r) => r.chmk))].join(' and ')
  return {
    title: `Cancel ${mcfCount(rows.length)} at Amazon?`,
    subtitle: 'Amazon cancels only orders it has not started to prepare.',
    lines: rows.map((r) => r.confirmLine),
    asides: [
      `The ${channels} ${rows.length === 1 ? 'order stays' : 'orders stay'} open: ship ${rows.length === 1 ? 'it' : 'them'} from IT-MAIN or refund ${rows.length === 1 ? 'it' : 'them'} there. An order Amazon already prepares cannot be cancelled.`,
    ],
    confirm: 'Cancel at Amazon',
  }
}

/** One row's answer to Sync or Cancel. `unknown`: no answer reached the page (Amazon may or may not have acted). */
export type RowOutcome =
  | { id: string; ref: string; kind: 'ok'; status: string; changed?: boolean }
  | { id: string; ref: string; kind: 'refused'; reason: string }
  | { id: string; ref: string; kind: 'unknown'; reason: string }

const refs = (list: readonly RowOutcome[]) => list.map((o) => o.ref).join(', ')

export function cancelNotice(outcomes: readonly RowOutcome[], channels: string): Notice {
  const ok = outcomes.filter((o) => o.kind === 'ok' && o.status === 'CANCELLED')
  const done = outcomes.filter((o): o is Extract<RowOutcome, { kind: 'ok' }> => o.kind === 'ok' && o.status !== 'CANCELLED')
  const refused = outcomes.filter((o): o is Extract<RowOutcome, { kind: 'refused' }> => o.kind === 'refused')
  const unknown = outcomes.filter((o) => o.kind === 'unknown')
  const title = [
    ok.length ? `Cancelled at Amazon: ${refs(ok)}` : '',
    done.length ? `Not cancelled, Amazon already finished: ${done.map((o) => `${o.ref} (${statusWords(o.status).label.toLowerCase()})`).join(', ')}` : '',
    refused.length ? `Amazon refused: ${refs(refused)}` : '',
    unknown.length ? `Outcome unknown: ${refs(unknown)}` : '',
  ].filter(Boolean).join(' · ')
  const description = [
    ok.length ? `The ${channels} ${ok.length === 1 ? 'order stays' : 'orders stay'} open: ship ${ok.length === 1 ? 'it' : 'them'} from IT-MAIN or refund ${ok.length === 1 ? 'it' : 'them'} there.` : '',
    refused.length ? `${[...new Set(refused.map((o) => o.reason))].join(' ')} A refused order is already being prepared at the fulfilment centre and ships as planned; handle it as a return if the buyer does not want it.` : '',
    unknown.length ? 'No answer reached Nexus: Amazon may or may not have cancelled. Press Cancel… again on the same orders: it cannot cancel twice.' : '',
  ].filter(Boolean).join(' ')
  const tone: Tone = unknown.length || refused.length ? 'danger' : done.length ? 'warning' : 'success'
  return { tone, title: title || 'Nothing was cancelled', description: description || 'No order was sent to Amazon.' }
}

// ── Sync from Amazon ─────────────────────────────────────────────────────────────────────────────────────────────────

export function syncNotice(outcomes: readonly RowOutcome[]): Notice {
  const ok = outcomes.filter((o): o is Extract<RowOutcome, { kind: 'ok' }> => o.kind === 'ok')
  const bad = outcomes.filter((o): o is Exclude<RowOutcome, { kind: 'ok' }> => o.kind !== 'ok')
  const words = (o: Extract<RowOutcome, { kind: 'ok' }>) => `${o.ref} ${o.changed ? 'now' : 'still'} ${statusWords(o.status).label.toLowerCase()}`
  const changed = ok.some((o) => o.changed)
  const title = [
    ok.length ? `Read from Amazon: ${ok.map(words).join(', ')}` : '',
    bad.length ? `Not read: ${refs(bad)}` : '',
  ].filter(Boolean).join(' · ')
  const description = [
    ok.length ? (changed ? 'The list shows the new status.' : 'No change.') : '',
    bad.length ? [...new Set(bad.map((o) => o.reason))].join(' ') : '',
    `Nexus also reads Amazon every 15 minutes.`,
  ].filter(Boolean).join(' ')
  return { tone: bad.length ? (ok.length ? 'warning' : 'danger') : 'success', title, description }
}

/** Refresh's notice (board O27 `refresh`). */
export function refreshedNotice(now: number): Notice {
  return { tone: 'neutral', title: 'List read again', description: `As of ${whenWords(new Date(now).toISOString(), now)}. Nexus also reads Amazon every 15 minutes.` }
}
