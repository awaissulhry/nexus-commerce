/**
 * Outbound v2 — the header scan box's rules (P1 §2d; boards O01 / O02 "Scan order, tracking, SKU or batch"). Pure except
 * `queueScan().find`, which reads the API through the `fetch` it is given. `_ui/ScanBox.tsx` draws it.
 *
 * Ship queue (`queueScan`): pending orders whose number, buyer, e-mail or SKU match (`pending-orders?search=&pageSize=4`),
 * then parcels whose tracking, order or SKU match (`shipments/search?q=&limit=4`), one hit per order, at most 4.
 *   order hit   "Order 13-11902-44610"   "Amazon IT · Marco Rossi · opens the order"
 *   SKU hit     "Order 13-11902-44610"   "Has XAVIA-HLM-WHT-M × 1 · opens the order"
 *   parcel hit  "Order 13-11902-44610"   "Tracking 00009921447233 · opens the parcel" (the words match its tracking)
 *                                        "eBay · Elena Fontana · opens the parcel"      (they match its order or SKU)
 * From 3 characters the list ends in "Filter the queue by “q”"; nothing found → "No order or SKU matches yet".
 * Pick lists add `pickScan` (U4, batches) as a new export.
 */
import { channelWords } from './outboundWords'

export interface ScanHit {
  /** One per order: the de-dupe key. */
  key: string
  name: string
  desc: string
  href: string
}

export interface ScanScope {
  /** Below this many characters nothing is read. */
  minChars: number
  find(q: string, signal: AbortSignal): Promise<ScanHit[]>
  /** The list's last row ("Filter the queue by “q”"), or null below its length. */
  filter(q: string): { label: string; run(): void } | null
  /** The list's words when nothing matches. */
  none: string
}

export const SCAN_MAX_HITS = 4
export const SCAN_DEBOUNCE_MS = 150
/** shipments/search answers nothing under 2 characters. */
export const SCAN_MIN_CHARS = 2
export const SCAN_FILTER_MIN_CHARS = 3
export const SCAN_PLACEHOLDER = 'Scan order, tracking, SKU or batch'
/** The same on a phone, where the box is narrow (the label says all of it). */
export const SCAN_PLACEHOLDER_SHORT = 'Order, tracking or SKU'
export const SCAN_LABEL = 'Scan or type an order number, tracking number, SKU or batch code'
export const QUEUE_SCAN_NONE = 'No order or SKU matches yet'

/** A pending-orders row, the fields the scan box reads. */
export interface ScanOrderRow {
  id: string
  channel: string
  marketplace?: string | null
  channelOrderId: string
  customerName?: string | null
  items?: readonly { sku: string; quantity: number }[]
}

/** A shipments/search row, the fields the scan box reads. */
export interface ScanShipmentRow {
  id: string
  orderId: string | null
  trackingNumber?: string | null
  order?: { channelOrderId?: string | null; channel?: string | null; marketplace?: string | null; customerName?: string | null } | null
}

/** Where a hit opens: the order popup on this page (`?order=` and, for a parcel, `&parcel=`). */
export type ScanHrefFor = (orderId: string, parcelId?: string | null) => string

const low = (s: string | null | undefined) => (s ?? '').toLowerCase()

/** An order row as a hit: "Has SKU × qty" when the words match a SKU and not the order number, else channel · buyer. */
export function orderHit(q: string, o: ScanOrderRow, hrefFor: ScanHrefFor): ScanHit {
  const sq = low(q.trim())
  const line = low(o.channelOrderId).includes(sq) ? undefined : o.items?.find((l) => low(l.sku).includes(sq))
  const desc = line
    ? `Has ${line.sku} × ${line.quantity} · opens the order`
    : [channelWords(o.channel, o.marketplace), o.customerName?.trim() || null, 'opens the order'].filter(Boolean).join(' · ')
  return { key: o.id, name: `Order ${o.channelOrderId}`, desc, href: hrefFor(o.id) }
}

/** A parcel row as a hit (null without an order): its tracking when the words match it, else channel · buyer. */
export function shipmentHit(q: string, s: ScanShipmentRow, hrefFor: ScanHrefFor): ScanHit | null {
  if (!s.orderId) return null
  const no = s.order?.channelOrderId?.trim()
  const tracking = s.trackingNumber?.trim()
  const byTracking = !!tracking && low(tracking).includes(low(q.trim()))
  const who = s.order?.channel
    ? [channelWords(s.order.channel, s.order.marketplace), s.order.customerName?.trim() || null].filter(Boolean).join(' · ')
    : null
  const desc = byTracking ? `Tracking ${tracking} · opens the parcel` : who ? `${who} · opens the parcel` : 'Opens the parcel'
  return { key: s.orderId, name: no ? `Order ${no}` : 'Parcel', desc, href: hrefFor(s.orderId, s.id) }
}

/** Orders first, then parcels; one hit per order; at most `SCAN_MAX_HITS`. */
export function mergeScanHits(...lists: readonly ScanHit[][]): ScanHit[] {
  const seen = new Set<string>()
  const out: ScanHit[] = []
  for (const list of lists) {
    for (const hit of list) {
      if (out.length >= SCAN_MAX_HITS) return out
      if (seen.has(hit.key)) continue
      seen.add(hit.key)
      out.push(hit)
    }
  }
  return out
}

/** "Filter the queue by “q”". */
export const queueFilterWords = (q: string) => `Filter the queue by “${q.trim()}”`

export interface QueueScanDeps {
  baseUrl: string
  /** Put the words in the queue's search (the page's own `q`). */
  setQuery(q: string): void
  hrefFor: ScanHrefFor
  fetchJson?: (url: string, signal: AbortSignal) => Promise<unknown>
}

const defaultFetchJson = async (url: string, signal: AbortSignal): Promise<unknown> => {
  const res = await fetch(url, { cache: 'no-store', signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** The Ship queue's scope: pending orders + parcels; a failed read of one side still shows the other. */
export function queueScan({ baseUrl, setQuery, hrefFor, fetchJson = defaultFetchJson }: QueueScanDeps): ScanScope {
  return {
    minChars: SCAN_MIN_CHARS,
    none: QUEUE_SCAN_NONE,
    async find(q, signal) {
      const term = encodeURIComponent(q.trim())
      const [orders, parcels] = await Promise.allSettled([
        fetchJson(`${baseUrl}/api/fulfillment/outbound/pending-orders?search=${term}&pageSize=${SCAN_MAX_HITS}`, signal),
        fetchJson(`${baseUrl}/api/fulfillment/shipments/search?q=${term}&limit=${SCAN_MAX_HITS}`, signal),
      ])
      if (signal.aborted) throw new DOMException('aborted', 'AbortError')
      const orderRows = orders.status === 'fulfilled' ? ((orders.value as { items?: ScanOrderRow[] })?.items ?? []) : []
      const parcelRows = parcels.status === 'fulfilled' ? ((parcels.value as { items?: ScanShipmentRow[] })?.items ?? []) : []
      if (orders.status === 'rejected' && parcels.status === 'rejected') throw orders.reason
      return mergeScanHits(
        orderRows.map((o) => orderHit(q, o, hrefFor)),
        parcelRows.map((s) => shipmentHit(q, s, hrefFor)).filter((h): h is ScanHit => h !== null),
      )
    },
    filter(q) {
      const words = q.trim()
      return words.length >= SCAN_FILTER_MIN_CHARS ? { label: queueFilterWords(words), run: () => setQuery(words) } : null
    },
  }
}
