/**
 * ISR v2 ST-5 — Stock › Reserved: its reads past the first page and its writes. One press = one write with its own
 * Idempotency-Key (lib/command-key): a resend after a lost answer reuses the key, the next press after an answer is new.
 *
 *   readRest(first)          the open reservations after the first page (cursor paging past 200; ST-1 §6.3 fix)
 *   releaseHold(id)          POST /api/stock/holds/:id/release (all of it) · 409 ALREADY_SETTLED / pool_hold in its words
 *   writeOffHold(id)         POST /api/stock/holds/:id/write-off (all of it) · damaged / quarantined units only
 *   placeHold(body)          POST /api/stock/holds (Manual, Promotion, Damaged, Quarantine) or, for an order,
 *                            POST /api/stock/reserve (PENDING_ORDER + order id)
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { answerWords } from '../../_lib/readErrorWords'
import { reservationsQuery, type ApiReservation, type ReservationsAnswer, type ReservedParams } from './reservedModel'

const api = (path: string) => `${getBackendUrl()}/api${path}`

/** The most open reservations read (10 pages of 200); past it the page says the list is cut. */
export const OPEN_READ_CAP = 2000

export interface WriteAnswer { ok: boolean; status: number; code: string | null; error: string | null }

/** The open reservations after `first` (cursor by cursor, up to the cap). null when a page failed. */
export async function readRest(first: ReservationsAnswer, signal?: AbortSignal): Promise<{ rows: ApiReservation[]; cut: boolean } | null> {
  const rows: ApiReservation[] = []
  let cursor = first.nextCursor
  let seen = first.reservations.length
  while (cursor && seen < OPEN_READ_CAP) {
    try {
      const res = await fetch(api(`/stock/reservations?${reservationsQuery('active', 200, cursor)}`), { cache: 'no-store', signal })
      if (!res.ok) return null
      const body = (await res.json()) as ReservationsAnswer
      rows.push(...body.reservations)
      seen += body.reservations.length
      cursor = body.nextCursor
    } catch {
      return null
    }
  }
  return { rows, cut: !!cursor }
}

/** The most reservations one file holds. */
export const FILE_CAP = 5000
export const FILE_FULL = `More than ${FILE_CAP.toLocaleString('en-GB')} reservations are too many for one file. Filter first.`

/** Every settled reservation the filters match, newest first, for the file. Throws the server's words. */
export async function readSettled(state: ReservedParams): Promise<ApiReservation[]> {
  const rows: ApiReservation[] = []
  let cursor: string | null = null
  do {
    const res = await fetch(api(`/stock/reservations?${reservationsQuery(state.kind, 200, cursor, state)}`), { cache: 'no-store' })
    const body = (await res.json().catch(() => null)) as (ReservationsAnswer & { error?: string }) | null
    if (!res.ok || !body) throw new Error(body?.error ?? `Nexus answered ${res.status}.`)
    rows.push(...body.reservations)
    cursor = body.nextCursor
    if (cursor && rows.length >= FILE_CAP) throw new Error(FILE_FULL)
  } while (cursor)
  return rows
}

async function write(keyName: string, path: string, body: unknown): Promise<WriteAnswer> {
  try {
    const { response, body: answer } = await sendCommand<{ code?: string; error?: string }>(commandKeyFor(keyName), api(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
    })
    const code = answer && typeof answer === 'object' && typeof answer.code === 'string' ? answer.code : null
    return { ok: response.ok, status: response.status, code, error: response.ok ? null : (typeof answer?.error === 'string' ? answer.error : answerWords(response.status, answer)) }
  } catch {
    return { ok: false, status: 0, code: null, error: 'The server did not answer: it may or may not have happened. Load the new numbers before you try again.' }
  }
}

export function releaseHold(id: string): Promise<WriteAnswer> {
  return write(`stock-hold-release:${id}`, `/stock/holds/${encodeURIComponent(id)}/release`, {})
}

export function writeOffHold(id: string): Promise<WriteAnswer> {
  return write(`stock-hold-write-off:${id}`, `/stock/holds/${encodeURIComponent(id)}/write-off`, {})
}

export type NewHoldReason = 'MANUAL_HOLD' | 'PROMOTION' | 'DAMAGED' | 'QUARANTINE' | 'PENDING_ORDER'

export interface NewHold { productId: string; locationId: string; quantity: number; reason: NewHoldReason; orderId?: string; note?: string }

export function placeHold(b: NewHold): Promise<WriteAnswer> {
  const key = `stock-hold-place:${b.productId}:${b.locationId}`
  if (b.reason === 'PENDING_ORDER') {
    return write(key, '/stock/reserve', { productId: b.productId, locationId: b.locationId, quantity: b.quantity, reason: 'PENDING_ORDER', orderId: b.orderId })
  }
  return write(key, '/stock/holds', { productId: b.productId, locationId: b.locationId, quantity: b.quantity, reason: b.reason, ...(b.note ? { note: b.note } : {}) })
}
