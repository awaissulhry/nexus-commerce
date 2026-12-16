/**
 * ISR v2 ST-2 — set the count in the row (board S01b), as pure functions. No React: the tests import it in Node.
 *
 * The cell sends the ABSOLUTE number typed and the number the person SAW (`expected`) to
 * `POST /api/stock/adjust-location` (compare-and-swap inside the server's lock; ST-1 §5). One press = one write: the
 * write carries an Idempotency-Key from the slot `countKeyName(product, location)` (lib/command-key), so a resend after
 * a lost answer reuses the key and a new press after an answer gets a new one.
 *
 *   COUNT_REASONS                 the ten reasons, Recount first (the default), the Italian fiscal ones named
 *   countPayload(...)             the body: { productId, locationId, value, expected, reason, notes }
 *   undoPayload(...)              Undo (30 s): "9, if it is still 7", with its own key
 *   parseCount(text)              a whole number of 0 or more, else null
 *   deltaWords(seen, value)       "(−2)" / "(+3)" / "" (no change)
 *   countAnswer(status, body)     what the server said: saved, stale (409 STALE_ON_HAND + the number it holds), refused
 *                                 (its own words: BELOW_RESERVED, FBA_READ_ONLY, …), or unknown
 *   staleWords / undoStaleWords   the 409 banner's sentence and line (S01b §3, §4)
 */

export interface CountReason {
  id: string
  label: string
  group: 'Write-off' | 'Adjustment' | 'Count'
  /** The movement reason the API stores (it takes three; the pick rides in the note as "[PICK]"). */
  code: 'WRITE_OFF' | 'MANUAL_ADJUSTMENT' | 'INVENTORY_COUNT'
  /** Kept for Italian fiscal reconciliation (rimanenze, IVA destruction). */
  fiscal?: boolean
}

/** S01b's reason list: 10 reasons; Recount is the default for a count typed in the row. */
export const COUNT_REASONS: readonly CountReason[] = [
  { id: 'RECOUNT', label: 'Recount', group: 'Count', code: 'INVENTORY_COUNT' },
  { id: 'DAMAGE', label: 'Damage', group: 'Write-off', code: 'WRITE_OFF' },
  { id: 'DETERIORATION', label: 'Deterioration', group: 'Write-off', code: 'WRITE_OFF', fiscal: true },
  { id: 'THEFT', label: 'Theft', group: 'Write-off', code: 'WRITE_OFF' },
  { id: 'SCRAP', label: 'Scrap', group: 'Write-off', code: 'WRITE_OFF' },
  { id: 'DESTRUCTION', label: 'Destruction', group: 'Write-off', code: 'WRITE_OFF', fiscal: true },
  { id: 'INTERNAL_USE', label: 'Internal use', group: 'Adjustment', code: 'MANUAL_ADJUSTMENT', fiscal: true },
  { id: 'FOUND', label: 'Found', group: 'Adjustment', code: 'MANUAL_ADJUSTMENT' },
  { id: 'INITIAL_LOAD', label: 'Initial load', group: 'Adjustment', code: 'MANUAL_ADJUSTMENT' },
  { id: 'OTHER', label: 'Other', group: 'Adjustment', code: 'MANUAL_ADJUSTMENT' },
]

export const DEFAULT_COUNT_REASON = 'RECOUNT'

export interface CountTarget { productId: string; locationId: string }

export interface CountBody {
  productId: string
  locationId: string
  value: number
  expected: number
  reason: CountReason['code']
  notes: string | null
}

/** The slot of one cell's write (lib/command-key `commandKeyFor`). */
export const countKeyName = (t: CountTarget) => `stock-count:${t.productId}:${t.locationId}`
/** Undo has its own slot: it is another intent than the count it undoes. */
export const undoKeyName = (t: CountTarget) => `stock-count-undo:${t.productId}:${t.locationId}`

function reasonOf(id: string): CountReason {
  return COUNT_REASONS.find((r) => r.id === id) ?? COUNT_REASONS[0]
}

/** The note keeps the person's pick ("[RECOUNT]"), as the old adjust did; "Other" writes no prefix. */
export function countPayload(t: CountTarget, seen: number, value: number, reasonId: string = DEFAULT_COUNT_REASON): CountBody {
  const r = reasonOf(reasonId)
  return { productId: t.productId, locationId: t.locationId, value, expected: seen, reason: r.code, notes: r.id === 'OTHER' ? null : `[${r.id}]` }
}

/** Undo: back to the number before, only if the count is still the one saved. */
export function undoPayload(t: CountTarget, before: number, saved: number): CountBody {
  return { productId: t.productId, locationId: t.locationId, value: before, expected: saved, reason: 'INVENTORY_COUNT', notes: '[UNDO]' }
}

/** A whole number of 0 or more; anything else → null (nothing is sent). */
export function parseCount(text: string): number | null {
  const t = text.trim()
  if (!/^\d+$/.test(t)) return null
  const v = Number(t)
  return Number.isSafeInteger(v) ? v : null
}

/** "(−2)" with a true minus, "(+3)", "" when nothing changes. */
export function deltaWords(seen: number, value: number): string {
  const d = value - seen
  if (d === 0) return ''
  return d > 0 ? `(+${d})` : `(−${Math.abs(d)})`
}

export type CountAnswer =
  | { kind: 'saved'; noop: boolean }
  | { kind: 'stale'; current: number | null; sentence: string }
  | { kind: 'refused'; code: string; sentence: string }
  | { kind: 'unknown'; sentence: string }

export const UNKNOWN_OUTCOME = 'No answer from the server: the count may or may not be saved. Load the new numbers before you count again.'

/** The server's answer to one count write. `status` 0 = no answer (network). */
export function countAnswer(status: number, body: unknown): CountAnswer {
  const b = (body && typeof body === 'object' ? body : {}) as { ok?: unknown; noop?: unknown; error?: unknown; code?: unknown; current?: unknown }
  if (status >= 200 && status < 300 && b.ok !== false) return { kind: 'saved', noop: b.noop === true }
  const words = typeof b.error === 'string' && b.error.trim() ? b.error.trim() : ''
  if (status === 409 && b.code === 'STALE_ON_HAND') {
    return { kind: 'stale', current: typeof b.current === 'number' ? b.current : null, sentence: words || 'On hand changed while you typed. Nothing was saved.' }
  }
  if (status === 0 || [502, 503, 504].includes(status) || (status >= 500 && !words)) return { kind: 'unknown', sentence: UNKNOWN_OUTCOME }
  return { kind: 'refused', code: typeof b.code === 'string' ? b.code : `HTTP_${status}`, sentence: words || `The server refused the count (${status}). Nothing was saved.` }
}

export interface ConflictWords { title: string; line: string }

/** S01b §3: "On hand changed while you typed: IT-MAIN · GALE-JKT-BLK-L is now 8, not 9." / "You typed 7. Nothing was saved." */
export function staleWords(where: string, seen: number, typed: number, current: number | null): ConflictWords {
  return {
    title: current == null ? `On hand changed while you typed: ${where}.` : `On hand changed while you typed: ${where} is now ${current}, not ${seen}.`,
    line: `You typed ${typed}. Nothing was saved (409 STALE_ON_HAND).`,
  }
}

/** S01b §4: Undo checks first. */
export function undoStaleWords(sku: string, before: number, saved: number, current: number | null): ConflictWords {
  return {
    title: current == null ? `The count moved again: ${sku}.` : `The count moved again: ${sku} is now ${current}, not ${saved}.`,
    line: `You set ${before} → ${saved}; Undo puts back ${before} only while it is still ${saved}. Nothing was saved.`,
  }
}

/** The toast after a save: "IT-MAIN · GALE-JKT-BLK-L set to 7 (−2, Recount)". */
export function savedWords(where: string, seen: number, value: number, reasonId: string = DEFAULT_COUNT_REASON): string {
  const d = deltaWords(seen, value).replace(/[()]/g, '')
  return `${where} set to ${value} (${d ? `${d}, ` : ''}${reasonOf(reasonId).label})`
}

export const UNDO_MS = 30_000
