/**
 * ISR v2 ST-17 — Stock › Locations: every address the page reads and writes, in this one file (the screens hold none).
 * Each write is ONE press with its own Idempotency-Key through sendCommand (lib/command-key). The server keeps no receipts
 * for these routes yet; each is safe to send again (a code is unique, a switch sets a value, Discover only adds what is
 * new) except a bin move, whose press is held while it runs.
 *
 *   reads    LOCATIONS_URL · WAREHOUSES_URL · SHOPIFY_URL — polled by the page (useAreaLive)
 *            readBins(locationIds) GET /api/stock/bins?locationId=…&activeOnly=0&allProducts=1 (one per own warehouse;
 *                                  every product of each bin, so Move units offers all of them)
 *            readUnbinned(locationId) GET /api/stock/bins/unbinned — the SKUs with units in no bin
 *            readBinUnits(productId, locationId) GET /api/stock/bins/by-product — the Move picker
 *   writes   createLocation POST /api/stock/locations · patchLocation PATCH /api/stock/locations/:id (switch, name) ·
 *            patchWarehouse PATCH /api/stock/warehouses/:id (name, address: blank clears it) ·
 *            discoverShopify POST /api/stock/shopify-locations/discover · switchShopify PATCH /api/stock/shopify-locations/:id ·
 *            createBin POST /api/stock/bins · patchBin PATCH /api/stock/bins/:id · switchOffBin POST /api/stock/bins/:id/deactivate ·
 *            moveUnits POST /api/stock/bins/move
 * None of them writes an Amazon FBA quantity: FBA and Shopify locations are read only on this page.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerWords } from '../../_lib/readErrorWords'
import type { ApiBin, ApiBinUnits, ApiDiscover, ApiUnbinned } from './locationsModel'

const api = (path: string) => `${getBackendUrl()}/api${path}`

export const LOCATIONS_URL = '/api/stock/locations'
export const WAREHOUSES_URL = '/api/fulfillment/warehouses'
export const SHOPIFY_URL = '/api/stock/shopify-locations'

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(api(path), { cache: 'no-store', signal })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(answerWords(res.status, body))
  return body as T
}

/** Every bin (switched off too) of each own warehouse, each with every product it holds: one read per warehouse, together. */
export async function readBins(locationIds: readonly string[], signal?: AbortSignal): Promise<Map<string, ApiBin[]>> {
  const answers = await Promise.all(locationIds.map((id) =>
    read<{ items: ApiBin[] }>(`/stock/bins?locationId=${encodeURIComponent(id)}&activeOnly=0&allProducts=1`, signal).then((a) => [id, a.items] as const)))
  return new Map(answers)
}

/** The SKUs at one warehouse whose units are not all in a bin (most loose first). */
export function readUnbinned(locationId: string, signal?: AbortSignal): Promise<ApiUnbinned> {
  return read<ApiUnbinned>(`/stock/bins/unbinned?${new URLSearchParams({ locationId })}`, signal)
}

export async function readBinUnits(productId: string, locationId: string, signal?: AbortSignal): Promise<ApiBinUnits[]> {
  return (await read<{ items: ApiBinUnits[] }>(`/stock/bins/by-product?${new URLSearchParams({ productId, locationId })}`, signal)).items
}

export interface WriteAnswer<T = Record<string, unknown>> { ok: boolean; status: number; body: T | null; error: string | null }

async function write<T>(keyName: string, method: 'POST' | 'PATCH', path: string, body: unknown): Promise<WriteAnswer<T>> {
  try {
    const { response, body: answer } = await sendCommand<T & { error?: string }>(commandKeyFor(keyName), api(path), {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    return {
      ok: response.ok, status: response.status, body: response.ok ? (answer as T) : null,
      error: response.ok ? null : (typeof answer?.error === 'string' ? answer.error : answerWords(response.status, answer)),
    }
  } catch {
    return { ok: false, status: 0, body: null, error: 'The server did not answer: it may or may not have happened. Load the new numbers before you try again.' }
  }
}

const at = (id: string) => encodeURIComponent(id)

/** `run` names the dialog's press: a double click sends one key. */
export function createLocation(run: string, body: Record<string, unknown>) {
  return write<{ location: { id: string; code: string } }>(`stock-location-create:${run}`, 'POST', '/stock/locations', body)
}

export function patchLocation(run: string, id: string, body: Record<string, unknown>) {
  return write(`stock-location-patch:${id}:${run}`, 'PATCH', `/stock/locations/${at(id)}`, body)
}

export function patchWarehouse(run: string, id: string, body: Record<string, unknown>) {
  return write(`stock-warehouse-patch:${id}:${run}`, 'PATCH', `/stock/warehouses/${at(id)}`, body)
}

export function discoverShopify(run: string) {
  return write<ApiDiscover>(`stock-shopify-discover:${run}`, 'POST', '/stock/shopify-locations/discover', {})
}

export function switchShopify(run: string, id: string, isActive: boolean) {
  return write<{ id: string; isActive: boolean }>(`stock-shopify-switch:${id}:${run}`, 'PATCH', `/stock/shopify-locations/${at(id)}`, { isActive })
}

export function createBin(run: string, body: Record<string, unknown>) {
  return write<ApiBin>(`stock-bin-create:${run}`, 'POST', '/stock/bins', body)
}

export function patchBin(run: string, id: string, body: Record<string, unknown>) {
  return write<ApiBin>(`stock-bin-patch:${id}:${run}`, 'PATCH', `/stock/bins/${at(id)}`, body)
}

export function switchOffBin(run: string, id: string) {
  return write<ApiBin>(`stock-bin-off:${id}:${run}`, 'POST', `/stock/bins/${at(id)}/deactivate`, {})
}

export function moveUnits(run: string, body: { productId: string; fromBinId: string; toBinId: string; quantity: number }) {
  return write(`stock-bin-move:${run}`, 'POST', '/stock/bins/move', body)
}
