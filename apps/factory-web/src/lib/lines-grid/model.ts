import type { ComponentType, ReactNode } from 'react'

/**
 * Session 2 PR 2 (plan "The grid"; design 1, 2) — THE lines grid, the pure part. ONE generic grid on the design system (the orders
 * sheet's look: NexusGrid in GridSheet, its bands, SHEET_GRID_OPTIONS, readOnlyEdit + onCellEditRequest). It knows no order and no
 * route: the HOST gives the columns, the bands, the rows and the cell editors, and answers every write through ONE seam (`onWrite`,
 * the batch of rows a typed cell or a paste makes). Session 4 draws returns with other columns on the same part.
 *
 * Rules held here (and by lines-grid.vitest.test.ts):
 * - 6 empty rows at the start, a new empty row when the last one is used, "Add lines" = 6 more. An empty row is never saved or sent:
 *   it exists only in the page until its first write makes it a line (its client key stays the row's key, so the grid never redraws
 *   the row under the cursor).
 * - A cell's value travels as a `CellInput` (words, a pick from a list, a number, or cleared); a list's two last choices are
 *   New… (the host opens its small window) and Other (the person's own words).
 */

/** The bands of the strip above the column names (the orders sheet's tones; a host may use some of them). */
export const GRID_BANDS = ['state', 'what', 'howMany', 'filesDelivery', 'yours', 'price'] as const
export type GridBand = (typeof GRID_BANDS)[number]
/** The design system's band tones (packages/ui `nds-ag-head-tone--<tone>`). */
export type BandTone = 'slate' | 'blue' | 'emerald' | 'violet' | 'pink' | 'orange'
/** Each band's tone (design 1: WHAT blue · HOW MANY green · FILES & DELIVERY violet · YOURS rose · PRICE amber; Status slate). */
export const BAND_TONE: Readonly<Record<GridBand, BandTone>> = Object.freeze({ state: 'slate', what: 'blue', howMany: 'emerald', filesDelivery: 'violet', yours: 'pink', price: 'orange' })

/** How many empty rows a new grid starts with, and how many "Add lines" adds. */
export const START_ROWS = 6
export const ADD_ROWS = 6

/** A row of the grid: a line of the host, or an empty row (no line yet). `key` is the client row key (stable for the row's life). */
export interface GridRow<R> {
  readonly key: string
  readonly line: R | null
}

/** What a typed, picked or pasted cell writes. */
export type CellInput =
  | { readonly kind: 'words'; readonly text: string }
  | { readonly kind: 'pick'; readonly value: string; readonly label: string }
  | { readonly kind: 'number'; readonly value: number | null }
  | { readonly kind: 'clear' }

/** One row of a write: the row's client key, its line (null: an empty row that becomes a line) and its cells by column id. */
export interface RowWrite {
  readonly key: string
  readonly lineId: string | null
  readonly cells: Readonly<Record<string, CellInput>>
}

/** The host's answer per row: done (with the line it is now), or refused with the reason in words. One bad row never stops the others. */
export type RowResult = { readonly key: string; readonly ok: true; readonly lineId: string } | { readonly key: string; readonly ok: false; readonly words: string }

/** ONE seam for every write of the grid: a typed cell is a batch of one row, a paste a batch of many (one call per paste). */
export type WriteRows = (writes: readonly RowWrite[], onRow?: (result: RowResult) => void) => Promise<readonly RowResult[]>

/** A choice of a list cell. `group` heads it ("Your designs"); `sub` is its second word (the kind); `leading` its picture. */
export interface GridListOption {
  readonly value: string
  readonly label: string
  readonly group?: string
  readonly sub?: string
  readonly leading?: ReactNode
  /** More words a search finds it by (a code, the kind). */
  readonly searchText?: string
}

/** A list cell: its choices for this row, and whether the person's own words are taken (Other) and New… is offered. */
export interface GridListEdit<R> {
  readonly kind: 'list'
  readonly options: (line: R | null) => readonly GridListOption[]
  /** "Other": the person's own words become the cell's value. */
  readonly words?: boolean
  /** "New…": a small window of the host (a new product, a new address); what it made comes back as the cell's input (null: none). */
  readonly onNew?: (row: GridRow<R>, typed: string) => Promise<CellInput | null>
  /** The words under New… and Other in the list (the host's: "a name and a kind"). */
  readonly newHint?: string
  readonly note?: string
}
export type GridEdit<R> = { readonly kind: 'text' } | { readonly kind: 'number' } | GridListEdit<R>

/** What a host cell renderer gets: the row, the column and the grid's words. */
export interface GridCellProps<R> {
  readonly row: GridRow<R>
  readonly column: LinesGridColumn<R>
}

/**
 * A column the host gives. The grid draws it in its band, edits it as `edit` says (only where `editable`), copies and pastes it as
 * its `text`, and reads a pasted word with `fromText` (a list column matches a word to a choice; no match → Other words).
 */
export interface LinesGridColumn<R> {
  /** The column's id (AG's colId; layout, paste and writes key on it). */
  readonly colId: string
  readonly band: GridBand
  /** The built-in name in the reader's words (an own column: its own name). The label map may rename it. */
  readonly label: string
  /** An own column (the customer's): Yours band, its own name unless renamed. */
  readonly own?: boolean
  readonly width?: number
  /**
   * Pinned at an edge: Status and Product left; the price band right, beside the ⋯ (the approved design). A right pin is written as
   * plain `pinned: 'right'` on the column object: scripts/factory/check-row-actions.mjs rule 2 allows it only for the lines grid's 4
   * price columns (its ALLOW list).
   */
  readonly pinned?: 'left' | 'right'
  /** MONEY WALL: drawn only when the host passes price data (a person with the price right). */
  readonly money?: boolean
  /** A number: right-aligned. */
  readonly number?: boolean
  /** Never hidden (Product). */
  readonly alwaysShown?: boolean
  /** Hidden until the person shows it (Person). */
  readonly hiddenAtFirst?: boolean
  /** The cell's words: what it shows, what ⌘C copies and what a phone card says. */
  readonly text: (line: R | null) => string
  /** What the editor opens with (a price: the plain amount, "545.00", never "€ 545.00", which no number field reads); default: `text`. */
  readonly editText?: (line: R | null) => string
  /** How a number typed in an empty row reads until its line comes back (a price: through the money writer); default: the number. */
  readonly typedNumber?: (value: number) => string
  /** A second line under the words (a product's kind). */
  readonly sub?: (line: R | null) => string | null
  /** The cell holds words of the person's own (drawn in italics: "Other", own size words). */
  readonly ownWords?: (line: R | null) => boolean
  readonly editable?: (line: R | null) => boolean
  /** Why the cell is held (a tooltip), when it is not editable. */
  readonly heldWhy?: (line: R | null) => string | null
  readonly edit?: GridEdit<R>
  /** A pasted or typed word as the cell's write (null: the word is left out). Absent: a text column takes the words. */
  readonly fromText?: (text: string, line: R | null) => CellInput | null
  /** Other names a pasted first row may give this column ("Qty" for Pieces). */
  readonly aliases?: readonly string[]
  /** The host's own cell (the product cell, the files cell). */
  readonly renderer?: ComponentType<GridCellProps<R>>
  /** Enter / F2 opens the host's window for this cell (Files). */
  readonly onOpen?: (row: GridRow<R>) => void
}

/** The ⋯ of a row: Copy row · Take out · History · Ask for a price (the host gives those it offers). */
export interface GridRowActions<R> {
  readonly onCopy?: (row: GridRow<R>) => void
  readonly onTakeOut?: (row: GridRow<R>) => void
  readonly onHistory?: (row: GridRow<R>) => void
  readonly onAskPrice?: (row: GridRow<R>) => void
}

// ---- the cell's value through AG: one string (AG's editors report strings) ----------------------------------------------------------
/** A list pick as the editor reports it. */
export const pickValue = (value: string): string => `pick:${value}`
/** The person's own words as the editor reports them. */
export const wordsValue = (text: string): string => `words:${text}`
/** New… as the editor reports it (the typed search goes with it: it starts the new product's name). */
export const newValue = (typed: string): string => `new:${typed}`

/** What an editor reported, as the write's input (a plain string is typed words). */
export function inputOfEdit<R>(raw: unknown, edit: GridEdit<R> | undefined, options: readonly GridListOption[]): CellInput | { readonly kind: 'new'; readonly typed: string } {
  const text = raw === null || raw === undefined ? '' : String(raw)
  if (text.startsWith('new:')) return { kind: 'new', typed: text.slice(4) }
  if (text.startsWith('pick:')) {
    const value = text.slice(5)
    const option = options.find((entry) => entry.value === value)
    return { kind: 'pick', value, label: option?.label ?? value }
  }
  const words = text.startsWith('words:') ? text.slice(6) : text
  if (edit?.kind === 'number') return { kind: 'number', value: numberOf(words) }
  if (words.trim() === '') return { kind: 'clear' }
  return { kind: 'words', text: words.trim() }
}

/** A typed number: digits (a comma or a point for decimals); '' = cleared (null); anything else NaN (refused by the host). */
export function numberOf(text: string): number | null {
  const plain = text.trim().replace(/\s/g, '')
  if (plain === '') return null
  if (!/^-?\d+([.,]\d+)?$/.test(plain)) return Number.NaN
  return Number(plain.replace(',', '.'))
}

// ---- the empty rows (N3) ---------------------------------------------------------------------------------------------------------
/** The keys of the empty rows a grid starts with: 6 when it has no line, else as many as fill it to 6 — at least one. */
export function startEmpties(lineCount: number, mint: () => string): string[] {
  return Array.from({ length: Math.max(1, START_ROWS - lineCount) }, mint)
}

/** "Add lines": 6 more empty rows at the end. */
export const addEmpties = (empties: readonly string[], mint: () => string, count: number = ADD_ROWS): string[] => [...empties, ...Array.from({ length: count }, mint)]

/** An empty row was used (its first write made it a line): it leaves the empties; when no empty row is left, a new one comes. */
export function emptiesAfterUse(empties: readonly string[], used: readonly string[], mint: () => string): string[] {
  const left = empties.filter((key) => !used.includes(key))
  return left.length > 0 ? left : [mint()]
}

/** The grid's rows: the lines (each under its client key when it was an empty row) and then the empty rows. */
export function gridRowsOf<R>(lines: readonly R[], idOf: (line: R) => string, keyOfLine: ReadonlyMap<string, string>, empties: readonly string[]): GridRow<R>[] {
  const rows: GridRow<R>[] = lines.map((line) => ({ key: keyOfLine.get(idOf(line)) ?? idOf(line), line }))
  // An empty row whose line has come back is that line now (never two rows with one key).
  const taken = new Set(rows.map((row) => row.key))
  return [...rows, ...empties.filter((key) => !taken.has(key)).map((key) => ({ key, line: null }))]
}

/** A write has a value: a write of an empty row with nothing in it is never sent (N3: an empty row is never saved). */
export const writesSomething = (write: RowWrite): boolean => Object.values(write.cells).some((cell) => cell.kind !== 'clear' && !(cell.kind === 'number' && cell.value === null))

// ---- the keys (ONE ⓘ in the foot) -------------------------------------------------------------------------------------------------
export const GRID_KEYS: readonly { readonly id: string; readonly keys: readonly string[] }[] = Object.freeze([
  { id: 'move', keys: ['↑', '↓', '←', '→'] },
  { id: 'edit', keys: ['Enter'] },
  { id: 'next', keys: ['Tab'] },
  { id: 'cancel', keys: ['Esc'] },
  { id: 'copy', keys: ['⌘', 'C'] },
  { id: 'paste', keys: ['⌘', 'V'] },
  { id: 'copyRow', keys: ['⌘', 'D'] },
  { id: 'clear', keys: ['Delete'] },
  { id: 'tick', keys: ['Space'] },
  { id: 'files', keys: ['F2'] },
])

/** Below this width a grid is one card per row (the orders sheet's phone rule). */
export const PHONE_BELOW = 640
export const isPhoneWidth = (width: number): boolean => width > 0 && width < PHONE_BELOW

/** The catalogue of the grid's own words. */
export const LINES_GRID_NS = 'lines-grid'
