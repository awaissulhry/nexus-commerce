import { businessDate, type BusinessDate } from '../../core/time'
import type { Words } from './status'
import { isAutomaticReason } from '../amendments/reasons' // B-OL-004

/**
 * The promise date as the customer reads it (B-W2b-175, SAL-075 / PLN-178; design portal.customer.orders › Status &
 * progress "Promise date, big; first promised date kept; history 'Moved 10 Oct → 17 Oct · Leather delivery late' in
 * customer words (curated reasons, never internal notes)", the list's 'moved' mark and the "Date moved" chip).
 *
 * The moves are the office's own audit rows of `orders.changePromise` (modules/sales/orders): when, from → to, which lines,
 * and the reason the office person typed. That text is the office's and may say anything, so it NEVER reaches the
 * customer: a move shows one of the curated reasons below, in the customer's words, when the office's reason names it —
 * its code (`MATERIAL_LATE`), its code before a note (`MATERIAL_LATE: tannery batch 12 late`: the note stays the
 * office's), or its words in Italian or English — and "Our planning changed" otherwise; B-OL-004 (18 F23): a move with no
 * reason given (none, or the automatic words) shows no reason at all. The office's dialog offers the
 * list (design sales.orders orders.promise "Reason (list + note)"; a later screen step) and sends the code: B-OO-009, the
 * promise route's `reasonCode`, stored by `promiseReasonText`.
 */

export const PROMISE_REASON_CODES = ['MATERIAL_LATE', 'CAPACITY', 'QUALITY', 'YOUR_CHANGE', 'TRANSPORT', 'EARLIER', 'PLANNING'] as const
export type PromiseReasonCode = (typeof PROMISE_REASON_CODES)[number]

export const PROMISE_REASON_WORDS: Readonly<Record<PromiseReasonCode, Words>> = Object.freeze({
  MATERIAL_LATE: { it: 'Consegna dei materiali in ritardo', en: 'Material delivery late' },
  CAPACITY: { it: 'Capacità produttiva', en: 'Production capacity' },
  QUALITY: { it: 'Controlli di qualità aggiuntivi', en: 'Extra quality checks' },
  YOUR_CHANGE: { it: 'Modifica richiesta da voi', en: 'Changed at your request' },
  TRANSPORT: { it: 'Trasporto', en: 'Transport' },
  EARLIER: { it: 'Pronto prima del previsto', en: 'Ready earlier than planned' },
  PLANNING: { it: 'La nostra pianificazione è cambiata', en: 'Our planning changed' },
})

const fold = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '')

/** The curated reason the office's reason text names, or PLANNING (the text itself is never shown). */
export function promiseReasonOf(text: string | null | undefined): PromiseReasonCode {
  if (typeof text !== 'string' || text.trim() === '') return 'PLANNING'
  const head = /^\s*\[?([A-Za-z_]+)\]?\s*(?::|$)/.exec(text)?.[1]?.toUpperCase()
  const byCode = PROMISE_REASON_CODES.find((code) => code === head)
  if (byCode) return byCode
  const folded = fold(text)
  return PROMISE_REASON_CODES.find((code) => fold(PROMISE_REASON_WORDS[code].it) === folded || fold(PROMISE_REASON_WORDS[code].en) === folded) ?? 'PLANNING'
}

// ── B-OO-009 (order overview N10): the promise reason as a field ─────────────────────────────────────────────────────────────
/**
 * The reason a promise move stores (the audit row, the lines' promise rows, the closed re-promise follow-ups), from what the
 * office's dialog sends: the curated code it picked, then the office's own note — `CODE: note`, or `CODE` alone; no code: the
 * note as typed (the customer then reads PLANNING). `promiseReasonOf` reads the code back; the note never reaches the customer.
 */
export function promiseReasonText(code: PromiseReasonCode | null | undefined, note: string | null | undefined): string {
  const words = typeof note === 'string' ? note.trim() : ''
  if (!code) return words
  return words === '' ? code : `${code}: ${words}`
}
// ── end B-OO-009 ──

/** One move of the promise as the audit row holds it. */
export interface PromiseMove {
  readonly at: Date
  readonly from: BusinessDate | null
  readonly to: BusinessDate
  /** The lines it moved; empty: the whole order. */
  readonly lineIds: readonly string[]
  readonly reason: string | null
}

export interface CustomerPromiseMove {
  /** The day it moved, at the order's company. */
  readonly on: BusinessDate
  readonly from: BusinessDate | null
  readonly to: BusinessDate
  /** The line numbers it moved (10, 20 …); empty: the whole order. */
  readonly lines: readonly number[]
  /** B-OL-004 (18 F23): null when the office gave no reason (none stored, or the automatic words): the customer reads none. */
  readonly reason: { readonly code: PromiseReasonCode; readonly words: Words } | null
}

/** The moves in the customer's words, newest first; `seqOf` names a line by its number (a line gone since: left out). */
export function customerPromiseHistory(moves: readonly PromiseMove[], seqOf: (lineId: string) => number | undefined, /** The clock of the order's company. */ zone: string): CustomerPromiseMove[] {
  return [...moves]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map((move) => {
      const code = promiseReasonOf(move.reason)
      // B-OL-004 (18 F23): no reason given — no "Our planning changed" either.
      const given = typeof move.reason === 'string' && move.reason.trim() !== '' && !isAutomaticReason(move.reason)
      return {
        on: businessDate(move.at, zone),
        from: move.from,
        to: move.to,
        lines: move.lineIds.flatMap((lineId) => {
          const seq = seqOf(lineId)
          return seq === undefined ? [] : [seq]
        }),
        reason: given ? { code, words: PROMISE_REASON_WORDS[code] } : null,
      }
    })
}

// ---- what the customer was told ------------------------------------------------------------------------------------------------

/** One line of the order's history, oldest first: a state it reached, or a move of its day. */
export type PromiseEvent = { readonly at: Date; readonly status: string } | { readonly at: Date; readonly move: PromiseMove }

export interface SaidPromises {
  /** The first day the customer was told: the one at our yes, else (never waited) the first typed. Null: none yet. */
  readonly first: BusinessDate | null
  /** The changes of a day it had been told. */
  readonly moves: readonly PromiseMove[]
}

const WAITS = 'PENDING_APPROVAL'

/**
 * A day is told with our yes, and only then. While the order waits for it the office writes and moves days that nobody told the customer: they
 * are in no answer, then or later. What it reads instead: the day at the yes, and every change after it; when a confirmed order went back to
 * wait, the day it knew before against the one at the next yes. `current`: the order's day now.
 */
export function saidPromises(events: readonly PromiseEvent[], current: BusinessDate | null, firstTyped: BusinessDate | null): SaidPromises {
  if (!events.some((event) => 'status' in event && event.status === WAITS)) return { first: firstTyped, moves: events.flatMap((event) => ('move' in event ? [event.move] : [])) }
  // A day written together with the yes is the day of the yes: before it, at the same time.
  const sorted = events.map((event, index) => ({ event, index })).sort((a, b) => a.event.at.getTime() - b.event.at.getTime() || Number('status' in a.event) - Number('status' in b.event) || a.index - b.index).map((entry) => entry.event)
  const whole = sorted.flatMap((event) => ('move' in event && event.move.lineIds.length === 0 ? [event.move] : []))
  let day = whole.length > 0 ? whole[0]!.from : current
  const start = sorted.find((event): event is Extract<PromiseEvent, { readonly status: string }> => 'status' in event)
  let waits = start?.status === WAITS
  let told: BusinessDate | null = waits ? null : day
  let first: BusinessDate | null = told
  const moves: PromiseMove[] = []
  for (const event of sorted) {
    if ('move' in event) {
      const { move } = event
      if (move.lineIds.length === 0) day = move.to
      if (waits) continue
      moves.push(move)
      if (move.lineIds.length === 0) told = move.to
    } else if (event.status === WAITS) waits = true
    else if (waits) {
      waits = false
      if (told !== null && day !== null && day !== told) moves.push({ at: event.at, from: told, to: day, lineIds: [], reason: null })
      told = day
    }
    first ??= told
  }
  return waits ? { first: null, moves: [] } : { first, moves }
}
