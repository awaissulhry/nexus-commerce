/**
 * ISR v2 IN-3 — Inbound › Arrivals extras, the pure words (boards I06 Trash, I08 States, I40 / I40b phone). No React, no
 * fetch; the Node tests read it.
 *
 *   readErrorOf(error)            the list read's error ("HTTP 503") → its status and the server's words (Outbound's words)
 *   trashedWords(row)             Trash's When cell: "Trashed 10 Dec"
 *   purgeBlock(row)               Delete permanently is held for a shipment that received stock (the API keeps it, IB-1)
 *   binAnswerOf(body)             what bulk-soft-delete / bulk-restore / bulk-hard-delete answered
 *   refusedSentence(...)          the 409-style banner when the server kept a shipment the page thought it could move
 *   purgeKeptWords(...)           the toast when the server kept some of the shipments asked to delete permanently
 *   filteredWords(state, names)   "Nothing in Expected matches "AIRE…" with Type: Manufacturing."
 *   ARRIVALS_CARD_SORTS           the phone cards' sort control (the page's one sort, `?sort=`)
 */
import { whenInSentence } from '../../_lib/whenWords'
import type { ArrivalsParams, ArrivalsSort } from '../_lib/inboundParams'
import { ETA_PART_WORDS, STATUS_WORDS, TYPE_WORDS, romeDayWords, shipmentTitle, type ArrivalRow } from './arrivalsModel'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

// ── A failed read ──

export interface ReadErrorView {
  /** The HTTP status when the server answered; null when it did not answer. */
  status: number | null
  /** The server's words, as Outbound says them: "Nexus answered 503." / "Nexus did not answer." */
  words: string
}

/** The list read's error (`usePolledList`: "HTTP 503", or the thrown message) → its status and words; null: no error. */
export function readErrorOf(error: string | null | undefined): ReadErrorView | null {
  if (!error) return null
  const m = /^HTTP (\d{3})$/.exec(error.trim())
  if (m) return { status: Number(m[1]), words: `Nexus answered ${m[1]}.` }
  return { status: null, words: 'Nexus did not answer.' }
}

/** A 401 / 403 on the list: the person may not open Inbound (board I08 "No permission"). */
export const NO_ACCESS = {
  title: "You can't open Inbound",
  hint: 'It needs the "Manage inbound" right (inbound.manage). Ask an admin of this business.',
} as const

export const isNoAccess = (e: ReadErrorView | null) => e?.status === 401 || e?.status === 403

// ── Trash (I06) ──

/** Trash's When cell: "Trashed 10 Dec" (the Rome day); "In trash" when the day is not known. */
export function trashedWords(row: Pick<ArrivalRow, 'deletedAt'>, now: number = Date.now()): string {
  if (!row.deletedAt) return 'In trash'
  const day = romeDayWords(row.deletedAt, now)
  if (!day || day === '—') return 'In trash'
  return `Trashed ${day.replace(/^\w{3} /, '')}`
}

const receivedUnits = (row: ArrivalRow) => row.items.reduce((n, l) => n + (l.quantityReceived ?? 0), 0)

/** Why Delete permanently is held for this shipment (it received stock: its receipts back stock movements); null: it may go. */
export function purgeBlock(row: ArrivalRow): string | null {
  const units = receivedUnits(row)
  return units > 0 ? `${shipmentTitle(row)} received ${plural(units, 'unit')}: it keeps its record. Restore it and close it short instead.` : null
}

export interface BinAnswer {
  /** Moved (soft delete / restore) or deleted (hard delete). */
  changed: number
  skipped: number
  /** The shipments the server kept because they received stock (IB-1a, soft delete only); IB-8: who received the newest
   *  units and when (null when the server does not know). */
  refused: Array<{ id: string; reference: string | null; receivedByName?: string | null; receivedAt?: string | null }>
}

/** bulk-soft-delete / bulk-restore answer `changed`, bulk-hard-delete `purged`; `refused` only when some were kept. */
export function binAnswerOf(body: unknown): BinAnswer {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
  const refused = Array.isArray(b.refused)
    ? b.refused.flatMap((r) => {
      if (!r || typeof r !== 'object' || typeof (r as { id?: unknown }).id !== 'string') return []
      const o = r as Record<string, unknown>
      const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
      const by = str(o.receivedByName)
      const at = str(o.receivedAt)
      return [{ id: o.id as string, reference: str(o.reference), ...(by ? { receivedByName: by } : {}), ...(at ? { receivedAt: at } : {}) }]
    })
    : []
  return { changed: n(b.changed ?? b.purged), skipped: n(b.skipped), refused }
}

/**
 * The banner when the server kept shipments the page offered to move (they received stock meanwhile, board I08 "409"):
 * "PO-2026-0402 received stock meanwhile, so it was not moved to trash. The other 1 moved to trash." Null: none kept.
 */
export function refusedSentence(refused: BinAnswer['refused'], moved: number, names: ReadonlyMap<string, string>, now?: number): string | null {
  if (refused.length === 0) return null
  const list = refused.map((r) => names.get(r.id) ?? r.reference ?? 'A shipment')
  // IB-8 (IN-3 L6): one shipment kept → who received its newest units, and when, if the server says.
  const one = refused[0]
  const by = one.receivedByName ? ` by ${one.receivedByName}` : ''
  const at = one.receivedAt ? ` ${whenInSentence(one.receivedAt, now == null ? {} : { now })}` : ''
  const lead = refused.length === 1
    ? `${list[0]} received stock meanwhile${by || at ? ` (${`${by}${at}`.trim()})` : ''}, so it was not moved to trash.`
    : `${list.join(', ')} received stock meanwhile, so they were not moved to trash.`
  const tail = moved > 0 ? ` The other ${moved} moved to trash.` : ''
  return `${lead}${tail}`
}

/** After Delete permanently: the server kept some (they received stock) — say how many, never "all deleted". */
export function purgeKeptWords(asked: number, answer: BinAnswer): string | null {
  const kept = Math.max(0, asked - answer.changed)
  if (kept === 0) return null
  return `${plural(kept, 'shipment')} kept: ${kept === 1 ? 'it' : 'they'} received stock or left the trash meanwhile.`
}

/** The typed word that unlocks Delete permanently (board I06, as Outbound's Trash). */
export const PURGE_WORD = 'DELETE'

// ── Filtered, nothing matches (I08) ──

const STAGE_PLACE: Record<ArrivalsParams['stage'], string> = {
  expected: 'Expected', 'in-transit': 'In transit', receiving: 'Receiving', done: 'Done', all: 'any stage',
}

export interface FilterNames {
  warehouses?: ReadonlyMap<string, string>
  suppliers?: ReadonlyMap<string, string>
}

/** "Nothing in Expected matches "AIRE…" with Type: Manufacturing." — what is on, in the chips' words. */
export function filteredWords(state: ArrivalsParams, names: FilterNames = {}): string {
  const place = state.trash ? 'the trash' : state.late ? 'Late' : STAGE_PLACE[state.stage]
  const named = (ids: readonly string[], map: ReadonlyMap<string, string> | undefined, own?: string) =>
    ids.map((id) => (own && id === 'own' ? own : map?.get(id) ?? '1 picked')).join(', ')
  const chips = [
    state.urgent ? 'Urgent' : null,
    state.type.length ? `Type: ${state.type.map((t) => TYPE_WORDS[t] ?? t).join(', ')}` : null,
    state.warehouse.length ? `Warehouse: ${named(state.warehouse, names.warehouses)}` : null,
    state.supplier.length ? `Supplier: ${named(state.supplier, names.suppliers, 'Own manufacturing')}` : null,
    state.eta.length ? `ETA: ${state.eta.map((p) => ETA_PART_WORDS[p].label).join(', ')}` : null,
    state.statuses.length ? `Status: ${state.statuses.map((st) => (st === 'OPEN' ? 'Open' : STATUS_WORDS[st]?.label ?? st)).join(', ')}` : null,
  ].filter((c): c is string => !!c)
  const what = state.q
    ? `"${state.q}"${chips.length ? ` with ${chips.join(' · ')}` : ''}`
    : chips.join(' · ')
  return what ? `Nothing in ${place} matches ${what}.` : `Nothing in ${place} matches.`
}

// ── The phone cards' sort ──

/** The cards' sort control (GridCardList `sortChoices`): the page's one sort, by the column it sorts on. */
export const ARRIVALS_CARD_SORTS: ReadonlyArray<{ sort: { colId: string; dir: 'asc' | 'desc' }; label: string; value: ArrivalsSort }> = [
  { sort: { colId: 'eta', dir: 'asc' }, label: 'ETA, soonest', value: 'eta' },
  { sort: { colId: 'urgent', dir: 'desc' }, label: 'Urgent first, then ETA', value: 'urgent' },
  { sort: { colId: 'created', dir: 'desc' }, label: 'Newest first', value: 'newest' },
  { sort: { colId: 'updated', dir: 'desc' }, label: 'Last updated', value: 'updated' },
]

export function cardSortOf(sort: ArrivalsSort): { colId: string; dir: 'asc' | 'desc' } {
  return (ARRIVALS_CARD_SORTS.find((c) => c.value === sort) ?? ARRIVALS_CARD_SORTS[0]).sort
}

export function arrivalsSortOf(sort: { colId: string; dir: 'asc' | 'desc' } | null): ArrivalsSort {
  return ARRIVALS_CARD_SORTS.find((c) => c.sort.colId === sort?.colId)?.value ?? 'eta'
}

/** A phone shows five cards, then "Show n more" for the rest of the page (as Outbound's Shipments). */
export const PHONE_CARDS = 5
export function moreCardsWords(loaded: number, showing: number): string | null {
  const rest = loaded - showing
  return rest > 0 ? `Show ${rest} more` : null
}
