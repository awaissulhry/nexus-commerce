import { askRowWords } from '@nexus/factory-domain/sales/line-asks/rules'
import { gridRowWords } from '@nexus/factory-domain/sales/portal-ordering/grid'
import type { GridRowInput, LineShipTo } from '../../order-draft/schema'
import { AS_ORDER, MTM_VALUE, TYPED_ADDRESS, inputOfWrite, type LocalRefusal, type RowInputContext } from '../draft/model'
import type { CellInput, RowCells, RowWrite } from '../model'
import { isOrderLine, type OrderGridLine, type Words } from './model'
import { isNewKey, type TypedCells, type TypedLine } from './typed'
import { sized } from '../../size'

/**
 * Session 2 PR 4 (N10, O1; design 3) — the customer's "Review and ask…", pure. What is typed on a line of the order is a CHANGE ASK (one
 * request for all of them: the server adds it to the one that waits); a new row, and a change of one still waiting, go through the new
 * lines' own batch. No price is ever in either: a price of the customer's own saves at once, by its own door.
 */

export interface AskCell {
  readonly lineId: string
  readonly size: string
  readonly quantity: number
}
export interface AskLineFields {
  readonly lineId: string
  /** null: no note any more. */
  readonly note?: string | null
  readonly materialText?: string
  /** null: as the order again. */
  readonly shipToAddressId?: string | null
  readonly shipTo?: LineShipTo
}
/** The change ask's own parts (`POST …/change-requests`, kind CHANGE). */
export interface ChangeAskParts {
  readonly cells: readonly AskCell[]
  readonly colourways: readonly { readonly lineId: string; readonly colourwayId: string | null }[]
  readonly lineFields: readonly AskLineFields[]
}
/** A row of the new lines' batch (`PUT …/line-asks/rows`): the draft grid's row without a price, and the ask it changes. */
export type AskRowInput = Omit<GridRowInput, 'lineId' | 'lineSize' | 'brandUnitPrice'> & { readonly askId?: string; readonly version?: number }

// ---- may it be asked: said in the cell at once ------------------------------------------------------------------------------------------
/** What the change rules say of one line: its product's sizes, the colours it may be asked in. */
export interface LineAskRules {
  readonly sizes: readonly string[]
  readonly colours: readonly { readonly id: string; readonly name: string }[]
  /** The sizes that are fixed, each with which part and why. */
  readonly fixed?: Readonly<Record<string, Words>>
}
export type AskRefusal = LocalRefusal | { readonly cell: string; readonly words: Words; /** It only waits for the row's next cell. */ readonly waits?: boolean }

const wordsIn = (input: CellInput | undefined): string | null => (input?.kind === 'pick' ? input.label : input?.kind === 'words' ? input.text.trim() || null : null)
/** An ask's row as the draft grid's write reads a line: its choices. */
const askAsLine = (row: OrderGridLine | null) => (row?.ask ? { lineId: row.ask.id, lineSize: null, choices: row.ask.choices } : null)
const isMtm = (input: CellInput | undefined): boolean => input?.kind === 'pick' && input.value === MTM_VALUE

/**
 * Why a row's typed cells cannot be asked, in its cell and with the way on; null: they can. Of a line of the order: what the server would
 * refuse for the WHOLE request (it takes all of it or nothing). `cells`: everything typed in the row, this write too.
 */
export function askRefusalOf(cells: RowCells, row: OrderGridLine | null, rows: readonly OrderGridLine[], rules: LineAskRules | null, context: RowInputContext): AskRefusal | null {
  // Pieces that are no number, words too long: the draft grid's own words.
  const made = inputOfWrite({ key: row?.id ?? 'r-new', cells }, askAsLine(row), context)
  if ('refusal' in made) return made.refusal
  const size = wordsIn(cells.size)
  const pieces = cells.pieces?.kind === 'number' ? cells.pieces.value : cells.pieces ? null : undefined
  if (!row || !isOrderLine(row)) {
    // A new line: a size goes with its pieces; everything else may wait for the factory.
    const [sizeNow, piecesNow] = [cells.size ? size : (row?.size ?? null), pieces === undefined ? (row?.pieces ?? null) : pieces]
    if (isMtm(cells.size) || (row?.madeToMeasure && !cells.size)) return pieces != null && pieces > 1 ? { cell: 'pieces', words: askRowWords('MTM_ONE_PERSON') } : null
    return sizeNow !== null && piecesNow === null ? { cell: 'pieces', words: gridRowWords('SIZE_NEEDS_PIECES'), waits: true } : null
  }
  if (cells.product) return { cell: 'product', words: gridRowWords('KIND_CHANGE') }
  if (isMtm(cells.size)) return { cell: 'size', words: gridRowWords('KIND_CHANGE') }
  if (cells.size) {
    if (size === null) return { cell: 'size', key: 'order.sizeStays' }
    if (rows.some((other) => other.id !== row.id && other.lineId === row.lineId && (other.asked.size ?? other.size) === size)) return { cell: 'size', words: gridRowWords('SIZE_TWICE', size) }
    if (size !== row.size && rules?.fixed?.[size]) return { cell: 'size', words: rules.fixed[size] }
    if (rules && size !== row.size && !rules.sizes.includes(size)) return { cell: 'size', key: 'order.sizeNotMade', params: { size } }
  }
  if (cells.pieces) {
    if (pieces === null) return { cell: 'pieces', key: 'order.piecesStay' }
    if (row.size === null && !cells.size) return { cell: 'size', words: gridRowWords('PIECES_NEED_SIZE'), waits: true }
    if (row.size === MTM_VALUE && !cells.size && (pieces ?? 0) > Math.max(1, row.pieces ?? 0)) return { cell: 'pieces', words: askRowWords('MTM_ONE_PERSON') }
  }
  if (cells.colour && (cells.colour.kind !== 'pick' || (rules && cells.colour.value !== row.colour?.id && !rules.colours.some((colour) => cells.colour!.kind === 'pick' && colour.id === cells.colour!.value)))) return { cell: 'colour', key: 'order.colourFromList' }
  if (cells.material && wordsIn(cells.material) === null) return { cell: 'material', key: 'order.materialStays' }
  return null
}

// ---- what goes ---------------------------------------------------------------------------------------------------------------------------
/** The pieces of one row as the ask's cells: what it goes from at 0, what it goes to; only what is new against the order or what waits. */
function cellsOfRow(row: OrderGridLine, cells: RowCells): AskCell[] {
  if (!cells.size && !cells.pieces) return []
  const lineId = row.lineId!
  const goal = wordsIn(cells.size) ?? row.asked.size ?? row.size
  const typed = cells.pieces?.kind === 'number' ? cells.pieces.value : null
  const pieces = typed ?? row.asked.pieces ?? row.pieces
  if (goal === null || pieces === null) return []
  const out: AskCell[] = [{ lineId, size: goal, quantity: pieces }]
  if (row.size !== null && row.size !== goal) out.push({ lineId, size: row.size, quantity: 0 })
  // The size the waiting change asks for, asked no more.
  if (row.asked.size !== undefined && row.asked.size !== goal) out.push({ lineId, size: row.asked.size, quantity: 0 })
  return out.filter((cell) => {
    const now = cell.size === row.size ? (row.pieces ?? 0) : 0
    const waits = cell.size === row.size ? (row.asked.size !== undefined ? 0 : row.asked.pieces) : cell.size === row.asked.size ? (row.asked.pieces ?? row.pieces ?? 0) : undefined
    return cell.quantity !== (waits ?? now)
  })
}

const deliverOf = (input: CellInput): Pick<AskLineFields, 'shipTo' | 'shipToAddressId'> =>
  input.kind === 'pick' && input.value === TYPED_ADDRESS ? { shipTo: input.data as LineShipTo } : { shipToAddressId: input.kind === 'pick' && input.value !== AS_ORDER ? input.value : null }

/** Everything typed, as the two requests of "Ask the factory": the change of the order's lines (null: none) and the new lines' rows. */
export function asksOf(rows: readonly OrderGridLine[], typed: TypedCells, context: RowInputContext): { readonly change: ChangeAskParts | null; readonly rows: AskRowInput[] } {
  const cells: AskCell[] = []
  const colourways = new Map<string, string | null>()
  const fields = new Map<string, AskLineFields>()
  const asked: AskRowInput[] = []
  for (const [key, typedRow] of typed) {
    const row = rows.find((entry) => entry.id === key) ?? null
    if (row && isOrderLine(row)) {
      const lineId = row.lineId!
      cells.push(...cellsOfRow(row, typedRow))
      // Its own colour again, where the waiting change asks another: null.
      if (typedRow.colour?.kind === 'pick') colourways.set(lineId, typedRow.colour.value === row.colour?.id ? null : typedRow.colour.value)
      const line: AskLineFields = {
        ...(fields.get(lineId) ?? { lineId }),
        ...(typedRow.note ? { note: wordsIn(typedRow.note) } : {}),
        ...(typedRow.material ? { materialText: wordsIn(typedRow.material)! } : {}),
        ...(typedRow.deliver ? deliverOf(typedRow.deliver) : {}),
      }
      if (Object.keys(line).length > 1) fields.set(lineId, line)
      continue
    }
    if (!row && !isNewKey(key)) continue
    const made = inputOfWrite({ key, cells: typedRow } satisfies RowWrite, askAsLine(row), context)
    if ('refusal' in made) continue // said in its cell when it was typed
    const { brandUnitPrice: _price, lineId: _line, lineSize: _size, ...input } = made.row
    asked.push({ ...input, ...(row?.ask ? { askId: row.ask.id, version: row.ask.version } : {}) })
  }
  const change = { cells, colourways: [...colourways].map(([lineId, colourwayId]) => ({ lineId, colourwayId })), lineFields: [...fields.values()] }
  return { change: cells.length + change.colourways.length + change.lineFields.length > 0 ? change : null, rows: asked }
}

// ---- "Review and ask…": before and after ----------------------------------------------------------------------------------------------------
export interface ReviewRow {
  readonly id: string
  /** The line's number; null: a new line. */
  readonly seq: number | null
  readonly name: string
  /** The column the change is of; null: the whole new line. */
  readonly cell: string | null
  /** What the line says now, and what is asked (a new line: everything it says); '' : nothing. */
  readonly before: string
  readonly after: string
}

/** What is typed, a row per change, the lines' own first; `say`: a row's cell in words (the grid's own: what it shows now). */
/** A typed cell in words; a size as the shop writes it. */
const saidOf = (cell: string, words: string): string => (cell === 'size' ? sized(words) : words)

export function reviewRowsOf(rows: readonly TypedLine[], say: (row: TypedLine, cell: string) => string, typedWords: (input: CellInput) => string): ReviewRow[] {
  const seen = new Set<string>()
  return rows.flatMap((row): ReviewRow[] => {
    const name = row.product?.name ?? row.words ?? ''
    if (isNewKey(row.id)) return [{ id: row.id, seq: null, name, cell: null, before: '', after: ['size', 'pieces', 'colour', 'material', 'note', 'deliver'].map((cell) => (row.typed[cell] ? saidOf(cell, typedWords(row.typed[cell]!)) : '')).filter(Boolean).join(' · ') }]
    return Object.entries(row.typed).flatMap(([cell, input]) => {
      // A line's note, colour, material or address is typed once, whatever sizes the line has.
      const id = row.lineId && row.rowsOfLine > 1 && cell !== 'size' && cell !== 'pieces' ? `${row.lineId}:${cell}` : `${row.id}:${cell}`
      if (seen.has(id)) return []
      seen.add(id)
      return [{ id, seq: row.seq, name: row.lineSize && (cell === 'size' || cell === 'pieces') ? `${name} · ${sized(row.lineSize)}` : name, cell, before: saidOf(cell, say(row, cell)), after: saidOf(cell, typedWords(input)) }]
    })
  })
}
