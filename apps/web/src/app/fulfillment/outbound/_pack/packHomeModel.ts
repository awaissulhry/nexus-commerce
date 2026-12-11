/**
 * Outbound › Pack home (`/fulfillment/outbound/pack`, ov2/pack-home; boards O15aPackHome, O15aPackHomePhone) — the pure
 * logic. No React: the tests import it in Node.
 *
 *   nextToPack       the Picked read (GET /pick-list?status=PICKED, up to 500) as rows, oldest first; held parcels
 *                    are left out (they sit on the Problem shelf)
 *   labelWords       the Label column: the service the shipping rule chose and its price (POST /shipments/bulk-rates);
 *                    no price → why, never a guessed one
 *   heldCountFrom    the Problem shelf's count = the Ship queue's On hold tab count (pending-orders counts.tabs.held);
 *                    unknown → null (no count shown)
 *   matchPicked      a scan against the rows: order no., shipment id, batch code, SKU
 *   lookupWords      a scan nothing picked matched, against GET /shipments/search (a tracking no.)
 */
import { shipmentStatusWords } from '../_lib/statusWords'
import { channelWords } from '../_lib/outboundWords'
import type { OrderLineItem } from '../_lib/orderLineModel'
import type { FulfilmentInput } from '../_lib/outboundWords'
import { moneyWords } from '../_queue/queueModel'
import type { PickListAnswer } from '../_pick/pickModel'

export const PACK_HOME_LIMIT = 500
export const PACK_HOME_POLL_MS = 60_000
/** The API's own cap for one bulk-rates call. */
export const BULK_RATES_MAX = 50
/** Rows per pager page; the rates of one page are read at a time. */
export const PACK_HOME_PAGE = 50

export const PICKED_QUERY = `status=PICKED&limit=${PACK_HOME_LIMIT}`
export const HELD_COUNT_QUERY = 'tab=held&pageSize=1'

export const PACK_SUBTITLE = 'Scan anything on the parcel: it opens, you pack, the next one opens'
export const SCAN_LABEL_DESKTOP = 'Scan the order no., batch, tracking or a SKU'
export const SCAN_HINT_DESKTOP = 'Order no., batch and SKU match the picked parcels below; tracking is looked up in Shipments.'
export const SCAN_LABEL_PHONE = 'Scan the order no., batch or a SKU'
export const SCAN_HINT_PHONE = 'Matches the picked parcels below; tracking is looked up in Shipments'
export const SHELF_TITLE = 'Opens Ship queue › On hold: parcels held with a reason'
export const EMPTY_TITLE = 'Nothing to pack'
export const EMPTY_HINT = 'Picked parcels wait here, oldest first. Mark them picked in Pick lists.'
export const KEYS_WORDS = { scan: 'Scan box', open: 'Open the match', next: 'Next row', previous: 'Previous row' } as const

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A pick-list shipment as the Picked read answers it (the pick row, plus the hold the API adds). */
type PickedShipment = PickListAnswer['warehouses'][number]['shipments'][number] & { held?: boolean }

export interface PackRow {
  id: string
  orderId: string | null
  orderRef: string
  channel: string | null
  market: string | null
  customer: string | null
  fulfilment: FulfilmentInput | null
  prime: boolean
  business: boolean
  lines: OrderLineItem[]
  units: number
  batch: string | null
  warehouse: string | null
  createdAt: string
}

/** Every picked parcel not on hold, oldest first (the API reads oldest first per warehouse; the warehouses are merged). */
export function nextToPack(answer: PickListAnswer | null): PackRow[] {
  if (!answer) return []
  const rows: PackRow[] = []
  for (const w of answer.warehouses) {
    for (const s of w.shipments as PickedShipment[]) {
      if (s.held) continue
      rows.push({
        id: s.shipmentId,
        orderId: s.orderId,
        orderRef: s.orderRef || s.shipmentId,
        channel: s.orderChannel,
        market: s.marketplace ?? null,
        customer: s.customerName?.trim() || null,
        fulfilment: (s.fulfilment ?? null) as FulfilmentInput | null,
        prime: !!s.isPrime,
        business: !!s.isBusinessOrder,
        lines: s.items.map((it) => ({ sku: it.sku, title: it.productName, variant: it.variant ?? null, qty: it.quantity, image: it.thumbnailUrl ?? null })),
        units: s.totalUnits,
        batch: s.pickBatch?.code ?? null,
        warehouse: w.warehouseId ? w.code : null,
        createdAt: s.createdAt,
      })
    }
  }
  return rows.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
}

/** "5 parcels picked, waiting to pack". */
export function queueWords(n: number): string {
  return `${plural(n, 'parcel', 'parcels')} picked, waiting to pack`
}

/** "Amazon DE · Lukas Berger" (no channel → the buyer alone). */
export function whoWords(row: Pick<PackRow, 'channel' | 'market' | 'customer'>): string {
  return [row.channel ? channelWords(row.channel, row.market) : null, row.customer].filter(Boolean).join(' · ')
}

/** "1 unit" / "3 units" — the phone card's count label. */
export function unitWord(n: number): string {
  return n === 1 ? 'unit' : 'units'
}

/** The phone's header: "Pack · IT-MAIN" when every row ships from one warehouse, else "Pack". */
export function phoneTitle(rows: readonly PackRow[]): string {
  const codes = new Set(rows.map((r) => r.warehouse).filter(Boolean))
  return codes.size === 1 ? `Pack · ${[...codes][0]}` : 'Pack'
}

// ── Label column (bulk rates) ────────────────────────────────────────────────────────────────────────────────────

export interface BulkRateOk {
  id: string
  priceEur: number
  carrier: string
  serviceName: string
  serviceCode: string
  source: 'SENDCLOUD' | 'AMAZON_BUY_SHIPPING' | string
  matched: 'SERVICE' | 'CHEAPEST'
}
export type BulkRate = BulkRateOk | { id: string; error: string }

export type RateRead =
  | { state: 'reading' }
  | { state: 'ok'; rate: BulkRateOk }
  | { state: 'none'; why: string }

/** The ids in calls the API takes (≤ 50 each). */
export function rateChunks(ids: readonly string[]): string[][] {
  const out: string[][] = []
  for (let i = 0; i < ids.length; i += BULK_RATES_MAX) out.push(ids.slice(i, i + BULK_RATES_MAX))
  return out
}

/** One bulk-rates answer as reads per id. An id the answer leaves out says so. */
export function ratesFrom(ids: readonly string[], body: { results?: BulkRate[] } | null): Record<string, RateRead> {
  const out: Record<string, RateRead> = {}
  const byId = new Map((body?.results ?? []).map((r) => [r.id, r]))
  for (const id of ids) {
    const r = byId.get(id)
    if (!r) out[id] = { state: 'none', why: 'Nexus gave no rate for this parcel.' }
    else if ('error' in r) out[id] = { state: 'none', why: r.error?.trim() || 'No carrier offers a rate for this parcel.' }
    else out[id] = { state: 'ok', rate: r }
  }
  return out
}

/** A failed bulk-rates call: every id in it says why. */
export function ratesFailed(ids: readonly string[], why: string): Record<string, RateRead> {
  const out: Record<string, RateRead> = {}
  for (const id of ids) out[id] = { state: 'none', why: `The rate could not be read: ${why}` }
  return out
}

/** "Amazon Buy Shipping" · "Sendcloud · Swiss Post". */
export function viaWords(rate: Pick<BulkRateOk, 'source' | 'carrier'>): string {
  if (rate.source === 'AMAZON_BUY_SHIPPING') return 'Amazon Buy Shipping'
  const carrier = rate.carrier?.trim()
  if (rate.source === 'SENDCLOUD') return carrier ? `Sendcloud · ${carrier}` : 'Sendcloud'
  return carrier || rate.source
}

/**
 * The Label cell: title "Poste Italiane Crono · €5.92", sub "Amazon Buy Shipping". A rate no rule chose (the cheapest the
 * carriers answered) says so in the sub. No price → "No price" and why; still reading → "Reading the rate…".
 */
export function labelWords(read: RateRead | undefined): { title: string; sub: string; priced: boolean } {
  if (!read || read.state === 'reading') return { title: 'Reading the rate…', sub: '', priced: false }
  if (read.state === 'none') return { title: 'No price', sub: read.why, priced: false }
  const { rate } = read
  const title = `${rate.serviceName} · ${moneyWords(rate.priceEur, 'EUR')}`
  const via = viaWords(rate)
  return { title, sub: rate.matched === 'SERVICE' ? via : `${via} · cheapest, no rule chose a service`, priced: true }
}

// ── Problem shelf ────────────────────────────────────────────────────────────────────────────────────────────────

/** The On hold tab's count, or null when unknown (no count is shown then, never a guessed 0). */
export function heldCountFrom(body: unknown): number | null {
  const held = (body as { counts?: { tabs?: { held?: unknown } } } | null)?.counts?.tabs?.held
  return typeof held === 'number' && Number.isFinite(held) && held >= 0 ? held : null
}

// ── Scan ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ScanKind = 'Order' | 'Shipment' | 'Batch' | 'SKU' | 'Tracking'

export type ScanMatch =
  | { kind: 'hit'; via: ScanKind; row: PackRow; why: string }
  | { kind: 'several'; via: ScanKind; rows: PackRow[]; words: string }
  | { kind: 'none' }

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/^#/, '')

/**
 * A scanned code against the picked rows (oldest first): an order no. (a "#" in front ignored), a shipment id, a batch
 * code (its next parcel), a SKU (the oldest parcel that holds it). An order with several picked parcels → a choice.
 */
export function matchPicked(rows: readonly PackRow[], raw: string): ScanMatch {
  const q = norm(raw)
  if (!q) return { kind: 'none' }
  const byOrder = rows.filter((r) => norm(r.orderRef) === q)
  if (byOrder.length === 1) return { kind: 'hit', via: 'Order', row: byOrder[0], why: 'Order number' }
  if (byOrder.length > 1) {
    return { kind: 'several', via: 'Order', rows: byOrder, words: `Order ${byOrder[0].orderRef} has ${byOrder.length} picked parcels: choose the one in your hands.` }
  }
  const byId = rows.find((r) => r.id.toLowerCase() === q)
  if (byId) return { kind: 'hit', via: 'Shipment', row: byId, why: 'Shipment' }
  const byBatch = rows.filter((r) => norm(r.batch) === q)
  if (byBatch.length > 0) {
    return { kind: 'hit', via: 'Batch', row: byBatch[0], why: `Batch ${byBatch[0].batch} — its next parcel to pack (${byBatch.length} left)` }
  }
  const bySku = rows.find((r) => r.lines.some((l) => norm(l.sku) === q))
  if (bySku) {
    const sku = bySku.lines.find((l) => norm(l.sku) === q)!.sku
    return { kind: 'hit', via: 'SKU', row: bySku, why: `${sku} — the oldest picked parcel that holds it` }
  }
  return { kind: 'none' }
}

/** A shipments/search row, the fields the lookup reads. */
export interface SearchShipment {
  id: string
  orderId: string | null
  status: string
  trackingNumber?: string | null
  order?: { channelOrderId?: string | null; channel?: string | null; marketplace?: string | null } | null
}

/** Statuses past packing: the parcel is packed already. */
const PAST_PACK = new Set(['PACKED', 'LABEL_PRINTED', 'SHIPPED', 'IN_TRANSIT', 'DELIVERED'])

export type LookupAnswer =
  | { kind: 'hit'; row: PackRow; why: string }
  | { kind: 'packed'; why: string; orderId: string | null; shipmentId: string }
  | { kind: 'none' }

/**
 * A code nothing picked matched, against shipments/search: only a row whose tracking no. (or order no., or id) is the
 * code itself counts. Picked and in the list → that row; past packing → "Already packed" and where it is; else none.
 */
export function lookupWords(rows: readonly PackRow[], raw: string, found: readonly SearchShipment[]): LookupAnswer {
  const q = norm(raw)
  const same = found.filter((s) => norm(s.trackingNumber) === q || norm(s.order?.channelOrderId) === q || s.id.toLowerCase() === q)
  for (const s of same) {
    const row = rows.find((r) => r.id === s.id)
    if (row) return { kind: 'hit', row, why: norm(s.trackingNumber) === q ? `Tracking ${raw.trim()}` : 'Order number' }
  }
  const packed = same.find((s) => PAST_PACK.has(s.status))
  if (!packed) return { kind: 'none' }
  const no = packed.order?.channelOrderId?.trim()
  const ch = packed.order?.channel ? channelWords(packed.order.channel, packed.order.marketplace) : null
  const what = no ? `${no}${ch ? ` (${ch})` : ''}` : 'a parcel'
  const status = shipmentStatusWords(packed.status).label.toLowerCase()
  const why = norm(packed.trackingNumber) === q ? `Tracking ${raw.trim()} is ${what}, ${status}` : `Order ${what} is ${status}`
  return { kind: 'packed', why, orderId: packed.orderId, shipmentId: packed.id }
}

/** The danger banner when nothing matches. */
export function noMatchWords(raw: string): string {
  return `Nothing picked matches "${raw.trim()}" and no shipment has that tracking. Check the parcel is picked, or look it up in Shipments.`
}

/** The danger banner when the tracking lookup itself failed: the code may still exist. */
export function lookupFailedWords(raw: string, why: string): string {
  return `Nothing picked matches "${raw.trim()}", and the tracking lookup in Shipments failed: ${why} Scan again to retry.`
}

/** The success banner's lines: title "Order: 305-…", detail "Order number · Amazon DE · Lukas Berger · 3 units". */
export function hitWords(via: ScanKind, row: PackRow, why: string): { title: string; detail: string } {
  return { title: `${via}: ${row.orderRef}`, detail: [why, whoWords(row), plural(row.units, 'unit', 'units')].filter(Boolean).join(' · ') }
}

/** A read that failed, in words (403 names the permission). */
export function readFailWords(status: number, body: { error?: unknown } | null, what: string): string {
  if (status === 403) return `You need the View inventory permission to see ${what}.`
  return typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : `Nexus answered ${status}.`
}
