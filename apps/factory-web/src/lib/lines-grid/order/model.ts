import type { DraftChoice, LineShipTo, LineShipToRead } from '../../order-draft/schema'
import type { ProductType } from '../../product-cell/model'
import type { LineState } from '../prices'

/**
 * Session 2 PR 4 (O1, N10, design 3 and 4) — the rows of a CONFIRMED order's Lines tab, both doors, pure: the order's lines and the new
 * lines the customer asks for (`line-asks`) as ONE list of grid rows. One row is one product in one size (O3): an older line with several
 * sizes shows a row per size. Each door maps its own read to `OrderLineIn` / `OrderAskIn`; nothing here holds or names a price (the money
 * wall: the prices come only from the host's own price data).
 *
 *   lines         each with its state; what a waiting change asks stands beside what the line says now (`asked`, per cell)
 *   asks          ASKED and REFUSED are rows of their own after the lines (a refused one stays, struck, until it is asked again); a
 *                 CONFIRMED one is its order line, never both
 *   out           nothing is deleted: the lines taken out, the asks taken back, the refused ones asked again — the fold under the grid
 */

export interface Words {
  readonly it: string
  readonly en: string
}

/** The codes of the server's `lines[].status` (factory-domain sales/change-requests/line-state). */
export type OrderLineCode = 'CONFIRMED' | 'CHANGE_ASKED' | 'COUNTER_OFFER' | 'REFUSED' | 'TAKEN_OUT'
export type LineAskCode = 'ASKED' | 'CONFIRMED' | 'REFUSED' | 'WITHDRAWN'

/** The change or cancel that gives a line its state (Answer… opens it). */
export interface LineRequest {
  readonly id: string
  readonly kind: string
  readonly status: string
  readonly version: number
}

export interface LineStatus {
  readonly code: OrderLineCode
  readonly words: Words
  readonly request: LineRequest | null
  readonly reason: string | null
  /** While it waits: what it asks, beside the line's own. */
  readonly asked: {
    readonly cancel: boolean
    readonly sizes: readonly { readonly size: string; readonly now: number; readonly asked: number }[]
    readonly colourway: { readonly id: string; readonly code: string; readonly name: string } | null
    readonly note: { readonly asked: string } | null
    readonly materialText: string | null
    readonly shipTo: { readonly asked: LineShipTo | null; readonly addressId: string | null } | null
  } | null
}

/** What a row says of its product, its colour, its material and where it goes: the same of a line and of an ask. */
interface RowFacts {
  readonly product: { readonly id: string | null; readonly name: string; readonly code: string; readonly own: boolean | null } | null
  /** The customer's own words for the product, where there is none. */
  readonly words: string | null
  readonly kind: ProductType | null
  readonly kindName: string | null
  readonly picture: string | null
  readonly colour: { readonly id: string | null; readonly name: string } | null
  readonly colourText: string | null
  readonly material: string | null
  readonly madeToMeasure: boolean
  /** Whose piece a made-to-measure row is, where the reader may know it. */
  readonly person: string | null
  /** The customer's own note on the line (never the floor's). */
  readonly note: string | null
  /** Its own delivery address, or the marker that it is hidden from this reader (N22); null: as the order; undefined: this reader is
   *  not told (never "as the order"). */
  readonly shipTo: LineShipToRead | null | undefined
  readonly shipToAddressId: string | null
  readonly filesCount: number
}

export interface OrderLineIn extends RowFacts {
  readonly id: string
  readonly seq: number
  readonly sizes: readonly { readonly size: string | null; readonly pieces: number }[]
  readonly pieces: number
  /** The size in the customer's words, where the line is made in the nearest one. */
  readonly sizeText: string | null
  /** Absent: an older answer (the line is confirmed). */
  readonly status: LineStatus | null | undefined
  /** A change of the order took it out: its money is 0. */
  readonly takenOut: boolean
}

export interface OrderAskIn extends RowFacts {
  readonly id: string
  readonly version: number
  readonly status: LineAskCode
  /** The server's words of its state. */
  readonly said: Words
  readonly size: string | null
  readonly pieces: number | null
  readonly lineId: string | null
  readonly againOfId: string | null
  readonly canAskAgain: boolean
  readonly refuseReason: string | null
  readonly createdAt: string
  /** What its order line still needs before the factory can confirm it, in words. */
  readonly missing: readonly Words[]
  /** Its choices (Material, and any other): another material leaves the others as they are. */
  readonly choices: readonly DraftChoice[]
}

/** What is asked of one cell and waits: the cell draws it after the line's own value, struck ("3 ⧗ 5"). */
export interface AskedCells {
  readonly size?: string
  /** 0: these pieces are asked away. */
  readonly pieces?: number
  readonly colour?: string
  /** '': no note any more. */
  readonly note?: string
  readonly material?: string
  /** null: as the order again. */
  readonly deliver?: LineShipTo | null
}

/** One row of the grid. */
export interface OrderGridLine extends RowFacts {
  readonly id: string
  readonly state: LineState
  /** The state in the server's whole words (the chip says it short), and why it was refused: the factory's words. */
  readonly said: Words | null
  readonly reason: string | null
  /** A line of the order: its id and its number; null: a new line asked. */
  readonly lineId: string | null
  readonly seq: number | null
  /** The line has several sizes and this row stands for this one; `rowsOfLine`: how many rows it has (its price is one for all). */
  readonly lineSize: string | null
  readonly rowsOfLine: number
  readonly ask: { readonly id: string; readonly version: number; readonly canAskAgain: boolean; readonly missing: readonly Words[]; readonly choices: readonly DraftChoice[] } | null
  readonly request: LineRequest | null
  readonly size: string | null
  readonly sizeText: string | null
  /** null: a size only asked for (nothing of it is on the order); an ask: not said. */
  readonly pieces: number | null
  readonly asked: AskedCells
}

/** A row of the fold "Taken out (n)". */
export interface OutLine {
  readonly row: OrderGridLine
  /** The way back: the office opens the line again, the customer asks for an ask again; null: none from here. */
  readonly back: 'REOPEN' | 'ASK_AGAIN' | null
}

/** A size's row keeps its key when the line's other sizes come and go, so a cell typed in it stays (the key is the size, never its place). */
export const sizeKey = (lineId: string, size: string): string => `${lineId}~${size}`

const STATE_OF: Readonly<Record<OrderLineCode, LineState>> = Object.freeze({ CONFIRMED: 'CONFIRMED', CHANGE_ASKED: 'CHANGE', COUNTER_OFFER: 'COUNTER', REFUSED: 'CHANGE_REFUSED', TAKEN_OUT: 'TAKEN_OUT' })

function factsOf(from: RowFacts): RowFacts {
  const { product, words, kind, kindName, picture, colour, colourText, material, madeToMeasure, person, note, shipTo, shipToAddressId, filesCount } = from
  return { product, words, kind, kindName, picture, colour, colourText, material, madeToMeasure, person, note, shipTo, shipToAddressId, filesCount }
}

/** The rows of one order line: one, or one per size, with what its waiting change asks. */
function rowsOfLine(line: OrderLineIn): OrderGridLine[] {
  const status = line.status ?? null
  const asked = status?.asked ?? null
  const state = status ? STATE_OF[status.code] : 'CONFIRMED'
  const sized = line.sizes.flatMap((entry) => (entry.size !== null && entry.pieces > 0 ? [{ size: entry.size, pieces: entry.pieces }] : []))
  const known = sized.reduce((sum, entry) => sum + entry.pieces, 0)
  // What is asked of the line as a whole: on every row of it.
  const whole: AskedCells = {
    ...(asked?.colourway ? { colour: asked.colourway.name || asked.colourway.code } : {}),
    ...(asked?.note ? { note: asked.note.asked } : {}),
    ...(asked?.materialText ? { material: asked.materialText } : {}),
    ...(asked?.shipTo ? { deliver: asked.shipTo.asked } : {}),
  }
  const everyRow = asked !== null && (Object.keys(whole).length > 0 || (asked.cancel && asked.sizes.length === 0))
  const changes = new Map((asked?.sizes ?? []).filter((entry) => entry.asked !== entry.now).map((entry) => [entry.size, entry.asked]))
  // One size away and one new: it is the row's size that is asked to change (48 → 50), not two rows.
  const away = sized.filter((entry) => changes.get(entry.size) === 0)
  const added = [...changes].filter(([size, pieces]) => pieces > 0 && !sized.some((entry) => entry.size === size))
  const moved = away.length === 1 && added.length === 1 ? { from: away[0]!.size, to: added[0]![0], pieces: added[0]![1] } : null

  const rows: { size: string | null; pieces: number | null; asked: AskedCells; here: boolean }[] = sized.map((entry) => {
    const to = changes.get(entry.size)
    const own: AskedCells = moved?.from === entry.size ? { size: moved.to, ...(moved.pieces !== entry.pieces ? { pieces: moved.pieces } : {}) } : to !== undefined ? { pieces: to } : asked?.cancel && asked.sizes.length === 0 ? { pieces: 0 } : {}
    return { size: entry.size, pieces: entry.pieces, asked: { ...whole, ...own }, here: Object.keys(own).length > 0 }
  })
  // Pieces whose sizes come later, a made-to-measure unit, a line counted as a whole: one row without a size.
  if (rows.length === 0 || line.pieces > known) rows.push({ size: null, pieces: line.pieces - known, asked: { ...whole, ...(asked?.cancel && asked.sizes.length === 0 ? { pieces: 0 } : {}) }, here: false })
  if (!moved) for (const [size, pieces] of added) rows.push({ size, pieces: null, asked: { pieces }, here: true })

  const several = rows.length > 1
  return rows.map((row) => {
    // A waiting change of other sizes says nothing of this one: it stays as confirmed.
    const named = asked === null || everyRow || row.here
    return {
      ...factsOf(line),
      id: row.size !== null ? sizeKey(line.id, row.size) : line.id,
      state: named ? state : 'CONFIRMED',
      said: named ? (status?.words ?? null) : null,
      reason: status?.reason ?? null,
      lineId: line.id,
      seq: line.seq,
      lineSize: several ? row.size : null,
      rowsOfLine: rows.length,
      ask: null,
      request: named ? (status?.request ?? null) : null,
      size: row.size,
      sizeText: line.sizeText,
      pieces: row.pieces,
      asked: row.asked,
    }
  })
}

const ASK_STATE: Readonly<Record<LineAskCode, LineState>> = Object.freeze({ ASKED: 'NEW', CONFIRMED: 'CONFIRMED', REFUSED: 'REFUSED', WITHDRAWN: 'TAKEN_BACK' })

function rowOfAsk(ask: OrderAskIn): OrderGridLine {
  return {
    ...factsOf(ask),
    id: ask.id,
    state: ASK_STATE[ask.status],
    said: ask.said,
    reason: ask.refuseReason,
    lineId: null,
    seq: null,
    lineSize: null,
    rowsOfLine: 1,
    ask: { id: ask.id, version: ask.version, canAskAgain: ask.canAskAgain, missing: ask.status === 'ASKED' ? ask.missing : [], choices: ask.choices },
    request: null,
    size: ask.size,
    sizeText: null,
    pieces: ask.pieces,
    asked: {},
  }
}

/** The order's rows and its fold: the lines in their order, then the new lines asked, the first asked first. */
export function orderGridLinesOf(read: { readonly lines: readonly OrderLineIn[]; readonly asks: readonly OrderAskIn[] }): { readonly rows: OrderGridLine[]; readonly out: OutLine[] } {
  const rows: OrderGridLine[] = []
  const out: OutLine[] = []
  for (const line of [...read.lines].sort((a, b) => a.seq - b.seq)) {
    if (line.takenOut || line.status?.code === 'TAKEN_OUT') out.push(...rowsOfLine(line).map((row): OutLine => ({ row: { ...row, state: 'TAKEN_OUT' }, back: 'REOPEN' })))
    else rows.push(...rowsOfLine(line))
  }
  const onOrder = new Set(read.lines.map((line) => line.id))
  const askedAgain = new Set(read.asks.flatMap((ask) => (ask.againOfId ? [ask.againOfId] : [])))
  for (const ask of [...read.asks].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    // Confirmed: the order line is the row (the two reads may come a moment apart: until the line is there, the ask is).
    if (ask.status === 'CONFIRMED' && ask.lineId !== null && onOrder.has(ask.lineId)) continue
    const row = rowOfAsk(ask)
    if (ask.status === 'WITHDRAWN' || (ask.status === 'REFUSED' && askedAgain.has(ask.id))) out.push({ row, back: ask.canAskAgain ? 'ASK_AGAIN' : null })
    else rows.push(row)
  }
  return { rows, out }
}

/** A row of the order itself (confirmed, whatever is asked of it), not a new line asked. */
export const isOrderLine = (row: Pick<OrderGridLine, 'lineId'>): boolean => row.lineId !== null

/**
 * The bar's counts: the rows and pieces that are on the order, and the new lines that wait. A line taken out counts nowhere. An order line's
 * pieces are what the factory confirmed, never what is asked.
 */
export function orderCountsOf(rows: readonly OrderGridLine[]): { readonly confirmed: number; readonly pieces: number; readonly waiting: number } {
  const own = rows.filter(isOrderLine).filter((row) => row.pieces !== null)
  return { confirmed: own.length, pieces: own.reduce((sum, row) => sum + (row.pieces ?? 0), 0), waiting: rows.filter((row) => row.state === 'NEW').length }
}
