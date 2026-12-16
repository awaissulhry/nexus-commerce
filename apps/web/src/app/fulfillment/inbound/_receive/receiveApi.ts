/**
 * ISR v2 IN-7 — the Receive desk's calls. Every call answers `{ status, body }`; `status` null = no answer at all (the
 * network), which the model words as "it may or may not have booked" (never as a refusal). The browser `fetch` adds the
 * session, the CSRF header and the business (src/lib/auth/install-fetch.ts).
 */
import { getBackendUrl } from '@/lib/backend-url'
import type { ReceiveItemBody } from './receiveModel'

export interface CallAnswer<T = unknown> { status: number | null; body: T | null }

const JSON_HEADERS = { 'Content-Type': 'application/json' }
const BASE = '/api/fulfillment/inbound'

async function call<T = unknown>(path: string, init?: RequestInit): Promise<CallAnswer<T>> {
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store', ...init })
    const body = (await res.json().catch(() => null)) as T | null
    return { status: res.status, body }
  } catch {
    return { status: null, body: null }
  }
}

const enc = encodeURIComponent

/** POST …/:id/receive — the line totals of one save (receiveModel.receiveBody / fillAllBody). */
export function postReceive(shipmentId: string, body: { items: ReceiveItemBody[] }) {
  return call(`${BASE}/${enc(shipmentId)}/receive`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
}

/** POST …/:id/items/:itemId/scrap — Scrap after the units were received as failed (receiveModel.scrapBody). */
export function postScrap(shipmentId: string, itemId: string, body: Record<string, unknown>) {
  return call(`${BASE}/${enc(shipmentId)}/items/${enc(itemId)}/scrap`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
}

/** POST …/:id/discrepancies — the over-shipment problem (receiveModel.overShipmentBody). */
/** Release held units into stock (I26 "Release n"): from HELD, at the held count the screen saw, one key per tap. */
export function postRelease(shipmentId: string, itemId: string, body: Record<string, unknown>) {
  return call(`${BASE}/${enc(shipmentId)}/items/${enc(itemId)}/release-hold`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
}

export function postProblem(shipmentId: string, body: Record<string, unknown>) {
  return call(`${BASE}/${enc(shipmentId)}/discrepancies`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) })
}

/** POST …/:id/items/:itemId/upload-photo — a photo on the line (multipart; the server stores it). */
export function postPhoto(shipmentId: string, itemId: string, file: File) {
  const form = new FormData()
  form.append('file', file, file.name || 'photo.jpg')
  return call<{ photoUrls?: string[]; error?: string }>(`${BASE}/${enc(shipmentId)}/items/${enc(itemId)}/upload-photo`, { method: 'POST', body: form })
}

/** GET …/:id — the shipment with its lines and receipts (after a save, to read the keys back). */
export function getShipment<T>(shipmentId: string) {
  return call<T>(`${BASE}/${enc(shipmentId)}`)
}

/** GET …/receive-candidates?sku= — the open lines of a SKU, oldest ETA first. */
export function getCandidates(sku: string) {
  return call(`${BASE}/receive-candidates?sku=${enc(sku)}`)
}

/** GET …?search= — shipments a PO no., reference, ASN or tracking names (open ones only). */
export function findShipments<T>(text: string, statuses: string) {
  return call<{ items?: T[] }>(`${BASE}?search=${enc(text)}&status=${statuses}&pageSize=10`)
}

/** The catalogue row of a SKU (I44 wrong item: "in the catalogue, not on this PO"); null = not found or no answer. */
export async function findProduct(sku: string): Promise<{ id: string; sku: string; name?: string | null; title?: string | null } | null> {
  const res = await call<{ products?: Array<{ id: string; sku: string; name?: string | null; title?: string | null }> }>(`/api/products?search=${enc(sku)}&limit=5`)
  const want = sku.trim().toLowerCase()
  return res.body?.products?.find((p) => p.sku?.trim().toLowerCase() === want) ?? null
}
