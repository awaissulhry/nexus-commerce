'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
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
import type { MenuItemDef } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { useT } from '../../i18n/provider'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { useRoomWidth } from '../../order-cells/use-room-width'
import {
  BAND_TONE,
  GRID_KEYS,
  LINES_GRID_NS,
  addEmpties,
  emptiesAfterUse,
  gridRowsOf,
  inputOfEdit,
  isPhoneWidth,
  startEmpties,
  writesSomething,
  type CellInput,
  type GridBand,
  type GridRow,
  type GridRowActions,
  type LinesGridColumn,
  type RowResult,
  type RowWrite,
  type WriteRows,
} from '../model'
import { allowedColumns, hiddenCount, labelOf, shownColumns, type GridLayout } from '../labels'
import { pastePlan, writesOfPaste, type PasteColumn } from '../paste'
import { GridCell, type GridCellContext } from './cells'
import { ListCellEditor, type ListEditorWords } from './ListCellEditor'
import { LineCards } from './LineCards'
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
  /** The foot's words beside the rows count (the price check, still open). */
  readonly foot?: ReactNode
  readonly loading?: boolean
}

/** The grid's context: the cells' words and state, and what was typed in the empty rows (until their lines come back). */
type LinesGridContext = GridCellContext & { readonly typed: ReadonlyMap<string, Readonly<Record<string, CellInput>>> }

type SaveState = { readonly kind: 'idle' | 'saving' | 'saved' } | { readonly kind: 'refused' | 'note'; readonly words: string }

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
  const minted = useRef(0)
  const mint = useCallback(() => `new:${++minted.current}`, [])
  const [empties, setEmpties] = useState<string[]>(() => (withEmpties ? startEmpties(lines.length, mint) : []))
  const keyOfLine = useRef(new Map<string, string>())
  const [typed, setTyped] = useState<ReadonlyMap<string, Readonly<Record<string, CellInput>>>>(() => new Map())
  const rows = useMemo(() => gridRowsOf(lines, idOf, keyOfLine.current, withEmpties ? empties : []), [lines, idOf, empties, withEmpties])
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
  const [refused, setRefused] = useState<ReadonlyMap<string, string>>(() => new Map())
  const chain = useRef<Promise<void>>(Promise.resolve())
  const run = useCallback(
    async (batch: readonly RowWrite[]) => {
      const onWrite = propsRef.current.onWrite
      const meaningful = batch.filter((write) => write.lineId !== null || writesSomething(write))
      if (!onWrite || meaningful.length === 0) return
      setSave({ kind: 'saving' })
      try {
        // A new row's line keeps the row's key from the moment its result is known (before the host draws the line).
        const learn = (result: RowResult) => {
          if (result.ok && meaningful.find((entry) => entry.key === result.key)?.lineId === null) keyOfLine.current.set(result.lineId, result.key)
        }
        const results = await onWrite(meaningful, learn)
        const used: string[] = []
        for (const result of results) {
          if (!result.ok || meaningful.find((entry) => entry.key === result.key)?.lineId !== null) continue
          learn(result)
          used.push(result.key)
        }
        setRefused((before) => {
          const next = new Map(before)
          for (const result of results) {
            if (result.ok) next.delete(result.key)
            else next.set(result.key, result.words)
          }
          return next
        })
        const done = results.filter((result) => result.ok).map((result) => result.key)
        if (done.length > 0) setTyped((before) => new Map([...before].filter(([key]) => !done.includes(key))))
        if (used.length > 0) setEmpties((before) => emptiesAfterUse(before, used, mint))
        const failed = results.filter((result) => !result.ok)
        setSave(failed.length === 0 ? { kind: 'saved' } : { kind: 'refused', words: failed.length === 1 && !failed[0]!.ok ? failed[0]!.words : t('save.refusedRows', { count: failed.length }) })
      } catch {
        setSave({ kind: 'refused', words: t('save.failed') })
      }
    },
    [mint, t],
  )
  const send = useCallback(
    (batch: readonly RowWrite[]) => {
      // What is typed in an empty row shows at once (until the line comes back).
      const fresh = batch.filter((write) => write.lineId === null)
      if (fresh.length > 0)
        setTyped((before) => {
          const next = new Map(before)
          for (const write of fresh) next.set(write.key, { ...(next.get(write.key) ?? {}), ...write.cells })
          return next
        })
      chain.current = chain.current.then(() => run(batch))
    },
    [run],
  )
  const pending = useRef(new Map<string, RowWrite>())
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const queue = useCallback(
    (row: GridRow<R>, columnId: string, input: CellInput) => {
      const before = pending.current.get(row.key)
      pending.current.set(row.key, { key: row.key, lineId: row.line ? idOf(row.line) : null, cells: { ...(before?.cells ?? {}), [columnId]: input } })
      if (timer.current) return
      timer.current = setTimeout(() => {
        timer.current = null
        const batch = [...pending.current.values()]
        pending.current.clear()
        send(batch)
      }, 0)
    },
    [idOf, send],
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
      const { writes: batch, added } = writesOfPaste(plan, rowsRef.current, allowedColumns(current.columns, current.prices), current.idOf, mint)
      if (added.length > 0) setEmpties((before) => [...before, ...added])
      if (batch.length > 0) send(batch)
      if (plan.leftOut.length > 0) setSave({ kind: 'note', words: t('paste.leftOut', { columns: plan.leftOut.join(', ') }) })
      return null
    },
    [mint, pasteColumn, send, t],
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
      more: t('list.more'),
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
  const context = useMemo<LinesGridContext>(() => ({ firstChoice, placeholder: t('cell.choose'), refused, writes, typed }), [firstChoice, t, refused, writes, typed])
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  const columnDefs = useMemo(() => {
    const cellOf = (column: LinesGridColumn<R>): ColDef<GridRow<R>> => {
      const edit = column.edit
      return {
        colId: column.colId,
        headerName: labelOf(column, layout),
        width: column.width ?? 140,
        minWidth: 64,
        ...(column.pinned ? { pinned: column.pinned, lockPinned: true } : {}),
        ...(column.number ? { type: 'rightAligned' } : {}),
        valueGetter: (params) => {
          const row = params.data
          if (!row) return ''
          const now = params.context as LinesGridContext | undefined
          const typedCell = row.line === null ? now?.typed.get(row.key)?.[column.colId] : undefined
          if (typedCell) return typedCell.kind === 'words' ? typedCell.text : typedCell.kind === 'pick' ? typedCell.label : typedCell.kind === 'number' ? (typedCell.value === null || Number.isNaN(typedCell.value) ? '' : String(typedCell.value)) : ''
          return (column.editText ?? column.text)(row.line)
        },
        editable: (params) => {
          const row = params.data
          if (!row || !edit || !writes) return false
          return column.editable ? column.editable(row.line) : true
        },
        ...(edit?.kind === 'list'
          ? {
              cellEditorSelector: (params: { data?: GridRow<R> }) => ({
                component: ListCellEditor,
                params: { options: edit.options(params.data?.line ?? null), words: !!edit.words, offersNew: !!edit.onNew, labels: { ...editorWords, ...(edit.newHint ? { newHint: edit.newHint } : {}) }, label: labelOf(column, layout) },
                popup: true,
                popupPosition: 'under' as const,
              }),
            }
          : { cellEditor: 'agTextCellEditor' }),
        cellRenderer: GridCell,
        cellRendererParams: { gridColumn: column },
        tooltipValueGetter: (params) => {
          const row = params.data
          if (!row) return undefined
          const now = params.context as LinesGridContext | undefined
          const why = now?.refused.get(row.key) ?? (writes && column.editable && !column.editable(row.line) ? column.heldWhy?.(row.line) : null)
          return why ?? undefined
        },
        cellClass: (params) => {
          const row = params.data
          const classes = ['fw-lg-td']
          if (column.number) classes.push('is-num')
          // A cell where a price is typed (Brand price, Factory price): its editor opens in this cell (the money eye, N18).
          if (column.money && row && edit && writes && (column.editable ? column.editable(row.line) : true)) classes.push('fw-money-input')
          if (row && (params.context as LinesGridContext | undefined)?.refused.has(row.key)) classes.push('is-refused')
          return classes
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
    const bands: Array<ColGroupDef<GridRow<R>> | ColDef<GridRow<R>>> = runs.map((run, index) => ({
      groupId: `${run.band}:${index}`,
      headerName: t(`band.${run.band}`),
      headerClass: groupToneClasses(BAND_TONE[run.band]),
      children: run.columns.map(cellOf),
    }))
    const acts = propsRef.current.actions
    if (acts && (acts.onCopy || acts.onTakeOut || acts.onHistory || acts.onAskPrice)) {
      const items = (row: GridRow<R>): MenuItemDef[] => {
        const now = propsRef.current.actions
        if (!row.line || !now) return []
        return [
          ...(now.onCopy ? [{ id: 'copy', label: t('row.copy'), onSelect: () => now.onCopy?.(row) }] : []),
          ...(now.onTakeOut ? [{ id: 'takeOut', label: t('row.takeOut'), onSelect: () => now.onTakeOut?.(row) }] : []),
          ...(now.onHistory ? [{ id: 'history', label: t('row.history'), onSelect: () => now.onHistory?.(row) }] : []),
          ...(now.onAskPrice ? [{ id: 'askPrice', label: t('row.askPrice'), onSelect: () => now.onAskPrice?.(row) }] : []),
        ]
      }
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
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])
  const getRowId = useCallback((params: { data: GridRow<R> }) => params.data.key, [])
  const getRowClass = useCallback((params: { data?: GridRow<R> }) => (params.data && params.data.line === null ? 'fw-lg-row is-empty' : 'fw-lg-row'), [])
  const onGridReady = useCallback((event: GridReadyEvent<GridRow<R>>) => {
    apiRef.current = event.api
  }, [])

  const { ref, value: phone } = useRoomWidth(isPhoneWidth, false)
  const [columnsOpen, setColumnsOpen] = useState(false)
  const keys = useMemo(() => GRID_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(`keys.${entry.id}`) })), [t])
  const hidden = hiddenCount(columns, layout, prices)
  const addLines = () => setEmpties((before) => addEmpties(before, mint))
  const emptyCount = withEmpties ? empties.length : 0

  const toolbarRight = (
    <>
      {props.heldWhy ? <span className="fw-lg-quiet">{props.heldWhy}</span> : null}
      {props.onWrite ? <SaveWords save={save} t={t} /> : null}
      {props.onLayout ? (
        <Button size="sm" variant="secondary" onClick={() => setColumnsOpen(true)}>
          <Columns3 size={14} aria-hidden />
          {hidden > 0 ? t('bar.columnsHidden', { count: hidden }) : t('bar.columns')}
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

  return (
    <div className="fw-lg" ref={ref} role="region" aria-label={props.name}>
      {phone ? (
        <LineCards rows={rows} columns={shown} labels={Object.fromEntries(shown.map((column) => [column.colId, labelOf(column, layout)]))} writes={writes} onInput={(row, columnId, input) => queue(row, columnId, input)} onNew={(row, column, typedWords) => {
            if (column.edit?.kind === 'list') void column.edit.onNew?.(row, typedWords).then((made) => made && queue(row, column.colId, made))
          }} actions={props.actions} editorWords={editorWords} title={props.title} count={props.count} barAside={props.barAside} toolbarRight={toolbarRight} foot={props.foot} />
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
              <span>{emptyCount > 0 ? t('foot.rowsEmpty', { count: rows.length }) : t('foot.rows', { count: rows.length })}</span>
              {props.foot ? <span className="fw-lg-foot">{props.foot}</span> : null}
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

/** The autosave's words: "Autosave on" · "Saving…" · "Saved" · a refusal or a note in words (said to a screen reader too). */
function SaveWords({ save, t }: { readonly save: SaveState; readonly t: (key: string, params?: Record<string, string | number>) => string }): ReactElement {
  const bad = save.kind === 'refused'
  const icon = save.kind === 'saving' ? <Hourglass size={12} aria-hidden /> : bad ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />
  const words = save.kind === 'refused' || save.kind === 'note' ? save.words : t(`save.${save.kind}`)
  return (
    <span className={`fw-lg-save is-${save.kind}`} role="status" aria-live="polite">
      {icon}
      {words}
    </span>
  )
}
