/**
 * Outbound › Shipments — the one file that names the screen's routes (reads and writes). Every write that spends money is
 * keyed: one Idempotency-Key per parcel (`print-label:<id>`, lib/command-key), so a press after an answer that never came
 * sends the same key and the server replays the first outcome instead of buying a second label.
 *
 *   readShipments(query)        GET  /api/fulfillment/shipments?tab=…
 *   readRates(ids)              POST /api/fulfillment/shipments/bulk-rates {ids ≤ 50}    (read only: nothing is bought)
 *   readWarehouses()            GET  /api/fulfillment/warehouses
 *   buyLabel(id, body)          POST /api/fulfillment/shipments/:id/print-label          (keyed)
 *   readTrackingOptions(ch)     GET  /api/fulfillment/carriers/tracking-options?channel=
 *   readCustoms(id)             GET  /api/fulfillment/shipments/:id/customs-preflight
 *   saveTracking(id, body)      PATCH /api/fulfillment/shipments/:id/tracking
 *   holdShipments(ids, reason)  POST /api/fulfillment/shipments/bulk-hold
 *   trashShipments(ids)         POST /api/fulfillment/shipments/bulk-soft-delete
 *   packSlipsHref(orderIds)     GET  /api/orders/bulk-packing-slips.html?ids=  (one tab, a slip per page)
 */
import { getBackendUrl } from '@/lib/backend-url'
import { IDEMPOTENCY_KEY_HEADER, commandKeyFor } from '@/lib/command-key'
import { moneyMoved, type BulkRate, type Refusal, type ShipListAnswer } from './shipmentsModel'
import { readUnrecorded } from './unrecordedStore'

export interface Answer<T> {
  ok: boolean
  /** null = no answer arrived. */
  status: number | null
  body: T | null
}

const api = (path: string) => `${getBackendUrl()}/api${path}`
const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function call<T>(path: string, init?: RequestInit, signal?: AbortSignal): Promise<Answer<T>> {
  try {
    const res = await fetch(api(path), { cache: 'no-store', ...init, signal })
    const body = await res.json().catch(() => null) as T | null
    return { ok: res.ok, status: res.status, body }
  } catch (e) {
    if (signal?.aborted) throw e
    return { ok: false, status: null, body: null }
  }
}

export const readShipments = (query: string, signal?: AbortSignal) => call<ShipListAnswer & Refusal>(`/fulfillment/shipments?${query}`, undefined, signal)

export const readRates = (ids: readonly string[]) =>
  call<{ results: BulkRate[] } & Refusal>('/fulfillment/shipments/bulk-rates', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) })

export interface WarehouseRow { id: string; code: string; name: string }
export const readWarehouses = () => call<{ items: WarehouseRow[] }>('/fulfillment/warehouses')

/** The bought shipment (200) or a refusal with its code. */
export interface LabelAnswer extends Refusal {
  costCents?: number | null
  currencyCode?: string | null
  serviceName?: string | null
  trackingNumber?: string | null
  labelUrl?: string | null
}

/** The key slot of one parcel's label purchase. */
export const labelKey = (id: string) => commandKeyFor(`print-label:${id}`)

/**
 * The keyed buy. The key is settled as lib/command-key does (dropped after a final answer, kept while the outcome is not
 * known), with two more rules:
 * - when the server says money moved but the parcel was not updated (LABEL_BOUGHT_STATE_CHANGED, `labelBought: true`), the
 *   key is KEPT: the server stored that answer for the key, so a later press replays it instead of buying a second label;
 * - a parcel already marked "bought, not recorded" (unrecordedStore) is only ever sent again with the key AND body of the
 *   buy that got that answer, never a new key or a re-read rate, and its key is never settled by any answer (422 included).
 * `key` and `sent` say what went out, for the mark.
 */
export async function buyLabel(id: string, body: unknown): Promise<Answer<LabelAnswer> & { key: string; sent: unknown }> {
  const mark = readUnrecorded()[id]
  const slot = labelKey(id)
  const key = mark?.key ?? slot.take()
  const sent = mark ? mark.body : body
  let res: Response
  try {
    res = await fetch(api(`/fulfillment/shipments/${id}/print-label`), {
      method: 'POST', cache: 'no-store', headers: { ...JSON_HEADERS, [IDEMPOTENCY_KEY_HEADER]: key }, body: JSON.stringify(sent),
    })
  } catch {
    // No answer: the key stays for the next press.
    return { ok: false, status: null, body: null, key, sent }
  }
  const answer = (await res.json().catch(() => null)) as LabelAnswer | null
  if (!mark && !moneyMoved(answer)) slot.settle(key, res.status, answer)
  return { ok: res.ok, status: res.status, body: answer, key, sent }
}

export interface TrackingCarrierOption { key: string; label: string }
export const readTrackingOptions = (channel: string) =>
  call<{ carriers: TrackingCarrierOption[] } & Refusal>(`/fulfillment/carriers/tracking-options?channel=${encodeURIComponent(channel)}`)

export interface CustomsPreflight {
  isInternational?: boolean
  isIntraEU?: boolean
  issues?: Array<{ sku: string; severity: 'error' | 'warning'; code: string; message: string }>
}
export const readCustoms = (id: string) => call<CustomsPreflight>(`/fulfillment/shipments/${id}/customs-preflight`)

export const saveTracking = (id: string, body: { trackingNumber: string; carrier: string; carrierOther?: string }) =>
  call<Refusal>(`/fulfillment/shipments/${id}/tracking`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) })

export const holdShipments = (ids: readonly string[], reason: string) =>
  call<{ held: number; skipped: number } & Refusal>('/fulfillment/shipments/bulk-hold', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ shipmentIds: ids, reason }) })

export const trashShipments = (ids: readonly string[]) =>
  call<{ changed: number; skipped: number; shipments?: unknown[] } & Refusal>('/fulfillment/shipments/bulk-soft-delete', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) })

export const packSlipsHref = (orderIds: readonly string[]) => api(`/orders/bulk-packing-slips.html?ids=${orderIds.map(encodeURIComponent).join(',')}`)
