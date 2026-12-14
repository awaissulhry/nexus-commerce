/**
 * ISR v2 ST-4 — the product window's reads and writes (the old drawer's API calls, not its look).
 *
 *   resolveProduct(sku, hint)      the address carries a SKU; the API reads by product id. The page's published row knows
 *                                  it; else an exact SKU match in GET /api/stock/products (products and parents) and then
 *                                  GET /api/stock (sizes). None → not found (S03s "no longer in stock records").
 *   readBundle(id)                 GET /api/stock/product/:id?family=true (the drawer bundle; a parent: its sizes)
 *   readBins(productId, locId)     GET /api/stock/bins/by-product (bins of one own warehouse)
 *   readMovements(productId, …)    GET /api/stock/movements?productId= (paged, with the total: no 50 cap)
 *   setCount / move / reserve / release / recomputeCost   one Idempotency-Key per press (lib/command-key)
 *
 * Every answer comes back as `{ ok, status, body, words }`; `status` 0 = no answer.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerWords } from '../../_lib/readErrorWords'
import { sendCount } from '../_overview/overviewApi'
import type { CountAnswer, CountBody } from '../_overview/countModel'
import type { BundleMovement, ProductBundle } from './productWindowModel'

const api = (path: string) => `${getBackendUrl()}/api${path}`

export interface Answer<T> { ok: boolean; status: number; body: T | null; words: string | null }

async function read<T>(path: string, signal?: AbortSignal): Promise<Answer<T>> {
  try {
    const res = await fetch(api(path), { cache: 'no-store', signal })
    const body = (await res.json().catch(() => null)) as T | null
    return { ok: res.ok, status: res.status, body: res.ok ? body : null, words: res.ok ? null : answerWords(res.status, body) }
  } catch (e) {
    if (signal?.aborted) throw e
    return { ok: false, status: 0, body: null, words: 'The server did not answer.' }
  }
}

export interface ResolvedProduct { id: string; parentId: string | null }

/** SKU → product id. `null` = no product with this SKU (404); throws only on abort. Other failures: an Answer. */
export async function resolveProduct(sku: string, hint: ResolvedProduct | null, signal?: AbortSignal): Promise<Answer<ResolvedProduct>> {
  if (hint) return { ok: true, status: 200, body: hint, words: null }
  const q = encodeURIComponent(sku)
  const top = await read<{ items?: Array<{ id: string; sku: string; parentId?: string | null }> }>(`/stock/products?search=${q}&pageSize=50`, signal)
  if (!top.ok) return { ...top, body: null }
  const hitTop = top.body?.items?.find((p) => p.sku === sku)
  if (hitTop) return { ok: true, status: 200, body: { id: hitTop.id, parentId: hitTop.parentId ?? null }, words: null }
  const leaf = await read<{ items?: Array<{ product?: { id: string; sku: string; parentId?: string | null } }> }>(`/stock?search=${q}&pageSize=50`, signal)
  if (!leaf.ok) return { ...leaf, body: null }
  const hit = leaf.body?.items?.find((r) => r.product?.sku === sku)?.product
  if (hit) return { ok: true, status: 200, body: { id: hit.id, parentId: hit.parentId ?? null }, words: null }
  return { ok: false, status: 404, body: null, words: 'No product has this SKU.' }
}

/** The PIM product (variant attributes, ASIN, parent) for the window title; the stock bundle does not carry them. */
export interface ProductIdentity { variantAttributes: unknown; amazonAsin: string | null; parentId: string | null }
export async function readIdentity(productId: string, signal?: AbortSignal): Promise<ProductIdentity | null> {
  const a = await read<ProductIdentity>(`/products/${encodeURIComponent(productId)}`, signal)
  return a.ok && a.body ? { variantAttributes: a.body.variantAttributes ?? null, amazonAsin: a.body.amazonAsin ?? null, parentId: a.body.parentId ?? null } : null
}

export function readBundle(productId: string, signal?: AbortSignal): Promise<Answer<ProductBundle>> {
  return read<ProductBundle>(`/stock/product/${encodeURIComponent(productId)}?family=true`, signal)
}

export interface BinUnits { binId: string; code: string; units: number }

export async function readBins(productId: string, locationId: string, signal?: AbortSignal): Promise<BinUnits[] | null> {
  const r = await read<{ items?: BinUnits[] }>(`/stock/bins/by-product?productId=${encodeURIComponent(productId)}&locationId=${encodeURIComponent(locationId)}`, signal)
  return r.ok ? (r.body?.items ?? []) : null
}

export interface MovementsPage { movements: BundleMovement[]; total?: number; nextCursor: string | null }

export function readMovements(productId: string, limit: number, cursor: string | null, signal?: AbortSignal): Promise<Answer<MovementsPage>> {
  return read<MovementsPage>(`/stock/movements?productId=${encodeURIComponent(productId)}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, signal)
}

export interface StockLocationLite { id: string; code: string; name: string; type: string; isActive?: boolean }

export async function readLocations(signal?: AbortSignal): Promise<StockLocationLite[] | null> {
  const r = await read<{ locations?: StockLocationLite[] }>(`/stock/locations`, signal)
  return r.ok ? (r.body?.locations ?? []) : null
}

/** Adjust: the absolute count + the number seen (compare-and-swap in the server's lock), one key per press. */
export function setCount(body: CountBody, keyName: string): Promise<CountAnswer> {
  return sendCount(body, keyName)
}

async function write<T>(keyName: string, path: string, body: unknown): Promise<Answer<T>> {
  try {
    const { response, body: answer } = await sendCommand<T>(commandKeyFor(keyName), api(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    return { ok: response.ok, status: response.status, body: answer, words: response.ok ? null : answerWords(response.status, answer) }
  } catch {
    return { ok: false, status: 0, body: null, words: 'The server did not answer: it may or may not have happened. Load the new numbers before you try again.' }
  }
}

export function moveStock(b: { productId: string; fromLocationId: string; toLocationId: string; quantity: number; notes?: string }) {
  return write<{ ok: boolean }>(`stock-move:${b.productId}:${b.fromLocationId}:${b.toLocationId}`, '/stock/transfer', b)
}

export function reserveStock(b: { productId: string; locationId: string; quantity: number; reason: 'MANUAL_HOLD' | 'PENDING_ORDER' | 'PROMOTION'; orderId?: string; ttlMs?: number }) {
  return write<{ ok: boolean }>(`stock-reserve:${b.productId}:${b.locationId}`, '/stock/reserve', b)
}

export function releaseHold(reservationId: string) {
  return write<{ ok: boolean }>(`stock-release:${reservationId}`, `/stock/release/${encodeURIComponent(reservationId)}`, {})
}

export function recomputeCost(productId: string) {
  return write<{ weightedAvgCostCents: number | null }>(`stock-wac:${productId}`, `/stock/cost-layers/${encodeURIComponent(productId)}/recompute-wac`, {})
}
