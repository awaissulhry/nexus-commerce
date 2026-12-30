'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type ReactElement, type ReactNode } from 'react'
import { Check, Columns3, Hourglass, Plus, TriangleAlert } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { EmptyState } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSheet,
  GridToolbar,
  SHEET_GRID_OPTIONS,
  actionsColumn,
  actionsColumnWidth,
  gridGeometry,
  groupToneClasses,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
} from '@nexus/ui/grid'
import { LoadedRowsSelectionHeader } from '../../i18n/grid-parts'
import { NexusGrid } from '#table'
import { useCardsUntilTable } from '#table-or-cards'
import { WithMessages } from '../../../record-panels/i18n'
import { useLocale, useT } from '../../i18n/provider'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { useRoomWidth } from '../../order-cells/use-room-width'
import {
  BAND_TONE,
  GRID_KEYS,
  LINES_GRID_NS,
  addEmpties,
  cardsAfterUse,
  emptiesAfterUse,
  gridRowsOf,
  inputOfEdit,
  newRowKey as mint,
  notSavedRowsOf,
  notSavedWords,
  startEmpties,
  type CellInput,
  type CellMark,
  type GridBand,
  type GridOwnWords,
  type GridRow,
  type GridRowActions,
  type LinesGridColumn,
  type RowTone,
  type Unsaved,
  type WriteRows,
} from '../model'
import { allowedColumns, hiddenCount, labelOf, shownColumns, type GridLayout } from '../labels'
import { gridRoomOf, minWidthIn, pinIn, rowNeedOf } from '../pin-fit' // next round E5 (Owner D4 = A): the price band pinned only when it fits
import { choicesOf } from '../choices'
import { sayParams } from '../numbers'
import { pastePlan, writesOfPaste, type PasteColumn } from '../paste'
import { createGridWriter } from '../writer'
import { controlBeside } from '../leave-grid'
import { useRowLeaves } from '../../typed-cell/use-row-leaves'
import { cellKey, columnIn, heldBack, waitingCells, writtenMeanwhile, type OpenedCell } from '../opened-cell'
import { GridCell, markOf, refusalOf, savedSeen, typedSeen, typedText, type GridCellContext } from './cells'
import { ListCellEditor, type ListEditorWords } from './ListCellEditor'
import { quickStepsOf } from '../quick'
import { ChipsCellEditor } from './ChipsCellEditor'
import { PriceCellEditor } from './PriceCellEditor'
import { LineCards, rowMenuOf } from './LineCards'
import { ColumnsWindow } from './ColumnsWindow'
import { TickedBar } from './TickedBar'
import '../lines-grid.css'

export interface LinesGridProps<R> {
  /** The grid's name for a screen reader ("Lines"). */
  readonly name: string
  readonly lines: readonly R[]
  readonly idOf: (line: R) => string
  readonly columns: readonly LinesGridColumn<R>[]
  /** MONEY WALL: the host passes price data (a person with the price right); false = no money column at all. */
  readonly prices: boolean
  /** THE write seam (absent: the grid reads only). */
  readonly onWrite?: WriteRows
  /** Why nothing may be typed now (offline, a preview), else null. */
  readonly heldWhy?: string | null
  readonly actions?: GridRowActions<R>
  /** What the host says of saved cells (what holds Send), in words on the cell. Give the same list while nothing of it changes. */
  readonly marks?: readonly CellMark[]
  /** A whole row that is not a line yet, or no more: its colour (asked · typed here · struck). */
  readonly rowTone?: (line: R) => RowTone | null
  readonly layout: GridLayout
  readonly onLayout?: (next: GridLayout) => void
  /** "Add a column…" in the Columns window (the customer's own columns). */
  readonly onAddColumn?: () => void
  /** Empty rows to type in (a draft); false: only the lines (a read). Default: with `onWrite`. */
  readonly emptyRows?: boolean
  /**
   * The short way (a customer's new order): one press opens a list, and after a choice the next empty cell of the row opens by itself, in
   * this order of columns. On a phone a line is one small form, and there is one empty card, not six.
   */
  readonly quick?: readonly string[]
  /** The short way on a phone: what the host asks on a card beside its cells, and how it makes "another size" of a line. */
  readonly quickAside?: (row: GridRow<R>) => ReactNode
  readonly quickLike?: { readonly words: (row: GridRow<R>) => string; readonly run: (row: GridRow<R>) => void }
  /** The bar: the title, its count words and what stands beside them ("Prices: 2 differ…"). */
  readonly title?: ReactNode
  readonly count?: ReactNode
  readonly barAside?: ReactNode
  /** The host's own acts of the bar, before Columns ("Confirm all new lines (2)…"). */
  readonly barActs?: ReactNode
  /** The bar's words while everything is saved ("Saved 14:02"); null: nothing to say yet; absent: "Autosave on". */
  readonly saved?: string | null
  /** The foot's words, or how to say them of the rows there are (absent: how many rows, and that empty rows are never sent); `footAside`: what stands after them. */
  readonly foot?: ReactNode | ((rows: { readonly rows: number; readonly empty: number; /** cards, and no keys to press */ readonly phone: boolean }) => ReactNode)
  readonly footAside?: ReactNode
  /** The grid hands the host its doors: "Add lines" (a phone's foot draws it; null: nothing may be added now) and "go to this cell". */
  readonly onDoor?: (door: LinesGridDoor | null) => void
  /** The host draws "Add lines" on a phone itself (its foot); else it stands under the cards. */
  readonly ownAddLines?: boolean
  /** Keys the host answers itself, beside the grid's own in the foot's ⓘ ("⌘ Enter  Send to the factory"). */
  readonly moreKeys?: readonly { readonly keys: readonly string[]; readonly does: string }[]
  readonly loading?: boolean
  /** The host's words for its bands, "Add lines" and the Columns window; absent: the grid's own. */
  readonly ownWords?: GridOwnWords
}

/** What the host may ask of the grid. */
export interface LinesGridDoor {
  readonly addLines: (() => void) | null
  readonly goTo: (rowKey: string, columnId: string) => void
  /** To the first empty row, where the next line is typed. */
  readonly goToNew: () => void
  /** The first empty row, with its list open; `first`: with this chosen already, and the next empty cell open. */
  readonly openNew: (first?: CellInput) => void
  /**
   * Before the host sends, confirms or leaves: the cell being typed ends, every typed cell gets its answer, then what is NOT saved
   * ("2 cells are not saved: line 3 Size · line 5 Pieces"; `show` goes to the first one). null: everything is saved.
   */
  readonly settle: () => Promise<NotSavedCells | null>
  /** A cell is being typed, on its way, or not saved. */
  readonly busy: () => boolean
  /** The cells that were refused are let go (the host's Discard). */
  readonly forget: () => void
  /** What a row's own act was refused for, in words, where the grid says its refusals (⚠). */
  readonly say: (words: string) => void
  /** What a row's own act did, in words, in the same place as a note (✓): an answer that is not a refusal ("Price asked: …"). No words: the note goes. */
  readonly note: (words: string) => void
}
export interface NotSavedCells {
  readonly words: string
  readonly show: () => void
}

type SaveState = { readonly kind: 'idle' | 'saving' } | { readonly kind: 'refused' | 'waits' | 'note'; readonly words: string }

/**
 * Session 2 PR 2 — THE lines grid (plan "The grid"; design 1 portal New order, 2 office draft, 6 phone). The orders sheet's look on
 * the design system — NexusGrid in GridSheet, the coloured band strip, SHEET_GRID_OPTIONS, readOnlyEdit + onCellEditRequest — with
 * the columns, rows and editors of the HOST. ☐ and the left-pinned columns (Status, Product) stay at the left, the price columns
 * and ⋯ (the DS `actionsColumn`) at the right; the middle scrolls sideways at 1440. Every typed cell is ONE write of one row; a paste from Excel is ONE write
 * of many rows (`onWrite`, a result per row: one bad row never stops the good ones). Empty rows live only here until their first
 * write. On a phone (< 640 px): one card per row. Light and dark come from the design system.
 */
export function LinesGrid<R>(props: LinesGridProps<R>): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS, 'lists']}>
      <Grid {...props} />
    </WithMessages>
  )
}

const DEFAULT_COLUMN: ColDef<GridRow<unknown>> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }

function Grid<R>(props: LinesGridProps<R>): ReactElement {
  const t = useT(LINES_GRID_NS)
  const lists = useT('lists')
  const { lines, idOf, columns, prices, layout } = props
  const propsRef = useRef(props)
  propsRef.current = props
  const writes = !!props.onWrite && !props.heldWhy
  const withEmpties = props.emptyRows ?? !!props.onWrite

  // ---- the rows: the lines, then the empty rows (N3) ---------------------------------------------------------------------------
  const [empties, setEmpties] = useState<string[]>(() => (withEmpties ? startEmpties(lines.length, mint) : []))
  // A phone draws a card for each row, as high as half a screen: one empty card waits there, and "Add lines" gives one more.
  const [cards, setCards] = useState(false)
  const [askedCards, setAskedCards] = useState(1)
  /** The rows of a paste that are no lines yet: until the last of them is one, every card stands. */
  const pastedRef = useRef<ReadonlySet<string>>(new Set())
  const rows = useMemo(() => gridRowsOf(lines, idOf, withEmpties ? (cards ? empties.slice(0, askedCards) : empties) : []), [lines, idOf, empties, withEmpties, cards, askedCards])
  const emptiesRef = useRef(empties)
  emptiesRef.current = empties
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  // An empty row that was saved is a line now, under its own key. It leaves the empties when that line is here, not with the write's answer:
  // the answer may come first, and for that moment the row would be gone, with the cell being typed in it.
  useEffect(() => {
    const used = lines.map(idOf)
    const gone = emptiesRef.current.filter((key) => used.includes(key)).length
    pastedRef.current = new Set([...pastedRef.current].filter((key) => !used.includes(key)))
    const waits = pastedRef.current.size > 0
    if (gone > 0) setAskedCards((before) => cardsAfterUse(before, gone, waits))
    setEmpties((before) => (before.some((key) => used.includes(key)) ? emptiesAfterUse(before, used, mint) : before))
  }, [lines, idOf])

  // ---- the columns --------------------------------------------------------------------------------------------------------------
  const allowed = useMemo(() => allowedColumns(columns, prices), [columns, prices])
  const shown = useMemo(() => shownColumns(columns, layout, prices), [columns, layout, prices])
  const shownRef = useRef(shown)
  shownRef.current = shown
  const byId = useMemo(() => new Map(allowed.map((column) => [column.colId, column])), [allowed])
  const byIdRef = useRef(byId)
  byIdRef.current = byId

  // ---- writing: one write per tick (a typed cell, a range cleared or filled), one per paste; in order (lib/lines-grid/writer.ts) ------
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const phoneRef = useRef(false)
  // What is typed and not saved yet, by row.
  const [unsaved, setUnsaved] = useState<Unsaved>(() => new Map())
  const tRef = useRef(t)
  tRef.current = t
  const locale = useLocale()
  const localeRef = useRef(locale)
  localeRef.current = locale
  const savedIn = useCallback((row: Pick<GridRow<R>, 'line'> | undefined, colId: string): string => {
    const column = byIdRef.current.get(colId)
    return row?.line && column ? (column.editText ?? column.text)(row.line) : ''
  }, [])
  /** The same as its person reads it, for the words about it. */
  const seenIn = useCallback((row: Pick<GridRow<R>, 'line'> | undefined, colId: string): string => {
    const column = byIdRef.current.get(colId)
    return row?.line && column ? savedSeen(column, row.line, localeRef.current) : ''
  }, [])
  const rowOf = useCallback((key: string) => rowsRef.current.find((row) => row.key === key), [])
  const [waiting] = useState(() => waitingCells((cell) => byIdRef.current.get(columnIn(cell))?.edit?.kind === 'number'))
  const [writer] = useState(() =>
    createGridWriter({
      write: () => propsRef.current.onWrite,
      isLine: (key) => rowsRef.current.some((row) => row.key === key && row.line !== null),
      words: (key, params) => tRef.current(key, params && sayParams(params, localeRef.current)),
      onUnsaved: setUnsaved,
      onSaving: () => setSave({ kind: 'saving' }),
      // Refused before, it goes again with its row: not over what somebody else wrote there since.
      again: (key, columnId, input) => {
        const cell = cellKey(key, columnId)
        const now = savedIn(rowsRef.current.find((row) => row.key === key), columnId)
        const typed = typedText(input)
        return waiting.again(cell, now, typed) ? heldBack(typedSeen(input, localeRef.current), seenIn(rowOf(key), columnId), phoneRef.current ? 'again' : 'enter') : null
      },
      onHeld: (key, columnId, input) => waiting.holds(cellKey(key, columnId), input, savedIn(rowsRef.current.find((row) => row.key === key), columnId)),
      onAnswers: () => setSave({ kind: 'idle' }), // the rows refused are in `unsaved`: the bar says them (SaveWords)
    }),
  )
  // The grid leaves the page with a cell typed just now: it goes, as every other one (a refusal then has no grid to say it: the host asks
  // before it leaves, `settle`).
  useEffect(() => () => writer.flush(), [writer])
  const cellsOf = useCallback((key: string) => writer.unsaved().get(key)?.cells ?? {}, [writer])

  // ---- a cell that somebody else writes while it is open here, or while a value waits in it (../opened-cell.ts) ----------------------
  const opened = useRef<OpenedCell | null>(null)
  /** The last key pressed in the open editor: how it was left (the grid says it for Enter, not for Esc). */
  const lastKey = useRef<string | null>(null)
  /** The cell as its editor, or a phone's field on this row, is opened. */
  const opens = useCallback(
    (row: GridRow<R>, colId: string): OpenedCell => waiting.opens(cellKey(row.key, colId), savedIn(row, colId), cellsOf(row.key)[colId] === undefined ? 'saved' : writer.going(row.key) ? 'going' : 'waits'),
    [cellsOf, savedIn, waiting, writer],
  )
  // This person's own value came home, or was refused, while the cell is open again: from now on what comes in is somebody else's.
  useEffect(() => {
    const open = opened.current
    if (!open?.mine) return
    const row = rows.find((entry) => open.cell.startsWith(`${entry.key}|`))
    const now = row ? opens(row, open.cell.slice(row.key.length + 1)) : null
    if (now && !now.mine) opened.current = now
  }, [opens, rows, unsaved])
  /** What this person knows a cell to say as they write over it: what is saved, and their own value that is on its way. */
  const knownIn = useCallback(
    (key: string, colId: string): readonly string[] => {
      const before = cellsOf(key)[colId]
      return [savedIn(rowsRef.current.find((row) => row.key === key), colId), ...(before && before.kind !== 'unclear' ? [typedText(before)] : [])]
    },
    [cellsOf, savedIn],
  )
  /** Every typed value goes through here. `start`: the cell as it was opened; null: nothing was opened (a range filled or cleared). */
  const put = useCallback(
    (key: string, colId: string, value: CellInput, start: OpenedCell | null, keep: 'enter' | 'again' = 'enter') => {
      const cell = cellKey(key, colId)
      const now = savedIn(rowsRef.current.find((row) => row.key === key), colId)
      const typed = typedText(value)
      if (value.kind !== 'unclear' && writtenMeanwhile(start, cell, now, typed)) {
        waiting.holds(cell, value, now)
        return writer.queue(key, colId, heldBack(typedSeen(value, localeRef.current), seenIn(rowOf(key), colId), keep))
      }
      waiting.goes(cell, knownIn(key, colId))
      writer.queue(key, colId, value)
    },
    [knownIn, rowOf, savedIn, seenIn, waiting, writer],
  )
  /** A phone's card: the row as its field or window was opened. */
  const putFromCard = useCallback((row: GridRow<R>, colId: string, value: CellInput) => put(row.key, colId, value, opens(row, colId), 'again'), [opens, put])
  const rowGone = useRowLeaves(
    useCallback((key: string) => rows.some((row) => row.key === key), [rows]),
    useCallback((words: string) => setSave({ kind: 'refused', words }), []),
  )
  const onCellEditingStarted = useCallback(
    (event: { data?: GridRow<R>; column?: { getColId(): string }; event?: Event | null }) => {
      const colId = event.column?.getColId()
      const row = rowsRef.current.find((entry) => entry.key === event.data?.key)
      lastKey.current = null // a key of the cell before says nothing about this one
      opened.current = row && colId ? opens(row, colId) : null
      if (row) rowGone.began(row.key, event.event)
    },
    [opens, rowGone],
  )
  // The grid sees no change in a value that was held back and asks nothing: Enter once more sends it from here, Esc lets it go. Any other way out leaves it.
  const onCellEditingStopped = useCallback(
    (event: { data?: GridRow<R>; column?: { getColId(): string }; valueChanged?: boolean }) => {
      // Closed: what is written in it later without an editor (a range cleared) is no answer to what it said then.
      rowGone.closed()
      const start = opened.current
      setTimeout(() => {
        if (opened.current === start) opened.current = null
      }, 0)
      const colId = event.column?.getColId()
      if (!event.data || !colId || event.valueChanged || !start?.held || start.cell !== cellKey(event.data.key, colId)) return
      if (lastKey.current === 'Enter') return put(event.data.key, colId, start.held, start)
      if (lastKey.current !== 'Escape') return
      waiting.letGo(start.cell)
      writer.drop(event.data.key, colId)
    },
    [put, rowGone, waiting, writer],
  )

  // ---- the short way: what fills itself, and the cell that opens next (lib/lines-grid/quick.ts) --------------------------------------
  const openCell = useCallback((key: string, colId: string) => {
    const api = apiRef.current
    if (!api || api.isDestroyed() || api.getEditingCells().length > 0) return // a key (Tab) opened a cell itself: that one is meant
    const rowIndex = api.getRowNode(key)?.rowIndex
    if (rowIndex == null) return
    api.ensureIndexVisible(rowIndex)
    api.ensureColumnVisible(colId)
    api.setFocusedCell(rowIndex, colId)
    api.startEditingCell({ rowIndex, colKey: colId })
  }, [])
  const followOn = useCallback(
    (key: string, from: string) => {
      const order = propsRef.current.quick
      if (!order?.includes(from)) return
      // After the cell typed just now is in `unsaved` (the writer takes a tick's cells together), and after the grid closed its editor.
      setTimeout(() => {
        const row = rowsRef.current.find((entry) => entry.key === key)
        if (!row) return
        const { fills, open } = quickStepsOf(order, byIdRef.current, row.line, cellsOf(key), from)
        for (const fill of fills) put(key, fill.colId, fill.input, null)
        if (open !== null && !phoneRef.current) openCell(key, open)
      }, 0)
    },
    [cellsOf, openCell, put],
  )
  /** Tab on a row with nothing on it, and nothing typed in it, leaves the grid (../leave-grid.ts); true: it did. Asked as the key is pressed. */
  const passOn = useCallback(
    (key: string | undefined, backwards: boolean): boolean => {
      const row = rowsRef.current.find((entry) => entry.key === key)
      if (!row || row.line !== null || Object.keys(cellsOf(row.key)).length > 0) return false
      const grid = ref.current?.querySelector('.ag-root-wrapper')
      const beside = grid ? controlBeside(grid, backwards) : null
      if (!beside) return false
      const api = apiRef.current
      if (api && !api.isDestroyed()) api.stopEditing(true)
      beside.focus()
      return true
    },
    [cellsOf],
  )
  const suppressKeyboardEvent = useCallback(
    (event: { data?: GridRow<R>; editing: boolean; event: KeyboardEvent }) => {
      if (event.event.type === 'keydown') lastKey.current = event.editing ? event.event.key : null
      if (event.event.key !== 'Tab' || event.event.type !== 'keydown') return false
      if (event.editing && ((event.event.target as HTMLInputElement | null)?.value ?? '').trim() !== '') return false
      if (!passOn(event.data?.key, event.event.shiftKey)) return false
      event.event.preventDefault()
      return true
    },
    [passOn],
  )
  /** Tab into the grid lands on its first cell, not on its heads, which take no key here; from below on the last row that has something. */
  const focusGridInnerElement = useCallback(
    ({ fromBottom }: { fromBottom: boolean }): boolean => {
      const api = apiRef.current
      const first = shownRef.current.find((column) => column.edit)?.colId
      if (!api || api.isDestroyed() || !first || api.getDisplayedRowCount() === 0) return false
      const last = rowsRef.current.reduce((at, row, index) => (row.line !== null || Object.keys(cellsOf(row.key)).length > 0 ? index : at), 0)
      api.setFocusedCell(fromBottom ? last : 0, first)
      return true
    },
    [cellsOf],
  )
  const defaultColumn = useMemo<ColDef<GridRow<R>>>(() => ({ ...(DEFAULT_COLUMN as ColDef<GridRow<R>>), suppressKeyboardEvent }), [suppressKeyboardEvent])
  const onCellClicked = useCallback(
    (event: { data?: GridRow<R>; column?: { getColId(): string } }) => {
      const row = event.data
      const column = event.column ? byIdRef.current.get(event.column.getColId()) : undefined
      const { quick, onWrite, heldWhy } = propsRef.current
      if (!quick || !row || column?.edit?.kind !== 'list' || !onWrite || heldWhy || !(column.editable?.(row.line) ?? true)) return
      openCell(row.key, column.colId)
    },
    [openCell],
  )

  const onCellEditRequest = useCallback(
    (event: { data?: GridRow<R>; column?: { getColId(): string }; newValue?: unknown }) => {
      const row = event.data
      const column = event.column ? byIdRef.current.get(event.column.getColId()) : undefined
      if (!row || !column?.edit) return
      const edit = column.edit
      const start = opened.current
      const take = () => {
        const input = inputOfEdit(event.newValue, edit, edit.kind === 'list' ? choicesOf(edit, row.line, cellsOf(row.key)) : [])
        const goes = (value: CellInput) => {
          put(row.key, column.colId, value, start)
          if (edit.kind === 'list') followOn(row.key, column.colId)
        }
        if (input.kind !== 'new') return goes(input)
        if (edit.kind === 'list') void edit.onNew?.(row, input.typed).then((made) => made && goes(made))
      }
      // A plain word (the fill handle's) meets the choices once they are read.
      const waits = edit.kind === 'list' && typeof event.newValue === 'string' && !/^(pick|words|new):/.test(event.newValue) ? edit.ready?.(row.line, cellsOf(row.key)) : null
      if (waits) writer.after(() => waits.then(take, take))
      else take()
    },
    [cellsOf, writer, followOn, put],
  )

  // ---- paste from Excel: the whole block is ONE write (rows past the end become new rows) -------------------------------------
  const apiRef = useRef<GridApi<GridRow<R>> | null>(null)
  const pasteColumn = useCallback((column: LinesGridColumn<R>): PasteColumn => ({ id: column.colId, label: labelOf(column, propsRef.current.layout), ...(column.aliases ? { aliases: [column.label, ...column.aliases] } : { aliases: [column.label] }), pasteable: column.edit !== undefined, ...(column.money ? { money: true } : {}) }), [])
  const processDataFromClipboard = useCallback(
    (params: { data: string[][] }): string[][] | null => {
      const api = apiRef.current
      const focus = api && !api.isDestroyed() ? api.getFocusedCell() : null
      const current = propsRef.current
      if (!focus || !current.onWrite || current.heldWhy) return null
      const columnsNow = shownColumns(current.columns, current.layout, current.prices)
      const plan = pastePlan(params.data, { shown: columnsNow.map(pasteColumn), all: allowedColumns(current.columns, current.prices).map(pasteColumn), startColumn: focus.column.getColId(), startRow: focus.rowIndex, prices: current.prices })
      const rowsNow = rowsRef.current
      const allowedNow = allowedColumns(current.columns, current.prices)
      const first = writesOfPaste(plan, rowsNow, allowedNow, mint, cellsOf)
      if (first.added.length > 0) {
        setEmpties((before) => [...before, ...first.added])
        pastedRef.current = new Set([...pastedRef.current, ...first.writes.map((entry) => entry.key)].filter((key) => emptiesRef.current.includes(key) || first.added.includes(key)))
        setAskedCards(Number.POSITIVE_INFINITY) // what was pasted is seen, wherever it stands
      }
      const write = ({ writes: batch, leftOut }: Pick<typeof first, 'writes' | 'leftOut'>) => {
        for (const { key, cells } of batch) for (const id of Object.keys(cells)) waiting.goes(cellKey(key, id), knownIn(key, id))
        writer.send(batch)
        const names = [...plan.leftOut, ...new Set(leftOut.map((entry) => { const column = byIdRef.current.get(entry.column); return column ? labelOf(column, current.layout) : entry.column }))]
        if (names.length > 0) writer.after(() => setSave({ kind: 'note', words: t('paste.leftOut', { columns: names.join(', ') }) }))
      }
      if (first.waits.length === 0) write(first)
      else {
        // The colours of a product pasted with them are still to be read (the office): then the same rows, with their colours picked.
        setSave({ kind: 'saving' })
        let at = 0
        writer.after(async () => {
          await Promise.allSettled(first.waits)
          write(writesOfPaste(plan, rowsNow, allowedNow, () => first.added[at++]!, cellsOf))
        })
      }
      return null
    },
    [pasteColumn, cellsOf, knownIn, waiting, writer, t],
  )

  // ---- keys: ⌘D copies the row, F2 / Enter opens a cell's window (Files) ---------------------------------------------------------
  const onCellKeyDown = useCallback((event: { data?: GridRow<R>; column?: { getColId(): string }; event?: Event | null }) => {
    const key = event.event as KeyboardEvent | undefined
    const row = event.data
    if (!key || !row) return
    if ((key.metaKey || key.ctrlKey) && key.key.toLowerCase() === 'd') {
      key.preventDefault()
      if (row.line) propsRef.current.actions?.onCopy?.(row)
      return
    }
    const column = event.column ? byIdRef.current.get(event.column.getColId()) : undefined
    const typedHere = !!column?.edit && !propsRef.current.heldWhy && !!propsRef.current.onWrite && (column.editable?.(row.line) ?? true)
    if ((key.key === 'F2' || key.key === 'Enter') && column?.onOpen && row.line && !typedHere) {
      key.preventDefault()
      column.onOpen(row)
    }
  }, [])

  // ---- the editors' words --------------------------------------------------------------------------------------------------------
  const editorWords = useMemo<ListEditorWords>(
    () => ({
      search: t('list.search'),
      keysHint: t('list.keys'),
      newLabel: t('list.new'),
      newHint: t('list.newHint'),
      other: t('list.other'),
      otherHint: t('list.otherHint'),
      otherWords: (words: string) => t('list.otherWords', { words }),
      none: t('list.none'),
      ownWords: t('list.ownWords'),
      takeWords: t('list.takeWords'),
      backToList: t('list.backToList'),
      several: (count: number) => t('list.several', { count }),
      reading: t('list.reading'),
      spoken: t('list.spoken'),
      spokenSheet: t('list.spokenSheet'),
    }),
    [t],
  )

  // ---- the row the person is in: a size typed before its pieces is no fault yet, only once the row is left -------------------------
  const [here, setHere] = useState<string | null>(null)
  const leaves = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (leaves.current && clearTimeout(leaves.current)), [])
  const onFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    if (leaves.current) clearTimeout(leaves.current)
    // A list of the row opens over the page (its focus still comes here): the person is in that row.
    if (event.currentTarget.contains(event.target)) setHere(rowKeyAt(event.target))
  }, [])
  const onBlur = useCallback(() => {
    if (leaves.current) clearTimeout(leaves.current)
    leaves.current = setTimeout(() => (document.hasFocus() ? setHere(null) : undefined), 0) // another window in front: the row is not left
  }, [])
  const waitsHere = here !== null && unsaved.get(here)?.refusal?.waits ? here : null

  const firstChoice = shown.find((column) => column.edit?.kind === 'list')?.colId ?? null
  const shownIds = useMemo(() => new Set(shown.map((column) => column.colId)), [shown])
  const changed = useMemo<GridCellContext['changed']>(() => ({ was: (before) => t('cell.was', { before }), spoken: ({ tone, before, after }) => t(tone === 'asked' ? 'cell.askedSpoken' : 'cell.typedSpoken', { before: before || t('cell.nothing'), after: after || t('cell.nothing') }) }), [t])
  const context = useMemo<GridCellContext>(() => ({ firstChoice, placeholder: t('cell.choose'), notSaved: (words: string) => t('cell.notSaved', { words }), changed, unsaved, waitsHere, marks: props.marks, shown: shownIds, writes }), [firstChoice, t, changed, unsaved, waitsHere, props.marks, shownIds, writes])
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context, byId, rows]) // rows: what is asked of a cell may change where its value does not

  const bandWords = props.ownWords?.bands
  // The grid's columns are made again only when what they ARE changes (which, in what order, their names, widths and editors), never with a
  // save's answer: new column definitions draw every row anew, and an editor open in one is gone with what is typed in it. What a column
  // reads (its lists, the prices) comes from the newest one each time it is asked (`now`); the cells are drawn again above.
  const shape = JSON.stringify([bandWords, ...shown.map((column) => [column.colId, labelOf(column, layout), column.band, column.width, column.pinned, column.number, column.money, column.edit?.kind, column.edit?.kind === 'list' && !!column.edit.chips, column.edit?.kind === 'number' && !!column.edit.keep, !!column.renderer])])
  const hasRowActs = !!(props.actions && (props.actions.onCopy || props.actions.onTakeOut || props.actions.onHistory || props.actions.more))
  // The grid measures its own room: a phone draws cards. Next round 2026-12-18 (E5, Owner D4 = A): the price band is pinned beside the ⋯ only
  // while the whole row fits — ☐, the left pins, every middle column at its least (a tenth less, look fault row 12), the prices, the ⋯ and the
  // frame (pin-fit.ts) — else the prices scroll at the end, so Files and Deliver to stay in sight (an office request at 1440 for a person who
  // sees prices).
  const need = rowNeedOf(shown, gridGeometry.selectColW + (hasRowActs ? actionsColumnWidth(undefined) : 0))
  const roomOf = useCallback((width: number) => gridRoomOf(width, need), [need])
  const { ref, value: room } = useRoomWidth(roomOf, 'pinned')
  const phone = useCardsUntilTable(room === 'phone')
  phoneRef.current = phone
  useEffect(() => setCards(phone), [phone])
  const columnDefs = useMemo(() => {
    const cellOf = (column: LinesGridColumn<R>, startsBand: boolean): ColDef<GridRow<R>> => {
      const now = () => byIdRef.current.get(column.colId) ?? column
      const liveOf = (row: GridRow<R> | undefined) => {
        const list = () => {
          const edit = now().edit
          return edit?.kind === 'list' ? edit : null
        }
        return { options: () => list()?.options(row?.line ?? null, row ? cellsOf(row.key) : {}) ?? [], loading: () => list()?.loading?.() ?? false }
      }
      const edit = column.edit
      const listAtFirst = edit?.kind === 'list' ? edit : null
      const pin = pinIn(column.pinned, room) // next round E5 (D4 = A): a right pin only while the row fits
      return {
        colId: column.colId,
        headerName: labelOf(column, layout),
        // The columns between the pinned ones share the room that is left (design 1: the grid ends at the window's edge), never narrower than theirs.
        // Next round E5 (D4 = A): a right pin only while the row fits (`room`); `null` takes a pin (or a flex) away when the columns are made again.
        // Next round look fault (row 12): while the prices are pinned a middle column may give a tenth of its width (pin-fit minWidthIn) — the
        // rule counted it so: the row then fits, nothing is cut; when it scrolls, every column keeps its own width.
        ...(pin ? { width: column.width ?? 140, minWidth: 64, pinned: pin, lockPinned: true, flex: null } : { flex: column.width ?? 140, minWidth: minWidthIn(column.width ?? 140, room), pinned: null }),
        ...(column.number ? { type: 'rightAligned' } : {}),
        valueGetter: (params) => {
          const row = params.data
          if (!row) return ''
          const typedCell = (params.context as GridCellContext | undefined)?.unsaved.get(row.key)?.cells[column.colId]
          return typedCell ? typedSeen(typedCell, locale) : savedSeen(now(), row.line, locale)
        },
        editable: (params) => {
          const row = params.data
          if (!row || !edit || !writes) return false
          return now().editable?.(row.line) ?? true
        },
        ...(listAtFirst
          ? {
              cellEditorSelector: (params: { data?: GridRow<R> }) => {
                const line = params.data?.line ?? null
                const cells = params.data ? cellsOf(params.data.key) : {}
                const label = labelOf(column, layout)
                const newest = now().edit
                const edit = newest?.kind === 'list' ? newest : listAtFirst
                return edit.chips
                  ? { component: ChipsCellEditor, params: { options: edit.options(line, cells), more: edit.chips.more(line), title: edit.chips.title(line, cells), ownWords: edit.chips.ownWords, ownWordsHint: edit.chips.ownWordsHint, foot: edit.chips.foot, label }, popup: true, popupPosition: 'under' as const }
                  : { component: ListCellEditor, params: { options: edit.options(line, cells), ...(edit.loading ? { live: liveOf(params.data) } : {}), words: !!edit.words, offersNew: !!edit.onNew, labels: listWordsOf(editorWords, edit), label, onPass: (backwards: boolean) => passOn(params.data?.key, backwards) }, popup: true, popupPosition: 'under' as const }
              },
            }
          : edit?.kind === 'number' && edit.keep
            ? {
                cellEditorSelector: (params: { data?: GridRow<R> }) => {
                  const newest = now().edit
                  const keep = newest?.kind === 'number' ? (newest.keep?.(params.data?.line ?? null) ?? null) : null
                  return keep ? { component: PriceCellEditor, params: { keep, label: labelOf(column, layout) }, popup: true, popupPosition: 'under' as const } : { component: 'agTextCellEditor' }
                },
              }
            : { cellEditor: 'agTextCellEditor' }),
        cellRenderer: GridCell,
        cellRendererParams: () => ({ gridColumn: now() }),
        // Why a cell is refused or held is said by the cell itself (GridCell: the design system's tooltip and words for a screen reader).
        cellClass: ['fw-lg-td', ...(column.number ? ['is-num'] : []), ...(startsBand ? ['is-bandstart'] : [])],
        ...(startsBand ? { headerClass: 'is-bandstart' } : {}),
        cellClassRules: {
          'is-asked': (params) => changeToneOf(now(), params.data) === 'asked',
          'is-mine': (params) => changeToneOf(now(), params.data) === 'mine',
          'nds-cell-is-invalid': (params) => [refusalOf, markOf].some((of) => of(params.data, column.colId, params.context as GridCellContext | undefined) !== null),
          // A cell where a price is typed (Brand price, Factory price): its editor opens in this cell (the money eye, N18).
          'fw-money-input': (params) => !!column.money && !!params.data && !!edit && writes && (now().editable?.(params.data.line) ?? true),
        },
      }
    }
    // The strip: each run of neighbouring columns of one band is one band (the orders sheet's groups).
    const runs: { band: GridBand; columns: LinesGridColumn<R>[] }[] = []
    for (const column of shown) {
      const last = runs[runs.length - 1]
      if (last && last.band === column.band) last.columns.push(column)
      else runs.push({ band: column.band, columns: [column] })
    }
    // A band whose first column is pinned (What: Product) goes on over the columns that scroll, in its colour, without saying its name again.
    const bands: Array<ColGroupDef<GridRow<R>> | ColDef<GridRow<R>>> = runs.flatMap((run, index) =>
      [run.columns.filter((column) => column.pinned === 'left'), run.columns.filter((column) => column.pinned !== 'left')]
        .filter((part) => part.length > 0)
        .map((part, at) => ({
          groupId: `${run.band}:${index}:${at}`,
          headerName: at === 0 ? (bandWords?.[run.band] ?? t(`band.${run.band}`)) : '',
          headerClass: groupToneClasses(BAND_TONE[run.band], at === 0),
          children: part.map((column, place) => cellOf(column, place === 0 && at === 0 && index > 0)),
        })),
    )
    if (hasRowActs) {
      const items = (row: GridRow<R>) => rowMenuOf(row, propsRef.current.actions, t)
      bands.push({ groupId: 'act', headerName: '', headerClass: groupToneClasses('slate'), children: [actionsColumn<GridRow<R>>({ items, menuLabel: () => t('row.more'), prefsLabel: t('row.actions') })] })
    }
    return bands
    // The cells read the typed words and the refusals from the grid's context (set above): a write never rebuilds the columns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, hasRowActs, writes, editorWords, cellsOf, t, locale, room, passOn])

  const rowSelection = useMemo(
    () =>
      ({
        mode: 'multiRow',
        checkboxes: (params: { data?: GridRow<R> }) => !!params.data?.line,
        headerCheckbox: false,
        enableClickSelection: false,
        isRowSelectable: (node: IRowNode<GridRow<R>>) => !!node.data?.line,
      }) as const,
    [],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, suppressSpanHeaderHeight: true, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])
  const getRowId = useCallback((params: { data: GridRow<R> }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: GridRow<R> }) => (params.data && params.data.line === null ? 'fw-lg-row is-empty' : 'fw-lg-row'), [])
  // A row's colour follows its line (a new row is asked, an ask is answered), so it is a rule: the grid reads it again with the row's data.
  const rowClassRules = useMemo(() => {
    const toneOf = (tone: RowTone) => (params: { data?: GridRow<R> }) => !!params.data?.line && propsRef.current.rowTone?.(params.data.line) === tone
    return { 'is-asked': toneOf('asked'), 'is-mine': toneOf('mine'), 'is-struck': toneOf('struck') }
  }, [])
  // A link may ask for the new row before the grid is drawn: it goes there once it is.
  const wantsNew = useRef<(() => void) | null>(null)
  const onGridReady = useCallback((event: GridReadyEvent<GridRow<R>>) => {
    apiRef.current = event.api
    wantsNew.current?.()
    wantsNew.current = null
  }, [])

  const [columnsOpen, setColumnsOpen] = useState(false)
  const keys = useMemo(() => [...GRID_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(`keys.${entry.id}`) })), ...(props.moreKeys ?? []).map((entry) => ({ keys: [...entry.keys], does: entry.does }))], [t, props.moreKeys])
  const hidden = hiddenCount(columns, layout, prices)
  const addLines = useCallback(() => {
    if (phoneRef.current) setAskedCards((before) => before + 1)
    setEmpties((before) => addEmpties(before, mint, phoneRef.current ? 1 : undefined))
  }, [])
  const goTo = useCallback((rowKey: string, columnId: string) => {
    const api = apiRef.current
    const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : undefined
    if (api && node?.rowIndex != null) {
      api.ensureIndexVisible(node.rowIndex)
      api.ensureColumnVisible(columnId)
      api.setFocusedCell(node.rowIndex, columnId)
      return
    }
    // A phone: the row is a card.
    const card = ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(rowKey)}"]`)
    card?.scrollIntoView({ block: 'center' })
    card?.querySelector<HTMLElement>(`[data-col="${CSS.escape(columnId)}"] :is(input, button)`)?.focus({ preventScroll: true })
  }, [ref])
  const goToNew = useCallback(() => {
    const go = () => {
      const empty = rowsRef.current.find((row) => row.line === null)
      if (empty && firstChoice) goTo(empty.key, firstChoice)
    }
    if (apiRef.current || ref.current?.querySelector('.fw-lg-cards')) go()
    else wantsNew.current = go
  }, [ref, goTo, firstChoice])
  const [cardOpens, setCardOpens] = useState<{ readonly at: number } | null>(null)
  const openNew = useCallback((first?: CellInput) => {
    const go = () => {
      const empty = rowsRef.current.find((row) => row.line === null)
      if (!empty || !firstChoice) return
      if (first) {
        writer.queue(empty.key, firstChoice, first)
        return followOn(empty.key, firstChoice)
      }
      if (phoneRef.current) return setCardOpens({ at: Date.now() })
      // The window that holds the grid takes the focus as it opens: the list opens after it.
      setTimeout(() => openCell(empty.key, firstChoice), 0)
    }
    if (apiRef.current || ref.current?.querySelector('.fw-lg-cards')) go()
    else wantsNew.current = go
  }, [ref, openCell, firstChoice, writer, followOn])
  const settle = useCallback(async (): Promise<NotSavedCells | null> => {
    const api = apiRef.current
    if (api && !api.isDestroyed()) api.stopEditing()
    const field = document.activeElement
    if (field instanceof HTMLInputElement && ref.current?.querySelector('.fw-lg-cards')?.contains(field)) field.blur()
    // The grid says what was typed a tick after its cell ends.
    for (let ticks = 0; ticks < 2; ticks++) await new Promise((resolve) => setTimeout(resolve, 0))
    const left = notSavedRowsOf(await writer.settle(), rowsRef.current)
    if (left.length === 0) return null
    const label = (id: string) => {
      const column = byIdRef.current.get(id)
      return column ? labelOf(column, propsRef.current.layout) : id
    }
    return { words: notSavedWords(left, label, tRef.current), show: () => goTo(left[0]!.key, left[0]!.at) }
  }, [writer, goTo, ref])
  const busy = useCallback(() => {
    const api = apiRef.current
    return writer.busy() || (!!api && !api.isDestroyed() && api.getEditingCells().length > 0)
  }, [writer])
  const say = useCallback((words: string) => setSave({ kind: 'refused', words }), [])
  const note = useCallback((words: string) => setSave(words === '' ? { kind: 'idle' } : { kind: 'note', words }), [])
  const { onDoor } = props
  useEffect(() => {
    onDoor?.({ addLines: writes && withEmpties ? addLines : null, goTo, goToNew, openNew, settle, busy, forget: writer.forget, say, note })
    return () => onDoor?.(null)
  }, [onDoor, writes, withEmpties, addLines, goTo, goToNew, openNew, settle, busy, writer, say, note])

  // ---- the ticked rows: "Take out 3", "Put back 2" ------------------------------------------------------------------------------------
  const [ticked, setTicked] = useState<readonly string[]>([])
  const onSelectionChanged = useCallback((event: { api: GridApi<GridRow<R>> }) => setTicked(event.api.getSelectedNodes().flatMap((node) => (node.data ? [node.data.key] : []))), [])
  const tickedRows = useMemo(() => rows.filter((row) => row.line !== null && ticked.includes(row.key)), [rows, ticked])
  const untick = useCallback(() => {
    setTicked([])
    const api = apiRef.current
    if (api && !api.isDestroyed()) api.deselectAll()
  }, [])
  const ticks = useMemo(() => ({ ticked, onTick: (key: string, on: boolean) => setTicked((before) => (on ? [...before, key] : before.filter((entry) => entry !== key))) }), [ticked])
  const takesOut = writes ? props.actions?.onTakeOutMany : undefined
  const tickedBar = takesOut && tickedRows.length > 0 ? <TickedBar rows={tickedRows} actions={props.actions!} untick={untick} /> : null
  const foot = (
    <>
      <span className="fw-lg-foot">{typeof props.foot === 'function' ? props.foot({ rows: rows.length, empty: rows.filter((row) => row.line === null).length, phone }) : (props.foot ?? (withEmpties ? t('foot.rowsEmpty', { count: rows.length }) : t('foot.rows', { count: rows.length })))}</span>
      {props.footAside}
    </>
  )

  const columnsWords = hidden > 0 ? t('bar.columnsHidden', { count: hidden }) : t('bar.columns')
  const said = (
    <>
      {props.heldWhy ? <span className="fw-lg-quiet">{props.heldWhy}</span> : null}
      {props.onWrite ? <SaveWords save={save} unsaved={unsaved} waitsHere={waitsHere} saved={props.saved === undefined ? t('save.idle') : props.saved} onRetry={writes ? writer.retry : undefined} t={t} /> : null}
    </>
  )
  const toolbarRight = (
    <>
      {said}
      {props.barActs}
      {props.onLayout ? (
        <Button size="sm" variant="secondary" onClick={() => setColumnsOpen(true)}>
          <Columns3 size={14} aria-hidden />
          {columnsWords}
        </Button>
      ) : null}
      {writes && withEmpties ? (
        <Button size="sm" variant="secondary" onClick={addLines}>
          <Plus size={14} aria-hidden />
          {props.ownWords?.addLines ?? t('bar.addLines')}
        </Button>
      ) : null}
    </>
  )
  // A phone: the columns are one icon; "Add lines" stands in the host's foot (design 6), else under the cards.
  const cardsRight = (
    <>
      {said}
      {props.onLayout ? (
        <Button size="sm" variant="secondary" aria-label={columnsWords} onClick={() => setColumnsOpen(true)}>
          <Columns3 size={14} aria-hidden />
        </Button>
      ) : null}
    </>
  )

  return (
    // As high as its rows, and no higher than the room it is given (lines-grid.css): its foot stands right under the last row.
    <div className="fw-lg" ref={ref} onInput={rowGone.typing} role="region" aria-label={props.name} onFocus={onFocus} onBlur={onBlur} style={{ '--fw-lg-rows': Math.max(rows.length, 3) } as CSSProperties}>
      {phone ? (
        <>
          <LineCards rows={rows} columns={shown} labels={Object.fromEntries(shown.map((column) => [column.colId, labelOf(column, layout)]))} writes={writes} onInput={(row, columnId, input) => {
            putFromCard(row, columnId, input)
            followOn(row.key, columnId)
          }} onNew={(row, column, typedWords) => {
            if (column.edit?.kind !== 'list') return
            void column.edit.onNew?.(row, typedWords).then((made) => {
              if (!made) return
              putFromCard(row, column.colId, made)
              followOn(row.key, column.colId)
            })
          }} quick={props.quick ?? null} quickAside={props.quickAside} quickLike={props.quickLike} opens={cardOpens} actions={props.actions} {...(takesOut ? { ticks } : {})} context={context} wordsOfList={(column) => listWordsOf(editorWords, column.edit?.kind === 'list' ? column.edit : {})} title={props.title} count={tickedBar ? t('bar.ticked', { count: tickedRows.length }) : props.count} barAside={tickedBar ?? (props.barActs ? <>{props.barAside}{props.barActs}</> : props.barAside)} toolbarRight={cardsRight} foot={foot} rowTone={props.rowTone} />
          {writes && withEmpties && !props.ownAddLines ? (
            <Button size="sm" variant="secondary" onClick={addLines}>
              <Plus size={14} aria-hidden />
              {props.ownWords?.addLines ?? t('bar.addLines')}
            </Button>
          ) : null}
        </>
      ) : (
        <GridSheet
          density="compact"
          gutter={0}
          toolbar={
            <GridToolbar
              count={
                <span className="fw-lg-bar">
                  {props.title ? <strong className="fw-lg-title">{props.title}</strong> : null}
                  {tickedBar ? <span className="fw-lg-count">{t('bar.ticked', { count: tickedRows.length })}</span> : props.count ? <span className="fw-lg-count">{props.count}</span> : null}
                  {tickedBar ? null : props.barAside}
                </span>
              }
              right={toolbarRight}
            >
              {tickedBar}
            </GridToolbar>
          }
          footer={
            <GridFooterStrip>
              {foot}
              <GridFooterSpacer />
              <ListKeysInfo keys={keys} />
            </GridFooterStrip>
          }
        >
          <NexusGrid<GridRow<R>>
            fill
            rows="two-line"
            {...SHEET_GRID_OPTIONS}
            undoRedoCellEditing={false}
            readOnlyEdit
            rowData={rows}
            columnDefs={columnDefs}
            defaultColDef={defaultColumn}
            focusGridInnerElement={focusGridInnerElement}
            getRowId={getRowId}
            getRowClass={getRowClass}
            rowClassRules={rowClassRules}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            context={context}
            emptyCells="blank"
            loading={props.loading && rows.length === 0}
            emptyState={<EmptyState title={t('empty')} />}
            onGridReady={onGridReady}
            onCellEditRequest={onCellEditRequest}
            onCellEditingStarted={onCellEditingStarted}
            onCellEditingStopped={onCellEditingStopped}
            {...(props.quick ? { onCellClicked } : {})}
            onCellKeyDown={onCellKeyDown}
            onSelectionChanged={onSelectionChanged}
            processDataFromClipboard={processDataFromClipboard}
          />
        </GridSheet>
      )}
      {columnsOpen && props.onLayout ? (
        <ColumnsWindow
          columns={allowed}
          layout={layout}
          onClose={() => setColumnsOpen(false)}
          onSave={(next) => {
            props.onLayout?.(next)
            setColumnsOpen(false)
          }}
          onAddColumn={props.onAddColumn}
          ownWords={props.ownWords}
        />
      ) : null}
    </div>
  )
}

/** The tone of a cell that is not the line's value yet; null: it is. */
const changeToneOf = <R,>(column: LinesGridColumn<R>, row: GridRow<R> | undefined) => (row?.line ? (column.change?.(row.line)?.tone ?? null) : null)

/** The row an element stands in: the grid's own row, or a phone's card; null: none (the bar, the foot). */
const rowKeyAt = (at: Element): string | null => at.closest('.ag-row[row-id]')?.getAttribute('row-id') ?? at.closest('[data-row]')?.getAttribute('data-row') ?? null

/** A list's own words: its New… and Other may have another name ("New address…", "Free row"), and so may what it says when it is empty. */
function listWordsOf(words: ListEditorWords, edit: { readonly newLabel?: string; readonly newHint?: string; readonly otherLabel?: string; readonly noneLabel?: string }): ListEditorWords {
  return { ...words, newLabel: edit.newLabel ?? words.newLabel, newHint: edit.newHint ?? words.newHint, other: edit.otherLabel ?? words.other, none: edit.noneLabel ?? words.none }
}

/**
 * The autosave's words: "Autosave on" or "Saved 14:02" · "Saving…" · a refusal or a note in words (said to a screen reader too). While a
 * row is not saved it never says "Saved"; a row the connection lost goes again with "Try again" (no cell of it is wrong). The row the
 * person is still in, waiting for its next cell, is said quietly ("Type how many pieces of this size.").
 */
export function SaveWords({ save, unsaved, waitsHere, saved, onRetry, t }: { readonly save: SaveState; readonly unsaved: Unsaved; readonly waitsHere: string | null; readonly saved: string | null; readonly onRetry?: () => void; readonly t: (key: string, params?: Record<string, string | number>) => string }): ReactElement | null {
  const refusals = [...unsaved].flatMap(([key, row]) => (row.refusal && key !== waitsHere ? [row.refusal] : []))
  const waits = waitsHere === null ? null : (unsaved.get(waitsHere)?.refusal?.words ?? null)
  const now: SaveState =
    (save.kind === 'idle' || save.kind === 'note') && refusals.length > 0
      ? { kind: 'refused', words: refusals.length === 1 ? refusals[0]!.words : t('save.refusedRows', { count: refusals.length }) }
      : save.kind === 'idle' && waits !== null
        ? { kind: 'waits', words: waits }
        : save
  const words = now.kind === 'refused' || now.kind === 'waits' || now.kind === 'note' ? now.words : now.kind === 'saving' ? t('save.saving') : saved
  if (words === null) return null
  const icon = now.kind === 'saving' || now.kind === 'waits' ? <Hourglass size={12} aria-hidden /> : now.kind === 'refused' ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />
  return (
    <>
      <span className={`fw-lg-save is-${now.kind}`} role="status" aria-live="polite">
        {icon}
        {words}
      </span>
      {now.kind === 'refused' && onRetry && refusals.some((refusal) => refusal.cell === null) ? (
        <Button size="sm" variant="link" onClick={onRetry}>
          {t('save.again')}
        </Button>
      ) : null}
    </>
  )
}
