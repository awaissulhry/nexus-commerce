import { choiceInput, choicesOf, plainWords } from './choices'
import type { CellInput, GridRow, LinesGridColumn, RowCells, RowWrite } from './model'
import { numberInput } from './numbers'

/**
 * Session 2 PR 2 (N4) — Excel paste, pure. A block copied from Excel (rows × columns, tab-separated) lands on the grid from the cell
 * the cursor is on, into the rows there AND the empty rows below (more empty rows when the block runs past the last one). A first
 * row of column names places each column by its name ("Product", "Pieces", "Qty"…) — then the block starts in the first column of
 * the focused row. Words that match a product, a colour or a size pick it (the column's `fromText`); other words become "Other".
 * A column the reader may not see (a price column for a person without the price right) is never written; a blank cell writes
 * nothing; a blank row is no line. The grid sends the whole block as ONE write (one call per paste), a result per row.
 */

/** Excel's clipboard text as rows of cells: tabs between cells, a line break between rows, "quoted" cells may hold both. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!
    if (quoted) {
      if (char === '"' && text[at + 1] === '"') {
        cell += '"'
        at++
      } else if (char === '"') quoted = false
      else cell += char
      continue
    }
    if (char === '"' && cell === '') quoted = true
    else if (char === '\t') {
      row.push(cell)
      cell = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += char
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/** A column as the paste sees it: its name (and other names), whether a paste may write it, and whether it is money. */
export interface PasteColumn {
  readonly id: string
  readonly label: string
  readonly aliases?: readonly string[]
  readonly pasteable: boolean
  readonly money?: boolean
}

/** Where each pasted row goes (`at` = the grid row's place, from 0) and its words by column id. */
export interface PastePlan {
  readonly header: boolean
  readonly rows: readonly { readonly at: number; readonly cells: Readonly<Record<string, string>> }[]
  /** Pasted columns nothing took: a name no column has, a column that takes no paste, money without the price right. */
  readonly leftOut: readonly string[]
}

/** The column a pasted name names (its label or an other name), else null. */
export function columnOfName(name: string, columns: readonly PasteColumn[]): PasteColumn | null {
  const plain = plainWords(name)
  if (plain === '') return null
  return columns.find((column) => plainWords(column.label) === plain || (column.aliases ?? []).some((alias) => plainWords(alias) === plain)) ?? null
}

/**
 * The plan of a paste. `shown` = the columns on screen, in screen order; `all` = every column the reader may see (a hidden one
 * may be named by a first row); `prices` = the reader holds the price right (else money columns are never written).
 */
export function pastePlan(block: readonly (readonly string[])[], options: { readonly shown: readonly PasteColumn[]; readonly all?: readonly PasteColumn[]; readonly startColumn: string; readonly startRow: number; readonly prices: boolean }): PastePlan {
  const { shown, startColumn, startRow, prices } = options
  const all = options.all ?? shown
  const writable = (column: PasteColumn | null): boolean => !!column && column.pasteable && (prices || !column.money)
  const leftOut = new Set<string>()
  const first = block[0] ?? []
  const named = first.map((name) => columnOfName(name, all))
  const header = block.length > 0 && named.filter((column) => column !== null).length >= 2
  let targets: (PasteColumn | null)[]
  if (header) {
    targets = named.map((column, index) => {
      const name = column?.label ?? first[index]?.trim() ?? ''
      if (!writable(column) && name !== '') leftOut.add(name)
      return writable(column) ? column : null
    })
  } else {
    const from = Math.max(0, shown.findIndex((column) => column.id === startColumn))
    const width = Math.max(0, ...block.map((row) => row.length))
    targets = Array.from({ length: width }, (_, index) => {
      const column = shown[from + index] ?? null
      if (column && !writable(column)) leftOut.add(column.label)
      return writable(column) ? column : null
    })
  }
  const body = header ? block.slice(1) : block
  const rows: { at: number; cells: Record<string, string> }[] = []
  let at = startRow
  for (const line of body) {
    const cells: Record<string, string> = {}
    line.forEach((word, index) => {
      const column = targets[index]
      if (column && word.trim() !== '') cells[column.id] = word.trim()
    })
    if (line.some((word) => word.trim() !== '')) {
      rows.push({ at, cells })
      at++
    }
  }
  return { header, rows, leftOut: [...leftOut].filter((word) => word !== '') }
}

/** A column's write of a pasted word, beside the row's other cells: its own `fromText`, else a number, a choice, or the words. */
export function inputOfText<R>(column: LinesGridColumn<R>, text: string, line: R | null, cells: RowCells = {}): CellInput | null {
  if (column.fromText) return column.fromText(text, line)
  if (column.edit?.kind === 'number') return numberInput(text, column.edit.whole)
  if (column.edit?.kind === 'list') return choiceInput(text, choicesOf(column.edit, line, cells)) ?? (column.edit.words ? { kind: 'words', text: text.trim() } : null)
  return { kind: 'words', text: text.trim() }
}

/**
 * The plan as ONE write: a row per pasted row — the grid's row at its place (a line or an empty row), or a new empty row when the
 * block runs past the end (`mint` gives its client key). Rows with nothing written are left out. `leftOut`: the words a cell could not
 * take (a list without Other that has no such choice; a cell held in that row), each with its column's name — said, never dropped quietly.
 *
 * A row's cells are read in the columns' own order (the product first), each beside the ones before it and what is typed in the row
 * already (`typed`): a pasted colour meets the colours of the product pasted with it. `waits`: those colours are still to be read — the
 * grid waits for them and makes the write again.
 */
export function writesOfPaste<R>(plan: PastePlan, rows: readonly GridRow<R>[], columns: readonly LinesGridColumn<R>[], mint: () => string, typed: (key: string) => RowCells | undefined = () => undefined): { readonly writes: RowWrite[]; readonly added: string[]; readonly leftOut: { readonly column: string; readonly word: string }[]; readonly waits: Promise<unknown>[] } {
  const waits: Promise<unknown>[] = []
  const writes: RowWrite[] = []
  const added: string[] = []
  const leftOut: { column: string; word: string }[] = []
  for (const pasted of plan.rows) {
    const row = rows[pasted.at]
    const key = row?.key ?? mint()
    if (!row) added.push(key)
    const line = row?.line ?? null
    const cells: Record<string, CellInput> = {}
    for (const column of columns) {
      const id = column.colId
      const word = pasted.cells[id]
      if (word === undefined) continue
      const beside = { ...typed(key), ...cells }
      const wait = column.edit?.kind === 'list' ? column.edit.ready?.(line, beside) : null
      if (wait) waits.push(wait)
      const input = line !== null && column.editable && !column.editable(line) ? null : inputOfText(column, word, line, beside)
      if (input) cells[id] = input
      else leftOut.push({ column: id, word })
    }
    if (Object.keys(cells).length > 0) writes.push({ key, cells })
  }
  return { writes, added, leftOut, waits }
}
