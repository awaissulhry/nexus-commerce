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
import type { OrderPayment } from '@nexus/shared/orders'
import { shipmentStatusWords } from '../_lib/statusWords'
import { channelWords } from '../_lib/outboundWords'
import type { OrderLineItem } from '../_lib/orderLineModel'
import type { FulfilmentInput } from '../_lib/outboundWords'
import { moneyWords } from '../../_lib/money'
import type { PickListAnswer } from '../_pick/pickModel'
import { asSentence } from '../../_lib/sentence'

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
/** Visual pass (P1 §3.3, board O15aPackHome): the hint moved into an InfoTip; the field says what it takes. */
export const SCAN_PLACEHOLDER = 'Order, batch or SKU'
export const NEXT_TO_PACK_WORDS = 'Next to pack, oldest first'
export const SCAN_LABEL_PHONE = 'Scan the order no., batch or a SKU'
export const SCAN_HINT_PHONE = 'Matches the picked parcels below; tracking is looked up in Shipments'
export const SHELF_TITLE = 'Opens Ship queue › On hold: orders and parcels held with a reason'
export const EMPTY_TITLE = 'Nothing to pack'
export const EMPTY_HINT = 'Picked parcels wait here, oldest first. Mark them picked in Pick lists.'
export const KEYS_WORDS = { scan: 'Scan box', open: 'Open the match', next: 'Next row', previous: 'Previous row' } as const

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A pick-list shipment as the Picked read answers it (the pick row, plus the hold the API adds). */
type PickedShipment = PickListAnswer['warehouses'][number]['shipments'][number] & { held?: boolean; heldReason?: string | null; waits?: { until: string | null; reason: string } }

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
  payment?: OrderPayment
  lines: OrderLineItem[]
  units: number
  batch: string | null
  warehouse: string | null
  createdAt: string
  /** When it was marked picked (its wait starts here); null from an older API. */
  pickedAt: string | null
  /** No label until then: the buyer was asked, or somebody holds the order. */
  waits?: { until: string | null; reason: string }
  /** Why a person must look at the order before its label is bought (`_lib/askFirst.ts`). */
  askFirst?: string
}

/** A picked parcel on hold: on the Problem shelf, never on the list; a scan of it says so. */
export interface HeldRow extends PackRow { reason: string | null }

/** The Picked read split: the parcels to pack (not on hold) and the held ones, each oldest first (warehouses merged). */
export function splitPicked(answer: PickListAnswer | null): { rows: PackRow[]; held: HeldRow[] } {
  const rows: PackRow[] = []
  const held: HeldRow[] = []
  for (const w of answer?.warehouses ?? []) {
    for (const s of w.shipments as PickedShipment[]) {
      const row: PackRow = {
        id: s.shipmentId,
        orderId: s.orderId,
        orderRef: s.orderRef || s.shipmentId,
        channel: s.orderChannel,
        market: s.marketplace ?? null,
        customer: s.customerName?.trim() || null,
        fulfilment: (s.fulfilment ?? null) as FulfilmentInput | null,
        prime: !!s.isPrime,
        business: !!s.isBusinessOrder,
        ...(s.payment ? { payment: s.payment } : {}),
        lines: s.items.map((it) => ({ sku: it.sku, title: it.productName, variant: it.variant ?? null, qty: it.quantity, image: it.thumbnailUrl ?? null })),
        units: s.totalUnits,
        batch: s.pickBatch?.code ?? null,
        warehouse: w.warehouseId ? w.code : null,
        createdAt: s.createdAt,
        pickedAt: s.pickedAt ?? null,
        ...(s.waits ? { waits: s.waits } : {}),
        ...(s.askFirst ? { askFirst: s.askFirst } : {}),
      }
      if (s.held) held.push({ ...row, reason: s.heldReason?.trim() || null })
      else rows.push(row)
    }
  }
  // Oldest wait first: by when it was picked (the parcel's wait), then by when it was created.
  const since = (r: PackRow) => Date.parse(r.pickedAt ?? r.createdAt)
  const oldest = (a: PackRow, b: PackRow) => since(a) - since(b) || Date.parse(a.createdAt) - Date.parse(b.createdAt)
  return { rows: rows.sort(oldest), held: held.sort(oldest) }
}

/** Every picked parcel not on hold, oldest first. */
export function nextToPack(answer: PickListAnswer | null): PackRow[] {
  return splitPicked(answer).rows
}

/** The read hit the API's cap: there may be more picked parcels than were read. */
export function isCut(answer: PickListAnswer | null): boolean {
  return !!answer && answer.totals.shipments >= PACK_HOME_LIMIT
}

/** The toolbar / pager count. At the cap no exact number is claimed (held parcels are left out of the rows too). */
export function countWords(n: number, cut: boolean): string {
  return cut ? `The first ${PACK_HOME_LIMIT} picked parcels` : queueWords(n)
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

/**
 * The phone's header: "Pack · IT-MAIN" when every picked parcel (held ones too) ships from one warehouse, else "Pack".
 * The code comes from the Picked read's warehouses, as the Pick list's "To pick · IT-MAIN" comes from its read; with
 * nothing picked there is no warehouse to name.
 */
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
  /** The channel says that the order is not paid: asked once before the label is bought. */
  notPaid?: true
  /** Why a person must look at the order first: asked once before the label is bought. */
  askFirst?: string
}
export type BulkRate = BulkRateOk | { id: string; error: string; askFirst?: string }

export type RateRead =
  | { state: 'reading' }
  | { state: 'ok'; rate: BulkRateOk }
  | { state: 'none'; why: string }

/**
 * The ids whose rate is older than the list read `stamp` (or never asked): each list read that answers asks the visible
 * page's rates again (as the Shipments sheet does). A failed list read gives no new stamp, so nothing is asked and every
 * cell keeps the rate it shows; a cell says "Reading the rate…" only while a read for it is in flight.
 */
export function ratesToRead(ids: readonly string[], asked: ReadonlyMap<string, number>, stamp: number): string[] {
  return ids.filter((id) => (asked.get(id) ?? -1) < stamp)
}

/** While re-reading, a cell keeps the rate it had; only a cell with none says it is reading. */
export function markReading(rates: Readonly<Record<string, RateRead>>, ids: readonly string[]): Record<string, RateRead> {
  const out = { ...rates }
  for (const id of ids) if (!out[id]) out[id] = { state: 'reading' }
  return out
}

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
  | { kind: 'held'; via: ScanKind; title: string; reason: string | null }
  | { kind: 'none' }

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase().replace(/^#/, '')

const CHOOSE = 'choose the one in your hands.'

/** One parcel → a hit; several → a choice (never the oldest silently: the one in the hands may be another). */
function oneOrChoice(via: ScanKind, list: PackRow[], why: string, several: string): ScanMatch {
  return list.length === 1 ? { kind: 'hit', via, row: list[0], why } : { kind: 'several', via, rows: list, words: several }
}

/** The warning when the scanned parcel is on hold. */
export function heldWords(reason: string | null | undefined): string {
  const r = reason?.trim().replace(/[.!?]+$/, '')
  return r ? `This parcel is on hold: ${r}.` : 'This parcel is on hold.'
}

/**
 * A scanned code against the picked rows (oldest first): an order no. (a "#" in front ignored), a shipment id, a batch
 * code, a SKU. One parcel → it; several → a choice. Nothing in the list but a held picked parcel → "on hold".
 */
export function matchPicked(rows: readonly PackRow[], raw: string, held: readonly HeldRow[] = []): ScanMatch {
  const q = norm(raw)
  if (!q) return { kind: 'none' }
  const byOrder = rows.filter((r) => norm(r.orderRef) === q)
  if (byOrder.length > 0) {
    return oneOrChoice('Order', byOrder, 'Order number', `Order ${byOrder[0].orderRef} has ${byOrder.length} picked parcels: ${CHOOSE}`)
  }
  const byId = rows.find((r) => r.id.toLowerCase() === q)
  if (byId) return { kind: 'hit', via: 'Shipment', row: byId, why: 'Shipment' }
  const byBatch = rows.filter((r) => norm(r.batch) === q)
  if (byBatch.length > 0) {
    const code = byBatch[0].batch
    return oneOrChoice('Batch', byBatch, `Batch ${code} — its last parcel to pack`, `Batch ${code} has ${byBatch.length} parcels to pack: ${CHOOSE}`)
  }
  const bySku = rows.filter((r) => r.lines.some((l) => norm(l.sku) === q))
  if (bySku.length > 0) {
    const sku = bySku[0].lines.find((l) => norm(l.sku) === q)!.sku
    return oneOrChoice('SKU', bySku, `${sku} — the only picked parcel that holds it`, `${bySku.length} picked parcels hold ${sku}: ${CHOOSE}`)
  }
  const h = held.find((r) => norm(r.orderRef) === q || r.id.toLowerCase() === q)
  if (h) return { kind: 'held', via: norm(h.orderRef) === q ? 'Order' : 'Shipment', title: `${norm(h.orderRef) === q ? 'Order' : 'Shipment'}: ${h.orderRef}`, reason: h.reason }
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
  | ScanMatch
  | { kind: 'packed'; why: string; orderId: string | null; shipmentId: string }
  /** Picked (or held) but not in the list read: read the list again, then ask the parcel itself. */
  | { kind: 'recheck'; via: ScanKind; title: string; shipmentId: string; status: string }
  /** Picked after the list was read and not on hold: its station opens. */
  | { kind: 'open'; via: ScanKind; title: string; shipmentId: string }

/** What the code matched on a search row: its tracking no. or its order no. (or its id). */
function matchedBy(s: SearchShipment, q: string): { via: ScanKind; title: string } {
  if (norm(s.trackingNumber) === q) return { via: 'Tracking', title: `Tracking: ${s.trackingNumber!.trim()}` }
  const no = s.order?.channelOrderId?.trim()
  if (no && norm(no) === q) return { via: 'Order', title: `Order: ${no}` }
  return { via: 'Shipment', title: `Shipment: ${s.id}` }
}

/**
 * A code nothing in the list matched, against shipments/search: only a row whose tracking no. (or order no., or id) is
 * the code itself counts. In the list → that row (several → a choice); held in the list → on hold; picked or held but
 * not in the list → recheck; past packing → "Already packed" and where it is; else none.
 */
export function lookupWords(rows: readonly PackRow[], raw: string, found: readonly SearchShipment[], held: readonly HeldRow[] = []): LookupAnswer {
  const q = norm(raw)
  const same = found.filter((s) => norm(s.trackingNumber) === q || norm(s.order?.channelOrderId) === q || s.id.toLowerCase() === q)
  const listed = rows.filter((r) => same.some((s) => s.id === r.id))
  if (listed.length > 0) {
    const by = matchedBy(same.find((s) => s.id === listed[0].id)!, q)
    const why = by.via === 'Tracking' ? `Tracking ${raw.trim()}` : by.via === 'Order' ? 'Order number' : 'Shipment'
    return oneOrChoice(by.via, listed, why, `${listed.length} picked parcels match ${raw.trim()}: ${CHOOSE}`)
  }
  for (const s of same) {
    const h = held.find((r) => r.id === s.id)
    if (h) return { kind: 'held', ...matchedBy(s, q), reason: h.reason }
  }
  const waiting = same.find((s) => s.status === 'PICKED' || s.status === 'ON_HOLD')
  if (waiting) return { kind: 'recheck', ...matchedBy(waiting, q), shipmentId: waiting.id, status: waiting.status }
  const packed = same.find((s) => PAST_PACK.has(s.status))
  if (!packed) return { kind: 'none' }
  const no = packed.order?.channelOrderId?.trim()
  const ch = packed.order?.channel ? channelWords(packed.order.channel, packed.order.marketplace) : null
  const what = no ? `${no}${ch ? ` (${ch})` : ''}` : 'a parcel'
  const status = shipmentStatusWords(packed.status).label.toLowerCase()
  const why = norm(packed.trackingNumber) === q ? `Tracking ${raw.trim()} is ${what}, ${status}` : `Order ${what} is ${status}`
  return { kind: 'packed', why, orderId: packed.orderId, shipmentId: packed.id }
}

/**
 * A parcel still not in the list after a fresh read, as the parcel itself answers (GET /shipments/:id; null = that read
 * failed): on hold (its reason) → never opened; picked → its station opens (it is picked, whatever the list says).
 */
export function recheckWords(
  r: Extract<LookupAnswer, { kind: 'recheck' }>,
  detail: { status?: string | null; heldAt?: string | null; heldReason?: string | null } | null,
): ScanMatch | Extract<LookupAnswer, { kind: 'open' }> {
  const status = detail?.status ?? r.status
  if (status === 'ON_HOLD' || detail?.heldAt) return { kind: 'held', via: r.via, title: r.title, reason: detail?.heldReason ?? null }
  if (status === 'PICKED') return { kind: 'open', via: r.via, title: r.title, shipmentId: r.shipmentId }
  return { kind: 'none' }
}

/** The danger banner when nothing matches. */
export function noMatchWords(raw: string): string {
  return `Nothing picked matches "${raw.trim()}" and no shipment has that tracking. Check the parcel is picked, or look it up in Shipments.`
}

/** The danger banner when the tracking lookup itself failed: the code may still exist. */
export function lookupFailedWords(raw: string, why: string): string {
  return `Nothing picked matches "${raw.trim()}", and the tracking lookup in Shipments failed: ${why} Scan again to retry.`
}

/**
 * The success banner's lines: title "Order: 305-…" (a tracking match: "Tracking: <the tracking no.>"), detail
 * "Order number · Amazon DE · Lukas Berger · 3 units".
 */
export function hitWords(via: ScanKind, row: PackRow, why: string, code?: string): { title: string; detail: string } {
  const title = via === 'Tracking' && code?.trim() ? `Tracking: ${code.trim()}` : `${via}: ${row.orderRef}`
  return { title, detail: [why, whoWords(row), plural(row.units, 'unit', 'units')].filter(Boolean).join(' · ') }
}

/** A parcel opened that the list did not show yet. */
export const OPEN_UNLISTED = 'Picked after this list was read: it opens on the station.'

/** The permission each read needs (apps/api permissions-manifest): the pick list is inventory, the rest outbound. */
export const READ_PERMISSION = { pickList: 'View inventory', outbound: 'Manage outbound' } as const

/** A read that failed, in words (403 names the permission that read needs). */
export function readFailWords(status: number, body: { error?: unknown } | null, what: string, permission: string = READ_PERMISSION.outbound): string {
  if (status === 403) return `You need the ${permission} permission to see ${what}.`
  return typeof body?.error === 'string' && body.error.trim() ? asSentence(body.error) : `Nexus answered ${status}.`
}

// ── One list read at a time ──────────────────────────────────────────────────────────────────────────────────────

export interface CoalescedRead<T> {
  /** A read that starts now, or — while one runs — ONE more after it (every caller in the meantime shares it). */
  request(): Promise<T>
}

/**
 * The page's list reads (poll, focus, another tab's change, Refresh, a scan's re-read) never overlap: one runs, the
 * requests made meanwhile share one read after it. Answers are applied in the order the reads ran, so an older answer
 * can never overwrite a newer one. A failed read rejects its callers and the next read still runs.
 */
export function createCoalescedRead<T>(run: () => Promise<T>, apply: (value: T) => void): CoalescedRead<T> {
  let current: Promise<T> | null = null
  let next: Promise<T> | null = null
  const request = (): Promise<T> => {
    if (!current) {
      current = run().then((value) => { apply(value); return value }).finally(() => { current = null })
      return current
    }
    if (!next) {
      next = current.then(() => undefined, () => undefined).then(() => { next = null; return request() })
    }
    return next
  }
  return { request }
}

// ── Waiting (visual pass P1 §3.3, board O15aPackHome) ────────────────────────────────────────────────────────────────

/** Minutes a parcel has waited since it was picked; null when the read has no picked time. */
export function waitMinutes(row: Pick<PackRow, 'pickedAt'>, now: number): number | null {
  const at = row.pickedAt ? Date.parse(row.pickedAt) : Number.NaN
  return Number.isNaN(at) ? null : Math.max(0, Math.floor((now - at) / 60_000))
}

/** The longest wait of the list (the bar's full length), or null when no row has a picked time. */
export function oldestWait(rows: readonly Pick<PackRow, 'pickedAt'>[], now: number): number | null {
  let max: number | null = null
  for (const r of rows) {
    const m = waitMinutes(r, now)
    if (m !== null && (max === null || m > max)) max = m
  }
  return max
}

/** The waiting row's flow (board O15a): Picked, to pack → Packed, no label, then the Problem shelf as a branch. */
export function waitRowSegments(c: { picked: number | null; packed: number | null; shelf: number | null; hrefs: { picked: string; packed: string; shelf: string } }) {
  return [
    { id: 'picked', label: 'Picked, to pack', value: c.picked, href: c.hrefs.picked },
    { id: 'packed', label: 'Packed, no label', value: c.packed, href: c.hrefs.packed },
    { id: 'shelf', label: 'Problem shelf', value: c.shelf, href: c.hrefs.shelf, branch: true },
  ]
}
