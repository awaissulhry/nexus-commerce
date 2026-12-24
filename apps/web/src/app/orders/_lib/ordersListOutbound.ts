/**
 * Orders › All orders (Outbound v2 U17; boards O33OrdersList, O33OrdersListPhone) — the list's words and rules, pure:
 * Node tests import it. Shipping moved to Outbound: every order row carries an "Open in Outbound" link instead of the old
 * shipment actions.
 *
 *   ORDER_TABS / tabOf(status, noInvoice)   All · Pending · Unshipped · Shipped · Cancelled · No invoice uploaded
 *   FULFILMENT_OPTIONS / fulfilmentOf()     All channels · Seller fulfilled (FBM) · Fulfilled by Amazon (FBA)
 *   LENSES                                  Grid · Customer · Financials · Returns (the columns between Order and Status)
 *   orderRowView(row)                       one row's words: order sub, lines, status, parcels, money, Outbound link
 *   invoiceNotice / reviewNotice / trashNotice   the banner after a bulk step, from the API's answer
 */
import { lineTotalOf } from '@nexus/shared/order-lines'
import { channelWords } from '../../fulfillment/outbound/_lib/outboundWords'
import { moneyWords } from '../../fulfillment/_lib/money'
import { whenWords } from '../../fulfillment/_lib/whenWords'
import { statusTone, type StatusTone } from '../../fulfillment/_ui/statusTone'
import { orderOutboundHref, stageWhere } from '../../fulfillment/_area/links'
import { orderTotalString } from './money'
import type { OrderLineItem } from '../../fulfillment/outbound/_lib/orderLineModel'

// ── The API's row (GET /api/orders) ───────────────────────────────────────────────────────────────────────────────

export interface OrderListRow {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string
  status: string
  fulfillmentMethod: string | null
  /** Who ships it, from the API (FBA · MCF · FBM · Shopify · Own warehouse); older answers send none. */
  fulfilment?: string | null
  /** Where the order stands in Outbound (the API's order-outbound-stage.ts); "Open in Outbound" goes there. */
  outboundStage?: string | null
  /** On the Ship queue: the tab it waits on (the API's queueStateOf, the queue's own stock read); else null. */
  queueState?: 'ready' | 'waiting' | 'snoozed' | 'held' | null
  totalPrice: number
  currencyCode: string | null
  customerName: string
  customerEmail: string
  shippingAddress?: unknown
  purchaseDate: string | null
  createdAt: string
  itemCount: number
  shipmentCount?: number
  returnCount?: number
  financialTxCount?: number
  hasActiveReturn?: boolean
  hasRefund?: boolean
  isPrime?: boolean | null
  isBusinessOrder?: boolean
  items?: Array<{ id: string; sku: string; quantity: number; price: number; lineTotal?: number; productId: string | null }>
  firstItem?: {
    sku: string
    quantity: number
    productName: string | null
    variant?: string | null
    thumbnailUrl: string | null
  } | null
}

export interface OrderStats {
  total: number
  pending: number
  unshipped: number
  shipped: number
  cancelled: number
  noInvoice: number
}

// ── Tabs ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type OrderTabId = 'all' | 'pending' | 'unshipped' | 'shipped' | 'cancelled' | 'noInvoice'

export interface OrderTabDef {
  id: OrderTabId
  label: string
  /** The key that opens it (1–6). */
  key: string
  /** The address it sets: `status` (the API's statuses) and `noInvoice`. */
  status: string | undefined
  noInvoice: boolean
  count: (s: OrderStats) => number
}

export const ORDER_TABS: readonly OrderTabDef[] = [
  // `ALL`: the All tab named in the address, so the first-visit landing on Unshipped does not fire again (old page, OX.16).
  { id: 'all', label: 'All', key: '1', status: 'ALL', noInvoice: false, count: (s) => s.total },
  { id: 'pending', label: 'Pending', key: '2', status: 'PENDING,AWAITING_PAYMENT', noInvoice: false, count: (s) => s.pending },
  { id: 'unshipped', label: 'Unshipped', key: '3', status: 'PROCESSING,ON_HOLD', noInvoice: false, count: (s) => s.unshipped },
  { id: 'shipped', label: 'Shipped', key: '4', status: 'SHIPPED,PARTIALLY_SHIPPED,DELIVERED', noInvoice: false, count: (s) => s.shipped },
  { id: 'cancelled', label: 'Cancelled', key: '5', status: 'CANCELLED,REFUNDED,RETURNED', noInvoice: false, count: (s) => s.cancelled },
  { id: 'noInvoice', label: 'No invoice uploaded', key: '6', status: undefined, noInvoice: true, count: (s) => s.noInvoice },
]

/**
 * The tab an address shows. No status (or the old `ALL` sentinel) = All; the old single-status links
 * (`?status=PROCESSING`, a dashboard's) still land on their tab. A status list no tab names = All.
 */
export function tabOf(status: string | null | undefined, noInvoice: boolean): OrderTabId {
  if (noInvoice) return 'noInvoice'
  const s = (status ?? '').trim().toUpperCase()
  if (!s || s === 'ALL') return 'all'
  const single: Record<string, OrderTabId> = {
    PENDING: 'pending', AWAITING_PAYMENT: 'pending', PROCESSING: 'unshipped', ON_HOLD: 'unshipped',
    SHIPPED: 'shipped', PARTIALLY_SHIPPED: 'shipped', DELIVERED: 'shipped', CANCELLED: 'cancelled', REFUNDED: 'cancelled', RETURNED: 'cancelled',
  }
  const exact = ORDER_TABS.find((t) => t.status === s)
  if (exact) return exact.id
  return single[s] ?? 'all'
}

/** A tab's count, or undefined while the counts are not read (no "0" as a guess). */
export function tabCount(stats: OrderStats | null, id: OrderTabId): number | undefined {
  if (!stats) return undefined
  return ORDER_TABS.find((t) => t.id === id)?.count(stats)
}

// ── Fulfilment and lenses ─────────────────────────────────────────────────────────────────────────────────────────

export type FulfilmentScope = 'ALL' | 'FBM' | 'FBA'

/** `label` on a desktop, `short` on a phone (boards O33 / O33 phone). */
export const FULFILMENT_OPTIONS: ReadonlyArray<{ value: FulfilmentScope; label: string; short: string }> = [
  { value: 'ALL', label: 'All channels', short: 'All' },
  { value: 'FBM', label: 'Seller fulfilled (FBM)', short: 'Seller (FBM)' },
  { value: 'FBA', label: 'Fulfilled by Amazon (FBA)', short: 'Amazon (FBA)' },
]

/** The scope an address's `fulfillment` shows: exactly FBM or FBA, else All. */
export function fulfilmentOf(param: string | null | undefined): FulfilmentScope {
  const v = (param ?? '').trim().toUpperCase()
  return v === 'FBM' || v === 'FBA' ? v : 'ALL'
}

export type OrderLens = 'grid' | 'customer' | 'financials' | 'returns'

export const LENSES: ReadonlyArray<{ value: OrderLens; label: string }> = [
  { value: 'grid', label: 'Grid' },
  { value: 'customer', label: 'Buyer' },
  { value: 'financials', label: 'Financials' },
  { value: 'returns', label: 'Returns' },
]

export function lensOf(param: string | null | undefined): OrderLens {
  return LENSES.some((l) => l.value === param) ? (param as OrderLens) : 'grid'
}

export const CHANNEL_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'AMAZON', label: 'Amazon' },
  { value: 'EBAY', label: 'eBay' },
  { value: 'SHOPIFY', label: 'Shopify' },
  { value: 'ETSY', label: 'Etsy' },
]

// ── One row ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type RowTone = StatusTone

export interface OrderRowView {
  id: string
  /** The channel's order number. */
  no: string
  /** "Amazon IT · Mon 7 Dec 21:14". */
  sub: string
  channel: string
  market: string | null
  fulfilment: string | null
  prime: boolean
  business: boolean
  lines: OrderLineItem[]
  status: { word: string; tone: RowTone }
  /** "1 parcel", "No parcel yet", "Amazon parcel". */
  parcels: string
  total: string
  buyer: string
  email: string
  shipsTo: string
  items: string
  /** Not in the list's answer: the order's shipping charge is not stored apart from its total. */
  shipping: string
  moneyMoves: string
  returnWords: string
  /** Where the row goes in Outbound (the page of its stage); null for FBA (Amazon ships it). */
  outboundHref: string | null
  /** The page it opens ("Label to buy", "In transit", …): the link's title, as the board's `where`. */
  outboundWhere: string
  /** "Open in Outbound" or "Amazon ships it". */
  outboundWords: string
}


/** The lines OrderLine draws: the first with its title, variant and picture; the others by SKU (the list holds no more). */
export function orderLines(row: Pick<OrderListRow, 'items' | 'firstItem'>): OrderLineItem[] {
  const items = row.items ?? []
  const first = row.firstItem
  if (!first && items.length === 0) return []
  const head: OrderLineItem | null = first
    ? { sku: first.sku, title: first.productName, variant: first.variant ?? null, qty: first.quantity, image: first.thumbnailUrl }
    : null
  const rest = items.slice(head ? 1 : 0).map((it) => ({ sku: it.sku, qty: it.quantity }))
  return head ? [head, ...rest] : rest
}

const isFba = (row: Pick<OrderListRow, 'fulfillmentMethod'>) => (row.fulfillmentMethod ?? '').toUpperCase() === 'FBA'

/** A status word and its one tone (R4, `_ui/statusTone.ts`). */
const tag = (word: string): { word: string; tone: RowTone } => ({ word, tone: statusTone(word) })

/** The order's own status in plain words (Q3, 2026-12-11: never a guess — PROCESSING says unshipped, not ready). */
function plainStatus(status: string): { word: string; tone: RowTone } {
  switch (status) {
    case 'PENDING': return tag('Pending')
    case 'AWAITING_PAYMENT': return tag('Awaiting payment')
    case 'PROCESSING': return tag('Processing')
    case 'ON_HOLD': return tag('On hold')
    case 'PARTIALLY_SHIPPED': return tag('Partially shipped')
    case 'SHIPPED': return tag('Shipped')
    case 'DELIVERED': return tag('Delivered')
    case 'CANCELLED': return tag('Cancelled')
    case 'REFUNDED': return tag('Refunded')
    case 'RETURNED': return tag('Returned')
    default: return { word: status ? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ') : '—', tone: 'neutral' }
  }
}

/** The Ship queue tab an order waits on, in the queue's own words (its tabs and the order popup). */
const QUEUE_WORDS: Record<NonNullable<OrderListRow['queueState']>, string> = {
  ready: 'Ready to ship', waiting: 'Waiting for stock', snoozed: 'Snoozed', held: 'On hold',
}

/** The statuses whose own word stays whatever Outbound holds: not paid yet, or over (cancelled, refunded, returned). */
const OWN_WORD = new Set(['PENDING', 'AWAITING_PAYMENT', 'CANCELLED', 'REFUNDED', 'RETURNED', 'PARTIALLY_SHIPPED', 'ON_HOLD'])
const SHIPPED = new Set(['SHIPPED', 'DELIVERED'])

/**
 * The status Tag as board O33 draws it: the word says where the order stands in Outbound (the API's `outboundStage`),
 * with the order's own status where the stage adds nothing — "Shipped, tracking failed", "Tracking to enter",
 * "Label to buy", "Amazon MCF sends it", "Shipped by Amazon (MCF)", "Shipped by Amazon"; the parcel count is the line
 * under it (`parcelWords`). Every word must be true (lead Q3 ruling): the board's "Packed, label to buy" needs the
 * parcel PACKED, and the list read does not say that (Label to buy also lists DRAFT, To pick and Picked parcels), so
 * the stage's own page name stands; "Ready to ship", "Waiting for stock" and "Snoozed" need the queue's stock and
 * snooze reads: the API's `queueState` (below). No stage (an older API) → the status.
 */
export function statusWords(row: Pick<OrderListRow, 'status' | 'fulfillmentMethod' | 'outboundStage' | 'queueState'>): { word: string; tone: RowTone } {
  const own = plainStatus(row.status)
  // On the Ship queue the API's `queueState` (the queue's own stock and snooze read, lead L6) gives the popup's words —
  // never "Processing" for an order the queue holds. Without it (an older API, a queue too large to read) the status stays.
  if (row.status === 'PROCESSING' && row.outboundStage === 'shipQueue' && row.queueState) return tag(QUEUE_WORDS[row.queueState])
  if (OWN_WORD.has(row.status)) return own
  const shipped = SHIPPED.has(row.status)
  const stage = row.outboundStage ?? (isFba(row) ? 'amazon' : null)
  switch (stage) {
    case 'amazon': return shipped ? tag('Shipped by Amazon') : own
    case 'mcf': return tag(shipped ? 'Shipped by Amazon (MCF)' : 'Amazon MCF sends it')
    case 'trackingFailed': return tag('Shipped, tracking failed')
    case 'trackingMissing': return tag('Tracking to enter')
    case 'exceptions': return tag('Exception')
    case 'labelToBuy': return tag('Label to buy')
    case 'labelPrinted': return tag('Label printed')
    case 'inTransit': return tag('Shipped')
    case 'returned': return tag('Returned')
    case 'delivered': return tag('Delivered')
    default: return own
  }
}

/** "1 parcel", "2 parcels"; none in Nexus: "Amazon parcel" for FBA (board O33: Amazon packs its own), else "No parcel yet". */
export function parcelWords(row: Pick<OrderListRow, 'shipmentCount' | 'fulfillmentMethod'>): string {
  const n = row.shipmentCount ?? 0
  if (n > 0) return `${n} ${n === 1 ? 'parcel' : 'parcels'}`
  return isFba(row) ? 'Amazon parcel' : 'No parcel yet'
}

/** The country the order ships to, from the stored address (the channels name the key differently). */
export function shipsToWords(address: unknown): string {
  if (!address || typeof address !== 'object') return '—'
  const a = address as Record<string, unknown>
  const v = a.countryCode ?? a.CountryCode ?? a.country_code ?? a.country ?? a.Country
  return typeof v === 'string' && v.trim() ? v.trim().toUpperCase() : '—'
}

/** The lines' value. */
export function itemsTotal(row: Pick<OrderListRow, 'items'>): number {
  return (row.items ?? []).reduce((sum, it) => sum + lineTotalOf(it), 0)
}

export function returnWords(row: Pick<OrderListRow, 'hasActiveReturn' | 'returnCount' | 'hasRefund'>): string {
  if (row.hasActiveReturn) return 'Return open'
  const n = row.returnCount ?? 0
  if (n > 0) return `${n} ${n === 1 ? 'return' : 'returns'}`
  if (row.hasRefund) return 'Refunded'
  return 'No return'
}

export const OPEN_IN_OUTBOUND = 'Open in Outbound'
export const AMAZON_SHIPS_IT = 'Amazon ships it'

export function orderRowView(row: OrderListRow): OrderRowView {
  // Amazon ships it: FBA, or what the API's stage says (an Amazon order without merchant evidence, fail closed).
  const fba = isFba(row) || row.outboundStage === 'amazon'
  const at = row.purchaseDate ?? row.createdAt
  const when = at ? whenWords(at) : ''
  return {
    id: row.id,
    no: row.channelOrderId,
    sub: [channelWords(row.channel, row.marketplace), when].filter(Boolean).join(' · '),
    channel: row.channel,
    market: row.marketplace,
    fulfilment: row.fulfilment ?? row.fulfillmentMethod,
    prime: !!row.isPrime,
    business: !!row.isBusinessOrder,
    lines: orderLines(row),
    status: statusWords(row),
    parcels: parcelWords(row),
    total: orderTotalString(row),
    buyer: row.customerName || '—',
    email: row.customerEmail || '',
    shipsTo: shipsToWords(row.shippingAddress),
    items: moneyWords(itemsTotal(row), row.currencyCode),
    shipping: '—',
    moneyMoves: String(row.financialTxCount ?? 0),
    returnWords: returnWords(row),
    outboundHref: fba ? null : orderOutboundHref({ id: row.id, no: row.channelOrderId }, row.outboundStage),
    outboundWhere: fba ? AMAZON_SHIPS_IT : stageWhere(row.outboundStage),
    outboundWords: fba ? AMAZON_SHIPS_IT : OPEN_IN_OUTBOUND,
  }
}

/** "1 order", "34 orders". */
export function countWords(n: number): string {
  return `${n.toLocaleString('en-GB')} ${n === 1 ? 'order' : 'orders'}`
}

// ── Banners ───────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Notice {
  tone: RowTone
  title: string
  description: string
  /** The board's "Go to the ship queue" action. */
  shipQueue?: boolean
}

export const SHIPPING_MOVED: Notice = {
  tone: 'info',
  title: 'Shipping moved to Outbound',
  description: 'Shipments, labels and tracking are no longer made here. Each order has an Open in Outbound button that goes to the right place.',
  shipQueue: true,
}

const orders = (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`

/** POST /api/orders/bulk-issue-invoices → { newlyIssued, alreadyIssued, failed, errors[] }. */
export function invoiceNotice(a: { newlyIssued?: number; alreadyIssued?: number; failed?: number; errors?: Array<{ error: string }> }): Notice {
  const issued = (a.newlyIssued ?? 0) + (a.alreadyIssued ?? 0)
  const failed = a.failed ?? 0
  const parts = [`${a.newlyIssued ?? 0} new`, `${a.alreadyIssued ?? 0} already issued`]
  if (failed) parts.push(`${failed} failed: ${a.errors?.[0]?.error ?? 'no reason given'}`)
  return {
    tone: failed ? (issued ? 'warning' : 'danger') : 'success',
    title: `Invoices issued for ${orders(issued)}`,
    description: `${parts.join(' · ')}. Numbers taken from the invoice series. Amazon invoices upload on the next run.`,
  }
}

/** One order's answer from the review sender (POST /api/orders/bulk-request-reviews `results[]`). */
export interface ReviewResult { outcome: 'sent' | 'waiting' | 'not_sent' | 'failed' | 'held'; words: string }

/**
 * POST /api/orders/bulk-request-reviews → { results[], counts: { sent, waiting, not_sent, failed, held }, words }. `words`
 * is the server's own summary ("2 sent, 1 waiting"). `waiting` = queued, sent later: counted apart from the ones not
 * asked. Every order held (sending is paused on Reviews › Requests, or a run is going on): the server's reason, nothing else.
 */
export function reviewNotice(a: { counts?: Partial<Record<ReviewResult['outcome'], number>>; words?: string; results?: ReviewResult[] }): Notice {
  const c = a.counts ?? {}
  const sent = c.sent ?? 0
  const waiting = c.waiting ?? 0
  const notAsked = (c.not_sent ?? 0) + (c.held ?? 0)
  const failed = c.failed ?? 0
  const results = a.results ?? []
  if (results.length > 0 && results.every((r) => r.outcome === 'held')) {
    return { tone: 'warning', title: 'No review request sent', description: results[0].words }
  }
  const summary = a.words?.trim() || [`${sent} sent`, `${waiting} waiting`, `${notAsked} not asked`, `${failed} failed`].join(', ')
  const notes = [`${summary}.`]
  if (waiting) notes.push(`${waiting} waiting: queued, sent later.`)
  if (notAsked) notes.push('Only orders the channel allows are asked: Amazon 5–30 days after delivery.')
  return {
    tone: failed ? 'warning' : 'success',
    title: sent ? 'Review requests sent' : waiting ? 'Review requests queued' : 'No review request sent',
    description: notes.join(' '),
  }
}

const skippedWords = (skipped: unknown, what: string) =>
  typeof skipped === 'number' && skipped > 0 ? ` ${orders(skipped)} skipped: ${what}.` : ''

/** POST /api/orders/bulk-soft-delete → { changed, skipped }: the server's own counts, never the ticked count. */
export function trashNotice(a: { changed?: unknown; skipped?: unknown }): Notice {
  const changed = typeof a.changed === 'number' ? a.changed : null
  return {
    tone: changed === 0 ? 'warning' : 'success',
    title: changed === null ? 'Moved to Trash' : `${orders(changed)} moved to Trash`,
    description: `Restore them from Trash at any time.${skippedWords(a.skipped, 'already in Trash or not found')}`,
  }
}

/** POST /api/orders/bulk-restore → { changed, skipped }. */
export function restoreNotice(a: { changed?: unknown; skipped?: unknown }): Notice {
  const changed = typeof a.changed === 'number' ? a.changed : null
  return {
    tone: changed === 0 ? 'warning' : 'success',
    title: changed === null ? 'Restored' : `${orders(changed)} restored`,
    description: `They are back in every list.${skippedWords(a.skipped, 'not in Trash')}`,
  }
}

/** POST /api/orders/bulk-hard-delete → { purged, skipped, kept }: `kept` = orders that must stay their 7 years. */
export function purgeNotice(a: { purged?: unknown; skipped?: unknown; kept?: unknown }): Notice {
  const purged = typeof a.purged === 'number' ? a.purged : null
  const kept = Array.isArray(a.kept) ? a.kept as Array<{ channelOrderId?: string; until?: string }> : []
  if (kept.length > 0) {
    const until = kept.length === 1 && kept[0].until ? ` ${kept[0].channelOrderId ?? 'It'} stays until ${new Date(kept[0].until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.` : ''
    return {
      tone: 'warning',
      title: purged ? `${orders(purged)} deleted permanently, ${kept.length} must stay` : `${orders(kept.length)} must stay`,
      description: `Orders must stay at least 7 years.${until}${skippedWords(a.skipped, 'not in Trash')}`,
    }
  }
  return {
    tone: purged === 0 ? 'warning' : 'success',
    title: purged === null ? 'Deleted permanently' : `${orders(purged)} deleted permanently`,
    description: `They cannot be restored. The channels keep their own copy.${skippedWords(a.skipped, 'not in Trash')}`,
  }
}

export function failedNotice(step: string, error: string | null | undefined): Notice {
  return { tone: 'danger', title: `${step} did not run`, description: error || 'Nexus did not answer. Nothing was changed.' }
}

/**
 * Mark shipped (kept from the old list until the Owner decides, Q5): POST /api/orders/bulk-mark-shipped → { updated,
 * shipped, refused[] }. Every order that is to ship moves; each ships through the one shipment writer (an order with no parcel gets
 * a manual one). The old list sent it on one click; it now asks once with the count.
 */
export const MARK_SHIPPED_CONFIRM = {
  title: (n: number) => `Mark ${orders(n)} shipped?`,
  subtitle: 'Every order that is still to ship. An order without a parcel gets one, without a label. The others stay, and you read why.',
  body: 'Their parcels are marked as left at once and their stock is taken. It cannot be undone from this list.',
  keep: 'Keep them',
  confirm: 'Mark shipped',
}

export function markShippedNotice(a: { updated?: unknown; shipped?: unknown; refused?: unknown }, asked: number): Notice {
  const updated = typeof a.updated === 'number' ? a.updated : null
  const refused = Array.isArray(a.refused) ? (a.refused as Array<{ reason?: unknown }>) : []
  const reasons = [...new Set(refused.map((r) => (typeof r.reason === 'string' ? r.reason : '')).filter(Boolean))]
  const notes: string[] = []
  if (refused.length) notes.push(`${orders(refused.length)} not shipped: ${reasons.join(' · ') || 'no reason given'}`)
  else if (updated !== null && updated < asked) notes.push(`${orders(asked - updated)} did not move.`)
  return {
    tone: refused.length || updated === 0 ? 'warning' : 'success',
    title: updated === null ? 'Mark shipped answered' : `${orders(updated)} marked shipped`,
    description: notes.join(' ') || 'Their parcels are marked as left.',
  }
}

/** The old list's own pages for Customers, Financials and Returns (`?list=`), next to the board's column sets. */
export const OLD_LISTS = [
  { value: 'customers', label: 'Buyers list' },
  { value: 'financials', label: 'Financials list' },
  { value: 'returns', label: 'Returns list' },
] as const
export type OldList = (typeof OLD_LISTS)[number]['value']
export function oldListOf(param: string | null | undefined): OldList | null {
  return OLD_LISTS.find((l) => l.value === param)?.value ?? null
}

/** Row density, as the old list's toggle (it stored `comfortable`, the DS calls it `cozy`). Default compact (board O33). */
export const DENSITIES = [
  { value: 'compact', label: 'Compact rows' },
  { value: 'cozy', label: 'Comfortable rows' },
  { value: 'spacious', label: 'Spacious rows' },
] as const
export type ListDensity = (typeof DENSITIES)[number]['value']
export function densityOf(stored: string | null | undefined): ListDensity {
  if (stored === 'comfortable' || stored === 'cozy') return 'cozy'
  return stored === 'spacious' ? 'spacious' : 'compact'
}

/** The old list's auto-refresh choice (minutes; 0 = off): on top of the live feed and the 30 s read. */
export const AUTO_REFRESH = [0, 5, 15] as const
export type AutoRefreshMin = (typeof AUTO_REFRESH)[number]
export function autoRefreshOf(stored: string | null | undefined): AutoRefreshMin {
  const n = Number(stored)
  return n === 5 || n === 15 ? n : 0
}

/**
 * The old list's first landing (OX.16): an address with no status, no "No invoice" tab, no buyer and no search opens
 * on Unshipped. Never in Trash, never on the old lists.
 */
export function landsOnUnshipped(params: URLSearchParams): boolean {
  if (params.get('showDeleted') === 'true' || params.get('deleted') === 'true' || params.get('list')) return false
  return !['status', 'noInvoice', 'customerEmail', 'search'].some((k) => params.has(k))
}

/** "1 item", "3 items" (the restored Financials list). */
export function itemsWords(n: number): string {
  return `${n.toLocaleString('en-GB')} ${n === 1 ? 'item' : 'items'}`
}

/** Request reviews runs for a person who may edit orders OR manage reviews (the route asks for either). */
export const REVIEWS_HELD = 'You need the Edit orders or the Manage reviews permission to request reviews.'

export const TRASH_CONFIRM = {
  title: (n: number) => `Move ${orders(n)} to Trash?`,
  subtitle: 'They leave every list. Nothing is sent to the channels.',
  body: 'Restore them from Trash at any time. Open shipments in Outbound stay as they are.',
  keep: 'Keep them',
  confirm: 'Move to Trash',
}

// ── Paging, sorting, the address's other filters ──────────────────────────────────────────────────────────────────

/** The bulk routes take at most 200 orders, so a page never holds more (invoices would silently stop at 200). */
export const PAGE_SIZES = [25, 50, 100, 200] as const
export const MAX_PAGE_SIZE = 200

export function pageSizeOf(param: string | null | undefined): number {
  const n = parseInt(param ?? '', 10)
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_PAGE_SIZE, n) : 50
}

/** The grid columns that sort on the server, and the API's `sortBy` for each. */
export const SORT_BY_COLUMN: Readonly<Record<string, string>> = {
  order: 'purchaseDate', buyer: 'customer', total: 'totalPrice', status: 'status',
}

export function columnOfSort(sortBy: string | null | undefined): string | null {
  const key = sortBy || 'purchaseDate'
  return Object.keys(SORT_BY_COLUMN).find((c) => SORT_BY_COLUMN[c] === key) ?? null
}

/**
 * The filters an address can hold that the filter bar has no field for (a buyer's "All orders" link, a dashboard's,
 * an old saved view's): each is drawn as a removable chip, counted, and removed by Clear. Two or more channels too —
 * the Channel field holds one.
 */
export interface AddressFilter { key: string; label: string }

const YES_NO = (v: string) => (v === 'true' ? 'yes' : v === 'false' ? 'no' : v)
const DATE_RANGE: Record<string, string> = { '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days' }
const list = (v: string) => v.split(',').filter(Boolean).join(', ')

export function addressFilters(params: URLSearchParams): AddressFilter[] {
  const out: AddressFilter[] = []
  const get = (k: string) => params.get(k)?.trim() ?? ''
  const channels = get('channel').split(',').filter(Boolean)
  if (channels.length > 1) out.push({ key: 'channel', label: `Channels: ${channels.map((c) => CHANNEL_OPTIONS.find((o) => o.value === c)?.label ?? c).join(', ')}` })
  if (get('customerEmail')) out.push({ key: 'customerEmail', label: `Buyer: ${get('customerEmail')}` })
  if (get('marketplace')) out.push({ key: 'marketplace', label: `Market: ${list(get('marketplace'))}` })
  if (get('orderType')) out.push({ key: 'orderType', label: `Order type: ${list(get('orderType')).toLowerCase()}` })
  if (get('reviewStatus')) out.push({ key: 'reviewStatus', label: `Review: ${list(get('reviewStatus')).toLowerCase()}` })
  if (get('reviewEligible') === 'true') out.push({ key: 'reviewEligible', label: 'Review: can be asked' })
  if (get('hasReturn')) out.push({ key: 'hasReturn', label: `Has a return: ${YES_NO(get('hasReturn'))}` })
  if (get('hasRefund')) out.push({ key: 'hasRefund', label: `Has a refund: ${YES_NO(get('hasRefund'))}` })
  if (get('dateRange')) out.push({ key: 'dateRange', label: DATE_RANGE[get('dateRange')] ?? get('dateRange') })
  return out
}

/** What Clear takes out of the address: every filter (fields, chips, search, the saved view), never the tab, scope or lens. */
export const CLEARED_KEYS = [
  'search', 'channel', 'dateFrom', 'dateTo', 'dateRange', 'customerEmail', 'marketplace', 'orderType', 'reviewStatus',
  'reviewEligible', 'hasReturn', 'hasRefund', 'view', 'page',
] as const

export function clearedQuery(params: URLSearchParams): string {
  const next = new URLSearchParams(params)
  for (const k of CLEARED_KEYS) next.delete(k)
  return next.toString()
}

/** How many filters are on: the bar's fields (one channel, from, to, the view), the search and every chip. */
export function filtersOnCount(params: URLSearchParams): number {
  const channels = (params.get('channel') ?? '').split(',').filter(Boolean).length
  const one = (k: string) => (params.get(k) ? 1 : 0)
  return (channels === 1 ? 1 : 0) + one('dateFrom') + one('dateTo') + one('search') + one('view') + addressFilters(params).length
}

// ── Keys (the ONE hint by the pager) ──────────────────────────────────────────────────────────────────────────────

export const KEY_HINTS = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'x', label: 'Tick the row' },
  { keyLabel: 'Enter', label: 'Open the order' },
  { keyLabel: 'o', label: 'Open in Outbound' },
  { keyLabel: '1–6', label: 'Tabs' },
  { keyLabel: 'Esc', label: 'Clear the ticks' },
] as const

/** The phone list (board O33 phone): 6 cards, then 20 more per press; the button names every order still left. */
export const PHONE_FIRST = 6
export const PHONE_STEP = 20

export function showMoreWords(shown: number, total: number): string | null {
  const left = Math.max(0, total - shown)
  return left > 0 ? `Show ${left.toLocaleString('en-GB')} more` : null
}
