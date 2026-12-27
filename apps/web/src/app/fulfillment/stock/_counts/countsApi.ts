/**
 * ISR v2 ST-8 — Stock › Counts: every route the pages read and write (the screens hold no `/api/…` string).
 * One press = one write with its own Idempotency-Key (lib/command-key): a resend after a lost answer reuses the key,
 * the next press after an answer is a new one.
 *
 * Reads
 *   countsListPath()                 GET /api/fulfillment/cycle-counts?limit=200 (newest first)
 *   countPath(id)                    GET /api/fulfillment/cycle-counts/:id (lines + lots; SK-4a: each line's on hand
 *                                    now and what it booked, the count's net booked)
 *   duePath(code)                    GET /api/fulfillment/cycle-counts/due?locationCode= (the ABC due list; SK-4a: names, photos)
 *   LOCATIONS_PATH                   GET /api/stock/locations
 *   readLiveLevels(locationId)       GET /api/stock/by-product?locationId= (every page): on hand NOW per product, name, photo
 *                                    — only when the count / due read is from an API older than SK-4a
 *   readCountMovements(q)            GET /api/stock/movements?reason=INVENTORY_COUNT (cursor pages, capped): the list's
 *                                    Booked and net 30 d; a session's bookings only with an older API
 * Writes
 *   createCount, autoSchedule, startCount, recordCount (PATCH), applyLine (reconcile), ignoreLine, completeCount, cancelCount
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerWords } from '../../_lib/readErrorWords'
import type { CountAnswer, CountMovement, LiveLevel, WriteResult } from './countsModel'

const api = (path: string) => `${getBackendUrl()}/api${path}`
const enc = encodeURIComponent

export const countsListPath = () => '/api/fulfillment/cycle-counts?limit=200'
export const countPath = (id: string) => `/api/fulfillment/cycle-counts/${enc(id)}`
export const duePath = (code: string | null) => `/api/fulfillment/cycle-counts/due?limit=500${code ? `&locationCode=${enc(code)}` : ''}`
export const LOCATIONS_PATH = '/api/stock/locations'

/** One count with its lines (the session's save line reads it ticketed). Throws with the server's words. */
export async function readCount(id: string): Promise<CountAnswer['count']> {
  const res = await fetch(`${getBackendUrl()}${countPath(id)}`, { cache: 'no-store' })
  const body = (await res.json().catch(() => null)) as (CountAnswer & { error?: string }) | null
  if (!res.ok) throw new Error(res.status === 404 ? 'NOT_FOUND' : body?.error ?? answerWords(res.status, body))
  return body?.count ?? null
}

/** The most pages of 200 read for live levels or ledger rows; past it the numbers say "not read". */
const PAGE_CAP = 10

interface ByProductAnswer {
  products: Array<{ id: string; name: string | null; thumbnailUrl: string | null; stockLevels: Array<{ locationId: string; quantity: number }> }>
  totalPages: number
}

/** On hand NOW at one location, per product (summed over its levels there). null when a page failed. */
export async function readLiveLevels(locationId: string, signal?: AbortSignal): Promise<Map<string, LiveLevel> | null> {
  const out = new Map<string, LiveLevel>()
  try {
    for (let page = 1; page <= PAGE_CAP; page++) {
      const res = await fetch(api(`/stock/by-product?locationId=${enc(locationId)}&pageSize=200&page=${page}`), { cache: 'no-store', signal })
      if (!res.ok) return null
      const body = (await res.json()) as ByProductAnswer
      for (const p of body.products ?? []) {
        const quantity = (p.stockLevels ?? []).filter((l) => l.locationId === locationId).reduce((t, l) => t + (l.quantity ?? 0), 0)
        out.set(p.id, { quantity, name: p.name, thumbnailUrl: p.thumbnailUrl })
      }
      if (page >= (body.totalPages ?? 1)) return out
    }
    return null
  } catch {
    return null
  }
}

interface MovementsPage { movements: CountMovement[]; nextCursor: string | null }

/** The ledger's count movements from a day (YYYY-MM-DD), optionally at one location. `cut`: more rows than the cap. */
export async function readCountMovements(q: { from: string; locationId?: string }, signal?: AbortSignal): Promise<{ moves: CountMovement[]; cut: boolean } | null> {
  const moves: CountMovement[] = []
  let cursor: string | null = null
  try {
    for (let i = 0; i < PAGE_CAP; i++) {
      const qs = new URLSearchParams({ reason: 'INVENTORY_COUNT', from: q.from, limit: '200' })
      if (q.locationId) qs.set('locationId', q.locationId)
      if (cursor) qs.set('cursor', cursor)
      const res = await fetch(api(`/stock/movements?${qs.toString()}`), { cache: 'no-store', signal })
      if (!res.ok) return null
      const body = (await res.json()) as MovementsPage
      moves.push(...(body.movements ?? []))
      cursor = body.nextCursor
      if (!cursor) return { moves, cut: false }
    }
    return { moves, cut: true }
  } catch {
    return null
  }
}

async function write<T>(keyName: string, path: string, method: 'POST' | 'PATCH', body: unknown): Promise<WriteResult & { body: T | null }> {
  try {
    const { response, body: answer } = await sendCommand<T & { code?: string; error?: string }>(commandKeyFor(keyName), api(path), {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    const a = answer && typeof answer === 'object' ? answer : null
    return {
      ok: response.ok,
      status: response.status,
      code: typeof a?.code === 'string' ? a.code : null,
      error: response.ok ? null : typeof a?.error === 'string' ? a.error : answerWords(response.status, answer),
      body: response.ok ? (a as T | null) : null,
    }
  } catch {
    return { ok: false, status: 0, code: null, error: null, body: null }
  }
}

export function createCount(locationId: string, name: string | null) {
  return write<{ count?: { id: string } }>(`stock-count-new:${locationId}`, '/fulfillment/cycle-counts', 'POST', { locationId, ...(name ? { notes: name } : {}) })
}

export interface AutoScheduleResult { sessionId: string | null; itemCount: number }

/** `limit`: how many lines the button promised ("… of these 240"); the server alone takes 100. */
export function autoSchedule(locationCode: string | null, limit: number) {
  return write<{ result?: AutoScheduleResult }>(`stock-count-auto:${locationCode ?? ''}`, '/fulfillment/cycle-counts/auto-schedule', 'POST', { ...(locationCode ? { locationCode } : {}), limit })
}

export function startCount(id: string) {
  return write(`stock-count-start:${id}`, `/fulfillment/cycle-counts/${enc(id)}/start`, 'POST', {})
}

/** `countedAt`: when it was typed. A count that waited (no signal, a failed save) is true at that moment, not when it arrives. */
export function recordCount(id: string, lineId: string, countedQuantity: number, countedAt: number) {
  return write(`stock-count-line:${lineId}:${countedQuantity}`, `/fulfillment/cycle-counts/${enc(id)}/items/${enc(lineId)}`, 'PATCH', { countedQuantity, countedAt: new Date(countedAt).toISOString() })
}

/** `counted`: the number on the page; the server refuses when the line holds another one by now. */
export function applyLine(id: string, lineId: string, counted: number | null) {
  return write(`stock-count-apply:${lineId}:${counted ?? ''}`, `/fulfillment/cycle-counts/${enc(id)}/items/${enc(lineId)}/reconcile`, 'POST', counted == null ? {} : { counted })
}

export function ignoreLine(id: string, lineId: string, why: string | null) {
  return write(`stock-count-ignore:${lineId}`, `/fulfillment/cycle-counts/${enc(id)}/items/${enc(lineId)}/ignore`, 'POST', { notes: why })
}

export function completeCount(id: string) {
  return write(`stock-count-complete:${id}`, `/fulfillment/cycle-counts/${enc(id)}/complete`, 'POST', {})
}

export function cancelCount(id: string, reason: string | null) {
  return write(`stock-count-cancel:${id}`, `/fulfillment/cycle-counts/${enc(id)}/cancel`, 'POST', { reason })
}
