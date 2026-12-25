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
import { commandConflictMessage, keepsKey, type CommandConflict } from '@/lib/command-key'
import { needsPermission } from '../../../_lib/heldWords'
import type { OrderLineItem } from '../../_lib/orderLineModel'
import { STATE_NAMES, channelWords } from '../../_lib/outboundWords'
import { whenWords } from '../../../_lib/whenWords'
import { tonedWords } from '../../../_ui/statusTone'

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
  // A status the new tab cannot hold lets go (board O27: the bar's filter).
  const g = parseStatusGroup(query)
  if (g && !tabHolds(tab, g)) p.delete('status')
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
/** `counts` (visual pass, B2): per status over every MCF shipment, whatever the status filter. */
export interface McfCounts { byStatus: Record<string, number>; active: number; done: number; problem: number; total: number }
export interface McfAnswer { shipments: McfAnswerRow[]; counts?: McfCounts | null }

/** Amazon's fulfilment-order states, in the board's words and tones. */
const STATUS_WORDS: Record<string, { label: string; tone: Tone }> = tonedWords({
  SENDING: 'Asking Amazon', NEW: 'New', RECEIVED: 'Received', PLANNING: 'Planning', PROCESSING: 'Processing', COMPLETE: 'Complete',
  COMPLETE_PARTIALLED: 'Partly complete', CANCELLED: 'Cancelled', UNFULFILLABLE: 'Unfulfillable', INVALID: 'Invalid',
})
const TERMINAL = new Set(['COMPLETE', 'COMPLETE_PARTIALLED', 'CANCELLED', 'UNFULFILLABLE', 'INVALID'])

export function statusWords(status: string): { label: string; tone: Tone } {
  return STATUS_WORDS[status] ?? { label: status, tone: 'neutral' }
}

/** Amazon may still cancel it: not finished, not cancelled. */
export const canCancel = (status: string): boolean => !TERMINAL.has(status)

// ── Amazon's steps (visual pass, boards O27 / O27Phone) ─────────────────────────────────────────────────────────────

/** The five steps an MCF order goes through at Amazon; a stopped order ends in its red end instead of Complete. */
export const MCF_STEPS: readonly { id: string; label: string }[] = [
  { id: 'NEW', label: 'New' }, { id: 'RECEIVED', label: 'Received' }, { id: 'PLANNING', label: 'Planning' },
  { id: 'PROCESSING', label: 'Processing' }, { id: 'COMPLETE', label: 'Complete' },
]
/** The red end: Amazon will not ship it. */
export const STOPPED = new Set(['CANCELLED', 'UNFULFILLABLE', 'INVALID'])
export type StatusGroup = 'NEW' | 'RECEIVED' | 'PLANNING' | 'PROCESSING' | 'COMPLETE' | 'stopped'
export const STATUS_GROUPS: readonly StatusGroup[] = ['NEW', 'RECEIVED', 'PLANNING', 'PROCESSING', 'COMPLETE', 'stopped']

/** A status's group on the bar: Partly complete counts as Complete; Cancelled, Unfulfillable and Invalid as Stopped. */
export function groupOf(status: string): StatusGroup | null {
  if (status === 'COMPLETE_PARTIALLED') return 'COMPLETE'
  // Amazon was asked, and its yes is not here yet.
  if (status === 'SENDING') return 'NEW'
  if (STOPPED.has(status)) return 'stopped'
  return (STATUS_GROUPS as readonly string[]).includes(status) ? status as StatusGroup : null
}

/** The status the address names (`?status=`), or null. */
export function parseStatusGroup(query: string): StatusGroup | null {
  const v = new URLSearchParams(query).get('status')
  return v && (STATUS_GROUPS as readonly string[]).includes(v) ? v as StatusGroup : null
}

/** The query with `status` set (null removes it) and, when the tab cannot hold that status, the All tab. */
export function withStatusGroup(query: string, group: StatusGroup | null, tab: McfTab): string {
  const p = new URLSearchParams(query)
  if (group) {
    p.set('status', group)
    if (!tabHolds(tab, group)) p.set('tab', 'all')
  } else p.delete('status')
  const qs = p.toString()
  return qs ? `?${qs}` : ''
}

/** Whether a tab's read can hold a status group (Active: not finished; Complete: COMPLETE only; Cancelled: CANCELLED). */
export function tabHolds(tab: McfTab, group: StatusGroup): boolean {
  if (tab === 'all') return true
  if (tab === 'active') return group !== 'COMPLETE' && group !== 'stopped'
  if (tab === 'complete') return group === 'COMPLETE'
  return group === 'stopped'
}

/** The rows of a status group (null = all). */
export const rowsOfGroup = <T extends { status: { code: string } }>(rows: readonly T[], group: StatusGroup | null): T[] =>
  group ? rows.filter((r) => groupOf(r.status.code) === group) : [...rows]

/** A tab's count from `counts` (null before the read or from an API without counts). */
export function tabCount(tab: McfTab, c: McfCounts | null | undefined): number | null {
  if (!c) return null
  if (tab === 'all') return c.total
  if (tab === 'active') return c.active
  if (tab === 'complete') return c.byStatus.COMPLETE ?? 0
  return c.byStatus.CANCELLED ?? 0
}

export interface StatusSegment { id: StatusGroup; label: string; value: number; tone: 'seq-2' | 'seq-3' | 'seq-4' | 'seq-5' | 'good' | 'bad' }
const SEGMENT_TONE: Record<StatusGroup, StatusSegment['tone']> = {
  NEW: 'seq-2', RECEIVED: 'seq-3', PLANNING: 'seq-4', PROCESSING: 'seq-5', COMPLETE: 'good', stopped: 'bad',
}

/** The status bar (board O27 "At Amazon"): each group's count over every MCF order; Stopped is the red end. */
export function statusSegments(c: McfCounts): StatusSegment[] {
  const n = (code: string) => c.byStatus[code] ?? 0
  return STATUS_GROUPS.map((g) => ({
    id: g,
    label: g === 'stopped' ? 'Stopped' : MCF_STEPS.find((x) => x.id === g)!.label,
    value: g === 'stopped' ? n('CANCELLED') + n('UNFULFILLABLE') + n('INVALID') : g === 'COMPLETE' ? n('COMPLETE') + n('COMPLETE_PARTIALLED') : n(g),
    tone: SEGMENT_TONE[g],
  }))
}

/** "3 MCF orders · 2 active". */
export const statusSummary = (c: McfCounts): string => `${mcfCount(c.total)} · ${c.active} active`

export interface StepView { id: string; label: string; state: 'done' | 'current' | 'todo' | 'skipped'; late?: string; since?: string }

/**
 * A row's line through Amazon's steps: the steps before its status done, its status current, the rest to come. A
 * stopped order: its word ("Cancelled") as the red end after the steps, which are not known (skipped). The current step
 * says when it was read ("read Today 10:30"), or "not read yet".
 */
export function stepLine(code: string, readWords: string): StepView[] {
  const since = readWords ? `read ${readWords}` : 'not read yet'
  if (STOPPED.has(code)) {
    return [
      ...MCF_STEPS.slice(0, 4).map((x) => ({ id: x.id, label: x.label, state: 'skipped' as const })),
      { id: code, label: statusWords(code).label, state: 'current', late: statusWords(code).label, since },
    ]
  }
  const at = MCF_STEPS.findIndex((x) => x.id === (code === 'COMPLETE_PARTIALLED' ? 'COMPLETE' : code))
  return MCF_STEPS.map((x, i) => ({
    id: x.id,
    label: i === at && code === 'COMPLETE_PARTIALLED' ? 'Partly complete' : x.label,
    state: at < 0 ? 'todo' : i < at ? 'done' : i === at ? 'current' : 'todo',
    ...(i === at ? { since } : {}),
  }))
}

/** The newest Amazon read among the rows (ISO), or null when none was read. */
export function newestRead(rows: readonly { lastSyncedAt: string | null }[]): string | null {
  let best: string | null = null
  for (const r of rows) if (r.lastSyncedAt && (!best || r.lastSyncedAt > best)) best = r.lastSyncedAt
  return best
}
/** The cron's step (READ_EVERY): the next read is due this long after the newest. */
export const READ_EVERY_MS = 15 * 60_000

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
  /** The row's line through Amazon's steps (board O27). */
  steps: StepView[]
  /** Amazon gave a tracking number. */
  tracked: boolean
  created: string
  /** When the order was sent to Amazon (ISO), for the sort; null when not known. */
  createdAt: string | null
  ref: string
  trackingText: string
  canCancel: boolean
  /** "MCF-4460 · #4460 · GALE-JKT-BLK-L × 1 · Processing" (the confirm's line). */
  confirmLine: string
}

export function mcfRowView(r: McfAnswerRow, now: number): McfRowView {
  const st = statusWords(r.status)
  const read = r.lastSyncedAt ? whenWords(r.lastSyncedAt, { now }) : ''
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
    steps: stepLine(r.status, read),
    tracked: !!r.trackingNumber,
    created: r.requestedAt ? whenWords(r.requestedAt, { now }) : '',
    createdAt: r.requestedAt ?? null,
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

/**
 * One row's answer to Sync or Cancel.
 *   ok        Nexus answered 200 with the order's status
 *   refused   Amazon said no (cancel: code AMAZON_REFUSED; sync: any refusal, said "Not read")
 *   handback  Amazon cancelled, Nexus could not hand the order back to the warehouse (code HANDBACK_FAILED)
 *   notSent   Nexus refused before Amazon said anything (a permission, a gone order, a key conflict, not configured)
 *   unknown   no answer reached the page, or the earlier press still runs: Amazon may or may not have acted
 */
export type RowOutcome =
  | { id: string; ref: string; kind: 'ok'; status: string; changed?: boolean }
  | { id: string; ref: string; kind: 'refused' | 'handback' | 'notSent' | 'unknown'; reason: string }

/** What `sendCommand` gave back for one order's cancel; `thrown` when no answer arrived at all. */
export interface CancelAnswer {
  status: number
  body: { status?: string; error?: string; code?: string } | null
  conflict: CommandConflict | null
  thrown?: string
}

/**
 * One order's cancel answer → its outcome, and whether its key must be kept (the outcome is unknown: the same press
 * again must send the same key and body, so it cannot cancel twice).
 */
export function cancelOutcome(row: { id: string; ref: string }, a: CancelAnswer): { outcome: RowOutcome; keepKey: boolean } {
  const base = { id: row.id, ref: row.ref }
  if (a.thrown !== undefined) return { outcome: { ...base, kind: 'unknown', reason: a.thrown || 'No answer.' }, keepKey: true }
  if (a.conflict === 'running') return { outcome: { ...base, kind: 'unknown', reason: commandConflictMessage('running', 'cancel') }, keepKey: true }
  if (keepsKey(a.status, a.body)) return { outcome: { ...base, kind: 'unknown', reason: `Nexus answered ${a.status}.` }, keepKey: true }
  if (a.conflict === 'reused') return { outcome: { ...base, kind: 'notSent', reason: commandConflictMessage('reused', 'cancel') }, keepKey: false }
  if (a.status >= 200 && a.status < 300 && a.body?.status) return { outcome: { ...base, kind: 'ok', status: a.body.status }, keepKey: false }
  const reason = a.body?.error ?? `Nexus answered ${a.status}.`
  if (a.status === 400 && a.body?.code === 'AMAZON_REFUSED') return { outcome: { ...base, kind: 'refused', reason }, keepKey: false }
  if (a.status === 400 && a.body?.code === 'HANDBACK_FAILED') return { outcome: { ...base, kind: 'handback', reason }, keepKey: false }
  if (a.status === 403) return { outcome: { ...base, kind: 'notSent', reason: needsPermission('Adjust inventory', 'cancel MCF orders') }, keepKey: false }
  if (a.status === 404) return { outcome: { ...base, kind: 'notSent', reason: 'Nexus has no such MCF order any more.' }, keepKey: false }
  return { outcome: { ...base, kind: 'notSent', reason }, keepKey: false }
}

const refs = (list: readonly RowOutcome[]) => list.map((o) => o.ref).join(', ')
const reasons = (list: readonly RowOutcome[]) => [...new Set(list.map((o) => ('reason' in o ? o.reason : '')))].filter(Boolean).join(' ')

/** The notice after Cancel at Amazon. `rows`: the asked orders (their channel words, for the ones Amazon cancelled). */
export function cancelNotice(outcomes: readonly RowOutcome[], rows: readonly { id: string; chmk: string }[]): Notice {
  const ok = outcomes.filter((o) => o.kind === 'ok' && o.status === 'CANCELLED')
  const done = outcomes.filter((o): o is Extract<RowOutcome, { kind: 'ok' }> => o.kind === 'ok' && o.status !== 'CANCELLED')
  const by = (kind: RowOutcome['kind']) => outcomes.filter((o) => o.kind === kind)
  const refused = by('refused'), handback = by('handback'), notSent = by('notSent'), unknown = by('unknown')
  const channels = [...new Set(rows.filter((r) => ok.some((o) => o.id === r.id)).map((r) => r.chmk))].join(' and ')
  const title = [
    ok.length ? `Cancelled at Amazon: ${refs(ok)}` : '',
    handback.length ? `Cancelled at Amazon, not handed back: ${refs(handback)}` : '',
    done.length ? `Not cancelled, Amazon already finished: ${done.map((o) => `${o.ref} (${statusWords(o.status).label.toLowerCase()})`).join(', ')}` : '',
    refused.length ? `Amazon refused: ${refs(refused)}` : '',
    notSent.length ? `Not sent: ${refs(notSent)}` : '',
    unknown.length ? `Outcome unknown: ${refs(unknown)}` : '',
  ].filter(Boolean).join(' · ')
  const description = [
    ok.length ? `The ${channels} ${ok.length === 1 ? 'order stays' : 'orders stay'} open: ship ${ok.length === 1 ? 'it' : 'them'} from IT-MAIN or refund ${ok.length === 1 ? 'it' : 'them'} there.` : '',
    handback.length ? `Nexus could not hand ${handback.length === 1 ? 'it' : 'them'} back: ${reasons(handback)} Check the order in the ship queue.` : '',
    refused.length ? `${reasons(refused)} A refused order is already being prepared at the fulfilment centre and ships as planned; handle it as a return if the buyer does not want it.` : '',
    notSent.length ? `Nothing was sent to Amazon for ${notSent.length === 1 ? 'it' : 'them'}: ${reasons(notSent)}` : '',
    unknown.length ? 'No answer reached Nexus: Amazon may or may not have cancelled. Press Cancel… again on the same orders: it cannot cancel twice.' : '',
  ].filter(Boolean).join(' ')
  const tone: Tone = unknown.length || refused.length || handback.length ? 'danger' : done.length || notSent.length ? 'warning' : 'success'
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
  return { tone: 'neutral', title: 'List read again', description: `As of ${whenWords(now, { now })}. Nexus also reads Amazon every 15 minutes.` }
}

// ── The toolbar's filters (R-V10, board V02FilterChips): search · Channel ▾ · Sort · Clear; a phone keeps one "Filters (n)" ──

export type McfSort = 'newest' | 'oldest'
export interface McfFilters { q: string; channel: string[]; sort: McfSort }

/** `?q=…&channel=SHOPIFY,EBAY&sort=oldest` → the filters; Newest first is the default and left out of the address. */
export function parseMcfFilters(query: string): McfFilters {
  const p = new URLSearchParams(query)
  return {
    q: p.get('q') ?? '',
    channel: (p.get('channel') ?? '').split(',').map((c) => c.trim()).filter(Boolean),
    sort: p.get('sort') === 'oldest' ? 'oldest' : 'newest',
  }
}

/** The address's query with the filters set (an empty one left out); other keys (`tab`, `status`, `order`) kept. */
export function withMcfFilters(query: string, f: McfFilters): string {
  const p = new URLSearchParams(query)
  const q = f.q.trim()
  if (q) p.set('q', q)
  else p.delete('q')
  if (f.channel.length) p.set('channel', f.channel.join(','))
  else p.delete('channel')
  if (f.sort === 'oldest') p.set('sort', 'oldest')
  else p.delete('sort')
  const qs = p.toString()
  return qs ? `?${qs}` : ''
}

/** How many filters are on (the chips' Clear, the phone's "Filters (n)"): the search counts as one. */
export const mcfFiltersOn = (f: McfFilters): number => (f.q.trim() ? 1 : 0) + (f.channel.length ? 1 : 0)

/** The Channel chip's choices: the channels the rows hold, each with its count ("Shopify 2"). */
export function channelOptions(rows: readonly McfRowView[]): { value: string; label: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const r of rows) counts.set(r.channel, (counts.get(r.channel) ?? 0) + 1)
  return [...counts].map(([value, count]) => ({ value, label: channelWords(value), count })).sort((a, b) => a.label.localeCompare(b.label))
}

/** The Sort chip (R-V3: the default reads "Newest ↓"). */
export const MCF_SORT_OPTIONS = [
  { value: 'newest', label: 'Newest first', short: STATE_NAMES.sortNewest },
  { value: 'oldest', label: 'Oldest first', short: 'Oldest ↑' },
] as const

/** The rows the filters keep, in the sort's order. The search matches the order, buyer, Amazon ref, SKU and tracking. */
export function filterMcfRows(rows: readonly McfRowView[], f: McfFilters): McfRowView[] {
  const q = f.q.trim().toLowerCase()
  const kept = rows.filter((r) => (!f.channel.length || f.channel.includes(r.channel))
    && (!q || [r.orderNumber, r.buyer, r.ref, r.trackingText, ...r.lines.map((l) => l.sku)].some((v) => v.toLowerCase().includes(q))))
  const at = (r: McfRowView) => (r.createdAt ? Date.parse(r.createdAt) : 0)
  return kept.sort((a, b) => (f.sort === 'oldest' ? at(a) - at(b) : at(b) - at(a)))
}
