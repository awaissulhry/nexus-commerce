/**
 * Outbound › End of day — the reads of the page (the writes are the Shipments screen's `bulkMarkShipped` and the
 * carriers' keyed pickup calls, imported, never copied):
 *
 *   GET /api/fulfillment/shipments?tab=label_printed&pageSize=200   the printed parcels + counts.tabs (outbound.manage)
 *   GET /api/fulfillment/shipments?tab=exceptions&reason=NO_PICKUP_48H   printed more than 48 h ago, still here
 *   GET /api/fulfillment/shipments?tab=label_to_buy&ownCourier=ready   the own courier's parcels whose number is typed
 *   POST /api/fulfillment/outbound/today/close                       the day is closed (one line in the history)
 *   GET /api/fulfillment/outbound/today                              the Rome day: due today in parts   (outbound.manage)
 *   GET /api/fulfillment/warehouses?shared=include                   codes for the sub-line and pickups (inventory.view)
 *   GET /api/fulfillment/carriers                                    the carriers Nexus holds           (carriers.manage)
 *   GET /api/fulfillment/carriers/:code/pickups                      each carrier's pickups             (carriers.manage)
 */
import { getBackendUrl } from '@/lib/backend-url'
import type { PickupWarehouse } from '../../carriers/_carriers/pickupForm'
import { carrierPickupsPath } from '../../carriers/_carriers/BookPickupForm'
import type { Pickup } from '../../carriers/_carriers/pickupsMetricsModel'
import type { ShipListAnswer } from '../../shipments/_ship/shipmentsModel'
import { OLD_PRINTED_QUERY, OWN_COURIER_QUERY, PRINTED_QUERY, pickupCarriers, type TodayAnswer } from './endOfDayModel'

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

/** Every parcel that is ready and still here: the fresh labels, the old ones and the own courier's, in one answer (Today counts the same: api `parcelsStillHere`). */
export async function readPrinted(signal?: AbortSignal): Promise<Read<ShipListAnswer>> {
  const [fresh, old, own] = await Promise.all([PRINTED_QUERY, OLD_PRINTED_QUERY, OWN_COURIER_QUERY].map((query) => readJson<ShipListAnswer>(`/api/fulfillment/shipments?${query}`, 'the printed parcels', 'Manage outbound', signal)))
  if (!fresh.data || !old.data || !own.data) return { data: null, error: fresh.error ?? old.error ?? own.error }
  const total = (fresh.data.counts?.tabs?.labelPrinted ?? fresh.data.total ?? 0) + (old.data.total ?? 0) + (own.data.total ?? 0)
  return { data: { ...fresh.data, items: [fresh, old, own].flatMap((read) => read.data!.items ?? []), total, counts: { ...fresh.data.counts, tabs: { ...fresh.data.counts?.tabs, labelPrinted: total } } as ShipListAnswer['counts'] }, error: null }
}
/** The day is closed for everybody (one line in the history). null = no answer, or refused. */
export async function closeDay(): Promise<TodayAnswer['closed']> {
  try {
    const res = await fetch(`${getBackendUrl()}/api/fulfillment/outbound/today/close`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    return res.ok ? ((await res.json()) as { closed: TodayAnswer['closed'] }).closed : null
  } catch { return null }
}

export const readToday = (signal?: AbortSignal) =>
  readJson<TodayAnswer>('/api/fulfillment/outbound/today', 'today\'s counts', 'Manage outbound', signal)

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
    readJson<{ items?: Pickup[] }>(carrierPickupsPath(code), 'the pickups', 'Manage carriers', signal)))
  const pickups: Record<string, Read<Pickup[]>> = {}
  codes.forEach((code, i) => { pickups[code] = { data: reads[i].data?.items ?? (reads[i].error ? null : []), error: reads[i].error } })
  return { data: { carriers, pickups }, error: null }
}

