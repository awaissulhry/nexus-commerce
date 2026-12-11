/**
 * Outbound › End of day — the reads of the page (the writes are the Shipments screen's `bulkMarkShipped` and the
 * carriers' keyed pickup calls, imported, never copied):
 *
 *   GET /api/fulfillment/shipments?tab=label_printed&pageSize=200   the printed parcels + counts.tabs (outbound.manage)
 *   GET /api/fulfillment/outbound/pending-orders?pageSize=1          counts.overdue / counts.today      (outbound.manage)
 *   GET /api/fulfillment/warehouses?shared=include                   codes for the sub-line and pickups (inventory.view)
 *   GET /api/fulfillment/carriers                                    the carriers Nexus holds           (carriers.manage)
 *   GET /api/fulfillment/carriers/:code/pickups                      each carrier's pickups             (carriers.manage)
 */
import { getBackendUrl } from '@/lib/backend-url'
import type { PickupWarehouse } from '../../carriers/_carriers/pickupForm'
import type { Pickup } from '../../carriers/_carriers/pickupsMetricsModel'
import type { ShipListAnswer } from '../../shipments/_ship/shipmentsModel'
import { PRINTED_QUERY, QUEUE_QUERY, pickupCarriers } from './endOfDayModel'

export interface Read<T> { data: T | null; error: string | null }

/** A failed read in words: 403 names the permission the read needs. */
export function readFailWords(status: number, body: { error?: unknown } | null, what: string, permission: string): string {
  if (status === 403) return `You need the ${permission} permission to see ${what}.`
  return typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : `Nexus answered ${status}.`
}

export async function readJson<T>(path: string, what: string, permission: string, signal?: AbortSignal): Promise<Read<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', signal })
    const body = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null
    if (!res.ok) return { data: null, error: readFailWords(res.status, body, what, permission) }
    return { data: body, error: null }
  } catch (e) {
    if (signal?.aborted) throw e
    return { data: null, error: e instanceof Error ? e.message : 'No answer from Nexus.' }
  }
}

export const readPrinted = (signal?: AbortSignal) =>
  readJson<ShipListAnswer>(`/api/fulfillment/shipments?${PRINTED_QUERY}`, 'the printed parcels', 'Manage outbound', signal)

export const readQueue = (signal?: AbortSignal) =>
  readJson<unknown>(`/api/fulfillment/outbound/pending-orders?${QUEUE_QUERY}`, 'the Ship queue counts', 'Manage outbound', signal)

export const readWarehouses = (signal?: AbortSignal) =>
  readJson<{ items?: PickupWarehouse[] }>('/api/fulfillment/warehouses?shared=include', 'the warehouses', 'View inventory', signal)

export interface CarrierItem { code: string; name: string; isActive: boolean; hasCredentials?: boolean }

export interface PickupsByCarrier {
  carriers: CarrierItem[]
  /** Per carrier code: its pickups, or why they were not read. */
  pickups: Record<string, Read<Pickup[]>>
}

/** Every carrier Nexus holds, then each one's pickups (one read per carrier, together). */
export async function readPickups(signal?: AbortSignal): Promise<Read<PickupsByCarrier>> {
  const list = await readJson<{ items?: CarrierItem[] }>('/api/fulfillment/carriers', 'the carriers', 'Manage carriers', signal)
  if (list.error) return { data: null, error: list.error }
  const carriers = list.data?.items ?? []
  const codes = pickupCarriers(carriers)
  const reads = await Promise.all(codes.map((code) =>
    readJson<{ items?: Pickup[] }>(`/api/fulfillment/carriers/${encodeURIComponent(code)}/pickups`, 'the pickups', 'Manage carriers', signal)))
  const pickups: Record<string, Read<Pickup[]>> = {}
  codes.forEach((code, i) => { pickups[code] = { data: reads[i].data?.items ?? (reads[i].error ? null : []), error: reads[i].error } })
  return { data: { carriers, pickups }, error: null }
}

export const cancelPath = (code: string, id: string) =>
  `${getBackendUrl()}/api/fulfillment/carriers/${encodeURIComponent(code)}/pickups/${encodeURIComponent(id)}/cancel`
