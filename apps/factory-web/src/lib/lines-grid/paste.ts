import type { CellInput, GridListOption, GridRow, LinesGridColumn, RowWrite } from './model'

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

/** Lower case, no accents, single spaces: how a pasted name meets a column name or a choice. */
export const plainWords = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()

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

/** A pasted word against a list: the choice of the same name (or code) is picked; else null (the column says Other). */
export function matchChoice(word: string, options: readonly GridListOption[]): GridListOption | null {
  const plain = plainWords(word)
  if (plain === '') return null
  return options.find((option) => plainWords(option.label) === plain || (option.searchText ?? '').split('·').some((part) => plainWords(part) === plain)) ?? null
}

/** A column's write of a pasted word: its own `fromText`, else a number for a number column, else the words. */
export function inputOfText<R>(column: LinesGridColumn<R>, text: string, line: R | null): CellInput | null {
  if (column.fromText) return column.fromText(text, line)
  if (column.edit?.kind === 'number') {
    const plain = text.trim().replace(/\s/g, '').replace(',', '.')
    const value = /^-?\d+(\.\d+)?$/.test(plain) ? Number(plain) : Number.NaN
    return { kind: 'number', value }
  }
  if (column.edit?.kind === 'list') {
    const options = column.edit.options(line)
    const choice = matchChoice(text, options)
    if (choice) return { kind: 'pick', value: choice.value, label: choice.label }
    return column.edit.words ? { kind: 'words', text: text.trim() } : null
  }
  return { kind: 'words', text: text.trim() }
}

/**
 * The plan as ONE write: a row per pasted row — the grid's row at its place (a line or an empty row), or a new empty row when the
 * block runs past the end (`mint` gives its client key). Rows with nothing written are left out. `leftOut`: the words a cell could not
 * take (a list without Other that has no such choice; a cell held in that row), each with its column's name — said, never dropped quietly.
 */
export function writesOfPaste<R>(plan: PastePlan, rows: readonly GridRow<R>[], columns: readonly LinesGridColumn<R>[], mint: () => string): { readonly writes: RowWrite[]; readonly added: string[]; readonly leftOut: { readonly column: string; readonly word: string }[] } {
  const byId = new Map(columns.map((column) => [column.colId, column]))
  const writes: RowWrite[] = []
  const added: string[] = []
  const leftOut: { column: string; word: string }[] = []
  for (const pasted of plan.rows) {
    const row = rows[pasted.at]
    const key = row?.key ?? mint()
    if (!row) added.push(key)
    const line = row?.line ?? null
    const cells: Record<string, CellInput> = {}
    for (const [id, word] of Object.entries(pasted.cells)) {
      const column = byId.get(id)
      if (!column) continue
      const input = line !== null && column.editable && !column.editable(line) ? null : inputOfText(column, word, line)
      if (input) cells[id] = input
      else leftOut.push({ column: id, word })
    }
    if (Object.keys(cells).length > 0) writes.push({ key, cells })
  }
  return { writes, added, leftOut }
}

/** The choices a typed search finds (every word of it in the choice's name, kind or other words), in their own order and groups. */
export function filterChoices(query: string, options: readonly GridListOption[]): GridListOption[] {
  const words = plainWords(query).split(' ').filter((word) => word !== '')
  if (words.length === 0) return [...options]
  return options.filter((option) => {
    const hay = plainWords(`${option.label} ${option.sub ?? ''} ${option.searchText ?? ''}`)
    return words.every((word) => hay.includes(word))
  })
}
