import type { LineRow, LinesMode, LinePrices } from '../../../lib/order-lines'
import type { ChangeRules, OrderRecord } from './api'
import { shownLinesOf } from './model'

/**
 * owb-po6.1 (plan § 5j, design `linesTab`, `lineMay`) — the portal order's lines on the ONE lines table (lib/order-lines, web A's): the
 * order host's own adapter to `LineRow` (the table never holds a price: money is only the host's `prices`, for a price holder), the
 * table's mode by the order's state, and the customer's ASKS after Confirm. Pure.
 *
 *   mode      confirmed (REQUESTED … PARTLY_SHIPPED: typing a line makes an ask, nothing changes before the factory answers) ·
 *             shipped (SHIPPED, DELIVERED, CANCELLED: it reads "It left the factory. A change now is a return.")
 *   asks      the lines' new pieces, kept by the page until "Review and ask…": the ask goes through today's change-request path
 *             (`fa/modules/sales/change-requests`): the Ask window at its change step, the asks written in its note (a material is a note
 *             ask too) — the factory answers yes or no
 *   own       the customer's own columns' values apply at once, also after Confirm (no price, no promise moves): `PUT /portal/own-values`
 *
 * owr-s2-31 (look M-109; prototype rec.js linesTab `cell()` + leReviewModal "Pieces, sizes and material change when the factory says yes.
 * Your own price … saved now"): on a confirmed order the table draws Sizes, Material and Your price as the design's fields
 * (lib/order-lines `confirmedFields`) — a size run typed and another material picked are asks too (the same change request: its cells
 * and its colourways, F-PR-23b), the customer's own price is saved at once (her price check's ONE command, D6).
 */

/** The table's mode for an order's state. */
export function linesModeOf(status: OrderRecord['order']['status']): Extract<LinesMode, 'confirmed' | 'shipped'> {
  return status === 'SHIPPED' || status === 'DELIVERED' || status === 'CANCELLED' ? 'shipped' : 'confirmed'
}

/** A line's size run in words ("50 × 2 · 52 × 3"); one size without a name: none (a total). */
function runOf(sizes: OrderRecord['lines'][number]['sizes']): string | null {
  const named = sizes.filter((size) => size.size !== null && size.ordered > 0)
  return named.length > 0 ? named.map((size) => `${size.size} × ${size.ordered}`).join(' · ') : null
}

/** owr-s2-31: the Colour select's value for the line's colour now (the order read names a colourway, not its id). */
export const MATERIAL_NOW = 'now'

/**
 * owr-s2-31 (look M-109): a line's Material as the table's select on a confirmed order — the material now and the other colourways of its
 * style a change may ask it in (the change rules' read, F-PR-23b); none to ask (no rules read, no other colourway): it reads as before.
 */
function materialOf(line: OrderRecord['lines'][number], rules: Pick<ChangeRules, 'lines'> | null | undefined): LineRow['material'] {
  const others = rules?.lines.find((entry) => entry.lineId === line.id)?.colourways ?? []
  const words = line.colourway?.name ?? null
  // owr-b-83 (F16, W4; prototype rec.js:372): Material is the line's LEATHER, read only ("Not decided yet" while none); the select of other
  // colourways is a COLOUR ask (the change request has no leather: WHAT-DIFFERS § B) — the table labels it "Colour".
  const leather = line.material === undefined ? {} : { leather: line.material?.name ?? null }
  if (others.length === 0) return { how: 'NONE', words, value: '', options: [], topic: null, ...leather }
  return { how: 'COLOURWAY', words, value: words !== null ? MATERIAL_NOW : '', options: [...(words !== null ? [{ value: MATERIAL_NOW, words }] : []), ...others.map((other) => ({ value: other.id, words: other.name }))], topic: null, ...leather }
}

/** The order's lines as the table's rows (a charge line is not a row). owr-s2-31: `rules` — the change rules' read (Material's choices). */
export function orderLineRowsOf(record: Pick<OrderRecord, 'lines'> & { readonly ownColumns?: OrderRecord['ownColumns'] }, rules?: Pick<ChangeRules, 'lines'> | null): LineRow[] {
  const values = record.ownColumns?.values ?? {}
  return shownLinesOf(record.lines).map((line) => {
    const own = values[line.id] ?? {}
    const run = runOf(line.sizes)
    return {
      id: line.id,
      seq: line.seq,
      // A confirmed line keeps its model: a change of model is an ask in words (the Ask window's note).
      model: { kind: line.style ? null : 'TEXT', value: '', words: line.style ? line.style.name.trim() || line.style.code : line.description, styleId: null, garmentType: null, fixed: true },
      material: materialOf(line, rules),
      sizes: { mode: line.measurement ? 'MTM' : run ? 'SIZES' : 'TOTAL', run, people: 0 },
      pieces: { count: line.quantity, typed: true },
      own: Object.fromEntries(Object.entries(own).map(([columnId, value]) => [columnId, value.value])),
      ownVersions: Object.fromEntries(Object.entries(own).map(([columnId, value]) => [columnId, value.version])),
      // owb-po-lm2b: the line's small picture (the record's walled read, #2142); none: the table's kind mark.
      picture: line.picture?.small ? { url: line.picture.small.url } : null,
      // owr-s2-19 step 2 ("Open big", owr-s2-9c): the line's design file the customer may open — its picture opens it big.
      opensBig: Boolean(line.mockup?.fileId),
      // owr-s2-19 step 3 (look M-49, P/rec.js:375-376 `it.note` "On the order — the factory sees it"): the customer's own line text on
      // the order — the line's `description` (the office writes it as "On the order — the customer sees it"); a line with no product
      // carries its words there (its name), so it has no note of its own. THE WALL: never `note` — on an order line that is the floor's
      // ("For the floor — no prices"), which the portal's schema drops (record-read PW-O02). Every line carries the notes icon.
      note: line.style ? line.description?.trim() || null : null,
    }
  })
}

/**
 * The money columns for a price holder (owb-po-lm2b, `rec.js linesTab`): Factory price ("€ 560 agreed" — our unit price), Line total and
 * Your price; null for anyone without the price grain (the customer's Designer: no money column, no price key).
 */
export function orderLinePricesOf(record: Pick<OrderRecord, 'lines' | 'seesPrices' | 'order'>, own?: { readonly edit: boolean; readonly byLine: Readonly<Record<string, string | null>> } | null): LinePrices | null {
  if (!record.seesPrices) return null
  // owr-s2-31 (look M-109; P/rec.js linesTab `may.yprice`): Your price — the customer's own unit price from her price check (`own`), typed
  // over at once by who may give it (`edit`); without the check: "—", read only.
  return { currency: record.order.currency, edit: own?.edit ?? false, factory: true, byLine: Object.fromEntries(shownLinesOf(record.lines).map((line) => [line.id, { list: line.unitPrice ?? null, own: own?.byLine[line.id] ?? null }])) }
}

/**
 * The asks typed and not sent yet: line id → the pieces asked; `order` keeps the typing order (Undo takes the last one back): a line id
 * (its pieces), `sizes:<line id>` or `material:<line id>` (owr-s2-31).
 */
export interface LineAsks {
  readonly pieces: Readonly<Record<string, number>>
  /** owr-s2-31: line id → the size run typed ("50 × 3 · 52 × 2"). */
  readonly sizes?: Readonly<Record<string, string>>
  /** owr-s2-31: line id → the other colourway picked (its id and its name). */
  readonly materials?: Readonly<Record<string, { readonly id: string; readonly words: string }>>
  readonly order: readonly string[]
}
export const NO_ASKS: LineAsks = { pieces: {}, order: [] }
const SIZES_KEY = 'sizes:'
const MATERIAL_KEY = 'material:'

/** A typed value on a confirmed line: a number of pieces (a whole number ≥ 0) becomes an ask; the line's own number takes it away. */
export function askTyped(asks: LineAsks, rows: readonly Pick<LineRow, 'id' | 'pieces'>[], rowId: string, text: string): LineAsks {
  const value = Number(text)
  if (!Number.isInteger(value) || value < 0) return asks
  const row = rows.find((entry) => entry.id === rowId)
  const { [rowId]: _was, ...rest } = asks.pieces
  const order = asks.order.filter((id) => id !== rowId)
  if (!row || row.pieces.count === value) return { ...asks, pieces: rest, order }
  return { ...asks, pieces: { ...rest, [rowId]: value }, order: [...order, rowId] }
}

/**
 * owr-s2-31: a size run typed on a confirmed line becomes an ask (the words as typed; the host has checked they read as sizes); the
 * line's own run (or nothing) takes it away.
 */
export function askSizesTyped(asks: LineAsks, rows: readonly Pick<LineRow, 'id' | 'sizes'>[], rowId: string, text: string): LineAsks {
  const typed = text.trim()
  const row = rows.find((entry) => entry.id === rowId)
  const { [rowId]: _was, ...rest } = asks.sizes ?? {}
  const order = asks.order.filter((key) => key !== `${SIZES_KEY}${rowId}`)
  if (!row || typed === '' || typed === (row.sizes.run ?? '')) return { ...asks, sizes: rest, order }
  return { ...asks, sizes: { ...rest, [rowId]: typed }, order: [...order, `${SIZES_KEY}${rowId}`] }
}

/** owr-s2-31: another material picked on a confirmed line becomes an ask (one of its choices); the material now takes it away. */
export function askMaterialPicked(asks: LineAsks, rows: readonly Pick<LineRow, 'id' | 'material'>[], rowId: string, value: string): LineAsks {
  const row = rows.find((entry) => entry.id === rowId)
  const option = row?.material.options.find((entry) => entry.value === value) ?? null
  const { [rowId]: _was, ...rest } = asks.materials ?? {}
  const order = asks.order.filter((key) => key !== `${MATERIAL_KEY}${rowId}`)
  if (!row || !option || value === MATERIAL_NOW || value === row.material.value) return { ...asks, materials: rest, order }
  return { ...asks, materials: { ...rest, [rowId]: { id: option.value, words: option.words } }, order: [...order, `${MATERIAL_KEY}${rowId}`] }
}

/** Undo the last typed ask. */
export function undoAsk(asks: LineAsks): LineAsks {
  const last = asks.order[asks.order.length - 1]
  if (!last) return asks
  const order = asks.order.slice(0, -1)
  if (last.startsWith(SIZES_KEY)) {
    const { [last.slice(SIZES_KEY.length)]: _gone, ...sizes } = asks.sizes ?? {}
    return { ...asks, sizes, order }
  }
  if (last.startsWith(MATERIAL_KEY)) {
    const { [last.slice(MATERIAL_KEY.length)]: _gone, ...materials } = asks.materials ?? {}
    return { ...asks, materials, order }
  }
  const { [last]: _gone, ...pieces } = asks.pieces
  return { ...asks, pieces, order }
}

/** owr-s2-31: one ask of the typing order — the line it is on and what it asks. */
export type LineAsk = { readonly lineId: string; readonly field: 'pieces'; readonly pieces: number } | { readonly lineId: string; readonly field: 'sizes'; readonly sizes: string } | { readonly lineId: string; readonly field: 'material'; readonly material: { readonly id: string; readonly words: string } }
export function asksInOrder(asks: LineAsks): LineAsk[] {
  return asks.order.flatMap((key): LineAsk[] => {
    if (key.startsWith(SIZES_KEY)) {
      const lineId = key.slice(SIZES_KEY.length)
      const sizes = asks.sizes?.[lineId]
      return sizes !== undefined ? [{ lineId, field: 'sizes', sizes }] : []
    }
    if (key.startsWith(MATERIAL_KEY)) {
      const lineId = key.slice(MATERIAL_KEY.length)
      const material = asks.materials?.[lineId]
      return material !== undefined ? [{ lineId, field: 'material', material }] : []
    }
    const pieces = asks.pieces[key]
    return pieces !== undefined ? [{ lineId: key, field: 'pieces', pieces }] : []
  })
}

/**
 * The asks in the note of the Ask window, one line each ("Line 2: 12 pieces (now 10)"), in the reader's words. owr-s2-31: + a size run
 * ("Line 2: sizes 50 × 3 (now 50 × 2)") and another colour ("Line 2: colour Red (now Black)"; owr-b-83 F16: it changes the colour, never the
 * leather) when the host words them (`more`).
 */
export function askNoteOf(
  asks: LineAsks,
  rows: readonly (Pick<LineRow, 'id' | 'seq' | 'pieces'> & Partial<Pick<LineRow, 'sizes' | 'material'>>)[],
  line: (input: { seq: number; pieces: number; now: number }) => string,
  more?: { readonly sizes: (input: { seq: number; sizes: string; now: string }) => string; readonly material: (input: { seq: number; material: string; now: string }) => string },
): string {
  return asksInOrder(asks)
    .flatMap((ask) => {
      const row = rows.find((entry) => entry.id === ask.lineId)
      if (!row) return []
      if (ask.field === 'pieces') return [line({ seq: row.seq, pieces: ask.pieces, now: row.pieces.count ?? 0 })]
      if (!more) return []
      if (ask.field === 'sizes') return [more.sizes({ seq: row.seq, sizes: ask.sizes, now: row.sizes?.run ?? '—' })]
      return [more.material({ seq: row.seq, material: ask.material.words, now: row.material?.words ?? '—' })]
    })
    .join('\n')
}
