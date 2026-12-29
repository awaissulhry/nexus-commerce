/**
 * Outbound › Ship queue — the page's pure logic (plan U2, P3 §3.1). No React: the tests import it in Node.
 *
 *   shipQueueApiQuery(state)        the address → `GET /api/fulfillment/outbound/pending-orders?tab=…` (Outbound T5)
 *   TAB_DEFS / tabCount             Ready to ship · Waiting for stock · On hold · Snoozed · Not paid yet, counted by the server
 *   URGENCY_DEFS / urgencyCount     the ship-by buckets the tiles filter by
 *   tabActions(tab)                 which verbs a tab offers (an order in the queue has no shipment, so only On hold releases)
 *   snoozeUntil(choice, now)        Snooze 1 hour · 4 hours · Tomorrow 9:00 · 3 days
 *   SHIP_QUEUE_CSV_COLUMNS          Export CSV (the DS `toCsv` writes the file)
 *   *Words                          the toasts, in words, from the server's own counts
 *   carrierBanner(carrier, amazon)  which carrier onboarding banner shows above the grid, if any
 *   queueLines / createWords / holdsLinkShown   the Items cell's lines, the row's Create words, the Waiting tab's Holds link
 *   chunk / heldRateIds / rateCellOf            the On hold tab's rates (POST bulk-rates, 50 ids a call) → the Carrier · rate cell
 *   mergeRates                                  a bulk-rates answer into the page's rates (a late one for an old page is dropped)
 *   sameHeldRows                                On hold: nothing changed, so an order event leaves its rates standing
 *   (the "Shipment created" banner, board O02b, lives in `createdBanner.ts`)
 */
import type { OrderPayment } from '@nexus/shared/orders'
import type { ShipQueueParams, ShipQueueTab, Urgency } from '../_lib/outboundParams'
import { URGENCY_DEFS, urgencyOfRow } from '../_lib/statusWords'
import { clockWords, dayWords, whenInSentence, whenWords } from '../../_lib/whenWords'
import { channelWords } from '../_lib/outboundWords'
import type { OrderList } from '../_lib/orderList'
import type { FulfilmentInput } from '../_lib/outboundWords'
import type { OrderLineItem } from '../_lib/orderLineModel'

// Moved to `_lib/` (Outbound v2 ui-kit); re-exported so existing imports keep working.
export { CHANNEL_LABEL, channelWords } from '../_lib/outboundWords'
export { URGENCY_DEFS, shipByWords, stockWords, urgencyOfRow, type UrgencyDef, type UrgencyTone } from '../_lib/statusWords'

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
  /** Fulfilment tag (FBA · MCF · FBM · Shopify · Own warehouse) and Amazon's Business flag (row-display.ts). */
  fulfilment?: FulfilmentInput | null
  isBusinessOrder?: boolean
  /** Each line with its product's title · variant · photo (`display.line`; nulls for an unlinked line). */
  items: Array<{
    id: string; sku: string; quantity: number; productId: string | null; price: number
    title?: string | null; variant?: string | null; thumbnailUrl?: string | null
  }>
  /** OVERDUE | TODAY | TOMORROW | THIS_WEEK | LATER | UNKNOWN */
  urgency: string
  stockState: 'READY' | 'SHORT'
  shortUnits: number
  shortLines: Array<{ sku: string; productId: string | null; need: number; have: number; reason: 'SHORT' | 'UNLINKED' }>
  snoozedUntil: string | null
  snoozedBy: string | null
  /** It waits itself (the buyer was asked, or somebody holds it), or a cancel is open at the channel (kind CANCEL, no end time). */
  wait?: { kind: string; reason: string }
  /** The channel says: not paid yet, or paid at the door. */
  payment?: OrderPayment
  /** Why a person must look at this order first (`_lib/askFirst.ts`). */
  askFirst?: string
  /** The first line whose product has no weight: no price can be asked for before the shipment is made. */
  noWeightSku?: string
  /** On hold tab only: the held shipment; null = no shipment yet, a person holds the order itself (`wait` says why). */
  hold?: {
    shipmentId: string; heldAt: string | null; reason: string | null
    /** The held shipment's warehouse code; null = none. */
    warehouseCode?: string | null
  } | null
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
  /** On hold only: held rests of part shipments whose stock is here now. */
  restHere?: number
}

export interface QueueAnswer {
  tab: ShipQueueTab
  items: QueueOrder[]
  total: number
  page: number
  pageSize: number
  totalPages: number
  counts: QueueCounts
  /** Asked for all matching orders (`askFirst=out`): how many are not in it, because a person must look at them first. */
  leftOut?: number
}

/** The address → the API's query (the API spells urgency in capitals and search as `search`). */
export function shipQueueApiQuery(state: ShipQueueParams): string {
  const p = new URLSearchParams()
  p.set('tab', state.tab)
  if (state.urgency.length) p.set('urgency', state.urgency.map(urgencyApiToken).join(','))
  if (state.channel.length) p.set('channel', state.channel.join(','))
  if (state.market.length) p.set('marketplace', state.market.join(','))
  if (state.q) p.set('search', state.q)
  if (state.here && state.tab === 'held') p.set('here', '1')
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
  { id: 'held', label: 'On hold', key: '3', empty: 'No order is on hold', emptyHint: 'An order lands here when a person holds it, or when a shipping rule holds its shipment.' },
  { id: 'snoozed', label: 'Snoozed', key: '4', empty: 'No order is snoozed', emptyHint: 'A snoozed order comes back to its tab by itself when the time is up.' },
  { id: 'unpaid', label: 'Not paid yet', key: '5', empty: 'No order waits for its money', emptyHint: 'An order lands here while its channel says: not paid. It moves to Ready to ship by itself when the money is there.' },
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

export function itemsWords(row: Pick<QueueOrder, 'itemCount' | 'totalQuantity'>): string {
  const lines = `${row.itemCount} ${row.itemCount === 1 ? 'line' : 'lines'}`
  return `${lines} · ${row.totalQuantity} ${row.totalQuantity === 1 ? 'unit' : 'units'}`
}

// ── Verbs per tab ────────────────────────────────────────────────────────────────────────────────────────────────────

export interface TabActions { create: boolean; hold: boolean; release: boolean; snooze: boolean; wake: boolean; partShip: boolean }

/**
 * What each tab offers. Every tab but On hold lists orders with NO shipment: they create one, hold (the order itself waits,
 * `holdRun.ts`) or snooze (Snoozed wakes). On hold lists orders whose shipment is held and orders that a person holds: they
 * release either. Waiting for stock also offers "Ship what we have" (part shipments: the rest waits in a held parcel).
 */
export function tabActions(tab: ShipQueueTab): TabActions {
  if (tab === 'held') return { create: false, hold: false, release: true, snooze: false, wake: false, partShip: false }
  if (tab === 'snoozed') return { create: true, hold: true, release: false, snooze: false, wake: true, partShip: false }
  return { create: true, hold: true, release: false, snooze: true, wake: false, partShip: tab === 'waiting' }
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

export const orders = (n: number) => `${n} ${n === 1 ? 'order' : 'orders'}`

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
  WAITS: 'was left alone',
}

export function skipWords(s: Skipped, label?: string): string {
  return `${label ?? s.orderId} ${SKIP_WORDS[s.reason] ?? s.reason.toLowerCase()}${s.detail ? ` — ${s.detail}` : ''}`
}

/**
 * One toast for a queue verb, from the API's answer (`released` / `snoozed` / `woken` + `skipped`). `bare`: how many of the released ones
 * have no shipment yet, so they go back to the queue and not to Shipments.
 */
export function verbResultWords(verb: QueueVerb, changed: number, skipped: number, until?: string, bare = 0): { tone: 'success' | 'warning'; words: string } {
  const where = bare === 0 ? 'back to Shipments' : bare >= changed ? 'back to the queue' : `back: ${changed - bare} to Shipments, ${bare} to the queue`
  const done = verb === 'release'
    ? `${orders(changed)} released; ${changed === 1 ? 'it goes' : 'they go'} ${where}.`
    : verb === 'snooze'
      ? `${orders(changed)} snoozed until ${whenInSentence(until)}.`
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
  { header: 'Buyer', value: (o) => o.customerName ?? '' },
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
  { header: 'Hold reason', value: (o) => holdOf(o)?.reason ?? '' },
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

// ── The row's cells (board O02ShipQueue) ─────────────────────────────────────────────────────────────────────────────

/** The markets the Market filter always offers; any market seen in the rows or the address is added after them. */
export const KNOWN_MARKETS = ['IT', 'DE', 'FR', 'ES', 'UK', 'NL'] as const

export function marketOptions(rows: ReadonlyArray<Pick<QueueOrder, 'marketplace'>>, picked: readonly string[]): string[] {
  const seen = new Set<string>(KNOWN_MARKETS)
  for (const r of rows) {
    const m = r.marketplace?.trim().toUpperCase()
    // Only short market codes: eBay's "EBAY-GLOBAL" style ids are not markets a person filters by.
    if (m && /^[A-Z]{2}$/.test(m)) seen.add(m)
  }
  for (const m of picked) seen.add(m)
  return [...seen]
}

/** The Items cell's lines (OrderLine, queue form): SKU · title · variant · qty · photo. */
export function queueLines(row: Pick<QueueOrder, 'items'>): OrderLineItem[] {
  return row.items.map((it) => ({ sku: it.sku, title: it.title ?? null, variant: it.variant ?? null, qty: it.quantity, image: it.thumbnailUrl ?? null }))
}

/** "Create shipment", or on a short order "Create anyway…" with a name that says what is short and that it asks first. */
export function createWords(row: Pick<QueueOrder, 'stockState' | 'shortUnits' | 'shortLines'>): { word: string; label: string } {
  if (row.stockState !== 'SHORT') return { word: 'Create shipment', label: 'Create shipment' }
  const units = row.shortUnits || row.shortLines.reduce((n, l) => n + (l.reason === 'SHORT' ? Math.max(0, l.need - l.have) : 0), 0)
  const what = units > 0 ? `${units} ${units === 1 ? 'unit is' : 'units are'} short` : 'a line has no product linked'
  return { word: 'Create anyway…', label: `Create a shipment for the whole order although ${what}; asks first` }
}

/** The Waiting tab's "Holds" link (Stock › Holds): only when a line is short of stock (an unlinked line holds nothing). */
export function holdsLinkShown(row: Pick<QueueOrder, 'shortLines'>, tab: ShipQueueTab): boolean {
  return tab === 'waiting' && row.shortLines.some((l) => l.reason === 'SHORT')
}

export const HOLDS_LINK_TITLE = 'Opens Stock › Holds: which orders hold these units'
/** The button of an order without a shipment: it asks the carriers once, for this order only. */
export const PRICE = 'Price'
export const PRICE_TIP = 'Ask the carriers what a label for this order would cost. Nothing is bought.'
export const NEEDS_CARRIER = 'Needs a carrier'
export const NO_SENDCLOUD = 'Sendcloud is not connected'

// ── Rates of the On hold tab (POST /fulfillment/shipments/bulk-rates) ────────────────────────────────────────────────

/** The bulk-rates call takes at most this many shipment ids. */
export const BULK_RATES_MAX = 50

/** Splits a list into calls of at most `size` (no empty call). */
export function chunk<T>(list: readonly T[], size = BULK_RATES_MAX): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += Math.max(1, size)) out.push(list.slice(i, i + Math.max(1, size)))
  return out
}

/** One answer of bulk-rates: the rate it would buy (the shipment's own service, else the cheapest), or why there is none. */
export type BulkRate =
  | { id: string; priceEur: number; carrier: string; serviceName: string; serviceCode: string; source: string; matched?: 'SERVICE' | 'CHEAPEST' }
  | { id: string; error: string }

/** Sendcloud is not connected and the order is not Amazon's: no carrier can buy its label (board O06). */
export function needsCarrier(row: Pick<QueueOrder, 'channel'>, carrierConnected: boolean | null): boolean {
  return carrierConnected === false && row.channel !== 'AMAZON'
}

/** The held shipments whose rate the page reads: every On hold row with a shipment, except those no carrier can buy. */
export function heldRateIds(rows: readonly QueueOrder[], carrierConnected: boolean | null): string[] {
  const ids = rows.filter((r) => r.hold?.shipmentId && !needsCarrier(r, carrierConnected)).map((r) => r.hold!.shipmentId)
  return [...new Set(ids)]
}

const SOURCE_WORDS: Record<string, string> = { AMAZON_BUY_SHIPPING: 'Amazon Buy Shipping', SENDCLOUD: 'Sendcloud' }

/** A rate's words as the boards write them: service "Poste Italiane Crono" (the carrier's name leads), by "Amazon Buy Shipping". */
export function rateNames(r: { source: string; carrier: string; serviceName: string }): { service: string; carrier: string } {
  const carrier = r.carrier?.trim() ?? ''
  const name = r.serviceName?.trim() ?? ''
  const service = !carrier || name.toLowerCase().includes(carrier.toLowerCase()) ? name : `${carrier} ${name}`.trim()
  return { service, carrier: SOURCE_WORDS[r.source] ?? carrier }
}

/** What a label for this order would cost, asked by a press (GET /fulfillment/outbound/orders/:id/rate). */
export interface OrderPrice { priceEur: number; currencyCode: string; carrier: string; serviceName: string; source: string; weightGrams: number; warehouseCode: string | null; rule: string | null }
export type PriceRead = { state: 'reading' } | { state: 'read'; price: OrderPrice } | { state: 'none'; why: string }

/** The Carrier · rate cell of one row. */
export type RateCell =
  /** No shipment yet: the button "Price", or why it is held. */
  | { kind: 'ask'; held: string | null }
  | { kind: 'price'; amount: { value: number; currency: string }; service: string; tip: string }
  | { kind: 'needs-carrier' }
  | { kind: 'reading' }
  /** `again`: a person asked for it, and may ask once more. */
  | { kind: 'no-rate'; why: string; again?: true }
  | { kind: 'rate'; amount: { value: number; currency: string }; service: string; carrier: string; warehouse: string | null }

/**
 * What the Carrier · rate cell shows. No shipment (every tab but On hold) → the button "Price", held while a product has no weight (Nexus
 * never asks for a guessed one), then what the carriers answered. On hold: no carrier
 * can buy it → "Needs a carrier"; else the bulk-rates answer for its shipment (none yet → reading).
 */
export function rateCellOf(row: QueueOrder, carrierConnected: boolean | null, rates: ReadonlyMap<string, BulkRate> | null, prices: ReadonlyMap<string, PriceRead> = new Map()): RateCell {
  const shipmentId = row.hold?.shipmentId
  if (needsCarrier(row, carrierConnected)) return { kind: 'needs-carrier' }
  if (!shipmentId) return priceCellOf(row, prices.get(row.id))
  const r = rates?.get(shipmentId)
  if (!r) return { kind: 'reading' }
  if ('error' in r) return { kind: 'no-rate', why: r.error || 'No carrier offers a rate for this parcel.' }
  const names = rateNames(r)
  return { kind: 'rate', amount: { value: r.priceEur, currency: 'EUR' }, service: names.service, carrier: names.carrier, warehouse: row.hold?.warehouseCode?.trim() || null }
}

function priceCellOf(row: Pick<QueueOrder, 'noWeightSku'>, read: PriceRead | undefined): RateCell {
  if (read?.state === 'reading') return { kind: 'reading' }
  if (read?.state === 'none') return { kind: 'no-rate', why: read.why, again: true }
  if (!read) return { kind: 'ask', held: row.noWeightSku ? `${row.noWeightSku} has no weight in Nexus. Give the product its weight, or create the shipment and weigh the parcel.` : null }
  const { price } = read, names = rateNames(price)
  return {
    kind: 'price', amount: { value: price.priceEur, currency: price.currencyCode }, service: names.service,
    tip: [
      [names.service, names.carrier, price.warehouseCode].filter(Boolean).join(' · '), price.rule ? `By the rule “${price.rule}”` : 'The cheapest one',
      `For ${(price.weightGrams / 1000).toLocaleString('en-GB', { maximumFractionDigits: 2 })} kg: the weight of the products. The box is not counted, so the label can cost more`,
    ].join('. ') + '.',
  }
}

/** A failed bulk-rates call: every id it asked for gets the same "no rate" words. */
export function failedRates(ids: readonly string[], why: string): BulkRate[] {
  return ids.map((id) => ({ id, error: why }))
}

/**
 * One bulk-rates answer into the page's rates. `answerAt`: the page answer the call was made for; `currentAt`: the page
 * answer on screen now. A late answer for an older page is dropped (the rates stay as they are); the first answer for a
 * new page starts a fresh map.
 */
export function mergeRates(
  prev: { at: number; map: ReadonlyMap<string, BulkRate> } | null, answerAt: number, currentAt: number | null, results: readonly BulkRate[],
): { at: number; map: ReadonlyMap<string, BulkRate> } | null {
  if (answerAt !== currentAt) return prev
  const map = new Map(prev?.at === answerAt ? prev.map : [])
  for (const r of results) map.set(r.id, r)
  return { at: answerAt, map }
}

/**
 * On hold, re-read after an order event: the same rows as before, so the rates on screen still hold. Order events come
 * often (every Amazon sync, also for orders Amazon ships) and each rate read asks the carriers live.
 */
export function sameHeldRows(before: QueueAnswer, now: QueueAnswer): boolean {
  return before.tab === 'held' && now.tab === 'held' && JSON.stringify(before.items) === JSON.stringify(now.items)
}

// ── Phone (board O02ShipQueuePhone: a card list, not the grid) ──────────────────────────────────────────────────────

/** The columns an older page hid on a phone (it drew the grid there, with Order · Ship by · Action alone). */
export const PHONE_HIDDEN = ['customer', 'shipTo', 'items', 'stock', 'value', 'rate'] as const

type GridStateKeyName = 'columnSizing' | 'columnOrder' | 'columnVisibility' | 'columnPinning'

/**
 * What the grid remembers between visits. Never the column visibility on Waiting for stock or Snoozed (their hidden
 * Carrier · rate column, board O03, must not stay on the other tabs).
 */
export function queuePersistKeys(tab: ShipQueueTab = 'ready'): GridStateKeyName[] {
  return tab === 'waiting' || tab === 'snoozed' ? ['columnSizing', 'columnOrder', 'columnPinning'] : ['columnSizing', 'columnOrder', 'columnVisibility', 'columnPinning']
}

/**
 * A grid that opens with EVERY one of those columns hidden: the older phone's hide, remembered before visibility was
 * kept off a phone (a person who hides columns by hand does not hide exactly these six). They are shown again.
 */
export function phoneHideLeftover(hidden: readonly string[]): boolean {
  return PHONE_HIDDEN.every((c) => hidden.includes(c))
}

/** The count line: "12 orders", while filtered "12 orders match" / "1 order matches". */
export function orderCountWords(total: number, filtered: boolean): string {
  if (!filtered) return `${total} ${total === 1 ? 'order' : 'orders'}`
  return total === 1 ? '1 order matches' : `${total} orders match`
}

/** The card list's count line (board O02ShipQueuePhone): "12 orders · Ship by, soonest first". */
export function cardCountWords(total: number, filtered: boolean, sortLabel: string): string {
  return `${orderCountWords(total, filtered)} · ${sortLabel}`
}

/**
 * The sheet's `?` keys (GridKeyHint, board O02 footer; lead RULING R3): the working keys, the tab keys written ONE way
 * ("1–4 Tabs", not one hint per tab), letters lower-case, and Shift+click.
 */
export function queueKeyHints(hints: ReadonlyArray<{ keyLabel: string; label: string; disabled?: boolean | string }>): Array<{ keyLabel: string; label: string }> {
  const tabKeys = new Set(TAB_DEFS.map((t) => t.key))
  const out: Array<{ keyLabel: string; label: string }> = []
  let tabsAt = -1
  for (const h of hints) {
    if (h.disabled) continue
    if (tabKeys.has(h.keyLabel)) {
      if (tabsAt < 0) { tabsAt = out.length; out.push({ keyLabel: `1–${TAB_DEFS.length}`, label: 'Tabs' }) }
      continue
    }
    // The DS hook prints a letter upper-case ("J"); the board and RULING R3 write letters lower-case ("j Next row").
    out.push({ keyLabel: h.keyLabel.length === 1 ? h.keyLabel.toLowerCase() : h.keyLabel, label: h.label })
  }
  out.push({ keyLabel: 'Shift+click', label: 'ticks a range' })
  return out
}


// ── Visual pass cells (P1 §3.1) ──

/** The hold of a row: its shipment's, or the order's own when a person holds it before there is a shipment. null = nobody holds it. */
export function holdOf(row: Pick<QueueOrder, 'hold' | 'wait'>): { reason: string | null } | null {
  return row.hold ?? (row.wait?.kind === 'HOLD' || row.wait?.kind === 'UNTIL_RELEASED' ? { reason: row.wait.reason } : null)
}

/** The hold's kind on its Pill (board O02 On hold): Rule / Address / Stock / Manual; the full reason rides in its tooltip. */
export type HoldKind = 'Rule' | 'Address' | 'Stock' | 'Manual'
export function holdKindOf(reason: string | null | undefined): HoldKind {
  const r = (reason ?? '').toLowerCase()
  if (r.startsWith('auto-held by rule')) return 'Rule'
  if (r.includes('address')) return 'Address'
  if (r.includes('stock')) return 'Stock'
  return 'Manual'
}

/** The rest of a part shipment ("Waiting for stock", api part-shipment.service.ts), and its stock is here now (06-21): release it. */
export const restIsHere = (row: Pick<QueueOrder, 'hold' | 'stockState'>): boolean => row.hold?.reason === 'Waiting for stock' && row.stockState === 'READY'
export const REST_HERE = { word: 'Stock is here', line: 'The stock for the rest is here now: release it' } as const

/** How many short lines a Stock cell draws (then "+n"; the full list rides in the cell's title). */
export const STOCK_LINES_SHOWN = 2

/**
 * Ship by past tomorrow (no bar, board O02): "Tomorrow 18:00", "Sat 12 Dec"; none → "No ship-by date". Overdue and today
 * draw the DueCell bar instead.
 */
export function shipByPlainWords(iso: string | null, now: number, timeZone?: string): string {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return 'No ship-by date'
  const when = whenWords(iso, { now, timeZone })
  const day = dayWords(iso, { now, timeZone })
  const tomorrow = dayWords(now + 86_400_000, { now, timeZone })
  if (day === tomorrow) return `Tomorrow ${clockWords(iso, { timeZone })}`
  if (when.startsWith('Today ')) return when
  return day
}

/** The ship-by cell draws the DueCell bar for an overdue or due-today order (API urgency). */
export function shipByHasBar(urgency: string): boolean {
  return urgency === 'OVERDUE' || urgency === 'TODAY'
}
