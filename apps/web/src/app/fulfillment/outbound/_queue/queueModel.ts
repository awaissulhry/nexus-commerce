/**
 * Outbound › Ship queue — the page's pure logic (plan U2, P3 §3.1). No React: the tests import it in Node.
 *
 *   shipQueueApiQuery(state)        the address → `GET /api/fulfillment/outbound/pending-orders?tab=…` (Outbound T5)
 *   TAB_DEFS / tabCount             Ready to ship · Waiting for stock · On hold · Snoozed, counted by the server
 *   URGENCY_DEFS / urgencyCount     the ship-by buckets the tiles filter by
 *   tabActions(tab)                 which verbs a tab offers (an order in the queue has no shipment, so only On hold releases)
 *   snoozeUntil(choice, now)        Snooze 1 hour · 4 hours · Tomorrow 9:00 · 3 days
 *   SHIP_QUEUE_CSV_COLUMNS          Export CSV (the DS `toCsv` writes the file)
 *   *Words                          the toasts, in words, from the server's own counts
 *   carrierBanner(carrier, amazon)  which carrier onboarding banner shows above the grid, if any
 */
import type { ShipQueueParams, ShipQueueTab, Urgency } from '../_lib/outboundParams'
import { URGENCY_DEFS, dateTimeWords, urgencyOfRow } from '../_lib/statusWords'
import { channelWords } from '../_lib/outboundWords'
import type { OrderList } from '../_lib/orderList'

// Moved to `_lib/` (Outbound v2 ui-kit); re-exported so existing imports keep working.
export { CHANNEL_LABEL, channelWords } from '../_lib/outboundWords'
export { URGENCY_DEFS, dateTimeWords, shipByWords, stockWords, urgencyOfRow, type UrgencyDef, type UrgencyTone } from '../_lib/statusWords'

/** One order of the queue, as T5 answers it (`shipQueueTab` in apps/api shipment-read.service.ts). */
export interface QueueOrder {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string
  status: string
  customerName: string | null
  customerEmail: string | null
  shippingAddress: Record<string, unknown> | null
  /** The effective ship-to country (ISO-2): the Nexus override's, else the channel's. Null when unknown. */
  shipToCountry?: string | null
  purchaseDate: string | null
  shipByDate: string | null
  isPrime: boolean | null
  totalPrice: number
  currencyCode: string | null
  createdAt: string
  itemCount: number
  totalQuantity: number
  items: Array<{ id: string; sku: string; quantity: number; productId: string | null; price: number }>
  /** OVERDUE | TODAY | TOMORROW | THIS_WEEK | LATER | UNKNOWN */
  urgency: string
  stockState: 'READY' | 'SHORT'
  shortUnits: number
  shortLines: Array<{ sku: string; productId: string | null; need: number; have: number; reason: 'SHORT' | 'UNLINKED' }>
  snoozedUntil: string | null
  snoozedBy: string | null
  /** On hold tab only: the held shipment. */
  hold?: { shipmentId: string; heldAt: string | null; reason: string | null } | null
}

export interface QueueCounts {
  overdue: number
  today: number
  tomorrow: number
  thisWeek: number
  later: number
  unknown: number
  byChannel: Record<string, number>
  tabs: Record<ShipQueueTab, number>
}

export interface QueueAnswer {
  tab: ShipQueueTab
  items: QueueOrder[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  counts: QueueCounts
}

/** The address → the API's query (the API spells urgency in capitals and search as `search`). */
export function shipQueueApiQuery(state: ShipQueueParams): string {
  const p = new URLSearchParams()
  p.set('tab', state.tab)
  if (state.urgency.length) p.set('urgency', state.urgency.map(urgencyApiToken).join(','))
  if (state.channel.length) p.set('channel', state.channel.join(','))
  if (state.q) p.set('search', state.q)
  p.set('sort', state.sort)
  p.set('page', String(state.page))
  p.set('pageSize', String(state.pageSize))
  return p.toString()
}

// ── Tabs ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TabDef { id: ShipQueueTab; label: string; key: string; empty: string; emptyHint: string }

export const TAB_DEFS: readonly TabDef[] = [
  { id: 'ready', label: 'Ready to ship', key: '1', empty: 'Nothing to ship — all caught up', emptyHint: 'Orders whose stock is all here show up as they arrive.' },
  { id: 'waiting', label: 'Waiting for stock', key: '2', empty: 'No order is waiting for stock', emptyHint: 'An order lands here when a line is short or has no product linked.' },
  { id: 'held', label: 'On hold', key: '3', empty: 'No order is on hold', emptyHint: 'An order lands here when its shipment is put on hold, by a person or a shipping rule.' },
  { id: 'snoozed', label: 'Snoozed', key: '4', empty: 'No order is snoozed', emptyHint: 'A snoozed order comes back to its tab by itself when the time is up.' },
]

export function tabDef(tab: ShipQueueTab): TabDef {
  return TAB_DEFS.find((t) => t.id === tab) ?? TAB_DEFS[0]
}

/** A tab's count from the server, or null while it is unknown (unknown ≠ 0). */
export function tabCount(answer: QueueAnswer | null, tab: ShipQueueTab): number | null {
  const n = answer?.counts?.tabs?.[tab]
  return typeof n === 'number' ? n : null
}

// ── Urgency ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function urgencyApiToken(u: Urgency): string {
  return URGENCY_DEFS.find((d) => d.id === u)?.api ?? 'UNKNOWN'
}

export function urgencyCount(answer: QueueAnswer | null, u: Urgency): number | null {
  const def = URGENCY_DEFS.find((d) => d.id === u)
  const n = def ? answer?.counts?.[def.countKey] : undefined
  return typeof n === 'number' ? n : null
}

/** A tile press: on → off, off → on (the other buckets stay); back to page 1. */
export function toggleUrgency(state: ShipQueueParams, u: Urgency): ShipQueueParams {
  const on = state.urgency.includes(u)
  const next = on ? state.urgency.filter((x) => x !== u) : [...state.urgency, u]
  return { ...state, urgency: URGENCY_DEFS.map((d) => d.id).filter((id) => next.includes(id)), page: 1 }
}

// ── Words for a row ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The ship-to country code of an order (Amazon, eBay and Shopify spell it differently), or ''. */
export function countryOf(address: Record<string, unknown> | null | undefined): string {
  if (!address) return ''
  for (const key of ['CountryCode', 'countryCode', 'country_code', 'country']) {
    const v = address[key]
    if (typeof v === 'string' && v.trim()) return v.trim().toUpperCase()
  }
  return ''
}

/** The country an order ships to: the API's effective ship-to country (an edited address wins), else the channel's. */
export function shipToCountryOfRow(o: Pick<QueueOrder, 'shipToCountry' | 'shippingAddress'>): string {
  return o.shipToCountry || countryOf(o.shippingAddress)
}

export function moneyWords(value: number, currency: string | null): string {
  const c = currency || 'EUR'
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: c }).format(value)
  } catch {
    return `${value.toFixed(2)} ${c}`
  }
}

export function itemsWords(row: Pick<QueueOrder, 'itemCount' | 'totalQuantity'>): string {
  const lines = `${row.itemCount} ${row.itemCount === 1 ? 'line' : 'lines'}`
  return `${lines} · ${row.totalQuantity} ${row.totalQuantity === 1 ? 'unit' : 'units'}`
}

// ── Verbs per tab ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TabActions { create: boolean; release: boolean; snooze: boolean; wake: boolean; partShip: boolean }

/**
 * What each tab offers. Ready, Waiting and Snoozed list orders with NO shipment: they create one or snooze (Snoozed
 * wakes). On hold lists orders whose shipment is held: they release it. Holding an order works through its shipment,
 * which a queue order does not have yet (the API answers NO_SHIPMENT), so the queue never offers Hold as a live verb.
 * Waiting for stock also offers "Ship what we have" (part shipments: the rest waits in a held parcel).
 */
export function tabActions(tab: ShipQueueTab): TabActions {
  if (tab === 'held') return { create: false, release: true, snooze: false, wake: false, partShip: false }
  if (tab === 'snoozed') return { create: true, release: false, snooze: false, wake: true, partShip: false }
  return { create: true, release: false, snooze: true, wake: false, partShip: tab === 'waiting' }
}

// ── Ship what we have (part shipments) ───────────────────────────────────────────────────────────────────────────────

/** The units of one short line that ship now (none when no product is linked). */
function shipsNowOf(l: QueueOrder['shortLines'][number]): number {
  return l.reason === 'UNLINKED' ? 0 : Math.max(0, Math.min(l.need, l.have))
}

/** The units one short line ships now and leaves on the order. */
function shortLineWords(order: string, l: QueueOrder['shortLines'][number]): string {
  if (l.reason === 'UNLINKED') return `${order} · ${l.sku}: no product linked — all ${l.need} stay on the order`
  const now = shipsNowOf(l)
  return `${order} · ${l.sku}: need ${l.need}, have ${l.have} — ${now} ship now, ${l.need - now} stay on the order`
}

const items = (n: number) => `${n} item${n === 1 ? '' : 's'}`

/**
 * The confirm of "Ship what we have": first the totals ("Ships now: N items · Stays on the order: M items"), then each
 * short line of each ticked order (need, have, what ships now, what stays).
 * Orders with nothing in stock are named apart: they get nothing now.
 */
export function partShipConfirm(rows: readonly QueueOrder[]): { title: string; confirmLabel: string; consequences: string[]; sideEffects: string[] } {
  const short = rows.filter((r) => r.stockState === 'SHORT')
  // The totals first: every unit of the ticked short orders either ships now or stays (lines in stock ship whole).
  const stays = short.reduce((sum, r) => sum + r.shortLines.reduce((s, l) => s + l.need - shipsNowOf(l), 0), 0)
  const shipsNow = short.reduce((sum, r) => sum + r.totalQuantity, 0) - stays
  const consequences = [
    `Ships now: ${items(Math.max(0, shipsNow))} · Stays on the order: ${items(stays)}`,
    ...short.flatMap((r) => r.shortLines.map((l) => shortLineWords(r.channelOrderId, l))),
  ]
  const sideEffects = [
    'The units in stock go into a shipment now (Shipments › Label to buy). The rest stays on the order in a held parcel (On hold: Waiting for stock); release it when the stock lands.',
    'Each parcel tells the channel only its own lines.',
  ]
  if (short.some((r) => r.channel === 'ETSY')) sideEffects.push('Etsy hears the tracking once, with the last parcel.')
  const n = short.length
  return {
    title: n === 1 ? `Ship what we have for ${short[0].channelOrderId}?` : `Ship what we have for ${n} orders?`,
    confirmLabel: 'Ship what we have',
    consequences,
    sideEffects,
  }
}

/** The toast after "Ship what we have", from the server's answers. */
export function partShipResultWords(done: number, asked: number, firstError: string | null): { tone: 'success' | 'warning' | 'danger'; words: string } {
  if (done === asked) return { tone: 'success', words: `${done === 1 ? 'A part shipment was' : `${done} part shipments were`} created. The rest waits on hold.` }
  if (done > 0) return { tone: 'warning', words: `${done} of ${asked} part shipments created. ${firstError ?? ''}`.trim() }
  return { tone: 'danger', words: firstError ?? 'No part shipment was created.' }
}

export const HOLD_HELD_REASON = 'An order is held through its shipment. Create the shipment first; hold it from its shipment.'

// ── Snooze ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const SNOOZE_CHOICES = [
  { id: '1h', label: '1 hour' },
  { id: '4h', label: '4 hours' },
  { id: 'tomorrow', label: 'Tomorrow 9:00' },
  { id: '3d', label: '3 days' },
] as const
export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number]['id']

/** When a snooze ends, in the viewer's own clock (the API takes an ISO time, at most 30 days ahead). */
export function snoozeUntil(choice: SnoozeChoice, now: Date): Date {
  if (choice === '1h') return new Date(now.getTime() + 3_600_000)
  if (choice === '4h') return new Date(now.getTime() + 4 * 3_600_000)
  if (choice === '3d') return new Date(now.getTime() + 3 * 86_400_000)
  const d = new Date(now)
  d.setDate(d.getDate() + 1)
  d.setHours(9, 0, 0, 0)
  return d
}

// ── Toast words (the server's counts, never a guess) ─────────────────────────────────────────────────────────────────

const orders = (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`

export function createResultWords(created: number, asked: number, errors: number): { tone: 'success' | 'warning' | 'danger'; words: string } {
  if (created === asked && errors === 0) return { tone: 'success', words: `${created === 1 ? 'Shipment' : `${created} shipments`} created. ${created === 1 ? 'It moves' : 'They move'} to Shipments.` }
  if (created > 0) return { tone: 'warning', words: `${created} of ${asked} shipments created; ${orders(errors)} could not be.` }
  return { tone: 'danger', words: `No shipment created; ${orders(errors || asked)} could not be.` }
}

export type QueueVerb = 'release' | 'snooze' | 'wake'

export interface Skipped { orderId: string; reason: string; detail?: string }

const SKIP_WORDS: Record<string, string> = {
  NOT_FOUND: 'no longer exists',
  NO_SHIPMENT: 'has no shipment',
  ALREADY_HELD: 'is already on hold',
  NOT_HELD: 'is not on hold',
  REFUSED: 'was refused',
  NOT_OPEN: 'is no longer open',
  NOT_SNOOZED: 'is not snoozed',
}

export function skipWords(s: Skipped, label?: string): string {
  return `${label ?? s.orderId} ${SKIP_WORDS[s.reason] ?? s.reason.toLowerCase()}${s.detail ? ` — ${s.detail}` : ''}`
}

/** One toast for a queue verb, from the API's answer (`released` / `snoozed` / `woken` + `skipped`). */
export function verbResultWords(verb: QueueVerb, changed: number, skipped: number, until?: string): { tone: 'success' | 'warning'; words: string } {
  const done = verb === 'release'
    ? `${orders(changed)} released; ${changed === 1 ? 'it goes' : 'they go'} back to Shipments.`
    : verb === 'snooze'
      ? `${orders(changed)} snoozed until ${dateTimeWords(until)}.`
      : `${orders(changed)} woken.`
  const left = skipped > 0 ? ` ${orders(skipped)} left as ${skipped === 1 ? 'it was' : 'they were'}.` : ''
  return { tone: changed > 0 && skipped === 0 ? 'success' : 'warning', words: `${done}${left}` }
}

// ── Export CSV ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The columns of Export CSV (shape of the DS `CsvColumn`; the page hands them to `toCsv`). */
export const SHIP_QUEUE_CSV_COLUMNS: ReadonlyArray<{ header: string; value: (o: QueueOrder) => unknown }> = [
  { header: 'Order id', value: (o) => o.id },
  { header: 'Channel', value: (o) => o.channel },
  { header: 'Market', value: (o) => o.marketplace ?? '' },
  { header: 'Channel order id', value: (o) => o.channelOrderId },
  { header: 'Customer', value: (o) => o.customerName ?? '' },
  { header: 'Country', value: (o) => shipToCountryOfRow(o) },
  { header: 'Lines', value: (o) => o.itemCount },
  { header: 'Units', value: (o) => o.totalQuantity },
  { header: 'First SKU', value: (o) => o.items[0]?.sku ?? '' },
  { header: 'Stock', value: (o) => (o.stockState === 'READY' ? 'Ready' : `Short ${o.shortUnits}`) },
  { header: 'Value', value: (o) => o.totalPrice.toFixed(2) },
  { header: 'Currency', value: (o) => o.currencyCode ?? '' },
  { header: 'Ship by', value: (o) => o.shipByDate ?? '' },
  { header: 'Urgency', value: (o) => urgencyOfRow(o.urgency).label },
  { header: 'Prime', value: (o) => (o.isPrime ? 'yes' : '') },
  { header: 'Snoozed until', value: (o) => o.snoozedUntil ?? '' },
  { header: 'Hold reason', value: (o) => o.hold?.reason ?? '' },
]

/**
 * Which carrier onboarding banner shows above the grid. `carrierConnected`: an active row in `GET /api/fulfillment/carriers`
 * (Sendcloud-type carriers only); `amazonConnected`: an active AMAZON account in `GET /api/connections`, which Amazon Buy
 * Shipping buys labels through (it is not a Carrier row). Carrier read failed (`null`) → no banner. Amazon read failed or
 * refused (`null`, e.g. no 'Manage integrations') → the plain onboarding banner, so nobody loses it.
 */
export type CarrierBanner = 'none' | 'no-carrier' | 'no-sendcloud-amazon-ok'
export function carrierBanner(carrierConnected: boolean | null, amazonConnected: boolean | null): CarrierBanner {
  if (carrierConnected !== false) return 'none'
  return amazonConnected === true ? 'no-sendcloud-amazon-ok' : 'no-carrier'
}

/**
 * The list the order popup walks with J / K (U3): this page of the queue in the order shown, named by its tab
 * ("1 of 12 · Ready to ship"); each row keeps what the popup's header shows if its own read fails (board O10b).
 */
export function queueOrderList(answer: QueueAnswer): OrderList {
  return {
    name: tabDef(answer.tab).label,
    page: 'Ship queue',
    offset: (answer.page - 1) * answer.pageSize,
    total: answer.total,
    rows: answer.items.map((r) => {
      const u = urgencyOfRow(r.urgency)
      return { id: r.id, ref: r.channelOrderId, who: `${r.customerName || 'No buyer name'} · ${channelWords(r.channel, r.marketplace)}`, shipBy: { tone: u.tone, label: u.label } }
    }),
  }
}
