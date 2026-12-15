/**
 * ISR v2 ST-9 — Lots & recalls: every address the page reads and writes, in this one file (the screens hold none).
 * Each write is ONE press with its own Idempotency-Key through sendCommand (lib/command-key): the server does not keep
 * receipts for these routes yet, but opening and closing a recall are idempotent there (an open recall on the lot comes
 * back `alreadyOpen`; a closed one `alreadyClosed`), and a lot number is unique per product (409).
 *
 *   reads    LOTS_URL(all) · OPEN_RECALLS_URL · recallsUrl(status) · serialsUrl(q) — polled by the page (useAreaLive)
 *            readTrace(lotId) GET /api/stock/lots/:id/trace · readLotSerials(lotId) · findProducts(q) · readProductLots
 *            readProductReservations(productId) — the open reservations of one product (the release confirm lists them)
 *   writes   createLot POST /api/stock/lots · openRecall POST /api/stock/recalls · closeRecall POST …/:id/close ·
 *            releaseReservations POST …/:id/release-reservations
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerWords } from '../../_lib/readErrorWords'
import type { ApiReservation, ReservationsAnswer } from '../_reserved/reservedModel'
import type { ApiLot, ApiRecall, ApiSerial, LotTrace, RecallStatus } from './lotsModel'

const api = (path: string) => `${getBackendUrl()}/api${path}`

/** The most lots one read returns (the server's cap); the page says so when the list reaches it. */
export const LOTS_READ_CAP = 500

export const lotsUrl = (all: boolean) => `/api/stock/lots?limit=${LOTS_READ_CAP}${all ? '&activeOnly=0' : ''}`
export const OPEN_RECALLS_URL = '/api/stock/recalls?status=OPEN&limit=500'
export const recallsUrl = (status: RecallStatus) => `/api/stock/recalls?status=${status.toUpperCase()}&limit=500`
export const SERIALS_URL = '/api/stock/serials?limit=500'

export interface ListAnswer<T> { items: T[]; total: number; limit: number }
export type LotsAnswer = ListAnswer<ApiLot>
export type RecallsAnswer = ListAnswer<ApiRecall>
export type SerialsAnswer = ListAnswer<ApiSerial>

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(api(path), { cache: 'no-store', signal })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new Error(answerWords(res.status, body))
  return body as T
}

export function readTrace(lotId: string, signal?: AbortSignal): Promise<LotTrace> {
  return read<LotTrace>(`/stock/lots/${encodeURIComponent(lotId)}/trace`, signal)
}

export async function readLotSerials(lotId: string, signal?: AbortSignal): Promise<ApiSerial[]> {
  return (await read<SerialsAnswer>(`/stock/serials?limit=500&lotId=${encodeURIComponent(lotId)}`, signal)).items
}

export interface PickProduct { id: string; sku: string; name: string; thumbnailUrl: string | null }

export async function findProducts(q: string, signal?: AbortSignal): Promise<PickProduct[]> {
  const body = await read<{ products?: Array<PickProduct & { images?: Array<{ url: string }> }> }>(`/stock/by-product?${new URLSearchParams({ search: q, pageSize: '12' })}`, signal)
  return (body.products ?? []).map((p) => ({ id: p.id, sku: p.sku, name: p.name, thumbnailUrl: p.thumbnailUrl ?? p.images?.[0]?.url ?? null }))
}

/** Every lot of one product, used up ones too (a recall may name a lot whose units are all with buyers). */
export async function readProductLots(productId: string, signal?: AbortSignal): Promise<ApiLot[]> {
  return (await read<LotsAnswer>(`/stock/lots?productId=${encodeURIComponent(productId)}&activeOnly=0&limit=200`, signal)).items
}

/** The open reservations of one product: the read has no product filter, so every open page is read (up to 2 000). */
export async function readProductReservations(productId: string, signal?: AbortSignal): Promise<ApiReservation[]> {
  const out: ApiReservation[] = []
  let cursor: string | null = null
  for (let page = 0; page < 10; page++) {
    const body: ReservationsAnswer = await read<ReservationsAnswer>(`/stock/reservations?status=active&limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, signal)
    out.push(...body.reservations.filter((r) => r.product?.id === productId))
    cursor = body.nextCursor
    if (!cursor) break
  }
  return out
}

export interface WriteAnswer<T = Record<string, unknown>> { ok: boolean; status: number; body: T | null; error: string | null }

async function write<T>(keyName: string, path: string, body: unknown): Promise<WriteAnswer<T>> {
  try {
    const { response, body: answer } = await sendCommand<T & { error?: string }>(commandKeyFor(keyName), api(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    return {
      ok: response.ok, status: response.status, body: response.ok ? (answer as T) : null,
      error: response.ok ? null : (typeof answer?.error === 'string' ? answer.error : answerWords(response.status, answer)),
    }
  } catch {
    return { ok: false, status: 0, body: null, error: 'The server did not answer: it may or may not have happened. Load the new numbers before you try again.' }
  }
}

/** `run` names the dialog's press: a double click sends one key. */
export function createLot(run: string, body: Record<string, unknown>): Promise<WriteAnswer<ApiLot>> {
  return write<ApiLot>(`stock-lot-create:${run}`, '/stock/lots', body)
}

// Who opened, closed or released a recall is the signed-in person: the server reads it from the session (SK-4a1);
// the body sends no name.
export function openRecall(b: { lotId: string; reason: string }): Promise<WriteAnswer<{ recall: ApiRecall; alreadyOpen: boolean }>> {
  return write(`stock-recall-open:${b.lotId}`, '/stock/recalls', b)
}

export function closeRecall(id: string): Promise<WriteAnswer<{ recall: ApiRecall; alreadyClosed: boolean }>> {
  return write(`stock-recall-close:${id}`, `/stock/recalls/${encodeURIComponent(id)}/close`, {})
}

export function releaseReservations(id: string): Promise<WriteAnswer<{ released: number; productId: string }>> {
  return write(`stock-recall-release:${id}`, `/stock/recalls/${encodeURIComponent(id)}/release-reservations`, {})
}
