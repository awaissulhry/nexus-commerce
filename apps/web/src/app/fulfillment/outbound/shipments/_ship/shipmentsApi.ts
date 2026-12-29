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
 *   toOwnCourier(id)           PATCH /api/fulfillment/shipments/:id/service {carrierCode: 'MANUAL'}
 *   labelIsRight(id)            POST /api/fulfillment/shipments/:id/label-right {found: 'right'}
 *   holdShipments(ids, reason)  POST /api/fulfillment/shipments/bulk-hold
 *   trashShipments(ids)         POST /api/fulfillment/shipments/bulk-soft-delete
 *   markShipped(id)             POST /api/fulfillment/shipments/:id/mark-shipped           (not keyed: a second press is
 *                                                                                           skipped, never shipped twice)
 *   markDelivered(id)           POST /api/fulfillment/shipments/:id/mark-delivered         (not keyed: a second press changes nothing)
 *   bulkMarkShipped(ids ≤ 200)  POST /api/fulfillment/shipments/bulk-mark-shipped        (keyed, sendCommand: one key per
 *                                                                                           set of parcels, `ship-bulk:<ids>`)
 *   voidLabel(row)              POST /api/fulfillment/shipments/:id/void-label             (keyed: one key per parcel and
 *                                                                                           label, printedModel.voidKeyName)
 *   reprintLabel(id)            POST /api/fulfillment/shipments/:id/reprint-label          (the stored label; buys nothing)
 *   packSlipsHref(orderIds)     GET  /api/orders/bulk-packing-slips.html?ids=  (one tab, a slip per page)
 *   retryUploads(ids ≤ 200)     POST /api/fulfillment/outbound/tracking-uploads/retry   (keyed, sendCommand: one key per
 *                                                                                           set of uploads; it only queues)
 *   releaseShipments(ids)       POST /api/fulfillment/shipments/bulk-release             (a second press is skipped)
 *   restoreShipments(ids ≤ 200) POST /api/fulfillment/shipments/bulk-restore
 *   deleteShipments(ids ≤ 200)  POST /api/fulfillment/shipments/bulk-hard-delete         (409 SHIPMENT_LABELLED for a label)
 */
import { getBackendUrl } from '@/lib/backend-url'
import { fileUrl } from '@/lib/file-url'
import { IDEMPOTENCY_KEY_HEADER, commandKeyFor, sendCommand, type CommandConflict } from '@/lib/command-key'
import { moneyMoved, type BulkRate, type Refusal, type ShipListAnswer, type ShipRow } from './shipmentsModel'
import { readUnrecorded } from './unrecordedStore'
import { voidKeepsKey, voidKeyName } from './printedModel'
import type { RetryAnswer } from './exceptionsModel'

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

export const saveTracking = (id: string, body: { trackingNumber: string; carrier: string; carrierOther?: string; /** The number that the window showed; null = none. */ seen: string | null }) =>
  call<Refusal>(`/fulfillment/shipments/${id}/tracking`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) })

/** "I use my own courier": no label is bought; the number is typed by hand. */
export const toOwnCourier = (id: string) =>
  call<Refusal>(`/fulfillment/shipments/${encodeURIComponent(id)}/service`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ carrierCode: 'MANUAL' }) })

/** The buyer has a new address at the shop, and the label is right all the same. */
export const labelIsRight = (id: string) =>
  call<Refusal>(`/fulfillment/shipments/${encodeURIComponent(id)}/label-right`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ found: 'right' }) })

export const holdShipments = (ids: readonly string[], reason: string) =>
  call<{ held: number; skipped: number } & Refusal>('/fulfillment/shipments/bulk-hold', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ shipmentIds: ids, reason }) })

export const trashShipments = (ids: readonly string[]) =>
  call<{ changed: number; skipped: number; shipments?: unknown[] } & Refusal>('/fulfillment/shipments/bulk-soft-delete', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) })

export const packSlipsHref = (orderIds: readonly string[]) => fileUrl(`/api/orders/bulk-packing-slips.html?ids=${orderIds.map(encodeURIComponent).join(',')}`)

/** One parcel arrived. Not keyed: a second press finds it delivered and changes nothing. */
export const markDelivered = (id: string) =>
  call<Refusal & { status?: string; orderDelivered?: boolean }>(`/fulfillment/shipments/${encodeURIComponent(id)}/mark-delivered`, { method: 'POST', headers: JSON_HEADERS, body: '{}' })

export const markShipped = (id: string) =>
  call<Refusal & { status?: string }>(`/fulfillment/shipments/${encodeURIComponent(id)}/mark-shipped`, { method: 'POST', headers: JSON_HEADERS, body: '{}' })

/**
 * Mark the ticked parcels shipped. One key per set of parcels (`ship-bulk:<ids>`): a press after an answer that never
 * came re-sends the same key, so the server replays its first answer instead of running the step again. Marking shipped
 * has no opposite step in the app, so a kept key never replays a stale "done". Null status = no answer (the key is kept).
 */
export async function bulkMarkShipped(ids: readonly string[]): Promise<{ status: number | null; body: (BulkShipAnswer & Refusal) | null; conflict: CommandConflict | null }> {
  const slot = commandKeyFor(`ship-bulk:${[...ids].sort().join(',')}`)
  try {
    const r = await sendCommand<BulkShipAnswer & Refusal>(slot, api('/fulfillment/shipments/bulk-mark-shipped'), {
      method: 'POST', cache: 'no-store', headers: JSON_HEADERS, body: JSON.stringify({ shipmentIds: ids }),
    })
    return { status: r.response.status, body: r.body, conflict: r.conflict }
  } catch {
    return { status: null, body: null, conflict: null }
  }
}
type BulkShipAnswer = { shipped: number; skipped: number; refused: Array<{ id: string; error: string }> }

export const reprintLabel = (id: string) =>
  call<{ labelUrl?: string | null } & Refusal>(`/fulfillment/shipments/${encodeURIComponent(id)}/reprint-label`, { method: 'POST', headers: JSON_HEADERS, body: '{}' })

/**
 * The keyed void (scope shipment-void-label). One key per parcel AND label (voidKeyName): a resend after an answer that
 * did not say (no answer, VOID_STATE_UNKNOWN, a gateway, a key conflict) sends the same key, and so does one after
 * VOIDED_STATE_CHANGED (the server stored that final answer for the key and replays it): the carrier never voids twice.
 * Only a done void or a definite refusal drops the key.
 */
export async function voidLabel(row: Pick<ShipRow, 'id' | 'trackingNumber' | 'labelUrl' | 'labelPrintedAt'>): Promise<Answer<Refusal & { status?: string }> & { resend: boolean }> {
  const slot = commandKeyFor(voidKeyName(row))
  // A kept key means an earlier attempt's outcome is not known: this press re-sends it (printedModel voidAnswer `resend`).
  const resend = slot.pending !== null
  const key = slot.take()
  let res: Response
  try {
    res = await fetch(api(`/fulfillment/shipments/${encodeURIComponent(row.id)}/void-label`), {
      method: 'POST', cache: 'no-store', headers: { ...JSON_HEADERS, [IDEMPOTENCY_KEY_HEADER]: key }, body: '{}',
    })
  } catch {
    return { ok: false, status: null, body: null, resend }
  }
  const answer = (await res.json().catch(() => null)) as (Refusal & { status?: string }) | null
  // A definite answer (done, or a coded refusal such as a 502 CARRIER_REFUSED, which lib/command-key alone would keep as
  // a gateway) ends the command: settled as final, so the next press is a new one.
  // After a re-sent attempt a carrier refusal proves nothing (the first may have cancelled the label): the key stays.
  if (!voidKeepsKey(res.status, answer) && !(resend && answer?.code === 'CARRIER_REFUSED')) slot.settle(key, 200, answer)
  return { ok: res.ok, status: res.status, body: answer, resend }
}

/**
 * After a void with no known outcome: what the person found at the carrier (POST void-checked, keyed per parcel, label
 * and answer — a resend after a lost answer replays it). The key is settled from the answer (lib/command-key).
 */
export async function voidChecked(row: Pick<ShipRow, 'id' | 'trackingNumber' | 'labelUrl' | 'labelPrintedAt'>, found: 'voided' | 'not-voided'): Promise<Answer<Refusal>> {
  const slot = commandKeyFor(`void-checked:${voidKeyName(row)}:${found}`)
  const key = slot.take()
  let res: Response
  try {
    res = await fetch(api(`/fulfillment/shipments/${encodeURIComponent(row.id)}/void-checked`), {
      method: 'POST', cache: 'no-store', headers: { ...JSON_HEADERS, [IDEMPOTENCY_KEY_HEADER]: key }, body: JSON.stringify({ found }),
    })
  } catch {
    return { ok: false, status: null, body: null }
  }
  const answer = (await res.json().catch(() => null)) as Refusal | null
  slot.settle(key, res.status, answer)
  return { ok: res.ok, status: res.status, body: answer }
}

/**
 * Retry tracking (Exceptions): the failed uploads go back in the queue; the paced job sends them. One key per set of
 * uploads (`tracking-retry:<ids>`): a press after an answer that did not say re-sends the same key, so nothing is
 * queued twice. Null = no answer came (the key is kept).
 */
export async function retryUploads(ids: readonly string[]): Promise<{ status: number; body: (RetryAnswer & Refusal) | null; conflict: CommandConflict | null } | null> {
  const slot = commandKeyFor(`tracking-retry:${[...ids].sort().join(',')}`)
  try {
    const r = await sendCommand<RetryAnswer & Refusal>(slot, api('/fulfillment/outbound/tracking-uploads/retry'), {
      method: 'POST', cache: 'no-store', headers: JSON_HEADERS, body: JSON.stringify({ ids }),
    })
    return { status: r.response.status, body: r.body, conflict: r.conflict }
  } catch {
    return null
  }
}

export const releaseShipments = (ids: readonly string[]) =>
  call<{ released: number; skipped: number } & Refusal>('/fulfillment/shipments/bulk-release', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ shipmentIds: ids }) })

export const restoreShipments = (ids: readonly string[]) =>
  call<{ changed: number; skipped: number; shipments?: unknown[] } & Refusal>('/fulfillment/shipments/bulk-restore', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) })

export const deleteShipments = (ids: readonly string[]) =>
  call<{ purged: number; skipped: number; shipments?: unknown[] } & Refusal>('/fulfillment/shipments/bulk-hard-delete', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids }) })
