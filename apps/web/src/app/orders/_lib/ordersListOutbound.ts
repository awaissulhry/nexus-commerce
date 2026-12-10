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
import { channelWords } from '../../fulfillment/outbound/_lib/outboundWords'
import { dateTimeWords } from '../../fulfillment/outbound/_lib/statusWords'
import type { OrderLineItem } from '../../fulfillment/outbound/_lib/orderLineModel'

// ── The API's row (GET /api/orders) ───────────────────────────────────────────────────────────────────────────────

export interface OrderListRow {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string
  status: string
  fulfillmentMethod: string | null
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
  items?: Array<{ id: string; sku: string; quantity: number; price: number; productId: string | null }>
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
  { id: 'all', label: 'All', key: '1', status: undefined, noInvoice: false, count: (s) => s.total },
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
  { value: 'customer', label: 'Customer' },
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

export type RowTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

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
  /** Where the row goes in Outbound; null for FBA (Amazon ships it). */
  outboundHref: string | null
  /** "Open in Outbound" or "Amazon ships it". */
  outboundWords: string
}

const SYMBOL: Record<string, string> = { EUR: '€', GBP: '£', USD: '$' }

/** "€1,347.00"; a currency without a symbol: "1,347.00 PLN". */
export function moneyWords(value: number, currency: string | null | undefined): string {
  const code = (currency ?? 'EUR').toUpperCase()
  const amount = Number(value || 0).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const symbol = SYMBOL[code]
  return symbol ? `${symbol}${amount}` : `${amount} ${code}`
}

/** The order's total; Amazon withholds it until payment is verified ("Awaiting payment", never "€0.00"). */
export function totalWords(row: Pick<OrderListRow, 'totalPrice' | 'currencyCode' | 'status'>): string {
  if (Number(row.totalPrice) === 0 && (row.status === 'PENDING' || row.status === 'AWAITING_PAYMENT')) return 'Awaiting payment'
  return moneyWords(row.totalPrice, row.currencyCode)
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

/** The status Tag: the order's state in words. */
export function statusWords(row: Pick<OrderListRow, 'status' | 'fulfillmentMethod'>): { word: string; tone: RowTone } {
  const fba = isFba(row)
  switch (row.status) {
    case 'PENDING': return { word: 'Pending', tone: 'neutral' }
    case 'AWAITING_PAYMENT': return { word: 'Awaiting payment', tone: 'neutral' }
    case 'PROCESSING': return fba ? { word: 'Amazon ships it', tone: 'info' } : { word: 'Ready to ship', tone: 'warning' }
    case 'ON_HOLD': return { word: 'On hold', tone: 'warning' }
    case 'PARTIALLY_SHIPPED': return { word: 'Partly shipped', tone: 'warning' }
    case 'SHIPPED': return { word: fba ? 'Shipped by Amazon' : 'Shipped', tone: 'success' }
    case 'DELIVERED': return { word: 'Delivered', tone: 'success' }
    case 'CANCELLED': return { word: 'Cancelled', tone: 'neutral' }
    case 'REFUNDED': return { word: 'Refunded', tone: 'neutral' }
    case 'RETURNED': return { word: 'Returned', tone: 'neutral' }
    default: return { word: row.status ? row.status.charAt(0) + row.status.slice(1).toLowerCase().replace(/_/g, ' ') : '—', tone: 'neutral' }
  }
}

/** "1 parcel", "2 parcels"; none yet: "Amazon parcel" for FBA, else "No parcel yet". */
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

/** The lines' value: Σ price × quantity. */
export function itemsTotal(row: Pick<OrderListRow, 'items'>): number {
  return (row.items ?? []).reduce((sum, it) => sum + Number(it.price || 0) * Number(it.quantity || 0), 0)
}

export function returnWords(row: Pick<OrderListRow, 'hasActiveReturn' | 'returnCount' | 'hasRefund'>): string {
  if (row.hasActiveReturn) return 'Return open'
  const n = row.returnCount ?? 0
  if (n > 0) return `${n} ${n === 1 ? 'return' : 'returns'}`
  if (row.hasRefund) return 'Refunded'
  return 'No return'
}

/** Outbound's address for an order: its popup over the Ship queue (`?order=`). */
export function outboundHref(orderId: string): string {
  return `/fulfillment/outbound?order=${encodeURIComponent(orderId)}`
}

export const OPEN_IN_OUTBOUND = 'Open in Outbound'
export const AMAZON_SHIPS_IT = 'Amazon ships it'

export function orderRowView(row: OrderListRow): OrderRowView {
  const fba = isFba(row)
  const when = dateTimeWords(row.purchaseDate ?? row.createdAt)
  return {
    id: row.id,
    no: row.channelOrderId,
    sub: [channelWords(row.channel, row.marketplace), when].filter(Boolean).join(' · '),
    channel: row.channel,
    market: row.marketplace,
    fulfilment: row.fulfillmentMethod,
    prime: !!row.isPrime,
    business: !!row.isBusinessOrder,
    lines: orderLines(row),
    status: statusWords(row),
    parcels: parcelWords(row),
    total: totalWords(row),
    buyer: row.customerName || '—',
    email: row.customerEmail || '',
    shipsTo: shipsToWords(row.shippingAddress),
    items: moneyWords(itemsTotal(row), row.currencyCode),
    shipping: '—',
    moneyMoves: String(row.financialTxCount ?? 0),
    returnWords: returnWords(row),
    outboundHref: fba ? null : outboundHref(row.id),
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

/** POST /api/orders/bulk-request-reviews → { counts: { sent, waiting, not_sent, failed, held }, words }. */
export function reviewNotice(a: { counts?: Record<string, number>; words?: string }): Notice {
  const c = a.counts ?? {}
  const sent = c.sent ?? 0
  const skipped = (c.waiting ?? 0) + (c.not_sent ?? 0) + (c.held ?? 0)
  const failed = c.failed ?? 0
  return {
    tone: failed ? 'warning' : 'success',
    title: sent ? 'Review requests sent' : 'No review request sent',
    description: `Only orders the channel allows: Amazon 5–30 days after delivery. Others are skipped. Sent ${sent} · skipped ${skipped} · failed ${failed}.`,
  }
}

/** POST /api/orders/bulk-soft-delete → { changed }. */
export function trashNotice(changed: number): Notice {
  return { tone: 'success', title: `${changed} moved to Trash`, description: 'Restore them from Trash at any time.' }
}

export function restoreNotice(changed: number): Notice {
  return { tone: 'success', title: `${orders(changed)} restored`, description: 'They are back in every list.' }
}

export function purgeNotice(purged: number): Notice {
  return { tone: 'success', title: `${orders(purged)} deleted permanently`, description: 'They cannot be restored. The channels keep their own copy.' }
}

export function failedNotice(step: string, error: string | null | undefined): Notice {
  return { tone: 'danger', title: `${step} did not run`, description: error || 'Nexus did not answer. Nothing was changed.' }
}

export const TRASH_CONFIRM = {
  title: (n: number) => `Move ${orders(n)} to Trash?`,
  subtitle: 'They leave every list. Nothing is sent to the channels.',
  body: 'Restore them from Trash at any time. Open shipments in Outbound stay as they are.',
  keep: 'Keep them',
  confirm: 'Move to Trash',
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
