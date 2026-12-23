import type { LineShipTo } from '../../order-draft/schema'
import type { CellInput, RowCells, RowWrite } from '../model'
import type { LineState } from '../prices'
import { AS_ORDER, MTM_VALUE, TYPED_ADDRESS } from '../draft/model'
import type { OrderGridLine } from './model'

/**
 * Session 2 PR 4 (N10, D5) — what is typed on a confirmed order's Lines tab and not sent yet, both doors, pure: the customer's asks wait for
 * "Review and ask…", the office's changes for "Review and save…". Nothing official changes meanwhile: an order line keeps its values and
 * shows the typed one beside them; a row typed under the lines is a line of the page only, until it goes.
 */

/** What a step does on a row: the cells typed in it, or — `out` — a row typed under the lines taken out again, with all that was typed in it. */
export interface TypedWrite extends RowWrite {
  readonly out?: true
}
/** The rows written together (one typed cell, one paste, the rows taken out): one press of Undo takes it back. */
export type TypedStep = readonly TypedWrite[]
export type Typed = readonly TypedStep[]
/** A row's typed cells that say something else than the row does, by row. */
export type TypedCells = ReadonlyMap<string, RowCells>

/** A line's colour, material, note, address, price and texts are the line's: typed on one of its sizes, they are typed on all its rows. */
const OF_THE_LINE: ReadonlySet<string> = new Set(['colour', 'material', 'note', 'deliver', 'price:factory', 'text:order', 'text:floor'])

/** A write as a step: what is of the line goes on every row of it. */
export function stepOf(writes: readonly RowWrite[], rows: readonly OrderGridLine[]): TypedStep {
  const out = new Map<string, Record<string, CellInput>>()
  const put = (key: string, cells: RowCells) => out.set(key, { ...(out.get(key) ?? {}), ...cells })
  for (const write of writes) {
    put(write.key, write.cells)
    const row = rows.find((entry) => entry.id === write.key)
    const whole = Object.fromEntries(Object.entries(write.cells).filter(([cell]) => OF_THE_LINE.has(cell)))
    if (row?.lineId && Object.keys(whole).length > 0) for (const other of rows) if (other.lineId === row.lineId && other.id !== row.id) put(other.id, whole)
  }
  return [...out].map(([key, cells]) => ({ key, cells }))
}

/** Take out, as ONE step: a row of the order is typed to 0 pieces; a row typed under the lines goes, and one Undo brings it back as it was. */
export const outStep = (keys: readonly string[]): TypedStep => keys.map((key): TypedWrite => (isNewKey(key) ? { key, cells: {}, out: true } : { key, cells: { pieces: { kind: 'number', value: 0 } } }))

/** "Put it back": the pieces as they were before they were typed to 0 — typed ones, else the row's own. */
export function backStep(typed: Typed, keys: readonly string[], rows: readonly OrderGridLine[], same?: SameOfHost): TypedStep {
  return rows
    .filter((row) => keys.includes(row.id))
    .map((row) => {
      const before = typed.flatMap((step) => step.flatMap((write) => (write.key === row.id && write.cells.pieces && !noPieces(write.cells.pieces) ? [write.cells.pieces] : [])))
      const own = [row.asked.pieces ?? null, row.pieces].map((value): CellInput => ({ kind: 'number', value })).find((input) => same?.(row, 'pieces', input) ?? saysTheSame(row, 'pieces', input))
      return { key: row.id, cells: { pieces: before.at(-1) ?? own ?? { kind: 'number', value: row.pieces } } }
    })
}
const noPieces = (input: CellInput | undefined): boolean => input?.kind === 'number' && input.value === 0

const text = (input: CellInput): string => (input.kind === 'pick' ? input.label : input.kind === 'words' ? input.text.trim() : input.kind === 'number' ? String(input.value ?? '') : '')

/** Whether a typed cell says what the row says already: the value asked and waiting, else the line's own. */
export function saysTheSame(row: OrderGridLine, cell: string, input: CellInput): boolean {
  const { asked } = row
  switch (cell) {
    case 'size':
      return row.madeToMeasure || row.size === MTM_VALUE ? input.kind === 'pick' && input.value === MTM_VALUE : text(input) === (asked.size ?? row.size ?? '')
    case 'pieces':
      return (input.kind === 'number' ? input.value : null) === (asked.pieces ?? row.pieces)
    case 'colour':
      return asked.colour === undefined && input.kind === 'pick' && row.colour?.id ? input.value === row.colour.id : text(input) === (asked.colour ?? row.colour?.name ?? row.colourText ?? '')
    case 'material':
      return text(input) === (asked.material ?? row.material ?? '')
    case 'note':
      return text(input) === (asked.note ?? row.note ?? '')
    case 'deliver': {
      const asOrder = input.kind === 'clear' || (input.kind === 'pick' && input.value === AS_ORDER)
      if (asked.deliver !== undefined) return asOrder && asked.deliver === null
      return asOrder ? row.shipTo === null : input.kind === 'pick' && input.value !== TYPED_ADDRESS && input.value === row.shipToAddressId
    }
    default:
      return false
  }
}

/** The host's own reading of "typed back to what it says" (the office: the line's own value and its price, not what is asked); undefined: the grid's. */
export type SameOfHost = (row: OrderGridLine, cell: string, input: CellInput) => boolean | undefined

/** Everything typed, the newest word per cell. A cell typed back to what the row says is no change any more; a row that is gone has none. */
export function typedCellsOf(typed: Typed, rows: readonly OrderGridLine[], same?: SameOfHost): TypedCells {
  const all = new Map<string, Record<string, CellInput>>()
  for (const step of typed)
    for (const write of step) {
      if (write.out) all.delete(write.key)
      else all.set(write.key, { ...(all.get(write.key) ?? {}), ...write.cells })
    }
  const out = new Map<string, RowCells>()
  for (const [key, cells] of all) {
    const row = rows.find((entry) => entry.id === key)
    if (!row && !isNewKey(key)) continue
    const left = Object.entries(cells).filter(([cell, input]) => (row ? !(same?.(row, cell, input) ?? saysTheSame(row, cell, input)) : input.kind !== 'clear'))
    if (left.length > 0) out.set(key, Object.fromEntries(left))
  }
  return out
}

/** The key of a row typed under the lines (the grid mints it: `newRowKey`). */
export const isNewKey = (key: string): boolean => key.startsWith('r-')

/** "2 changes not asked yet": a cell is one — a cell of the whole line (its colour, its price) once, on however many sizes it stands — and a new row is one. */
export function typedCount(cells: TypedCells, rows: readonly Pick<OrderGridLine, 'id' | 'lineId'>[]): number {
  const changes = new Set<string>()
  for (const [key, row] of cells) {
    if (isNewKey(key)) changes.add(key)
    else for (const cell of Object.keys(row)) changes.add(`${OF_THE_LINE.has(cell) ? (rows.find((entry) => entry.id === key)?.lineId ?? key) : key}|${cell}`)
  }
  return changes.size
}

/** Undo: the last step goes. */
export const undoTyped = (typed: Typed): Typed => typed.slice(0, -1)
/** The rows that went (asked, saved, or another person took them out): nothing of them is typed any more, and no Undo brings them back. */
export const withoutRows = (typed: Typed, keys: ReadonlySet<string>): Typed => typed.map((step) => step.filter((write) => !keys.has(write.key))).filter((step) => step.length > 0)

/** A row with what is typed on it. */
export interface TypedLine extends OrderGridLine {
  readonly typed: RowCells
}

/** A row of the order typed to 0 pieces: it goes out with what is sent next, and may be put back until then. */
export const isTypedOut = (row: Pick<OrderGridLine, 'id'> & { readonly typed?: RowCells }): boolean => !isNewKey(row.id) && noPieces(row.typed?.pieces)

/** What a product picked in a new row looks like (the host's list has it: its name, its kind, its picture). */
export type FaceOfProduct = (styleId: string) => Pick<OrderGridLine, 'product' | 'kind' | 'kindName' | 'picture'> | null

/** A row typed under the lines, as the grid draws one: its values are its own (nothing is struck). */
function newLineOf(key: string, cells: RowCells, state: LineState, faceOf: FaceOfProduct): TypedLine {
  const { product, colour, size, pieces, material, note, deliver } = cells
  const said = (input: CellInput | undefined): string | null => (input ? text(input) || null : null)
  const picked = product?.kind === 'pick' ? (faceOf(product.value) ?? { product: { id: product.value, name: product.label, code: '', own: null }, kind: null, kindName: null, picture: null }) : null
  const mtm = size?.kind === 'pick' && size.value === MTM_VALUE
  return {
    id: key,
    state,
    said: null,
    reason: null,
    lineId: null,
    seq: null,
    lineSize: null,
    rowsOfLine: 1,
    ask: null,
    request: null,
    product: picked?.product ?? null,
    kind: picked?.kind ?? null,
    kindName: picked?.kindName ?? null,
    picture: picked?.picture ?? null,
    words: picked ? null : said(product),
    colour: colour?.kind === 'pick' ? { id: colour.value, name: colour.label } : null,
    colourText: colour?.kind === 'pick' ? null : said(colour),
    material: said(material),
    madeToMeasure: mtm,
    person: null,
    note: said(note),
    shipTo: deliver?.kind === 'pick' && deliver.value === TYPED_ADDRESS ? (deliver.data as LineShipTo) : null,
    shipToAddressId: deliver?.kind === 'pick' && deliver.value !== TYPED_ADDRESS && deliver.value !== AS_ORDER ? deliver.value : null,
    filesCount: 0,
    size: mtm ? null : said(size),
    sizeText: null,
    pieces: pieces?.kind === 'number' ? pieces.value : null,
    asked: {},
    typed: cells,
  }
}

/** The grid's rows: the read ones with what is typed on them (`state`: not asked yet, or not saved yet), then the new ones in their order. */
export function rowsWithTyped(rows: readonly OrderGridLine[], cells: TypedCells, state: 'NOT_ASKED' | 'NOT_SAVED', faceOf: FaceOfProduct): TypedLine[] {
  const known = new Set(rows.map((row) => row.id))
  return [
    ...rows.map((row): TypedLine => {
      const typed = cells.get(row.id)
      // The office's typed cell says itself that it is not saved; the customer's row says that nothing of it is asked yet.
      return typed ? { ...row, typed, ...(state === 'NOT_ASKED' ? { state } : {}) } : { ...row, typed: {} }
    }),
    ...[...cells].flatMap(([key, typed]) => (known.has(key) ? [] : [newLineOf(key, typed, state, faceOf)])),
  ]
}
