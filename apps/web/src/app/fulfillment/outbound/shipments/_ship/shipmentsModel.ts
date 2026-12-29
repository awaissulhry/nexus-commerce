/**
 * Outbound › Shipments (U6, ov2/shipments-sheet; boards O18LabelToBuy, O18bStates) — the screen's rules, pure. Node tests
 * import it; ShipmentsScreen.tsx and shipmentColumns.tsx only draw what it returns.
 *
 *   SHIP_TABS / tabDef          the six tabs, their API name (Trash is the API's `bin`) and their count key
 *   parseShipParams / serialize  the tab and the filters in the address (other keys, the order popup's, stay)
 *   shipApiQuery                 GET /fulfillment/shipments?tab=…&carrierCode&warehouseId&channel&dateFrom&dateTo&shippedFrom&shippedTo&search&sort
 *   tabColumns(tab)              which columns a tab shows and their heads (the board's showStatus / showMoney / showTrack)
 *   shipRowView(row, tab, …)     one row's words: order, carrier · tracking, status or problem, date, money, upload tag
 *   countLabel / footWords       "2 shipments" · "0 shown of 2" · "2 shipments in Label to buy"
 *   buyPlan / buyBody            what "Buy n labels · €total" buys, and the print-label body of the rate shown
 *   conflictWords                a refused buy, hold, trash, restore or delete in the board's CONFLICTS words (O22)
 *   bulkBuyWords                 the result of a bulk buy (O19b): "1 of 2 labels bought · €6.40 spent"
 *
 * Money is euros as the API answers it (bulk rates: priceEur; a bought label: costCents). Words copied from the boards.
 */
import type { OrderPayment } from '@nexus/shared/orders'
import { channelWords, type FulfilmentInput } from '../../_lib/outboundWords'

import { refusalBanner, unknownOutcome, type RefusalBody } from '../../_order/refusals'
import { moneyWords } from '../../../_lib/money'
import { standsHeld, type StandsStill } from '../../../_lib/standsStill'
import { dayWords, whenInSentence, whenWords } from '../../../_lib/whenWords'
import { statusTone } from '../../../_ui/statusTone'
import { answerWords } from '../../../_lib/readErrorWords'
import { durationWords, hoursBetween } from '../../../_lib/ageWords'
import type { OrderLineItem } from '../../_lib/orderLineModel'
import { paidOrNot } from '../../_lib/notPaid'
import { SHIP_REASONS, reasonApi, type ShipReason } from './stageModel'

const FULFILMENTS: readonly string[] = ['FBM', 'FBA', 'MCF', 'OWN', 'Shopify', 'Own warehouse']

// ── Tabs ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ShipTab = 'label_to_buy' | 'label_printed' | 'in_transit' | 'delivered' | 'exceptions' | 'trash'
export type CountKey = 'labelToBuy' | 'labelPrinted' | 'inTransit' | 'delivered' | 'exceptions' | 'bin'

export interface ShipTabDef {
  id: ShipTab
  label: string
  /** The API's tab name (`bin` for Trash). */
  api: string
  countKey: CountKey
  /** The key that opens it (1–6). */
  key: string
  empty: { title: string; message: string }
}

export const SHIP_TABS: readonly ShipTabDef[] = [
  { id: 'label_to_buy', label: 'Label to buy', api: 'label_to_buy', countKey: 'labelToBuy', key: '1', empty: { title: 'No labels to buy', message: 'Every packed parcel has a label.' } },
  { id: 'label_printed', label: 'Label printed', api: 'label_printed', countKey: 'labelPrinted', key: '2', empty: { title: 'No labels waiting', message: 'Everything printed is marked shipped.' } },
  { id: 'in_transit', label: 'In transit', api: 'in_transit', countKey: 'inTransit', key: '3', empty: { title: 'Nothing in transit', message: 'Shipped parcels show here until they are delivered.' } },
  { id: 'delivered', label: 'Delivered', api: 'delivered', countKey: 'delivered', key: '4', empty: { title: 'Nothing delivered yet', message: 'Delivered parcels show here.' } },
  {
    id: 'exceptions', label: 'Exceptions', api: 'exceptions', countKey: 'exceptions', key: '5',
    empty: { title: 'No exceptions', message: 'No parcel needs a look right now. A parcel shows here when a scan goes wrong, it comes back, its tracking upload fails, a label waits 48 h for pickup or a Sendcloud parcel has no scan for 72 h.' },
  },
  { id: 'trash', label: 'Trash', api: 'bin', countKey: 'bin', key: '6', empty: { title: 'Trash is empty', message: 'Shipments moved to the trash show here.' } },
]

export function tabDef(tab: ShipTab): ShipTabDef {
  return SHIP_TABS.find((t) => t.id === tab) ?? SHIP_TABS[0]
}

export type TabCounts = Partial<Record<CountKey, number>>

/** A tab's count, or undefined while unknown (no count is drawn: never a guessed 0). */
export function tabCount(counts: TabCounts | null | undefined, tab: ShipTab): number | undefined {
  const n = counts?.[tabDef(tab).countKey]
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

// ── The address ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type ShipSort = 'newest' | 'oldest'

/** Visual pass (P1 §2, board V02): the statuses inside Label to buy the Stage chip picks (`stage=` on the read). */
export type ShipStage = 'draft' | 'ready_to_pick' | 'picked' | 'packed'
export const SHIP_STAGES: readonly { id: ShipStage; label: string }[] = [
  { id: 'draft', label: 'Draft' },
  { id: 'ready_to_pick', label: 'Ready to pick' },
  { id: 'picked', label: 'Picked' },
  { id: 'packed', label: 'Packed' },
]

export interface ShipParams {
  tab: ShipTab
  /** CarrierCode, '' = every carrier. */
  carrier: string
  /** Warehouse id, '' = every warehouse. */
  warehouse: string
  /** The code of one pick batch (PL-0912), '' = every parcel. */
  batch: string
  /** OrderChannel codes; none = every channel. */
  channel: string[]
  /** Label to buy only: the statuses picked by the Stage chip; none = all four. */
  stage: ShipStage[]
  /** Exceptions only (board O19c): the reason bar's pressed parts (`reason=` on the read); none = every reason. */
  reason: ShipReason[]
  /** Created from / to, ISO days ('' = open). */
  from: string
  to: string
  /** Shipped from / to, Rome days ('' = open): Analytics' "Open this day in Shipments" (W4). */
  shippedFrom: string
  shippedTo: string
  sort: ShipSort
  q: string
}

export const DEFAULT_PARAMS: ShipParams = { tab: 'label_to_buy', carrier: '', warehouse: '', batch: '', channel: [], stage: [], reason: [], from: '', to: '', shippedFrom: '', shippedTo: '', sort: 'newest', q: '' }

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const KEYS = ['tab', 'carrier', 'warehouse', 'batch', 'channel', 'stage', 'reason', 'from', 'to', 'shippedFrom', 'shippedTo', 'sort', 'q'] as const

export function parseShipParams(search: string): ShipParams {
  const p = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const tab = SHIP_TABS.find((t) => t.id === p.get('tab'))?.id ?? 'label_to_buy'
  const day = (key: string) => { const v = p.get(key)?.trim() ?? ''; return ISO_DAY.test(v) ? v : '' }
  return {
    tab,
    carrier: p.get('carrier')?.trim() ?? '',
    warehouse: p.get('warehouse')?.trim() ?? '',
    batch: p.get('batch')?.trim() ?? '',
    channel: (p.get('channel') ?? '').split(',').map((c) => c.trim()).filter(Boolean),
    stage: tab === 'label_to_buy' ? SHIP_STAGES.map((st) => st.id).filter((id) => (p.get('stage') ?? '').split(',').includes(id)) : [],
    reason: tab === 'exceptions' ? SHIP_REASONS.map((r) => r.id).filter((id) => (p.get('reason') ?? '').split(',').includes(id)) : [],
    from: day('from'),
    to: day('to'),
    shippedFrom: day('shippedFrom'),
    shippedTo: day('shippedTo'),
    sort: p.get('sort') === 'oldest' ? 'oldest' : 'newest',
    q: p.get('q')?.trim() ?? '',
  }
}

/** Back to a query string ('' or `?…`); defaults are left out; every other key of `keep` (the order popup's) stays. */
export function serializeShipParams(state: ShipParams, keep = ''): string {
  const p = new URLSearchParams(keep.startsWith('?') ? keep.slice(1) : keep)
  for (const key of KEYS) p.delete(key)
  if (state.tab !== 'label_to_buy') p.set('tab', state.tab)
  if (state.carrier) p.set('carrier', state.carrier)
  if (state.warehouse) p.set('warehouse', state.warehouse)
  if (state.batch) p.set('batch', state.batch)
  if (state.channel.length) p.set('channel', state.channel.join(','))
  if (state.tab === 'label_to_buy' && state.stage.length) p.set('stage', state.stage.join(','))
  if (state.tab === 'exceptions' && state.reason.length) p.set('reason', state.reason.join(','))
  if (state.from) p.set('from', state.from)
  if (state.to) p.set('to', state.to)
  if (state.shippedFrom) p.set('shippedFrom', state.shippedFrom)
  if (state.shippedTo) p.set('shippedTo', state.shippedTo)
  if (state.sort === 'oldest') p.set('sort', 'oldest')
  if (state.q.trim()) p.set('q', state.q.trim())
  const s = p.toString()
  return s ? `?${s}` : ''
}

export function sameParams(a: ShipParams, b: ShipParams): boolean {
  return serializeShipParams(a) === serializeShipParams(b)
}

/** How many filters are on (the search counts; the tab and the sort do not). */
export function filtersOn(state: ShipParams): number {
  return [state.carrier, state.warehouse, state.batch, state.channel.length ? 'x' : '', state.tab === 'label_to_buy' && state.stage.length ? 'x' : '', state.tab === 'exceptions' && state.reason.length ? 'x' : '', state.from, state.to, state.shippedFrom, state.shippedTo, state.q.trim()].filter(Boolean).length
}

/** Every filter off; the tab and the sort stay. */
export function clearedParams(state: ShipParams): ShipParams {
  return { ...DEFAULT_PARAMS, tab: state.tab, sort: state.sort }
}

/** The most rows one read shows (the API's own cap). */
export const SHIP_PAGE_SIZE = 200

/** The list read of one tab under the page's filters. `dateTo` takes the whole day. */
export function shipApiQuery(state: ShipParams): string {
  const p = new URLSearchParams()
  p.set('tab', tabDef(state.tab).api)
  if (state.carrier) p.set('carrierCode', state.carrier)
  if (state.warehouse) p.set('warehouseId', state.warehouse)
  if (state.batch) p.set('batch', state.batch)
  if (state.channel.length) p.set('channel', state.channel.join(','))
  if (state.tab === 'label_to_buy' && state.stage.length) p.set('stage', state.stage.join(','))
  if (state.tab === 'exceptions' && state.reason.length) p.set('reason', state.reason.map(reasonApi).join(','))
  if (state.from) p.set('dateFrom', state.from)
  if (state.to) p.set('dateTo', `${state.to}T23:59:59.999Z`)
  // Rome days: the API takes each whole day.
  if (state.shippedFrom) p.set('shippedFrom', state.shippedFrom)
  if (state.shippedTo) p.set('shippedTo', state.shippedTo)
  if (state.q.trim()) p.set('search', state.q.trim())
  if (state.sort === 'oldest') p.set('sort', 'oldest')
  p.set('page', '1')
  p.set('pageSize', String(SHIP_PAGE_SIZE))
  return p.toString()
}

// ── The API's rows ───────────────────────────────────────────────────────────────────────────────────────────────────

export type ExceptionReason = 'LABEL_STILL_PAID' | 'LABEL_OUTDATED' | 'EXCEPTION' | 'DELIVERY_ATTEMPTED' | 'RETURNED_TO_SENDER' | 'RETURNED' | 'UPLOAD_FAILED' | 'NO_PICKUP_48H' | 'NO_SCAN_72H'

/** A shipment as GET /fulfillment/shipments?tab= answers it (the fields the screen reads). */
export interface ShipRow {
  id: string
  orderId: string | null
  status: string
  carrierCode: string
  serviceName?: string | null
  trackingNumber?: string | null
  trackingCarrier?: string | null
  labelUrl?: string | null
  /** The carrier's own tracking page (Exceptions: Track). */
  trackingUrl?: string | null
  /** A label exists at the carrier, or is being bought (the server never erases such a shipment: Trash). */
  sendcloudParcelId?: string | null
  carrierShipmentId?: string | null
  labelAttemptId?: string | null
  costCents?: number | null
  currencyCode?: string | null
  costSource?: string | null
  createdAt: string
  packedAt?: string | null
  labelPrintedAt?: string | null
  shippedAt?: string | null
  deliveredAt?: string | null
  deletedAt?: string | null
  /** Trash: who moved it there (the API's soft-delete audit row); null when unknown. */
  deletedByName?: string | null
  lastTrackingAt?: string | null
  lastTrackingCode?: string | null
  trackingPushedAt?: string | null
  trackingPushError?: string | null
  splitFromShipmentId?: string | null
  /** The parcel waits (the buyer was asked, or somebody holds the order): no label, no Mark shipped until then. */
  /** It waits until a time, or a cancel of its order is open at the channel (`until` null). */
  wait?: StandsStill
  /** The channel says: not paid yet, or paid at the door. */
  payment?: OrderPayment
  /** Why a person must look at its order first (`_lib/askFirst.ts`); said while the parcel is still here. */
  askFirst?: string
  /** Why it stands on hold; on a cancelled parcel: why its label is still paid. */
  heldReason?: string | null
  warehouse?: { code: string; name: string } | null
  items: Array<{ sku: string; quantity: number; title?: string | null; variant?: string | null; thumbnailUrl?: string | null }>
  order?: {
    id: string
    channel: string
    marketplace?: string | null
    channelOrderId?: string | null
    customerName?: string | null
    isPrime?: boolean | null
    fulfilment?: string | null
    isBusinessOrder?: boolean | null
  } | null
  exceptionReason?: ExceptionReason | null
  trackingUpload?: {
    id: string; status: string; lastError?: string | null; lastErrorCode?: string | null
    /** When the upload job tries a PENDING upload again (after a refusal it backs off), or null. */
    nextAttemptAt?: string | null
  } | null
  /** The API's word (audit, no column): a void of this label has no known outcome; Mark shipped and Void are refused. */
  voidUnconfirmed?: boolean
}

export interface ShipListAnswer {
  items: ShipRow[]
  total: number
  counts?: { tabs?: TabCounts }
}

/** POST /fulfillment/shipments/bulk-rates, one id: the rate the parcel would get, or why there is none. */
export type BulkRate =
  | { id: string; priceEur: number; carrier: string; serviceName: string; serviceCode?: string; source: string; matched?: 'SERVICE' | 'CHEAPEST'; /** The channel says that the order is not paid: asked once before the label is bought. */ notPaid?: true; /** Why a person must look at the order first. */ askFirst?: string }
  | { id: string; error: string; askFirst?: string }

/** A row's rate read: not read yet, being read, read, or refused with the API's words. */
/** `at`: when the answer came (ms); a list read after it re-reads the rate, so a stale price does not stay on a button. */
export type RateRead = { state: 'reading' } | { state: 'read'; rate: Extract<BulkRate, { priceEur: number }>; at?: number } | { state: 'none'; reason: string; at?: number }

export const RATES_PER_CALL = 50
export const READING_RATE = 'Reading the rate…'

/**
 * The ids of a page whose rate the screen reads: Label to buy, not a manual carrier, and not read yet or read before
 * `staleBefore` (the list read that is on screen). One being read now is not asked again.
 */
export function idsToRate(rows: readonly ShipRow[], tab: ShipTab, known: Readonly<Record<string, RateRead | undefined>>, staleBefore = 0): string[] {
  if (tab !== 'label_to_buy') return []
  return rows.filter((r) => {
    if (r.carrierCode === 'MANUAL') return false
    const k = known[r.id]
    if (!k) return true
    return k.state !== 'reading' && (k.at ?? 0) < staleBefore
  }).map((r) => r.id)
}

/** Split ids into calls of at most `size`. */
export function chunks<T>(list: readonly T[], size = RATES_PER_CALL): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/** The bulk-rates answer as reads per id; an id the answer left out is "not offered". */
export function ratesFromAnswer(ids: readonly string[], results: readonly BulkRate[] | null, error: string | null, at?: number): Record<string, RateRead> {
  const out: Record<string, RateRead> = {}
  for (const id of ids) {
    const hit = results?.find((r) => r.id === id)
    const when = at === undefined ? {} : { at }
    if (error) out[id] = { state: 'none', reason: `The rate could not be read: ${error}`, ...when }
    else if (!hit) out[id] = { state: 'none', reason: 'No carrier offers a rate for this parcel.', ...when }
    else if ('error' in hit) out[id] = { state: 'none', reason: hit.error, ...when }
    else out[id] = { state: 'read', rate: hit, ...when }
  }
  return out
}

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** The board's status words (O18 STATUS_WORD); the tone is the word's (R4, `_ui/statusTone.ts`). */
const STATUS_WORD: Record<string, string> = {
  DRAFT: 'Draft', READY_TO_PICK: 'To pick', PICKED: 'Picked', PACKED: 'Packed', LABEL_PRINTED: 'Label printed', SHIPPED: 'Shipped',
  IN_TRANSIT: 'In transit', DELIVERED: 'Delivered', RETURNED: 'Returned', CANCELLED: 'Cancelled', ON_HOLD: 'On hold',
}

export function statusWord(status: string): [string, Tone] {
  const word = STATUS_WORD[status]
  return word ? [word, statusTone(word)] : [status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' '), 'neutral']
}

/** The carrier as the board names it: "Sendcloud", "Buy Shipping", "Manual carrier". */
export function carrierWord(code: string): string {
  if (code === 'MANUAL') return 'Manual carrier'
  if (code === 'AMAZON_BUY_SHIPPING') return 'Buy Shipping'
  if (code === 'SENDCLOUD') return 'Sendcloud'
  return code
}

/** "Sendcloud · GLS Business Parcel 0-2 kg"; a manual carrier with no service is just "Manual carrier". */
export function carrierText(code: string, service: string | null | undefined): string {
  return service ? `${carrierWord(code)} · ${service}` : carrierWord(code)
}

const hoursSince = (iso: string | null | undefined, now: Date) => (iso ? Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 3_600_000)) : null)

/** Why a parcel is on Exceptions (O20): the problem tag, its tone and the line under it. */
export function exceptionWords(row: ShipRow, now: Date): { text: string; tone: Tone; sub: string } {
  switch (row.exceptionReason) {
    case 'NO_PICKUP_48H': {
      const h = hoursSince(row.labelPrintedAt ?? row.createdAt, now)
      return { text: `No pickup for ${durationWords(h ?? 48)}`, tone: 'warning', sub: 'Label bought, not shipped' }
    }
    case 'NO_SCAN_72H': {
      const h = hoursSince(row.lastTrackingAt ?? row.shippedAt, now)
      return { text: `No carrier scan for ${durationWords(h ?? 72)}`, tone: 'warning', sub: row.shippedAt ? `Shipped ${whenInSentence(row.shippedAt, { now })}` : 'Shipped' }
    }
    case 'DELIVERY_ATTEMPTED':
      return { text: 'Delivery attempted', tone: 'warning', sub: row.lastTrackingAt ? `Last scan ${whenInSentence(row.lastTrackingAt, { now })}` : 'No scan time stored' }
    case 'RETURNED_TO_SENDER':
      return { text: 'Returned to sender', tone: 'danger', sub: row.lastTrackingAt ? `Carrier sent it back ${dayWords(row.lastTrackingAt, { now })}` : 'Carrier sent it back' }
    case 'RETURNED':
      return { text: 'Returned', tone: 'danger', sub: 'The parcel came back' }
    case 'LABEL_STILL_PAID':
      // "Cancelled, the label is still paid: <why>." (the API writes it): the sentence after the colon.
      return { text: 'Do not send it: the order is cancelled', tone: 'danger', sub: (row.heldReason ?? '').split(': ').slice(1).join(': ') || 'Its label is still paid' }
    case 'LABEL_OUTDATED':
      return { text: 'Do not send it: the buyer has a new address', tone: 'danger', sub: 'The label has the old one. Void it, then buy a new one' }
    case 'UPLOAD_FAILED':
      return { text: 'Tracking upload failed', tone: 'danger', sub: row.trackingUpload?.lastError || row.trackingPushError || 'The channel refused it' }
    case 'EXCEPTION':
      return { text: 'Carrier exception', tone: 'danger', sub: row.lastTrackingAt ? `Last scan ${whenInSentence(row.lastTrackingAt, { now })}` : 'No scan time stored' }
    default: {
      const [text, tone] = statusWord(row.status)
      return { text, tone, sub: '' }
    }
  }
}

/** The channels the tracking job uploads to (Tracking to channels' TRACKING_CHANNELS). */
const UPLOAD_CHANNELS: readonly string[] = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']

/**
 * The "To channel" tag (O19c, O19d): the newest tracking upload's state, in Tracking to channels' words (R-V3 "Waiting").
 * A parcel that left with a tracking number, for a channel the job serves, and no upload at all says "Not sent" (as the
 * Missing tab does), never a dash that hides it (audit V).
 */
export function uploadWords(row: ShipRow): { tone: Tone; text: string } {
  const s = row.trackingUpload?.status
  const word = (text: string) => ({ tone: statusTone(text), text })
  if (s === 'SUCCESS' || (!s && row.trackingPushedAt)) return word('Sent')
  if (s === 'FAILED' || s === 'DEAD_LETTER' || (!s && row.trackingPushError)) return word('Failed')
  if (s === 'PENDING' || s === 'IN_FLIGHT') return word('Waiting')
  if (row.status === 'LABEL_PRINTED') return word('On ship')
  const left = row.status === 'SHIPPED' || row.status === 'IN_TRANSIT' || row.status === 'DELIVERED'
  if (!s && left && row.trackingNumber?.trim() && UPLOAD_CHANNELS.includes(row.order?.channel ?? '')) return word('Not sent')
  return word('—')
}

/** Which columns a tab shows, and their heads (the board's rules). */
export function tabColumns(tab: ShipTab) {
  return {
    // Boards O18–O21 (P1 §3.5): the stage line replaces the Status tag and the tab's date; Status stays on Trash ("Was
    // packed"), Problem on Exceptions, the date on Trash only ("Moved to trash").
    showStatus: tab === 'exceptions' || tab === 'trash',
    showStage: tab !== 'trash',
    showDate: tab === 'trash',
    showMoney: !['trash', 'label_to_buy'].includes(tab),
    showTrack: tab === 'in_transit' || tab === 'delivered',
    statusHead: tab === 'exceptions' ? 'Problem' : 'Status',
    dateHead: ({ label_to_buy: 'Created', label_printed: 'Label bought', in_transit: 'Shipped', delivered: 'Delivered', exceptions: 'Since', trash: 'Moved to trash' } as const)[tab],
    moneyHead: tab === 'label_to_buy' ? 'Rate' : 'Label cost',
  }
}

/** The order's lines as OrderLine reads them. */
export function rowLines(row: ShipRow): OrderLineItem[] {
  return row.items.map((it) => ({ sku: it.sku, title: it.title ?? null, variant: it.variant ?? null, qty: it.quantity, image: it.thumbnailUrl ?? null }))
}

/** The date a tab shows, and the line under it. */
function dateOf(row: ShipRow, tab: ShipTab, now: Date): { date: string; sub: string } {
  switch (tab) {
    case 'label_to_buy': return { date: whenWords(row.createdAt, { now }), sub: row.packedAt ? 'Packed' : statusWord(row.status)[0] }
    case 'label_printed': return { date: whenWords(row.labelPrintedAt, { now }), sub: row.carrierCode === 'MANUAL' && row.trackingNumber ? 'Tracking typed in' : '' }
    case 'in_transit': return { date: whenWords(row.shippedAt, { now }), sub: row.lastTrackingAt ? `Last scan ${whenInSentence(row.lastTrackingAt, { now })}` : 'No scan yet' }
    case 'delivered': {
      // R-V2: the trip in the one age unit ("20 h", "3 d").
      const trip = hoursBetween(row.shippedAt, row.deliveredAt)
      return { date: whenWords(row.deliveredAt, { now }), sub: row.shippedAt ? `Shipped ${dayWords(row.shippedAt, { now })}${trip != null ? ` · ${durationWords(Math.max(0, trip))}` : ''}` : '' }
    }
    case 'exceptions': {
      const since = row.exceptionReason === 'NO_PICKUP_48H' ? row.labelPrintedAt : row.shippedAt ?? row.labelPrintedAt ?? row.createdAt
      return { date: whenWords(since, { now }), sub: row.shippedAt ? 'Shipped' : row.labelPrintedAt ? 'Label bought' : 'Created' }
    }
    case 'trash': return {
      date: whenWords(row.deletedAt, { now }),
      // Board O21: "by M. Prova · Has a label".
      sub: [row.deletedByName ? `by ${row.deletedByName}` : null, row.labelPrintedAt || row.trackingNumber ? 'Has a label' : null].filter(Boolean).join(' · '),
    }
  }
}

export interface ShipRowView {
  id: string
  orderId: string | null
  orderRef: string
  /** "Amazon IT · Officina Esempio S.r.l." */
  chanBuyer: string
  channel: string
  market: string | null
  fulfilment: FulfilmentInput | null
  prime: boolean
  business: boolean
  payment?: OrderPayment
  lines: OrderLineItem[]
  stTone: Tone
  stText: string
  stSub: string
  carrier: string
  service: string
  tracking: string
  sep: boolean
  date: string
  dateSub: string
  money: string
  moneySub: string
  upTone: Tone
  upText: string
  manual: boolean
}

/** One row's words for its tab. `rate` (Label to buy) names the carrier and service the Buy button buys. */
export function shipRowView(row: ShipRow, tab: ShipTab, now: Date, rate?: RateRead): ShipRowView {
  const o = row.order
  const channel = o?.channel ?? ''
  const manual = row.carrierCode === 'MANUAL'
  const read = rate?.state === 'read' ? rate.rate : null
  const carrierCode = read ? read.source : row.carrierCode
  const service = (read ? read.serviceName : row.serviceName) ?? ''
  const serviceText = manual && !row.serviceName ? '' : service
  const tracking = row.trackingNumber || (tab === 'label_to_buy' ? '' : tab === 'trash' ? 'No label' : '—')
  const exc = tab === 'exceptions' ? exceptionWords(row, now) : null
  const [stWord, stTone] = statusWord(row.status)
  // R12: no stored cost (none, or 0 — a manual carrier, or a label from before costs were stored) is "—", never €0.00.
  const cost = row.costCents != null && row.costCents > 0 ? row.costCents / 100 : null
  const d = dateOf(row, tab, now)
  const up = tab === 'label_to_buy' || tab === 'trash' ? { tone: 'neutral' as Tone, text: '—' } : uploadWords(row)
  return {
    id: row.id,
    orderId: row.orderId ?? o?.id ?? null,
    orderRef: o?.channelOrderId || 'No order',
    chanBuyer: [channel ? channelWords(channel, o?.marketplace) : null, o?.customerName || 'No name'].filter(Boolean).join(' · '),
    channel,
    market: o?.marketplace ?? null,
    fulfilment: FULFILMENTS.includes(o?.fulfilment as FulfilmentInput) ? (o?.fulfilment as FulfilmentInput) : null,
    prime: !!o?.isPrime,
    business: !!o?.isBusinessOrder,
    payment: row.payment,
    lines: rowLines(row),
    stTone: exc ? exc.tone : row.wait ? 'warning' : stTone,
    stText: exc ? exc.text : row.wait ? 'Waits' : stWord,
    stSub: exc ? exc.sub : row.wait ? (row.wait.until ? `until ${whenInSentence(row.wait.until, { now })}` : 'a cancel is asked') : tab === 'trash' ? `Was ${stWord.toLowerCase()}` : row.warehouse?.code ?? 'No warehouse',
    carrier: carrierWord(carrierCode),
    service: serviceText,
    tracking,
    sep: !!serviceText && !!tracking,
    date: d.date,
    dateSub: d.sub,
    money: cost == null ? '—' : moneyWords(cost, row.currencyCode ?? 'EUR'),
    moneySub: cost == null ? NO_COST : row.costSource === 'SENDCLOUD_ESTIMATE' ? 'estimated' : 'from carrier',
    upTone: up.tone,
    upText: up.text,
    manual,
  }
}

/** R12 (lead ruling 12-11): the words under "—" when no cost is stored. */
const NO_COST = 'No cost stored'

/** The toolbar's count: "2 shipments", or "1 shown of 2" while a filter narrows the tab. */
export function countLabel(shown: number, tabTotal: number | undefined, filtered: boolean): string {
  if (tabTotal === undefined) return `${shown} ${shown === 1 ? 'shipment' : 'shipments'}`
  return filtered ? `${shown} shown of ${tabTotal}` : `${tabTotal} ${tabTotal === 1 ? 'shipment' : 'shipments'}`
}

/** The footer: "2 shipments in Label to buy" (the count of the tab under the filters). */
export function footWords(total: number, tab: ShipTab): { count: number; rest: string } {
  return { count: total, rest: `${total === 1 ? 'shipment' : 'shipments'} in ${tabDef(tab).label}` }
}

/** The footer's note when a tab holds more rows than one read shows. */
export function moreRowsWords(shown: number, total: number): string | null {
  return total > shown ? `Showing the newest ${shown}: narrow the filters to see the others` : null
}

// ── Buying labels ────────────────────────────────────────────────────────────────────────────────────────────────────

/** A manual carrier has no label to buy (the board's held words). */
export const MANUAL_NO_LABEL = 'A manual-carrier parcel has no label to buy: enter its tracking instead.'
/** A row whose last buy has no known outcome waits for the list to be read again. */
export const RELOAD_FIRST = 'Reload to check first: the last buy did not answer'
/**
 * A row whose label was bought at the carrier but not recorded on the parcel (LABEL_BOUGHT_STATE_CHANGED). The parcel can
 * stay on Label to buy with no label and no claim, so a list read never frees it (see Unrecorded).
 */
export const NOT_RECORDED = 'A label was already bought at the carrier for this parcel, but Nexus did not record it. Open the order and check with the carrier before buying again.'
/** A row whose label is being bought now. */
export const BUYING = 'Buying…'

/**
 * Why a row may not be bought, held or trashed now, by id: being bought, or its last buy is not settled (no known outcome,
 * or bought but not recorded) until a list read that started after it. Empty = free.
 */
export type Blocked = Readonly<Record<string, string>>

/**
 * Mark entries: id → the number of the last list read started before the mark (`at`) and why. A read numbered after
 * `at` started after the buy ended, so it shows the parcel's real state and frees it.
 */
export type Waiting = Readonly<Record<string, { at: number; reason: string }>>

export function freedBy(waiting: Waiting, readSeq: number): Waiting {
  const out: Record<string, { at: number; reason: string }> = {}
  for (const [id, w] of Object.entries(waiting)) if (w.at >= readSeq) out[id] = w
  return Object.keys(out).length === Object.keys(waiting).length ? waiting : out
}

/**
 * Parcels whose label was bought at the carrier but not recorded (LABEL_BOUGHT_STATE_CHANGED), by id, kept in this tab's
 * session storage. A list read never frees them (the parcel may stay on Label to buy with no label): only the row leaving
 * Label to buy does. `key` and `body` are the buy that got that answer: a resend uses both, never a new key or a re-read
 * rate, so the server replays its stored answer instead of buying a second label.
 */
export interface UnrecordedEntry { ref: string; orderId: string | null; key: string; body: unknown }
export type Unrecorded = Readonly<Record<string, UnrecordedEntry>>

/**
 * What a list read says about the marked parcels. A row seen on another tab has left Label to buy (label recorded,
 * moved, held or trashed): its mark goes. A COMPLETE Label to buy read (no filter, no search, every row on the page)
 * without the row: it left too. Anything else (a filtered or partial read, the row still on Label to buy) keeps it.
 */
export function settleUnrecorded(marks: Unrecorded, read: { tab: ShipTab; complete: boolean; ids: readonly string[] }): Unrecorded {
  const seen = new Set(read.ids)
  const out: Record<string, UnrecordedEntry> = {}
  for (const [id, m] of Object.entries(marks)) {
    const left = read.tab !== 'label_to_buy' ? seen.has(id) : read.complete && !seen.has(id)
    if (!left) out[id] = m
  }
  return Object.keys(out).length === Object.keys(marks).length ? marks : out
}

export function blockedRows(busy: ReadonlySet<string>, waiting: Waiting, unrecorded: Unrecorded = {}): Blocked {
  const out: Record<string, string> = {}
  for (const [id, w] of Object.entries(waiting)) out[id] = w.reason
  for (const id of busy) out[id] = BUYING
  // Last: a parcel with a label bought but not recorded is held whatever else is going on.
  for (const id of Object.keys(unrecorded)) out[id] = NOT_RECORDED
  return out
}

/** Hold and Move to trash on the ticked rows: held while one of them is being bought or its buy is not settled. */
export function stepHeldReason(ticked: readonly ShipRow[], blocked: Blocked): string | null {
  const reasons = ticked.map((r) => blocked[r.id]).filter(Boolean)
  if (reasons.length === 0) return null
  if (reasons.includes(NOT_RECORDED)) return NOT_RECORDED
  if (reasons.includes(BUYING)) return 'A ticked parcel’s label is being bought: wait for it to finish'
  return 'A ticked parcel’s last label buy is not settled: reload or open its order first'
}

/** The grey reason on Buy, Mark shipped and Reprint while the parcel waits; null = it does not. */
export const waitHeld = (row: Pick<ShipRow, 'wait'>): string | null =>
  (row.wait ? standsHeld(row.wait) : null)

export interface BuyItem {
  id: string
  orderRef: string
  /** "XAVIA-GLV-RED-S × 1" (+n). */
  line: string
  rate: Extract<BulkRate, { priceEur: number }>
  /** Ticked by hand although a person must look at the order first: the question before the purchase says why once more. */
  askFirst?: string
}

/** "XAVIA-GLV-RED-S × 1 +1" */
export function lineWords(row: ShipRow): string {
  const first = row.items[0]
  if (!first) return 'No lines'
  return `${first.sku} × ${first.quantity}${row.items.length > 1 ? ` +${row.items.length - 1}` : ''}`
}

/** What a bulk buy buys among the ticked rows: each with a known rate, not manual, not waiting for a reload. */
export function buyPlan(rows: readonly ShipRow[], ticked: ReadonlySet<string>, rates: Readonly<Record<string, RateRead | undefined>>, blocked: Blocked) {
  const items: BuyItem[] = []
  let manual = 0
  let unknown = 0
  let busy = 0
  let unrecorded = 0
  let waits = 0
  for (const row of rows) {
    if (!ticked.has(row.id)) continue
    if (row.carrierCode === 'MANUAL') { manual += 1; continue }
    if (row.wait) { waits += 1; continue }
    if (blocked[row.id] === NOT_RECORDED) { unrecorded += 1; continue }
    if (blocked[row.id]) { busy += 1; continue }
    const r = rates[row.id]
    if (r?.state !== 'read') { unknown += 1; continue }
    items.push({ id: row.id, orderRef: row.order?.channelOrderId || 'No order', line: lineWords(row), rate: r.rate, ...(row.askFirst ? { askFirst: row.askFirst } : {}) })
  }
  const total = Math.round(items.reduce((sum, it) => sum + it.rate.priceEur, 0) * 100) / 100
  return { items, total, manual, unknown, busy, unrecorded, waits }
}

/** Why "Buy labels" is held when nothing ticked can be bought. */
export function buyHeldReason(plan: { items: unknown[]; manual: number; unknown: number; busy?: number; unrecorded?: number; waits?: number }, running = false): string | null {
  if (running) return 'Labels are being bought: wait for the run to finish'
  if (plan.items.length > 0) return null
  if (plan.waits && !plan.busy && !plan.unrecorded && plan.unknown === 0 && plan.manual === 0) return 'The ticked parcels wait: release their orders first'
  if (plan.unrecorded && !plan.busy && plan.unknown === 0 && plan.manual === 0) return NOT_RECORDED
  if (plan.busy && plan.unknown === 0 && plan.manual === 0) return 'The ticked parcels are being bought or wait for a reload'
  if (plan.manual > 0 && plan.unknown === 0 && !plan.busy) return MANUAL_NO_LABEL
  return 'The price is not known yet for the ticked parcels'
}

/**
 * The ticked parcels "Buy n labels" leaves out, in words (audit r2: "Buy 1 label" with 2 ticked said nothing about the
 * other), or null when it takes every ticked parcel (or none: the held reason says why).
 */
export function buyLeftOutWords(plan: { items: unknown[]; manual: number; unknown: number; busy?: number; unrecorded?: number; waits?: number }): string | null {
  if (plan.items.length === 0) return null
  const parts = [
    plan.manual ? `${plan.manual} with a manual carrier (Enter tracking)` : '',
    plan.unknown ? `${plan.unknown} with no price read yet` : '',
    plan.busy ? `${plan.busy} being bought` : '',
    plan.unrecorded ? `${plan.unrecorded} not settled yet` : '',
    plan.waits ? `${plan.waits} that ${plan.waits === 1 ? 'waits' : 'wait'}` : '',
  ].filter(Boolean)
  return parts.length ? `Leaves out ${parts.join(', ')}` : null
}

export const labelsWord = (n: number) => (n === 1 ? 'label' : 'labels')

/** POST /shipments/:id/print-label body: the rate shown, so the server buys it at most at this price or refuses. */
export function buyBody(rate: Extract<BulkRate, { priceEur: number }>) {
  // Every page asks before it buys for an order that is not paid (`rate.notPaid`, _lib/notPaid.ts); the body carries that yes.
  return paidOrNot({ source: rate.source, carrier: rate.carrier, serviceName: rate.serviceName, priceCents: Math.round(rate.priceEur * 100), currencyCode: 'EUR' }, rate.notPaid)
}

/** A buy-confirm line: "402-… · XAVIA-GLV-RED-S × 1 · €6.20 · Sendcloud · GLS Business Parcel 0-2 kg". */
export function buyLine(it: BuyItem): { head: string; price: string } {
  return { head: `${it.orderRef} · ${it.line}`, price: `${moneyWords(it.rate.priceEur)} · ${carrierText(it.rate.source, it.rate.serviceName)}` }
}

// ── Answers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Refusal {
  error?: string
  code?: string
  now?: { priceCents?: number; currencyCode?: string }
  /** LABEL_BOUGHT_STATE_CHANGED: the carrier sold the label (money moved), the parcel was not updated. */
  labelBought?: boolean
  trackingNumber?: string | null
}

/** The answer says a label was bought at the carrier although the parcel did not record it. */
export function moneyMoved(body: { code?: string; labelBought?: boolean } | null | undefined): boolean {
  return body?.labelBought === true || body?.code === 'LABEL_BOUGHT_STATE_CHANGED'
}

/** Refusals after which the rate on screen is wrong: it is read again before any new buy. */
const REREAD_CODES = new Set(['PRICE_CHANGED', 'RATE_GONE', 'SOURCE_MISMATCH'])

export interface ConflictWords {
  tone: 'danger' | 'warning'
  title: string
  desc: string
  /**
   * The banner's button: reload the list, open the order, or (`show`) tick the shipments the 409 named so they stand out
   * (`ids`; none on screen → the list is read again).
   */
  action: { label: string; kind: 'reload' | 'order' | 'retry' | 'show'; ids?: readonly string[] }
}

/** The shipment ids a 409 named (`shipments: [{ id, … }]`); anything else is left out. */
export function refusedIds(shipments: readonly unknown[] | null | undefined): string[] {
  return (shipments ?? []).flatMap((x) => {
    const id = (x as { id?: unknown } | null)?.id
    return typeof id === 'string' && id ? [id] : []
  })
}

/**
 * A 409 in the board's CONFLICTS words (O22), with the order it was about. Null for a code the board does not draw (the
 * caller then uses the order popup's refusal words).
 */
export function conflictWords(code: string | undefined, ref: string, count = 1, ids: readonly string[] = []): ConflictWords | null {
  switch (code) {
    case 'LABEL_IN_PROGRESS':
      return { tone: 'danger', title: 'A label is being bought for this parcel right now', desc: `409 LABEL_IN_PROGRESS · order ${ref}: wait for it to finish, then reload. It is never bought twice.`, action: { label: 'Reload', kind: 'reload' } }
    case 'SHIPMENT_STATE':
      return { tone: 'danger', title: 'This parcel already has a label', desc: `409 · order ${ref}: void it first to buy a new one. One paid label per parcel.`, action: { label: 'Open the order', kind: 'order' } }
    case 'LABEL_STATE_UNKNOWN':
      return { tone: 'warning', title: 'Could not check an earlier label purchase with the carrier', desc: `409 LABEL_STATE_UNKNOWN · order ${ref}: try again in a few minutes.`, action: { label: 'Try again', kind: 'retry' } }
    case 'SHIPMENT_LABELLED':
      return { tone: 'danger', title: `${count} ${count === 1 ? 'shipment has' : 'shipments have'} a label: void the ${count === 1 ? 'label' : 'labels'} first`, desc: '409 SHIPMENT_LABELLED: a moving parcel never goes to the trash. Nothing moved.', action: { label: 'Show them', kind: 'show', ids } }
    case 'SHIPMENT_SECOND_ROOT':
      return { tone: 'danger', title: 'This order already has another live shipment', desc: `409 SHIPMENT_SECOND_ROOT · order ${ref}: cancel that one or move it to the trash, then restore this one.`, action: { label: 'Open the order', kind: 'order' } }
    case 'SHIPMENT_EXISTS':
      return { tone: 'danger', title: 'This order already has a shipment', desc: `409 SHIPMENT_EXISTS · order ${ref}: its parcels are already made.`, action: { label: 'Open the order', kind: 'order' } }
    case 'ORDER_CLOSED':
      return { tone: 'danger', title: `Order ${ref} is cancelled: its parcel is not marked shipped`, desc: '409 ORDER_CLOSED: void the label so the parcel does not leave.', action: { label: 'Open the order', kind: 'order' } }
    default:
      return null
  }
}

/**
 * One label of a bulk buy (O19b):
 *   bought       the server recorded it (paid = its cost);
 *   refused      a definite refusal, nothing bought: the only kind Retry sends again;
 *   unsure       no known outcome (no answer, a gateway, LABEL_STATE_UNKNOWN, a key conflict): never retried, the row waits
 *                for the next read;
 *   notRecorded  the carrier sold the label but the parcel changed meanwhile (money moved): never retried, never "nothing
 *                was charged"; the key is kept so a resend replays the stored answer.
 */
export type BuyOutcomeKind = 'bought' | 'refused' | 'unsure' | 'notRecorded'

export interface BuyOutcome {
  id: string
  orderRef: string
  rate: Extract<BulkRate, { priceEur: number }>
  kind: BuyOutcomeKind
  /** What was paid, from the server's answer (null when it did not say). */
  paidEur?: number | null
  tracking?: string | null
  labelUrl?: string | null
  /** Why it was not bought, in the API's words. */
  reason?: string
  /** The rate on screen is wrong now (PRICE_CHANGED, RATE_GONE, SOURCE_MISMATCH): it is read again before a retry. */
  rereadRate?: boolean
}

const OUTCOME_TAG: Record<BuyOutcomeKind, { tone: 'success' | 'danger' | 'warning'; text: string }> = {
  bought: { tone: 'success', text: 'Bought' },
  refused: { tone: 'danger', text: 'Failed' },
  unsure: { tone: 'warning', text: 'Not sure' },
  notRecorded: { tone: 'warning', text: 'Bought, not recorded' },
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`)

/**
 * What Retry would buy: the definite refusals only, each at the rate on screen NOW (re-read after a price change). A row
 * whose new rate is not read yet holds Retry; one with no rate any more is left out with its reason.
 */
export function retryPlan(outcomes: readonly BuyOutcome[], rates: Readonly<Record<string, RateRead | undefined>>, lines: Readonly<Record<string, string>> = {}) {
  const items: BuyItem[] = []
  let reading = 0
  let gone = 0
  for (const o of outcomes) {
    if (o.kind !== 'refused') continue
    const r = rates[o.id]
    if (o.rereadRate || r) {
      if (!r || r.state === 'reading') { reading += 1; continue }
      if (r.state === 'none') { gone += 1; continue }
      items.push({ id: o.id, orderRef: o.orderRef, line: lines[o.id] ?? '', rate: r.rate })
    } else {
      items.push({ id: o.id, orderRef: o.orderRef, line: lines[o.id] ?? '', rate: o.rate })
    }
  }
  const total = Math.round(items.reduce((sum, it) => sum + it.rate.priceEur, 0) * 100) / 100
  const before = Math.round(outcomes.filter((o) => o.kind === 'refused').reduce((sum, o) => sum + o.rate.priceEur, 0) * 100) / 100
  return {
    items,
    total,
    /** The new total is higher than what was asked: the confirm shows it again before anything is bought. */
    wentUp: total > before,
    label: items.length ? `Retry failed (${items.length}) · ${moneyWords(total)}` : null,
    heldReason: reading > 0 ? 'Reading the new price first' : items.length === 0 && gone > 0 ? 'No carrier offers a rate for these parcels now' : null,
  }
}

/** The bulk result's title, subtitle and rows. Spent = what the server says was paid, never the screen's rate. */
export function bulkBuyWords(outcomes: readonly BuyOutcome[]) {
  const by = (k: BuyOutcomeKind) => outcomes.filter((o) => o.kind === k)
  const done = by('bought')
  const refused = by('refused')
  const unsure = by('unsure')
  const notRecorded = by('notRecorded')
  const spent = Math.round(done.reduce((s, o) => s + (o.paidEur ?? 0), 0) * 100) / 100
  // A label bought but not recorded cost money the screen cannot name: the spent sum says so with "+".
  const paidKnown = done.every((o) => o.paidEur != null) && notRecorded.length === 0
  const title = `${done.length} of ${outcomes.length} ${labelsWord(outcomes.length)} bought${done.length || notRecorded.length ? ` · ${moneyWords(spent)}${paidKnown ? '' : '+'} spent` : ''}`
  const subtitle = refused.length + unsure.length + notRecorded.length === 0
    ? 'Every label was bought.'
    : [
      refused.length ? `${plural(refused.length, 'One label', 'labels')} failed. Nothing was charged for ${refused.length === 1 ? 'it' : 'them'}.` : null,
      unsure.length ? `${plural(unsure.length, 'One label', 'labels')} did not answer: reload before buying again.` : null,
      notRecorded.length ? `${plural(notRecorded.length, 'One label was', 'labels were')} bought at the carrier but not recorded on ${notRecorded.length === 1 ? 'its parcel' : 'their parcels'}: open the order before anything else.` : null,
    ].filter(Boolean).join(' ')
  const rows = outcomes.map((o) => ({
    id: o.id,
    label: o.orderRef,
    tag: OUTCOME_TAG[o.kind],
    detail: o.kind === 'bought'
      ? [`${carrierWord(o.rate.source)} ${o.rate.serviceName}`, o.paidEur != null ? moneyWords(o.paidEur) : null, o.tracking || null].filter(Boolean).join(' · ')
      : `${carrierWord(o.rate.source)} ${o.rate.serviceName} · ${moneyWords(o.rate.priceEur)}`,
    reason: o.kind === 'bought' ? undefined : o.reason,
  }))
  return {
    title,
    subtitle,
    rows,
    openLabel: done.length ? `Open ${done.length} ${labelsWord(done.length)}` : null,
  }
}

/** The notice after one row's label was bought (the server's service and price, not the screen's). */
export function boughtNotice(orderRef: string, paidEur: number | null, rate: Extract<BulkRate, { priceEur: number }>, opened: boolean) {
  const price = paidEur != null ? moneyWords(paidEur) : null
  return {
    title: `Label bought for ${orderRef}`,
    desc: `${[price, `${carrierWord(rate.source)} ${rate.serviceName}`].filter(Boolean).join(' · ')}. ${opened ? 'It opens in a new tab to print.' : 'It is in Label printed: open it there to print.'}`,
  }
}

/** Hold and Move to trash (O18 modals). */
export const HOLD_WORDS = {
  title: (n: number) => `Hold ${n} ${n === 1 ? 'shipment' : 'shipments'}?`,
  subtitle: 'They leave this list and wait on the Ship queue, On hold tab, until someone releases them.',
  confirm: (n: number) => `Hold ${n}`,
  reasonLabel: 'Reason',
  reasonHint: 'Shown on the held order',
  done: (n: number) => ({ title: `${n} ${n === 1 ? 'shipment' : 'shipments'} held`, desc: 'They wait on the Ship queue, On hold tab.' }),
}

export const TRASH_WORDS = {
  title: (n: number) => `Move ${n} ${n === 1 ? 'shipment' : 'shipments'} to the trash?`,
  subtitle: 'Their orders go back to the Ship queue. You can restore them from Trash.',
  confirm: (n: number) => `Move ${n} to trash`,
  done: (n: number) => ({ title: `${n} ${n === 1 ? 'shipment' : 'shipments'} moved to the trash`, desc: 'Their orders are back on the Ship queue.' }),
}

/** Bulk hold's answer: what moved and what did not. */
export function holdResultWords(held: number, skipped: number) {
  const done = HOLD_WORDS.done(held)
  return skipped > 0 ? { ...done, desc: `${done.desc} ${skipped} could not be held: their status changed. Reload to see them.` } : done
}

/** Why a read failed, in the board's words (O18b). */
/** R-V1: a failed list read in the server's own words (its `error`, else "Nexus answered 500."); no answer → "Nexus did not answer." */
export function readErrorWords(status: number | null, body?: unknown): string {
  return status == null ? 'Nexus did not answer.' : answerWords(status, body)
}

/** What one label buy's answer means: bought (with what the server says was paid), not known, or refused (with words). */
export type BuyAnswer =
  | { kind: 'bought'; paidEur: number | null; tracking: string | null; labelUrl: string | null }
  | { kind: 'unsure'; reason: string; banner: { tone: 'warning' | 'danger'; title: string; desc: string } }
  | { kind: 'notRecorded'; reason: string; banner: ConflictWords }
  | { kind: 'refused'; reason: string; rereadRate: boolean; banner: ConflictWords | { tone: 'warning' | 'danger' | 'info'; title: string; desc: string } }

export interface LabelAnswerBody extends Refusal {
  costCents?: number | null
  trackingNumber?: string | null
  labelUrl?: string | null
}

/** A label buy's answer in words. Never "failed" when the answer does not say (no answer, a gateway, LABEL_STATE_UNKNOWN). */
export function buyAnswer(status: number | null, body: LabelAnswerBody | null, ref: string): BuyAnswer {
  if (status != null && status >= 200 && status < 300) {
    return { kind: 'bought', paidEur: body?.costCents != null ? body.costCents / 100 : null, tracking: body?.trackingNumber ?? null, labelUrl: body?.labelUrl ?? null }
  }
  // Money moved (checked before anything else): never "failed", never "nothing charged", never bought again from here.
  if (moneyMoved(body)) {
    return {
      kind: 'notRecorded',
      reason: NOT_RECORDED,
      banner: {
        tone: 'danger',
        title: `A label was bought for ${ref}, but the parcel changed meanwhile`,
        desc: `The carrier charged for it${body?.trackingNumber ? ` (tracking ${body.trackingNumber})` : ''}; it is not recorded on the parcel. Open the order and check it before anything else. Pressing Buy again for this parcel only repeats this answer: no second label.`,
        action: { label: 'Open the order', kind: 'order' },
      },
    }
  }
  if (unknownOutcome(status, body as RefusalBody | null)) {
    const c = conflictWords(body?.code, ref)
    const banner = c ?? { tone: 'warning' as const, title: `Not sure the label for ${ref} was bought`, desc: 'The server did not say. Reload before buying again: the same press never buys twice.' }
    return { kind: 'unsure', reason: 'No answer: it may have been bought. Reload before buying again.', banner: { tone: banner.tone === 'danger' ? 'danger' : 'warning', title: banner.title, desc: banner.desc } }
  }
  if (body?.code === 'PRICE_CHANGED') {
    const now = body.now?.priceCents != null ? moneyWords(body.now.priceCents / 100, body.now.currencyCode ?? 'EUR') : null
    const title = `The price changed${now ? ` to ${now}` : ''}: nothing was bought`
    return { kind: 'refused', reason: title, rereadRate: true, banner: { tone: 'warning', title, desc: `Order ${ref}: check the new price on the row, then buy again.` } }
  }
  const c = conflictWords(body?.code, ref)
  const reread = REREAD_CODES.has(body?.code ?? '')
  if (c) return { kind: 'refused', reason: body?.error || c.title, rereadRate: reread, banner: c }
  const b = refusalBanner(status ?? 0, body as RefusalBody | null)
  return { kind: 'refused', reason: body?.error || b.title, rereadRate: reread, banner: { tone: b.tone === 'info' ? 'info' : b.tone === 'warning' ? 'warning' : 'danger', title: b.title, desc: b.desc ?? '' } }
}

/** The ONE key hint of the page (board: "Keys: / Search · j Next row · …"); keys of later PRs are left out. */
export const KEY_HINTS = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: 'j', label: 'Next row' },
  { keyLabel: 'k', label: 'Previous row' },
  { keyLabel: 'x', label: 'Tick the row' },
  { keyLabel: 'Enter', label: 'Open the order' },
  { keyLabel: 'l', label: 'Buy label' },
  { keyLabel: 's', label: 'Mark shipped' },
  { keyLabel: 'h', label: 'Hold' },
  { keyLabel: '1–6', label: 'Tabs' },
  { keyLabel: 'Esc', label: 'Clear the ticks' },
] as const

/** The CSV of the rows on screen (Export CSV) or the ticked ones (Export ticked): what the columns show, as words. */
export function csvColumns(tab: ShipTab) {
  const c = tabColumns(tab)
  const cols: Array<{ header: string; value: (v: ShipRowView) => unknown }> = [
    { header: 'Order', value: (v) => v.orderRef },
    { header: 'Channel · customer', value: (v) => v.chanBuyer },
    { header: 'Items', value: (v) => v.lines.map((l) => `${l.sku} × ${l.qty}`).join(' | ') },
  ]
  // The file keeps the status word on every tab (the sheet draws it as the stage line) and the tab's date.
  cols.push({ header: c.statusHead, value: (v) => [v.stText, v.stSub].filter(Boolean).join(' · ') })
  cols.push({ header: 'Carrier', value: (v) => v.carrier }, { header: 'Service', value: (v) => v.service }, { header: 'Tracking', value: (v) => (v.tracking === '—' ? '' : v.tracking) })
  cols.push({ header: c.dateHead, value: (v) => v.date })
  if (c.showMoney) cols.push({ header: c.moneyHead, value: (v) => (v.money === '—' ? '' : v.money) })
  if (c.showTrack) cols.push({ header: 'To channel', value: (v) => v.upText })
  return cols
}

// ── "Buy labels" of a picked batch (Pick lists › a batch): this page with the batch's parcels, already chosen ─────────

/** `?batch=PL-0912&choose=1`: the parcels of the batch that wait for a label, each with its tick. The page drops `choose` once it is done. */
export const batchLabelsQuery = (code: string): string => `?batch=${encodeURIComponent(code)}&choose=1`
/** The parcels that start with a tick: all of them but an order that a person must look at first (`_lib/askFirst.ts`). */
export const chosenAtStart = (rows: ReadonlyArray<Pick<ShipRow, 'id' | 'askFirst'>>): string[] => rows.filter((r) => !r.askFirst).map((r) => r.id)
/** The address without `choose`, so that a reload or Back never ticks again. */
export function withoutChoose(query: string): string {
  const p = new URLSearchParams(query)
  p.delete('choose')
  const s = p.toString()
  return s ? `?${s}` : ''
}
