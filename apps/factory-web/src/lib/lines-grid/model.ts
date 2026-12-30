import type { ReactNode } from 'react'
import { choiceInput } from './choices'
import { numberInput } from './numbers'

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

/**
 * A row of the grid: a line of the host, or an empty row (no line yet). `key` is the row's own key for its whole life: an empty row's is
 * minted here (`r-…`), it goes with the row's first write, and the host gives it back as the line's `idOf` (the server keeps it).
 */
export interface GridRow<R> {
  readonly key: string
  readonly line: R | null
}

/** What a typed, picked or pasted cell writes. */
export type CellInput =
  | { readonly kind: 'words'; readonly text: string }
  /** `data`: what a host's own window made for this pick (an address typed for one line). */
  | { readonly kind: 'pick'; readonly value: string; readonly label: string; readonly data?: unknown }
  /** `text`: what was typed where it is no number (its value NaN: the host says what it wants). `keep`: its cell's tick was on (`KeepPrice`). */
  | { readonly kind: 'number'; readonly value: number | null; readonly text?: string; readonly keep?: true }
  /**
   * What was typed can be read two ways ("1.200", a name two products have): the grid refuses it in its cell and says what to write or
   * do (`say`: a key of the grid's catalogue). The host never gets one.
   */
  | { readonly kind: 'unclear'; readonly text: string; readonly say: { readonly key: string; readonly params: Readonly<Record<string, string | number>> } }
  | { readonly kind: 'clear' }

/** A row's cells by column id, as they are typed or pasted now (over its line). */
export type RowCells = Readonly<Record<string, CellInput>>

/** One row of a write: the row's key (its line's id, or an empty row's own key) and its cells by column id. */
export interface RowWrite {
  readonly key: string
  readonly cells: Readonly<Record<string, CellInput>>
}

/**
 * The host's answer per row: saved, or refused — the reason in words and the cell it is about (null: the whole call failed, no cell is
 * wrong). One bad row never stops the others.
 */
export type RowResult = { readonly key: string; readonly ok: true } | { readonly key: string; readonly ok: false; readonly cell: string | null; readonly words: string; /** It only waits for another cell of the row (a size for its pieces): quiet until the row is left. */ readonly waits?: boolean }

/** ONE seam for every write of the grid: a typed cell is a batch of one row, a paste a batch of many (one call per paste). */
export type WriteRows = (writes: readonly RowWrite[]) => Promise<readonly RowResult[]>

/** What is typed in a row and not saved yet, and why its last write was refused (the grid keeps both until a good write of the row). */
export interface UnsavedRow {
  readonly cells: Readonly<Record<string, CellInput>>
  readonly refusal: { readonly cell: string | null; readonly words: string; readonly waits?: boolean } | null
}
export type Unsaved = ReadonlyMap<string, UnsavedRow>

/** A saved cell the host still has something to say about (a price that is no longer today's holds Send): red, its words on it, until the host's rows say otherwise. */
export interface CellMark {
  readonly key: string
  readonly cell: string
  readonly words: string
}

/** Typed cells stand in their rows at once (over the saved line), until their write is answered. */
export function typedInto(unsaved: Unsaved, writes: readonly RowWrite[]): Unsaved {
  const next = new Map(unsaved)
  for (const write of writes) next.set(write.key, { cells: { ...(next.get(write.key)?.cells ?? {}), ...write.cells }, refusal: next.get(write.key)?.refusal ?? null })
  return next
}

/** A refused row's typed cells go again with its next write (a size waits for its pieces: both are saved together). */
export const withRefused = (writes: readonly RowWrite[], unsaved: Unsaved): RowWrite[] => writes.map((write) => (unsaved.get(write.key)?.refusal ? { key: write.key, cells: { ...unsaved.get(write.key)!.cells, ...write.cells } } : write))

/** The answers: a saved row keeps only what was typed after that write; a refused one keeps its cells and says why. */
export function afterAnswers(unsaved: Unsaved, writes: readonly RowWrite[], results: readonly RowResult[]): Unsaved {
  const next = new Map(unsaved)
  for (const result of results) {
    const now = next.get(result.key)
    const sent = writes.find((write) => write.key === result.key)?.cells ?? {}
    if (!result.ok) {
      next.set(result.key, { cells: now?.cells ?? sent, refusal: { cell: result.cell, words: result.words, ...(result.waits ? { waits: true } : {}) } })
      continue
    }
    const left = Object.entries(now?.cells ?? {}).filter(([id, cell]) => sent[id] !== cell)
    if (left.length === 0) next.delete(result.key)
    else next.set(result.key, { cells: Object.fromEntries(left), refusal: null })
  }
  return next
}

/** A row that is not saved, as a person finds it: its number in the grid, and the cells typed in it. */
export interface NotSavedRow {
  readonly key: string
  readonly n: number
  readonly cells: readonly string[]
  /** The cell to go back to: the one its refusal is about, else the first one typed. */
  readonly at: string
}

/** The rows on screen with cells that are not saved, in the grid's order (after `settle`: every one of them was refused). */
export function notSavedRowsOf<R>(unsaved: Unsaved, rows: readonly GridRow<R>[]): NotSavedRow[] {
  return rows.flatMap((row, index) => {
    const left = unsaved.get(row.key)
    const cells = Object.keys(left?.cells ?? {})
    return left && cells.length > 0 ? [{ key: row.key, n: index + 1, cells, at: left.refusal?.cell ?? cells[0]! }] : []
  })
}

/** How many of them are named; the rest are counted. */
const NAMED_ROWS = 4

/** "2 cells are not saved: line 3 Size · line 5 Pieces, Note". */
export function notSavedWords(rows: readonly NotSavedRow[], labelOfCell: (id: string) => string, t: (key: string, params?: Record<string, string | number>) => string): string {
  const named = rows.slice(0, NAMED_ROWS).map((row) => t('notSaved.row', { n: row.n, cells: row.cells.map(labelOfCell).join(', ') }))
  const more = rows.length - named.length
  return t('notSaved.title', { count: rows.reduce((sum, row) => sum + row.cells.length, 0), cells: [...named, ...(more > 0 ? [t('notSaved.more', { count: more })] : [])].join(' · ') })
}

/** A choice of a list cell. `group` heads it ("Your designs"); `sub` is its second word (the kind); `leading` its picture. */
export interface GridListOption {
  readonly value: string
  readonly label: string
  readonly group?: string
  readonly sub?: string
  /** One short line under the label (an address). */
  readonly note?: string
  readonly leading?: ReactNode
  /** Other names of the very same choice, parted by "·" (its code, "su misura"): typed in full they mean it. Never its kind (`sub`), which others share. */
  readonly searchText?: string
}

/** A list cell: its choices for this row, and whether the person's own words are taken (Other) and New… is offered. */
export interface GridListEdit<R> {
  readonly kind: 'list'
  /** Its choices for this row: the line, under the cells typed in it and not saved yet (a product just picked: its own colours). */
  readonly options: (line: R | null, cells?: RowCells) => readonly GridListOption[]
  /** Its choices are still to be read (a product's colours): a typed or pasted word waits for this before it meets them; null: they are there. */
  readonly ready?: (line: R | null, cells: RowCells) => Promise<unknown> | null
  /** Its choices are being read from the server now: the list says so, and fills itself when they come. */
  readonly loading?: () => boolean
  /** "Other": the person's own words become the cell's value. */
  readonly words?: boolean
  /** "New…": a small window of the host (a new product, a new address); what it made comes back as the cell's input (null: none). */
  readonly onNew?: (row: GridRow<R>, typed: string) => Promise<CellInput | null>
  /** New…'s own word ("New address…") and the words beside it ("a name and a kind"). */
  readonly newLabel?: string
  readonly newHint?: string
  /** Other's own word ("Free row"), and what the list says when it holds nothing. */
  readonly otherLabel?: string
  readonly noneLabel?: string
  /** The design's Size list: the choices as chips under their heading, a choice of its own under them (`more`), the person's own words. */
  readonly chips?: {
    readonly title: (line: R | null, cells?: RowCells) => string
    readonly more: (line: R | null) => readonly GridListOption[]
    readonly ownWords: string
    readonly ownWordsHint: string
    readonly foot: string
  }
}
/** A price cell with one tick (design 4, the Factory price): the same price is kept as the customer's agreed price, with the same save. */
export interface KeepPrice {
  /** "Factory price · line 1". */
  readonly title: string
  /** The currency's sign before the number. */
  readonly sign: string
  readonly tick: string
  /** What it becomes and what stands today ("Race suit No. 27 · 2027 · from 1 piece · agreed today: € 560.00"). */
  readonly facts: string
  readonly foot: string
  /** On a phone's sheet. */
  readonly done: string
  readonly on: boolean
}
export type GridEdit<R> =
  | { readonly kind: 'text' }
  | { readonly kind: 'number'; /** Whole numbers only (pieces). */ readonly whole?: boolean; /** The short way: the number that is meant when nobody typed one (one suit for one person); null: it is asked. */ readonly first?: (line: R | null, cells: RowCells) => number | null; /** The tick beside this line's number; null: none here, it is typed in its cell. */ readonly keep?: (line: R | null) => KeepPrice | null }
  | GridListEdit<R>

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
  /** The short way on a phone: whether this row asks for it at once; else it stands under "More of this line". Absent: at once. */
  readonly quickWhen?: (line: R | null) => boolean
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
  /** What else there is to say of this cell (who refused it, and why): on hover, on keyboard focus, for a screen reader and on a phone's card. */
  readonly hint?: (line: R) => string | null
  /** What is asked or typed on this cell and is not the line's yet, drawn over the line's own value ("3 ⧗ 5", "was € 560.00"); null: nothing. */
  readonly change?: (line: R) => CellChange | null
  /** The cell holds words of the person's own (drawn in italics: "Other", own size words). */
  readonly ownWords?: (line: R | null) => boolean
  /** What stands for "nothing here" on a line ("—", "As the order"), in quiet words; an empty row never says it. */
  readonly nothing?: string | ((line: R) => string)
  readonly editable?: (line: R | null) => boolean
  /** Why the cell is held (a tooltip), when it is not editable. */
  readonly heldWhy?: (line: R | null) => string | null
  readonly edit?: GridEdit<R>
  /** A pasted or typed word as the cell's write (null: the word is left out). Absent: a text column takes the words. */
  readonly fromText?: (text: string, line: R | null) => CellInput | null
  /** Other names a pasted first row may give this column ("Qty" for Pieces). */
  readonly aliases?: readonly string[]
  /**
   * The host's own cell (the product cell, the files cell). Called in place, never used as a component: the host makes it anew with its
   * columns, and a new component would draw the cell from nothing (its picture blinks, a click on it loses the focus). So no hook in it.
   * undefined from it: the line's words, as any cell (in the grid and in a card's field); null: nothing.
   */
  readonly renderer?: (props: GridCellProps<R>) => ReactNode
  /** On a phone's card: the field's place (low first; absent: after them), the whole width, or inside another column's field (Same? in Price). */
  readonly cardAt?: number
  readonly cardWide?: boolean
  readonly cardJoins?: string
  /** Enter / F2 opens the host's window for this cell (Files). */
  readonly onOpen?: (row: GridRow<R>) => void
}

/** The host's own words where the grid's are about an order ("Photos" over the photos' band, "Add rows"). */
export interface GridOwnWords {
  readonly bands?: Partial<Readonly<Record<GridBand, string>>>
  readonly addLines?: string
  /** The Columns window: its title, and where the columns are kept. */
  readonly columnsTitle?: string
  readonly columnsKept?: string
}

/** The ⋯ of a row: Copy row · Take out · History (the host gives those it offers), then the host's own. */
export interface GridRowActions<R> {
  readonly onCopy?: (row: GridRow<R>) => void
  /** The ticked rows copied as new ones, all in one step ("Copy 6": every size of a colour at once). */
  readonly onCopyMany?: (rows: readonly GridRow<R>[]) => void
  readonly onTakeOut?: (row: GridRow<R>) => void
  /** The ticked rows at once ("Take out 3"); `takeOutCount`: how many rows go with them (a line by person goes with all its people). */
  readonly onTakeOutMany?: (rows: readonly GridRow<R>[]) => void
  readonly takeOutCount?: (rows: readonly GridRow<R>[]) => number
  /** Take out's own words where it takes out more than the row (a line by person: all its people); null: "Take out". */
  readonly takeOutWords?: (row: GridRow<R>) => string | null
  /** Why this row cannot be taken out, under the name; null: it can. */
  readonly takeOutHeld?: (row: GridRow<R>) => string | null
  /** The rows taken out here and not sent yet: "Put it back" stands in their ⋯ in place of Take out, and in the bar of the ticked ones. */
  readonly out?: { readonly is: (row: GridRow<R>) => boolean; readonly putBack: (rows: readonly GridRow<R>[]) => void }
  readonly onHistory?: (row: GridRow<R>) => void
  /** What only this host offers on the row ("Options…"), after the grid's own. */
  readonly more?: (row: GridRow<R>) => readonly RowAct[]
}
/** An act of the host in a row's ⋯. `held`: why it cannot be done now, under its name. */
export interface RowAct {
  readonly id: string
  readonly label: string
  readonly held?: string | null
  readonly onSelect: () => void
}

/** A cell whose value is not the line's yet: the customer asks for it (amber, the old value struck), or the reader typed it and did not save (blue, "was …"). */
export interface CellChange {
  readonly tone: 'asked' | 'mine'
  /** What the line says now; '': nothing. */
  readonly before: string
  /** What is asked or typed; '': nothing any more. */
  readonly after: string
}
/** A whole row that is not a line of the order: asked and waiting (amber), typed here and not sent (blue), refused or taken out (struck). */
export type RowTone = 'asked' | 'mine' | 'struck'

// ---- the cell's value through AG: one string (AG's editors report strings) ----------------------------------------------------------
/** A list pick as the editor reports it. */
export const pickValue = (value: string): string => `pick:${value}`
/** The person's own words as the editor reports them. */
export const wordsValue = (text: string): string => `words:${text}`
/** A price whose tick is on, as the editor reports it. */
export const keepValue = (price: string): string => `keep:${price}`
/** New… as the editor reports it (the typed search goes with it: it starts the new product's name). */
export const newValue = (typed: string): string => `new:${typed}`

/**
 * What an editor reported, as the write's input. A plain string was typed, filled down or pasted between cells: in a list cell it is the
 * choice it names (`options`: every choice of the cell, `choicesOf`), else the person's own words (Other).
 */
export function inputOfEdit<R>(raw: unknown, edit: GridEdit<R> | undefined, options: readonly GridListOption[]): CellInput | { readonly kind: 'new'; readonly typed: string } {
  const text = raw === null || raw === undefined ? '' : String(raw)
  if (text.startsWith('new:')) return { kind: 'new', typed: text.slice(4) }
  if (text.startsWith('pick:')) {
    const value = text.slice(5)
    const option = options.find((entry) => entry.value === value)
    return { kind: 'pick', value, label: option?.label ?? value }
  }
  const own = text.startsWith('words:')
  const words = own ? text.slice(6) : text
  if (edit?.kind === 'number') {
    const keeps = text.startsWith('keep:')
    const input = numberInput(keeps ? text.slice(5) : words, edit.whole)
    return keeps && input.kind === 'number' && input.value !== null ? { ...input, keep: true } : input
  }
  if (words.trim() === '') return { kind: 'clear' }
  return (own || edit?.kind !== 'list' ? null : choiceInput(words, options)) ?? { kind: 'words', text: words.trim() }
}

/** An empty row's own key (the batch route's rule: letters, digits, - and _): it goes with the row's first write and stays the row's key. */
export const newRowKey = (): string => `r-${globalThis.crypto.randomUUID()}`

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

/**
 * How many empty cards a phone draws after `gone` of them became lines: one always waits. A paste shows them all (none is hidden with what was pasted in
 * it) while one of its rows is no line yet (`waits`); after the last one it is one card again.
 */
export function cardsAfterUse(before: number, gone: number, waits: boolean): number {
  if (before === Number.POSITIVE_INFINITY) return waits ? before : 1
  return Math.max(1, before - gone)
}

/** The grid's rows: the lines, then the empty rows. An empty row whose line has come back is that line now (never two rows with one key). */
export function gridRowsOf<R>(lines: readonly R[], idOf: (line: R) => string, empties: readonly string[]): GridRow<R>[] {
  const taken = new Set(lines.map(idOf))
  return [...lines.map((line) => ({ key: idOf(line), line })), ...empties.filter((key) => !taken.has(key)).map((key) => ({ key, line: null }))]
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
