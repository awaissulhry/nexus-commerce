import type { LinePrices, LineRow, LinesGroup } from '../../../../lib/order-lines'
import type { DraftRecord } from '../../../../lib/order-draft/schema'

/**
 * owr-s2-27b (the lead's decision (a), 2026-11-30: follow the design; prototype rec.js linesTab) — the SENT office order's Lines tab, pure:
 * ONE card per kind + material (the line's model: its style, its new design's kind, the customer's words), the money for who sees prices
 * (Unit price · Line total from the line's price now — the ONE price function, a price of ours typed by hand first), and the Totals.
 * A request has no charges. No React, no API.
 */

/** What a card is about: a model (a style or a new design's kind), the customer's own words, or a line with no model yet. */
export type SentGroupKind = 'MODEL' | 'TEXT' | 'NONE'

/** One card of the Sent order's Lines tab. */
export interface SentGroup extends LinesGroup {
  readonly kind: SentGroupKind
  /** The model's words (MODEL); null: the card says "As in the message" (TEXT) or "No model yet" (NONE). */
  readonly title: string | null
  /** The material in words; null: none named. */
  readonly material: string | null
  /** "Material: not decided" — a model whose material is still open (never a line in words, never a line with no model: P/core.js NO_LEATHER). */
  readonly materialOpen: boolean
  /** The card's pieces (a line with none adds nothing). */
  readonly pieces: number
  /** Its place, 1 first (the card's address `line-group-n`). */
  readonly n: number
}

/** The card's model key: its style, its new design's kind, the customer's words, or none. */
function modelKeyOf(row: LineRow): { readonly key: string; readonly kind: SentGroupKind } {
  if (row.model.styleId) return { key: `style:${row.model.styleId}`, kind: 'MODEL' }
  if (row.model.garmentType) return { key: `new:${row.model.garmentType}`, kind: 'MODEL' }
  if (row.model.kind === 'TEXT') return { key: 'text', kind: 'TEXT' }
  return { key: 'none', kind: 'NONE' }
}

/**
 * The cards, in the order their first line comes (by seq); each card one kind + one material (prototype rec.js:360 `groups[kind|leather]`).
 * `garmentWords`: a new design's kind in the page's language (the row reads the English one once the order is sent); absent: the row's.
 */
export function sentGroupsOf(rows: readonly LineRow[], garmentWords?: (code: string) => string | null): SentGroup[] {
  const groups = new Map<string, { kind: SentGroupKind; title: string | null; material: string | null; materialOpen: boolean; rowIds: string[]; pieces: number }>()
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    const model = modelKeyOf(row)
    const material = row.material.words
    const key = `${model.key}|${material ?? ''}`
    const title = model.kind !== 'MODEL' ? null : row.model.garmentType && !row.model.styleId ? (garmentWords?.(row.model.garmentType) ?? row.model.words) : row.model.words
    const group = groups.get(key) ?? { kind: model.kind, title, material, materialOpen: model.kind === 'MODEL' && material === null, rowIds: [], pieces: 0 }
    group.rowIds.push(row.id)
    group.pieces += row.pieces.count ?? 0
    groups.set(key, group)
  }
  return [...groups.entries()].map(([key, group], index) => ({ key, ...group, n: index + 1 }))
}

/**
 * The money for who sees prices (the record's price grain; null: none — no column, no amount anywhere): each line's price now as its Unit
 * price, the Line total from it. Never the customer's own price on the office's face (the design's `may.yprice` is the portal's), and no
 * "agreed" tag (the read does not say whether the price is the agreed one or ours typed by hand).
 */
export function sentPricesOf(record: Pick<DraftRecord, 'request' | 'seesPrices'>): LinePrices | null {
  if (!record.seesPrices) return null
  const byLine: Record<string, { list: string | null; own: string | null }> = {}
  for (const line of record.request.lines) byLine[line.id] = { list: line.priceNow ?? null, own: null }
  for (const line of record.request.customLines ?? []) byLine[line.id] = { list: line.priceNow ?? null, own: null }
  return { currency: record.request.currency, edit: false, factory: true, ownPrice: false, agreedTag: false, byLine }
}

/** The Totals (prototype rec.js linesTab `totals`): the pieces, the lines' sum (null: no money, or no line with a price yet), the charges, the total. */
export interface SentTotals {
  readonly pieces: number
  readonly lines: number | null
  /** A request has no charges (they come with the order). */
  readonly charges: number
  readonly total: number | null
}

export function sentTotalsOf(rows: readonly LineRow[], prices: LinePrices | null): SentTotals {
  const pieces = rows.reduce((sum, row) => sum + (row.pieces.count ?? 0), 0)
  if (!prices) return { pieces, lines: null, charges: 0, total: null }
  let cents = 0
  let priced = 0
  for (const row of rows) {
    const each = Number(prices.byLine[row.id]?.list ?? Number.NaN)
    if (!Number.isFinite(each) || !row.pieces.count) continue
    cents += Math.round(each * 100) * row.pieces.count
    priced += 1
  }
  const lines = priced > 0 ? cents / 100 : null
  return { pieces, lines, charges: 0, total: lines }
}
