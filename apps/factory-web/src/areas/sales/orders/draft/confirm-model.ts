import { isApiError, issuePath } from '../../../../lib/api/errors'
import { productRowsOf, stillOpenEntries, type ProductRow, type StillOpenEntry } from '../../../../lib/order-draft/model'
import { textCardOf, type WrittenRequest } from '../../../../lib/order-draft/written'
import type { StillOpen } from '../../../../lib/order-draft/schema'
import type { Translate } from '../../../../lib/i18n/messages'
import type { ConfirmBody } from './api'

/**
 * The Confirm window (THE SIMPLE ORDER START, od-w2.2; R1; 10-design-r1 § 4), pure: the order needs a style, a colourway and pieces by
 * size per row (and a price where the reader holds the price grain); the window asks for whatever the draft left open — it may be
 * everything. A row with its style, its colour and its own size run is a line as it is (no map); any other row is mapped into ONE
 * style line typed here. A custom-size row makes the draft a QUOTE (today's GATE-MTM rule). "Missing" lives only here.
 */

export interface ConfirmEntry {
  readonly rowId: string
  /** The row is mapped here (it lacks its style, its colour or its own size run). */
  readonly needs: boolean
  readonly styleId: string | null
  readonly colourwayId: string | null
  /** Pieces by size as typed: "48:2 50:3" (or "48 × 2 · 50 × 3"). */
  readonly sizesText: string
  /** The unit price as typed (the price grain only; blank: the list price). */
  readonly unitPrice: string
}

/** What a row is: one that is a line as it is, or one the window maps. */
const readyRow = (row: ProductRow): boolean => row.style !== null && row.colourwayId !== null && row.pieces.mode === 'SIZES' && row.pieces.sizes.length > 0

export function confirmRowsOf(rows: readonly ProductRow[]): ConfirmEntry[] {
  return rows.map((row) => ({
    rowId: row.id,
    needs: !readyRow(row),
    styleId: row.style?.id ?? null,
    colourwayId: row.colourwayId,
    sizesText: row.pieces.mode === 'SIZES' ? row.pieces.sizes.map((entry) => `${entry.size}:${entry.quantity}`).join(' ') : '',
    unitPrice: '',
  }))
}

/** Pieces by size as typed → the body's sizes (a size once, whole pieces above 0); a part that does not read is left out. */
export function sizesOf(text: string): { size: string; quantity: number }[] {
  const out = new Map<string, number>()
  for (const part of text.split(/[\s·,;]+/)) {
    const found = /^([^:×x]+)[:×x](\d+)$/i.exec(part.trim())
    if (!found) continue
    const quantity = Number(found[2])
    if (quantity > 0) out.set(found[1]!.trim(), quantity)
  }
  return [...out].map(([size, quantity]) => ({ size, quantity }))
}

/** od-w2.5: the size grid's cells from the typed run, and back ("48:2 50:3"; empty cells left out). */
export const cellsOf = (text: string): Record<string, number> => Object.fromEntries(sizesOf(text).map((entry) => [entry.size, entry.quantity]))
export const sizesTextOf = (cells: Readonly<Record<string, number>>): string =>
  Object.entries(cells)
    .filter(([, quantity]) => quantity > 0)
    .map(([size, quantity]) => `${size}:${Math.trunc(quantity)}`)
    .join(' ')

/**
 * owr-s2-ov2b (BLOCKS A11, A13 "Sizes to follow"): a row's count — its people, or its total — with which the order takes it before
 * every size is known (the server asks "Line N: sizes come later" in the ONE "Do it anyway…" window); 0: none.
 */
const countOfRow = (row: ProductRow): number => (row.pieces.mode === 'PEOPLE' ? row.pieces.people : row.pieces.mode === 'TOTAL' ? row.pieces.total : 0)

/** What a row still needs before the order takes it (the part's `need.*` keys): style, colour, pieces by size. */
export function missingOf(row: ProductRow, entry: ConfirmEntry | undefined): string[] {
  if (!entry) return []
  const out: string[] = []
  if (!entry.styleId) out.push('need.style')
  if (!entry.colourwayId) out.push('need.colour')
  // A row's own size run or its people (every person sized) carry the pieces of ONE line; else they are typed here. owr-s2-ov2b: a row
  // with its count (its total) is never held for them — its sizes may follow (the server's warning).
  if (sizesOf(entry.sizesText).length === 0 && row.pieces.mode !== 'PEOPLE' && countOfRow(row) === 0) out.push('need.pieces')
  return out
}

/** The window's final button waits while a row still needs something (its words name the first such row). */
export function confirmHeldOf(rows: readonly ProductRow[], entries: Readonly<Record<string, ConfirmEntry>>): { seq: number; needs: string[] } | null {
  if (rows.length === 0) return { seq: 0, needs: [] }
  for (const row of rows) {
    const needs = missingOf(row, entries[row.id])
    if (needs.length > 0) return { seq: row.seq, needs }
  }
  return null
}

/**
 * ORDER, or QUOTE while a row is a custom size (made to measure starts as a quote: GATE-MTM). owr-s2-ov2a (BLOCKS A12): the window's
 * "Confirm as order" beside it sends ORDER (the server asks why: MTM_AS_ORDER).
 */
export const confirmAsOf = (rows: readonly ProductRow[]): 'ORDER' | 'QUOTE' => (rows.some((row) => row.sizing === 'MADE_TO_MEASURE') ? 'QUOTE' : 'ORDER')

const priceOf = (typed: string): string | null => {
  const text = typed.replace(/[\s€]/g, '').replace(',', '.')
  return /^\d{1,12}(\.\d{1,6})?$/.test(text) ? text : null
}

/** today's accept body: the rows mapped (their style line), the prices typed (the price grain only), as ORDER or QUOTE. */
export function confirmBodyOf(rows: readonly ProductRow[], entries: Readonly<Record<string, ConfirmEntry>>, seesPrices: boolean): Omit<ConfirmBody, 'version'> {
  const map: NonNullable<ConfirmBody['map']> = []
  const lines: NonNullable<ConfirmBody['lines']> = []
  for (const row of rows) {
    const entry = entries[row.id]
    if (!entry) continue
    const price = seesPrices ? priceOf(entry.unitPrice) : null
    if (!entry.needs) {
      if (price) lines.push({ lineId: row.id, unitPrice: price })
      continue
    }
    if (!entry.styleId || !entry.colourwayId) continue
    const sizes = sizesOf(entry.sizesText)
    map.push({ lineId: row.id, into: [{ styleId: entry.styleId, colourwayId: entry.colourwayId, ...(sizes.length > 0 ? { sizes } : {}), ...(price ? { unitPrice: price } : {}) }] })
  }
  return { as: confirmAsOf(rows), ...(map.length > 0 ? { map } : {}), ...(lines.length > 0 ? { lines } : {}) }
}

// ---- owb-of5 step 4 (design plan § 5g, § 5zl A "Confirm the order"; L1 pick A: the stops of today stay) --------------------------------

/** The Promised field as the window opens: the day the customer wants, when it is not past; else empty (the person types it). */
export const promiseStartOf = (requested: string | null | undefined, today: string): string => (requested && requested.slice(0, 10) >= today ? requested.slice(0, 10) : '')

/**
 * Why the promised day cannot be sent (a key of the flow's words): empty, or a day in the past; null: it can. owr-s2-ov2a (BLOCKS
 * A14): "No date yet" (`noDate`) sends none — the server takes an order without one; the day is promised later on the order.
 */
export function promiseProblemOf(value: string, today: string, noDate = false): 'cf.promiseEmpty' | 'cf.promisePast' | null {
  if (noDate) return null
  const day = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'cf.promiseEmpty'
  return day < today ? 'cf.promisePast' : null
}

/**
 * A line without a product (A-5, the one stop that stays): the first such row by its number — "Pick the product first" and the main
 * button held until a product is picked (here in the window, or in the sheet). Null: every row names its product.
 */
export function productHeldOf(rows: readonly ProductRow[], entries: Readonly<Record<string, ConfirmEntry>>): { seq: number } | null {
  for (const row of [...rows].sort((a, b) => a.seq - b.seq)) {
    const entry = entries[row.id]
    if (entry && !entry.styleId) return { seq: row.seq }
  }
  return null
}

/**
 * The open details the window shows as yellow lines: what the draft left open that is NOT a stop today (the still-open items the
 * order does not need to confirm — sizing, an option, the delivery date …). The stops (a product, a colour, pieces, an address) are
 * the window's own fields and its held button, never a yellow line.
 */
export function openDetailsOf(stillOpen: StillOpen | undefined, rows: readonly ProductRow[], t: Translate): StillOpenEntry[] {
  if (!stillOpen) return []
  return stillOpenEntries({ ...stillOpen, items: stillOpen.items.filter((item) => !item.confirmNeeds) }, rows, t)
}

/**
 * owr-s1-f4c (F4 row 37; prototype office.js:142 `confirm` on an order with a text item, rec.js:92 the text-order notice): an order that
 * came as TEXT (the customer's words: textCardOf) with a line still without a product. The ONE rule of the Draft / Sent page's notice
 * and of the Confirm window: such an order opens P's "Pick the product first" window instead of the Confirm (the product is picked in
 * the sheet). `firstLineId`: the first row without a product (the sheet's cursor); `text`: the customer's text (null: none written).
 * Null: not a text order, or every line names its product.
 */
export function textOrderOf(request: Parameters<typeof productRowsOf>[0] & WrittenRequest): { readonly firstLineId: string; readonly text: string | null } | null {
  const card = textCardOf(request)
  if (!card) return null
  const first = productRowsOf(request).find((row) => row.style === null)
  return first ? { firstLineId: first.id, text: card.text } : null
}

// ---- Session 2 PR 4 (list point 11): why a Confirm was refused, line by line -------------------------------------------------------------
/** One reason: our own words (a key of the flow's `cf.why.*`), or the server's where we do not know its code. */
export type ConfirmWhy = { readonly key: string; readonly params?: Readonly<Record<string, string | number>> } | { readonly words: string }

/** What the order still lacks, by the still-open kind its path ends with. */
const WHY_OF_KIND: Readonly<Record<string, string>> = Object.freeze({ PRODUCT: 'product', COLOUR: 'colour', SIZING: 'pieces', PIECES: 'pieces' })
/** The stops nobody passes here, and the part of the server's sentence that names the product (no match: its own words stay). */
const WHY_OF_CHECK: Readonly<Record<string, { readonly key: string; readonly names: RegExp }>> = Object.freeze({
  STYLE_ARCHIVED: { key: 'archived', names: /^(?<style>.+?) is archived:/ },
  COLOURWAY_NOT_ACTIVE: { key: 'colourOff', names: /^Colourway (?<colour>.+?) of (?<style>.+?) is not active:/ },
  SIZE_NOT_OFFERED: { key: 'noSizes', names: /^(?<style>.+?) has no size yet in colourway (?<colour>.+?):/ },
})
const SIZE_NOT_MADE = /^Size (?<size>.+?) is not offered for (?<style>.+?) in this colourway/

/**
 * The reasons of a refused Confirm, each once: our own words for what we know (the office reads Italian too), the server's for the rest.
 * None for a right, a lost connection or a draft that only changed meanwhile: the window's own sentence says those. `sent`: the body as it
 * went (its rows are named by their place).
 */
export function confirmWhyOf(error: unknown, sent: Pick<ConfirmBody, 'map'>, rows: readonly Pick<ProductRow, 'id' | 'seq'>[]): ConfirmWhy[] {
  if (!isApiError(error) || (error.kind !== 'invalid' && error.kind !== 'conflict')) return []
  const issues = error.issues.map((issue) => ({ path: issuePath(issue), message: issue.message?.trim() ?? '' })).filter((issue) => !['version', 'lastEditedBy'].includes(issue.path))
  const named = issues.some((issue) => issue.path.startsWith('stillOpen/'))
  const out = issues.flatMap(({ path, message }): ConfirmWhy[] => {
    if (named && path === 'refusal/CONFIRM_HELD') return [] // the same in one sentence: its lines say it
    const known = whyOf(path, message, sent, rows)
    return known ? [known] : message ? [{ words: message }] : []
  })
  return out.filter((why, index) => out.findIndex((other) => JSON.stringify(other) === JSON.stringify(why)) === index)
}

function whyOf(path: string, message: string, sent: Pick<ConfirmBody, 'map'>, rows: readonly Pick<ProductRow, 'id' | 'seq'>[]): ConfirmWhy | null {
  const parts = path.split('/')
  const said = (key: string, params: Readonly<Record<string, string | number>> = {}): ConfirmWhy => ({ key: `cf.why.${key}`, params })
  if (parts[0] === 'stillOpen') {
    if (parts[1] === 'SHIP_TO') return said('address')
    const key = WHY_OF_KIND[parts[3] ?? '']
    return parts[1] === 'lines' && key ? said(key, { seq: Number(parts[2]) }) : null
  }
  if (parts[0] === 'check') {
    const check = WHY_OF_CHECK[parts[1] ?? '']
    const names = check?.names.exec(message)?.groups
    return check && names ? said(check.key, { ...names }) : null
  }
  if (path === 'body/promiseDate') return said('promise')
  if (parts[0] !== 'body' || parts[1] !== 'map') return null
  const seq = rows.find((row) => row.id === sent.map?.[Number(parts[2])]?.lineId)?.seq
  if (seq === undefined) return null
  if (parts[5] === 'colourwayId') return said('colour', { seq })
  const size = parts[5] === 'sizes' ? SIZE_NOT_MADE.exec(message)?.groups : undefined
  return size ? said('size', { seq, ...size }) : null
}
