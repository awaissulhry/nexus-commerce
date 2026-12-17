'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from 'react'
import { Check, Columns3, Hourglass, Plus, TriangleAlert } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { EmptyState } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSheet,
  GridToolbar,
  LoadedRowsSelectionHeader,
  NexusGrid,
  SHEET_GRID_OPTIONS,
  actionsColumn,
  gridGeometry,
  groupToneClasses,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
} from '@nexus/ui/grid'
import { WithMessages } from '../../../record-panels/i18n'
import { useT } from '../../i18n/provider'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { useRoomWidth } from '../../order-cells/use-room-width'
import {
  BAND_TONE,
  GRID_KEYS,
  LINES_GRID_NS,
  addEmpties,
  afterAnswers,
  emptiesAfterUse,
  gridRowsOf,
  inputOfEdit,
  isPhoneWidth,
  newRowKey as mint,
  startEmpties,
  typedInto,
  withRefused,
  writesSomething,
  type CellInput,
  type GridBand,
  type GridRow,
  type GridRowActions,
  type LinesGridColumn,
  type RowWrite,
  type Unsaved,
  type WriteRows,
} from '../model'
import { allowedColumns, hiddenCount, labelOf, shownColumns, type GridLayout } from '../labels'
import { pastePlan, writesOfPaste, type PasteColumn } from '../paste'
import { GridCell, refusalOf, typedText, type GridCellContext } from './cells'
import { ListCellEditor, type ListEditorWords } from './ListCellEditor'
import { ChipsCellEditor } from './ChipsCellEditor'
import { LineCards, rowMenuOf } from './LineCards'
import { ColumnsWindow } from './ColumnsWindow'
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
  readonly layout: GridLayout
  readonly onLayout?: (next: GridLayout) => void
  /** "Add a column…" in the Columns window (the customer's own columns). */
  readonly onAddColumn?: () => void
  /** Empty rows to type in (a draft); false: only the lines (a read). Default: with `onWrite`. */
  readonly emptyRows?: boolean
  /** The bar: the title, its count words and what stands beside them ("Prices: 2 differ…"). */
  readonly title?: ReactNode
  readonly count?: ReactNode
  readonly barAside?: ReactNode
  /** The bar's words while everything is saved ("Saved 14:02"); null: nothing to say yet; absent: "Autosave on". */
  readonly saved?: string | null
  /** The foot's words, or how to say them of the rows there are (absent: how many rows, and that empty rows are never sent); `footAside`: what stands after them. */
  readonly foot?: ReactNode | ((rows: { readonly rows: number; readonly empty: number }) => ReactNode)
  readonly footAside?: ReactNode
  /** The grid hands the host its doors: "Add lines" (a phone's foot draws it; null: nothing may be added now) and "go to this cell". */
  readonly onDoor?: (door: LinesGridDoor | null) => void
  /** Keys the host answers itself, beside the grid's own in the foot's ⓘ ("⌘ Enter  Send to the factory"). */
  readonly moreKeys?: readonly { readonly keys: readonly string[]; readonly does: string }[]
  readonly loading?: boolean
}

/** What the host may ask of the grid. */
export interface LinesGridDoor {
  readonly addLines: (() => void) | null
  readonly goTo: (rowKey: string, columnId: string) => void
}

type SaveState = { readonly kind: 'idle' | 'saving' } | { readonly kind: 'refused' | 'note'; readonly words: string }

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
  const rows = useMemo(() => gridRowsOf(lines, idOf, withEmpties ? empties : []), [lines, idOf, empties, withEmpties])
  const rowsRef = useRef(rows)
  rowsRef.current = rows

  // ---- the columns --------------------------------------------------------------------------------------------------------------
  const allowed = useMemo(() => allowedColumns(columns, prices), [columns, prices])
  const shown = useMemo(() => shownColumns(columns, layout, prices), [columns, layout, prices])
  const byId = useMemo(() => new Map(allowed.map((column) => [column.colId, column])), [allowed])
  const byIdRef = useRef(byId)
  byIdRef.current = byId

  // ---- writing: one write per tick (a typed cell, a range cleared or filled), one per paste; in order ---------------------------
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  // What is typed and not saved yet, by row (a ref beside the state: the writes run one after the other, outside a render).
  const [unsaved, setUnsavedState] = useState<Unsaved>(() => new Map())
  const unsavedRef = useRef(unsaved)
  const setUnsaved = useCallback((next: Unsaved) => {
    unsavedRef.current = next
    setUnsavedState(next)
  }, [])
  const chain = useRef<Promise<void>>(Promise.resolve())
  const run = useCallback(
    async (batch: readonly RowWrite[]) => {
      const onWrite = propsRef.current.onWrite
      const isLine = (key: string) => rowsRef.current.some((row) => row.key === key && row.line !== null)
      const writes = withRefused(batch, unsavedRef.current).filter((write) => isLine(write.key) || writesSomething(write))
      if (!onWrite || writes.length === 0) return
      setSave({ kind: 'saving' })
      try {
        const results = await onWrite(writes)
        setUnsaved(afterAnswers(unsavedRef.current, writes, results))
        // An empty row whose write was saved is a line now: the host gives it back under the row's own key.
        const saved = results.filter((result) => result.ok).map((result) => result.key)
        setEmpties((before) => (before.some((key) => saved.includes(key)) ? emptiesAfterUse(before, saved, mint) : before))
        const failed = results.flatMap((result) => (result.ok ? [] : [result.words]))
        setSave(failed.length === 0 ? { kind: 'idle' } : { kind: 'refused', words: failed.length === 1 ? failed[0]! : t('save.refusedRows', { count: failed.length }) })
      } catch {
        setUnsaved(afterAnswers(unsavedRef.current, writes, writes.map((write) => ({ key: write.key, ok: false, cell: null, words: t('save.failed') }))))
        setSave({ kind: 'refused', words: t('save.failed') })
      }
    },
    [setUnsaved, t],
  )
  const send = useCallback(
    (batch: readonly RowWrite[]) => {
      setUnsaved(typedInto(unsavedRef.current, batch)) // what is typed shows at once, until its write is answered
      chain.current = chain.current.then(() => run(batch))
    },
    [run, setUnsaved],
  )
  const pending = useRef(new Map<string, RowWrite>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queue = useCallback(
    (row: GridRow<R>, columnId: string, input: CellInput) => {
      pending.current.set(row.key, { key: row.key, cells: { ...(pending.current.get(row.key)?.cells ?? {}), [columnId]: input } })
      if (timer.current) return
      timer.current = setTimeout(() => {
        timer.current = null
        const batch = [...pending.current.values()]
        pending.current.clear()
        send(batch)
      }, 0)
    },
    [send],
  )
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])

  const onCellEditRequest = useCallback(
    (event: { data?: GridRow<R>; column?: { getColId(): string }; newValue?: unknown }) => {
      const row = event.data
      const column = event.column ? byIdRef.current.get(event.column.getColId()) : undefined
      if (!row || !column?.edit) return
      const options = column.edit.kind === 'list' ? column.edit.options(row.line) : []
      const input = inputOfEdit(event.newValue, column.edit, options)
      if (input.kind === 'new') {
        if (column.edit.kind === 'list') void column.edit.onNew?.(row, input.typed).then((made) => made && queue(row, column.colId, made))
        return
      }
      queue(row, column.colId, input)
    },
    [queue],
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
      const { writes: batch, added, leftOut } = writesOfPaste(plan, rowsRef.current, allowedColumns(current.columns, current.prices), mint)
      if (added.length > 0) setEmpties((before) => [...before, ...added])
      if (batch.length > 0) send(batch)
      const names = [...plan.leftOut, ...new Set(leftOut.map((entry) => { const column = byIdRef.current.get(entry.column); return column ? labelOf(column, current.layout) : entry.column }))]
      if (names.length > 0) chain.current = chain.current.then(() => setSave((now) => (now.kind === 'refused' ? now : { kind: 'note', words: t('paste.leftOut', { columns: names.join(', ') }) })))
      return null
    },
    [pasteColumn, send, t],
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
    }),
    [t],
  )

  const firstChoice = shown.find((column) => column.edit?.kind === 'list')?.colId ?? null
  const shownIds = useMemo(() => new Set(shown.map((column) => column.colId)), [shown])
  const context = useMemo<GridCellContext>(() => ({ firstChoice, placeholder: t('cell.choose'), notSaved: (words: string) => t('cell.notSaved', { words }), unsaved, shown: shownIds, writes }), [firstChoice, t, unsaved, shownIds, writes])
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  const columnDefs = useMemo(() => {
    const cellOf = (column: LinesGridColumn<R>, startsBand: boolean): ColDef<GridRow<R>> => {
      const edit = column.edit
      return {
        colId: column.colId,
        headerName: labelOf(column, layout),
        // The columns between the pinned ones share the room that is left (design 1: the grid ends at the window's edge), never narrower than theirs.
        ...(column.pinned ? { width: column.width ?? 140, minWidth: 64, pinned: column.pinned, lockPinned: true } : { flex: column.width ?? 140, minWidth: column.width ?? 140 }),
        ...(column.number ? { type: 'rightAligned' } : {}),
        valueGetter: (params) => {
          const row = params.data
          if (!row) return ''
          const typedCell = (params.context as GridCellContext | undefined)?.unsaved.get(row.key)?.cells[column.colId]
          return typedCell ? typedText(typedCell) : (column.editText ?? column.text)(row.line)
        },
        editable: (params) => {
          const row = params.data
          if (!row || !edit || !writes) return false
          return column.editable ? column.editable(row.line) : true
        },
        ...(edit?.kind === 'list'
          ? {
              cellEditorSelector: (params: { data?: GridRow<R> }) => {
                const line = params.data?.line ?? null
                const label = labelOf(column, layout)
                return edit.chips
                  ? { component: ChipsCellEditor, params: { options: edit.options(line), more: edit.chips.more(line), title: edit.chips.title(line), ownWords: edit.chips.ownWords, ownWordsHint: edit.chips.ownWordsHint, foot: edit.chips.foot, label }, popup: true, popupPosition: 'under' as const }
                  : { component: ListCellEditor, params: { options: edit.options(line), words: !!edit.words, offersNew: !!edit.onNew, labels: listWordsOf(editorWords, edit), label }, popup: true, popupPosition: 'under' as const }
              },
            }
          : { cellEditor: 'agTextCellEditor' }),
        cellRenderer: GridCell,
        cellRendererParams: { gridColumn: column },
        // Why a cell is refused or held is said by the cell itself (GridCell: the design system's tooltip and words for a screen reader).
        cellClass: ['fw-lg-td', ...(column.number ? ['is-num'] : []), ...(startsBand ? ['is-bandstart'] : [])],
        ...(startsBand ? { headerClass: 'is-bandstart' } : {}),
        cellClassRules: {
          'nds-cell-is-invalid': (params) => refusalOf(params.data, column.colId, params.context as GridCellContext | undefined) !== null,
          // A cell where a price is typed (Brand price, Factory price): its editor opens in this cell (the money eye, N18).
          'fw-money-input': (params) => !!column.money && !!params.data && !!edit && writes && (column.editable ? column.editable(params.data.line) : true),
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
          headerName: at === 0 ? t(`band.${run.band}`) : '',
          headerClass: groupToneClasses(BAND_TONE[run.band], at === 0),
          children: part.map((column, place) => cellOf(column, place === 0 && at === 0 && index > 0)),
        })),
    )
    const acts = propsRef.current.actions
    if (acts && (acts.onCopy || acts.onTakeOut || acts.onHistory || acts.onAskPrice)) {
      const items = (row: GridRow<R>) => rowMenuOf(row, propsRef.current.actions, t)
      bands.push({ groupId: 'act', headerName: '', headerClass: groupToneClasses('slate'), children: [actionsColumn<GridRow<R>>({ items, menuLabel: () => t('row.more'), prefsLabel: t('row.actions') })] })
    }
    return bands
    // The cells read the typed words and the refusals from the grid's context (set below): a write never rebuilds the columns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, layout, writes, editorWords, t])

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
  const onGridReady = useCallback((event: GridReadyEvent<GridRow<R>>) => {
    apiRef.current = event.api
  }, [])

  const { ref, value: phone } = useRoomWidth(isPhoneWidth, false)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const keys = useMemo(() => [...GRID_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(`keys.${entry.id}`) })), ...(props.moreKeys ?? []).map((entry) => ({ keys: [...entry.keys], does: entry.does }))], [t, props.moreKeys])
  const hidden = hiddenCount(columns, layout, prices)
  const addLines = useCallback(() => setEmpties((before) => addEmpties(before, mint)), [])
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
  const { onDoor } = props
  useEffect(() => {
    onDoor?.({ addLines: writes && withEmpties ? addLines : null, goTo })
    return () => onDoor?.(null)
  }, [onDoor, writes, withEmpties, addLines, goTo])
  const foot = (
    <>
      <span className="fw-lg-foot">{typeof props.foot === 'function' ? props.foot({ rows: rows.length, empty: rows.filter((row) => row.line === null).length }) : (props.foot ?? (withEmpties ? t('foot.rowsEmpty', { count: rows.length }) : t('foot.rows', { count: rows.length })))}</span>
      {props.footAside}
    </>
  )

  const columnsWords = hidden > 0 ? t('bar.columnsHidden', { count: hidden }) : t('bar.columns')
  const said = (
    <>
      {props.heldWhy ? <span className="fw-lg-quiet">{props.heldWhy}</span> : null}
      {props.onWrite ? <SaveWords save={save} saved={props.saved === undefined ? t('save.idle') : props.saved} t={t} /> : null}
    </>
  )
  const toolbarRight = (
    <>
      {said}
      {props.onLayout ? (
        <Button size="sm" variant="secondary" onClick={() => setColumnsOpen(true)}>
          <Columns3 size={14} aria-hidden />
          {columnsWords}
        </Button>
      ) : null}
      {writes && withEmpties ? (
        <Button size="sm" variant="secondary" onClick={addLines}>
          <Plus size={14} aria-hidden />
          {t('bar.addLines')}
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
    <div className="fw-lg" ref={ref} role="region" aria-label={props.name} style={{ '--fw-lg-rows': Math.max(rows.length, 3) } as CSSProperties}>
      {phone ? (
        <>
          <LineCards rows={rows} columns={shown} labels={Object.fromEntries(shown.map((column) => [column.colId, labelOf(column, layout)]))} writes={writes} onInput={(row, columnId, input) => queue(row, columnId, input)} onNew={(row, column, typedWords) => {
            if (column.edit?.kind === 'list') void column.edit.onNew?.(row, typedWords).then((made) => made && queue(row, column.colId, made))
          }} actions={props.actions} context={context} wordsOfList={(column) => listWordsOf(editorWords, column.edit?.kind === 'list' ? column.edit : {})} title={props.title} count={props.count} barAside={props.barAside} toolbarRight={cardsRight} foot={foot} />
          {writes && withEmpties && !onDoor ? (
            <Button size="sm" variant="secondary" onClick={addLines}>
              <Plus size={14} aria-hidden />
              {t('bar.addLines')}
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
                  {props.count ? <span className="fw-lg-count">{props.count}</span> : null}
                  {props.barAside}
                </span>
              }
              right={toolbarRight}
            />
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
            defaultColDef={DEFAULT_COLUMN as ColDef<GridRow<R>>}
            getRowId={getRowId}
            getRowClass={getRowClass}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            context={context}
            emptyCells="blank"
            loading={props.loading && rows.length === 0}
            emptyState={<EmptyState title={t('empty')} />}
            onGridReady={onGridReady}
            onCellEditRequest={onCellEditRequest}
            onCellKeyDown={onCellKeyDown}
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
        />
      ) : null}
    </div>
  )
}

/** A list's own words: its New… may have another name ("New address…") and hint. */
function listWordsOf(words: ListEditorWords, edit: { readonly newLabel?: string; readonly newHint?: string }): ListEditorWords {
  return { ...words, ...(edit.newLabel !== undefined ? { newLabel: edit.newLabel } : {}), ...(edit.newHint !== undefined ? { newHint: edit.newHint } : {}) }
}

/** The autosave's words: "Autosave on" or "Saved 14:02" · "Saving…" · a refusal or a note in words (said to a screen reader too). */
function SaveWords({ save, saved, t }: { readonly save: SaveState; readonly saved: string | null; readonly t: (key: string, params?: Record<string, string | number>) => string }): ReactElement | null {
  const words = save.kind === 'refused' || save.kind === 'note' ? save.words : save.kind === 'saving' ? t('save.saving') : saved
  if (words === null) return null
  const icon = save.kind === 'saving' ? <Hourglass size={12} aria-hidden /> : save.kind === 'refused' ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />
  return (
    <span className={`fw-lg-save is-${save.kind}`} role="status" aria-live="polite">
      {icon}
      {words}
    </span>
  )
}
