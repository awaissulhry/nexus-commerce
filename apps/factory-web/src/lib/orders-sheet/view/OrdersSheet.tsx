'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Hourglass, Lock, TriangleAlert } from 'lucide-react'
import { Banner, EmptyState, MetricStrip, Tabs } from '@nexus/ui/components'
import {
  GridFooterSpacer,
  GridFooterStrip,
  GridSheet,
  GridToolbar,
  LoadedRowsSelectionHeader,
  NexusGrid,
  SHEET_GRID_OPTIONS,
  gridGeometry,
  groupToneClasses,
  selectEditor,
  type ColDef,
  type ColGroupDef,
  type GridApi,
  type GridReadyEvent,
  type IRowNode,
  type ICellRendererParams,
} from '@nexus/ui/grid'
import { WithMessages } from '../../../record-panels/i18n'
import { useLocale, useT } from '../../i18n/provider'
import { formatNumber } from '../../i18n/format'
import { shortWhenOf } from '../../change-log/model' // owr-s2-15: "last change 26/11 07:40" (the day and the time)
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { onOwnControl, type ListKey } from '../../../list-frame/model'
import { letRowsStand } from '../../grid-fit/rows-stand'
import { useOneStop } from '../../one-stop/one-stop'
import { useRoomWidth } from '../../order-cells/use-room-width'
import { ORDER_LIFE_NS } from '../../order-cells/words'
import { departmentToneClass, fixedDepartments, type Department } from '../../department/model'
import '../../department/department.css'
import type { GridTone, OrdersSheetProps, SheetColumnId } from '../model'
import {
  COLUMN_GROUP,
  COLUMN_WIDTH,
  GROUP_TONE,
  IDENTITY_WIDTH,
  NEW_ROW_TYPEABLE,
  NUMBER_COLUMNS,
  OTHER_WORDS,
  SHEET_KEYS,
  SHEET_NS,
  TOTALS_ROW,
  askOf,
  cellValueOf,
  commitOf,
  groupsOf,
  hasTwoButtons,
  heldWhyOf,
  isPhoneRoom,
  isUnreadRow,
  mayType,
  pickable,
  saveStateOf,
  sheetRowsOf,
  takesWords,
  targetOf,
  totalsOf,
  type DataColumnId,
  type SaveState,
  type SheetGroup,
  type SheetRow,
} from '../rows'
import { widthsForRoom, type RoomColumnId } from '../room'
import { IdentityCell, ValueCell, actColumnOf, type SheetContext } from './SheetCells'
import { DayCellEditor } from './DayCellEditor' // owr-s5-f1011 (row 38): "Wanted for" picks a day
import { SheetCards } from './SheetCards'
import { BulkBand } from './BulkBand'
import '../orders-sheet.css'

/**
 * owb-of3 step 1 — THE ORDERS SHEET (design § 5b, § 5c, § 5h, § 5zi, § 5zj A): ONE part for the office (kind `office`) and the
 * customer's portal (kind `portal`, S1 po7), on the design system's NexusGrid like the Product Edit Studio's grid: a coloured strip
 * of column groups · a pinned first column (chevron, P / C, the picture button, the number as a door, the department, + a piece, the
 * bin on a draft) · P rows (the order) and C rows (each line) · the active cell's ring · cells that save themselves (L2) · a totals
 * row · the foot (rows · Live · last change · the lock sentence · ONE ⓘ with the keys). Every column resizes. On a phone (its own room
 * under 640 px): cards, never the grid. The part has no fetch and knows no route: the door maps its read into the props, answers
 * every typed cell (`onCommit`) and opens every door (`onOpen(target)`); the pictures come from `SheetPicturesProvider`.
 */
export function OrdersSheet(props: OrdersSheetProps) {
  return (
    <WithMessages namespaces={[SHEET_NS, ORDER_LIFE_NS, 'lists', 'department', 'record-picture', 'product-cell', 'products']}>
      <Sheet {...props} />
    </WithMessages>
  )
}

/** A tile's tone as the strip's small dot (the design system's colour of that tone). */
const ACCENT: Readonly<Record<GridTone, string>> = Object.freeze({ neutral: 'var(--nds-text-3)', info: 'var(--nds-info)', success: 'var(--nds-success)', warning: 'var(--nds-warning)', danger: 'var(--nds-danger)' })

/** The totals row, pinned under the rows (one array, so the grid never draws it again for nothing). */
const PINNED_BOTTOM: SheetRow[] = [TOTALS_ROW]

const DEFAULT_COLUMN: ColDef<SheetRow> = { sortable: false, resizable: true, suppressMovable: true, filter: false, suppressHeaderMenuButton: true, suppressHeaderContextMenu: true }

function Sheet(props: OrdersSheetProps) {
  const t = useT(SHEET_NS)
  const lists = useT('lists')
  const say = useT('department')
  const locale = useLocale()
  const { kind, orders, columns } = props
  const said = orders.length === 0 && !props.loading ? props.empty : undefined // N33
  const withNew = !!props.onNewOrder && !said
  const propsRef = useRef(props)
  propsRef.current = props
  // owr-s1-f4a (F4 row 10): the product cell's editor — the door's product list as the DS select panel (no "clear" row: its placeholder
  // is the line as written, nothing picked), else typing.
  const productEditorOf = useCallback((params: { data?: SheetRow }) => {
    const row = params.data
    const pick = row && row.kind === 'C' && row.line && row.order ? (propsRef.current.productPick?.(row.line, row.order) ?? null) : null
    if (!pick) return { component: 'agTextCellEditor' }
    const editor = selectEditor(pick.options.map((option) => ({ value: option.value, label: option.label })))
    return { component: editor.cellEditor, params: { ...editor.cellEditorParams, placeholder: pick.placeholder }, popup: true, popupPosition: 'under' as const }
  }, [])
  // owr-s5-f1011 (plan-S2 F10 row 38; prototype sheet.js:98 + :117): a line's material cell whose door gives its leathers picks from "Not
  // decided yet" (value '') + them — the DS select panel; every other material cell types as before. The lead's addition: a line that takes
  // words too (not a catalogue line) has a last option "Other…" — it opens the same cell for typing (`wordsKey`: that one edit types).
  const wordsKey = useRef<string | null>(null)
  const leatherEditorOf = useCallback(
    (params: { data?: SheetRow }) => {
      const row = params.data
      const line = row?.kind === 'C' ? row.line : null
      const leather = line?.leather
      if (!row || !line || !leather) return { component: 'agTextCellEditor' }
      if (wordsKey.current === row.key) {
        wordsKey.current = null
        return { component: 'agTextCellEditor' }
      }
      const other = takesWords(line) ? [{ value: OTHER_WORDS, label: t('part.otherWords') }] : []
      const editor = selectEditor([...leather.options.map((name) => ({ value: name, label: name })), ...other], t('part.notDecided'))
      return { component: editor.cellEditor, params: editor.cellEditorParams, popup: true, popupPosition: 'under' as const }
    },
    [t],
  )
  /** "Other…" picked: the same cell opens again for typing (the select's edit has ended; AG starts the next one). */
  const typeWords = useCallback((rowKey: string) => {
    wordsKey.current = rowKey
    setTimeout(() => {
      const api = apiRef.current
      const node = api && !api.isDestroyed() ? api.getRowNode(rowKey) : null
      if (api && node && node.rowIndex !== null) api.startEditingCell({ rowIndex: node.rowIndex, colKey: 'material' })
      else wordsKey.current = null
    }, 0)
  }, [])
  // owr-s5-f1011 (row 38; prototype sheet.js:69, :80, :120): "Wanted for" picks its day (both doors), in a popup under the cell.
  const dayEditorOf = useCallback(() => ({ component: DayCellEditor, params: { label: t('part.col.wanted') }, popup: true, popupPosition: 'under' as const }), [t])
  const apiRef = useRef<GridApi<SheetRow> | null>(null)
  const { ref, value: phone } = useRoomWidth(isPhoneRoom, false)
  useOneStop(ref, () => !!apiRef.current && !apiRef.current.isDestroyed() && apiRef.current.getEditingCells().length > 0)

  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set())
  const [selected, setSelected] = useState<readonly string[]>([])
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const selectedSet = useMemo(() => new Set(selected), [selected])

  const rows = useMemo(() => sheetRowsOf(orders, shut, withNew), [orders, shut, withNew])
  const totals = useMemo(() => totalsOf(orders, selectedSet), [orders, selectedSet])
  const departments = useMemo(() => new Map(fixedDepartments(say).map((dept) => [dept.no, dept])), [say])
  const department = useCallback((no: number): Department | null => departments.get(no) ?? null, [departments])

  // A selected order that left the page leaves the selection too.
  useEffect(() => {
    const keys = new Set(orders.map((order) => order.key))
    setSelected((current) => (current.every((key) => keys.has(key)) ? current : current.filter((key) => keys.has(key))))
  }, [orders])

  const onToggle = useCallback((orderKey: string) => {
    setShut((current) => {
      const next = new Set(current)
      if (next.has(orderKey)) next.delete(orderKey)
      else next.add(orderKey)
      return next
    })
  }, [])
  const onOpen = useCallback((target: string) => propsRef.current.onOpen(target), [])
  const onNewOrderAt = useCallback((column: SheetColumnId) => {
    void propsRef.current.onNewOrder?.({ column, value: '' })
  }, [])

  // owr-s5-f1011 (row 39): a size file picked with a line's paperclip goes to the door (none: no paperclip is drawn).
  const sizeFileOf = props.onSizeFile
  const onSizeFile = useMemo(() => (sizeFileOf ? (lineKey: string, file: File) => propsRef.current.onSizeFile?.(lineKey, file) : undefined), [sizeFileOf])
  const context = useMemo<SheetContext>(() => ({ kind, withNew, shut, totals, t, locale, department, onToggle, onOpen, onNewOrder: onNewOrderAt, ...(onSizeFile ? { onSizeFile } : {}) }), [kind, withNew, shut, totals, t, locale, department, onToggle, onOpen, onNewOrderAt, onSizeFile])
  // The cells read the context again when it changes (AG re-reads it only when told).
  useEffect(() => {
    const api = apiRef.current
    if (!api || api.isDestroyed()) return
    api.setGridOption('context', context)
    api.refreshCells({ force: true, suppressFlash: true })
  }, [context])

  // ---- typing: ONE commit per typed cell, its answer in the autosave state ------------------------------------------------------
  const commit = useCallback(
    async (row: SheetRow, column: SheetColumnId, raw: string) => {
      const current = propsRef.current
      // owr-s5-f1011 (row 38): "Other…" writes nothing — it opens the cell for the words.
      if (column === 'material' && raw === OTHER_WORDS && row.kind === 'C') {
        typeWords(row.key)
        return
      }
      const plan = commitOf(row, column, raw, current.kind, !!current.onNewOrder)
      if (plan.kind === 'none') return
      if (plan.kind === 'refused') {
        setSave({ kind: 'refused', words: t(`part.refused.${plan.why}`) })
        return
      }
      setSave({ kind: 'saving' })
      try {
        if (plan.kind === 'new') {
          await current.onNewOrder?.(plan.seed)
          setSave({ kind: 'saved' })
          return
        }
        setSave(saveStateOf(await current.onCommit(plan.commit)))
      } catch {
        setSave({ kind: 'refused', words: t('part.refused.failed') })
      }
    },
    [t, typeWords],
  )
  const onCellEditRequest = useCallback(
    (event: { data?: SheetRow; column?: { getColId(): string }; newValue?: unknown }) => {
      const id = event.column?.getColId() as SheetColumnId | undefined
      if (!event.data || !id || !(id in COLUMN_GROUP)) return
      void commit(event.data, id, event.newValue === null || event.newValue === undefined ? '' : String(event.newValue))
    },
    [commit],
  )
  // Enter on a cell that is a door (not one to type in): the door opens.
  const onCellKeyDown = useCallback((event: { data?: SheetRow; column?: { getColId(): string }; event?: Event | null }) => {
    const key = (event.event as KeyboardEvent | undefined)?.key
    const row = event.data
    const id = event.column?.getColId()
    if (key !== 'Enter' || !row || onOwnControl(event.event?.target as Element | null | undefined)) return
    if (row.kind === 'N' && (id === 'identity' || id === 'customer') && propsRef.current.kind === 'office') onNewOrderAt('customer')
    else if (row.kind === 'P' && row.order && (id === 'identity' || id === 'where')) propsRef.current.onOpen(`open:${row.order.key}`)
  }, [onNewOrderAt])

  // ---- the columns: the strip's bands, the pinned first column, one renderer per data column ---------------------------------------
  const columnDefs = useMemo(() => {
    const identity: ColDef<SheetRow> = {
      colId: 'identity',
      // owr-s2-15 (look round 2, S2-2; prototype sheet.js:169 `<th class="ci">Order</th>`): "Order" under the strip in both doors (the strip
      // says "Your orders" / "Orders").
      headerName: t('part.head.order'),
      pinned: 'left',
      lockPinned: true,
      width: IDENTITY_WIDTH[kind],
      minWidth: 200,
      editable: false,
      cellRenderer: IdentityCell,
      cellClass: 'fw-osh-cell-id',
    }
    const dataColumn = (id: DataColumnId): ColDef<SheetRow> => ({
      colId: id,
      headerName: t(`part.col.${id}`),
      width: COLUMN_WIDTH[id],
      minWidth: 64,
      // The chips take the lines they need and the row grows to them: none is cut, none runs under the pinned buttons.
      ...(id === 'news' ? { autoHeight: true } : {}),
      valueGetter: (params) => (params.data ? cellValueOf(params.data, id) : ''),
      editable: (params) => !!params.data && mayType(params.data, id, kind, withNew),
      cellEditor: 'agTextCellEditor',
      // owr-s1-f4a (F4 row 10; prototype sheet.js:118): a line's product cell the door gives a product list picks from it (the DS select
      // panel, no "clear" row: the placeholder is the line as written); every other cell types as before.
      ...(id === 'what' ? { cellEditorSelector: productEditorOf } : {}),
      // owr-s5-f1011 (row 38): the leather select on a line's material, the day picker on "Wanted for".
      ...(id === 'material' ? { cellEditorSelector: leatherEditorOf } : {}),
      ...(id === 'wanted' ? { cellEditorSelector: dayEditorOf } : {}),
      cellRenderer: ValueCell,
      cellRendererParams: { sheetColumn: id },
      tooltipValueGetter: (params) => {
        const why = params.data ? heldWhyOf(params.data, id, kind) : null
        return why ? t(`part.held.${why}`) : undefined
      },
      cellClass: (params) => {
        const row = params.data
        const classes = ['fw-osh-cell']
        if (NUMBER_COLUMNS.has(id)) classes.push('fw-osh-cell-num')
        if (row && mayType(row, id, kind, withNew)) classes.push('fw-osh-cell-ed')
        if (row && askOf(row, id)) classes.push('fw-osh-cell-asked')
        return classes
      },
    })
    const bands: Array<ColGroupDef<SheetRow>> = [
      { groupId: 'identity-band' /* owb-of-lm11: not the column's id (AG warned: 'identity' already in use) */, headerName: t(kind === 'portal' ? 'part.group.yours' : 'part.group.orders'), headerClass: groupToneClasses('slate'), children: [identity] },
      ...groupsOf(columns).map(({ group, columns: ids }: { group: SheetGroup; columns: DataColumnId[] }) => ({
        groupId: `${group}:${ids[0]}`,
        headerName: t(`part.group.${group}`),
        headerClass: groupToneClasses(GROUP_TONE[group]),
        children: ids.map(dataColumn),
      })),
    ]
    // owb-of-lm1: the door's own columns after Details (in Details' band; without Details, a band of their own after the others).
    const extras = (props.extraColumns ?? []).map(
      (extra): ColDef<SheetRow> => ({
        colId: `extra:${extra.id}`,
        headerName: extra.words,
        width: 160,
        minWidth: 64,
        editable: false,
        valueGetter: (params) => (params.data?.kind === 'P' && params.data.order ? (extra.valueOf(params.data.order.key) ?? '') : ''),
        cellRenderer: ExtraCell,
        cellClass: 'fw-osh-cell',
      }),
    )
    if (extras.length > 0) {
      const at = bands.findIndex((band) => band.children.some((child) => 'colId' in child && child.colId === 'details'))
      if (at >= 0) bands[at] = { ...bands[at]!, children: [...bands[at]!.children, ...extras] }
      else bands.push({ groupId: 'extra', headerName: '', headerClass: groupToneClasses('slate'), children: extras })
    }
    // owr-s2-40 (BASE's ask 2026-12-01 09:36, #2478; prototype v2.css:436-441 `.sheet thead tr.heads th`): the column names are PLAIN —
    // no group tint, no step in, no 2 px group edge on a name (was the grid kit's group classes on every name); the strip's bands
    // keep their tone (its 2 px line under each band: shell/base.css).
    // N12 (the Owner 2026-12-17: "the buttons are cropped … pinned to the right, with proper width"): the act column is the design
    // system's actionsColumn after the bands — last, pinned right, as wide as its buttons (was a data column of 124 px that cut them).
    // N12 (the Owner, 2026-12-17): the row's buttons are never hidden — the act column is always drawn, last and pinned right (a
    // Customise pick or an old saved pick cannot take it away; both doors' Customise list it locked at the right edge).
    return [...bands, actColumnOf(kind, t, onOpen)]
  }, [columns, kind, t, withNew, props.extraColumns, productEditorOf, leatherEditorOf, dayEditorOf, onOpen])

  const rowSelection = useMemo(
    () =>
      ({
        mode: 'multiRow',
        checkboxes: (params: { data?: SheetRow }) => pickable(params.data),
        headerCheckbox: false,
        enableClickSelection: false,
        isRowSelectable: (node: IRowNode<SheetRow>) => pickable(node.data),
      }) as const,
    [],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: LoadedRowsSelectionHeader, headerName: lists('selectAll'), pinned: 'left' as const }), [lists])

  // ---- a row another person changed flashes (the door names it) --------------------------------------------------------------------
  const flashKeys = props.live?.flashKeys
  const flashRef = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    flashRef.current = new Set(flashKeys ?? [])
    const api = apiRef.current
    if (!api || api.isDestroyed() || !flashKeys || flashKeys.length === 0) return
    const nodes = flashKeys.flatMap((key) => {
      const node = api.getRowNode(key)
      return node ? [node] : []
    })
    if (nodes.length > 0) api.redrawRows({ rowNodes: nodes })
  }, [flashKeys])
  // N15 (Session 3 PR 2): the order's own row is bold on a soft tint while something is new for this person (a rule: AG reads it again at every change).
  const rowClassRules = useMemo(() => ({ 'fw-osh-flash': (params: { data?: SheetRow }) => !!params.data && flashRef.current.has(params.data.key), 'is-unread': (params: { data?: SheetRow }) => isUnreadRow(params.data) }), [])
  const getRowClass = useCallback((params: { data?: SheetRow }) => {
    const row = params.data
    if (!row) return undefined
    return `fw-osh-row is-${row.kind.toLowerCase()}${row.order?.life === 'WITHDRAWN' ? ' is-gone' : ''}`
  }, [])
  const getRowId = useCallback((params: { data: SheetRow }) => params.data.key, [])

  const onGridReady = useCallback((event: GridReadyEvent<SheetRow>) => {
    apiRef.current = event.api
  }, [])
  // The columns take their widths from the room there is (room.ts): "Waits · news" stands whole before the pinned buttons. The room is the grid's own
  // (its middle and the pinned Order), so the ticks, the buttons and a scroll bar are never counted in. A width that a person pulled stays theirs.
  const pulled = useRef<Partial<Record<RoomColumnId, number>>>({})
  const resizing = useRef(false)
  const two = useMemo(() => orders.some((order) => hasTwoButtons(order, kind)), [orders, kind])
  const fit = useCallback(() => {
    const api = apiRef.current
    // Never under a hand that still holds a column's edge.
    if (!api || api.isDestroyed() || resizing.current) return
    const middle = api.getHorizontalPixelRange()
    const identity = api.getColumn('identity')
    // A column that was taken away and comes back starts anew: its pulled width went with it.
    const shown = api.getAllDisplayedColumns()
    pulled.current = Object.fromEntries(shown.filter((column) => column.getColId() in pulled.current).map((column) => [column.getColId(), column.getActualWidth()]))
    const news = shown.findIndex((column) => column.getColId() === 'news')
    const others = shown.slice(0, Math.max(0, news)).filter((column) => column.getColId().startsWith('extra:')).reduce((sum, column) => sum + column.getActualWidth(), 0)
    const widths = widthsForRoom(middle.right - middle.left + (identity?.getActualWidth() ?? 0), columns, kind, pulled.current, others, two)
    const state = Object.entries(widths).flatMap(([colId, width]) => (api.getColumn(colId) && api.getColumn(colId)!.getActualWidth() !== width ? [{ colId, width }] : []))
    if (state.length > 0) api.applyColumnState({ state })
  }, [columns, kind, two])
  // More rows can bring a scroll bar, and the middle is then narrower by it: one look more, once it is drawn.
  const soon = useRef(0)
  const onColumns = useCallback(
    (event: { readonly api: Pick<GridApi<SheetRow>, 'getGridId'> }) => {
      letRowsStand(event.api.getGridId())
      fit()
    },
    [fit],
  )
  const fitSoon = useCallback(() => {
    cancelAnimationFrame(soon.current)
    soon.current = requestAnimationFrame(fit)
  }, [fit])
  // The first order with both buttons came, or the last one went: the order's column has another least width.
  useEffect(fitSoon, [fitSoon])
  useEffect(() => () => cancelAnimationFrame(soon.current), [])
  const onColumnResized = useCallback(
    (event: { readonly finished?: boolean; readonly source?: string; readonly columns?: readonly { getColId(): string; getActualWidth(): number }[] | null }) => {
      if (event.source === 'uiColumnResized') resizing.current = !event.finished
      if (!event.finished) return
      if (event.source === 'uiColumnResized') for (const column of event.columns ?? []) pulled.current = { ...pulled.current, [column.getColId()]: column.getActualWidth() }
      fit()
    },
    [fit],
  )
  const onSelectionChanged = useCallback(() => {
    const api = apiRef.current
    if (!api) return
    setSelected(api.getSelectedRows().flatMap((row) => (row.kind === 'P' ? [row.key] : [])))
  }, [])
  const clear = useCallback(() => {
    apiRef.current?.deselectAll()
    setSelected([])
  }, [])

  const keys = useMemo<ListKey[]>(() => SHEET_KEYS.map((entry) => ({ keys: [...entry.keys], does: t(`part.keys.${entry.id}`) })), [t])
  const lineCount = orders.reduce((sum, order) => sum + order.lines.length, 0)
  const lastChange = props.live?.lastChange ?? null

  // owr-s2-3 (walk 33) → owr-s2-15: the selection's acts as ONE band across the card under the toolbar (the shared BulkBand — the same in
  // the Lists of both doors): "✓ n selected", each act with how many of the selected it takes, Clear at the end.
  const bulkBar = <BulkBand selected={selected} bulk={props.bulk} slot={props.bulkSlot && selected.length > 0 ? props.bulkSlot(selected) : null} onClear={clear} />

  // owr-s2-3 (P12): "+ New row" puts the cursor in the "New order" row's first typed cell and opens it (prototype sheetNewFocus).
  const newRowFocus = props.newRowFocus ?? 0
  useEffect(() => {
    const api = apiRef.current
    if (!newRowFocus || !api || api.isDestroyed() || !withNew) return
    const first = (NEW_ROW_TYPEABLE[kind] ?? []).find((column) => columns.includes(column))
    if (!first) return
    api.ensureIndexVisible(0, 'top')
    api.setFocusedCell(0, first)
    api.startEditingCell({ rowIndex: 0, colKey: first })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newRowFocus])

  // owr-s1-f4b (F4; prototype app.js:96 sheetGo): "Open the sheet" — the named line's product cell takes the cursor, once per key, when its
  // row is shown (the rows may come after the page opens).
  const focusLine = props.focusLine ?? null
  const focused = useRef<string | null>(null)
  useEffect(() => {
    if (!focusLine || focused.current === focusLine || !columns.includes('what')) return
    let tries = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    const attempt = () => {
      const api = apiRef.current
      const node = api && !api.isDestroyed() ? api.getRowNode(focusLine) : undefined
      if (api && node && node.rowIndex !== null && node.rowIndex !== undefined) {
        focused.current = focusLine
        api.ensureIndexVisible(node.rowIndex, 'middle')
        api.setFocusedCell(node.rowIndex, 'what')
        return
      }
      // The grid or its rows may come a moment after the read: a few short tries, then nothing (the sheet stays as it is).
      if (++tries < 10) timer = setTimeout(attempt, 150)
    }
    attempt()
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [focusLine, orders, columns])

  const tabRow = <SheetFilterTabs filters={props.filters} filtersEnd={props.filtersEnd} />

  return (
    <div className="fw-osh" ref={ref}>
      {props.tiles && props.tiles.length > 0 && (
        <MetricStrip
          size="sm"
          metrics={props.tiles.map((tile) => ({ label: tile.words, value: formatNumber(tile.count, locale), accent: ACCENT[tile.tone], onClick: tile.onPick }))}
        />
      )}
      {props.error && <Banner tone="danger" title={props.error} />}

      {phone ? (
        <div className="fw-osh-phonecard">
          {/* owr-s2-15 (look round 2, S2-4; prototype v2.css:1355 `.sheetpage .tabrow .viewsw{display:none}` under 720 px): the Sheet's
              phone form has the tabs only — no Sheet · List switch */}
          <SheetFilterTabs filters={props.filters} />
          <SheetCards orders={orders} kind={kind} t={t} locale={locale} onOpen={onOpen} empty={said} department={department} loading={props.loading} />
        </div>
      ) : (
        <GridSheet
          density="compact"
          gutter={0}
          toolbar={
            <>
              {tabRow}
              <GridToolbar
                count={`${t('part.countOrders', { count: orders.length })} · ${t('part.countLines', { count: lineCount })}`}
                right={
                  <span className="fw-osh-barend">
                    {props.toolbarAside /* owb-of-wf2: the office's Withdrawn chip */}
                    <SaveWords save={save} t={t} />
                    {props.toolbarEnd}
                  </span>
                }
              >
                {props.toolbar}
              </GridToolbar>
              {bulkBar}
            </>
          }
          footer={
            <GridFooterStrip>
              <span>{t('part.foot.rows', { count: orders.length + rows.filter((row) => row.kind === 'C').length })}</span>
              {props.live && (
                <span className="fw-osh-live">
                  <i aria-hidden />
                  {lastChange ? t('part.foot.liveAt', { time: shortWhenOf(lastChange, locale) }) : t('part.foot.live')}
                </span>
              )}
              <GridFooterSpacer />
              <span className="fw-osh-lock">
                <Lock size={12} aria-hidden />
                {t(`part.lock.${kind}`)}
              </span>
              <ListKeysInfo keys={keys} />
            </GridFooterStrip>
          }
        >
          <NexusGrid<SheetRow>
            fill
            // owr-s2-15 (look round 2, S2-4 / S2-2; prototype v2.css:436 `.sheet th,.sheet td{height:40px}`): 40 px rows (the DS's
            // two-line row at compact), not the 52 px media row
            rows="two-line"
            {...SHEET_GRID_OPTIONS}
            cellSelection={false}
            undoRedoCellEditing={false}
            readOnlyEdit
            rowData={rows}
            columnDefs={columnDefs}
            defaultColDef={DEFAULT_COLUMN}
            pinnedBottomRowData={PINNED_BOTTOM}
            getRowId={getRowId}
            getRowClass={getRowClass}
            rowClassRules={rowClassRules}
            rowSelection={rowSelection}
            selectionColumnDef={selectionColumnDef}
            context={context}
            emptyCells="blank"
            loading={props.loading && orders.length === 0}
            reloading={props.loading && orders.length > 0}
            emptyState={said ?? <EmptyState title={t('part.empty')} />}
            onGridReady={onGridReady}
            onGridSizeChanged={fit}
            onColumnResized={onColumnResized}
            onDisplayedColumnsChanged={onColumns}
            onModelUpdated={fitSoon}
            onCellEditRequest={onCellEditRequest}
            onCellKeyDown={onCellKeyDown}
            onSelectionChanged={onSelectionChanged}
          />
        </GridSheet>
      )}
    </div>
  )
}

/**
 * owb-of-lm1 (LOOK MATCH, prototype filterTabs + viewSwitch): the filters are the card's underline tabs, each count in a chip tinted
 * with its tone (the open tab's chip filled); the door's view switch (`filtersEnd`) stands at their right. owb-of-wf2: exported, so the
 * office's List view (the design's second view) draws the SAME tab row above its table.
 */
export function SheetFilterTabs({ filters, filtersEnd }: Pick<OrdersSheetProps, 'filters' | 'filtersEnd'>) {
  const t = useT(SHEET_NS)
  const locale = useLocale()
  return (
    <div className="fw-osh-tabrow">
      <Tabs
        ariaLabel={t('part.filters')}
        overflow="scroll" /* gh-s1-visual (V03-P22): the shared strip's fade + arrow say more tabs wait past an edge ("Confir" at 390) */
        active={filters.active}
        onChange={(id) => filters.onPick(id)}
        tabs={filters.items.map((item) => ({
          id: item.id,
          label:
            item.count === undefined ? (
              item.words
            ) : (
              <span className="fw-osh-tab">
                {item.words}
                <span className={`fw-osh-tabn${item.tone ? ` ${departmentToneClass(item.tone)}` : ''}`}>{formatNumber(item.count, locale)}</span>
              </span>
            ),
        }))}
      />
      {filtersEnd ? <span className="fw-osh-switch">{filtersEnd}</span> : null}
    </div>
  )
}

/** owb-of-lm1: a cell of the door's own column — its value, a door to the order (P rows only). */
function ExtraCell(params: ICellRendererParams<SheetRow, unknown, SheetContext>) {
  const order = params.data?.kind === 'P' ? params.data.order : null
  const value = typeof params.value === 'string' ? params.value : ''
  if (!order || !value) return null
  return (
    <button type="button" className="fw-osh-door fw-osh-extra" onClick={() => params.context.onOpen(targetOf('open', order.key))}>
      {value}
    </button>
  )
}

/** The autosave's words: "Autosave on" · "Saving…" · "Saved" · "Asked" · a refusal in words (said to a screen reader too). */
function SaveWords({ save, t }: { save: SaveState; t: (key: string) => string }) {
  const icon = save.kind === 'saving' ? <Hourglass size={12} aria-hidden /> : save.kind === 'refused' ? <TriangleAlert size={12} aria-hidden /> : <Check size={12} aria-hidden />
  const words = save.kind === 'refused' ? save.words : t(`part.save.${save.kind}`)
  return (
    <span className={`fw-osh-save is-${save.kind}`} role="status" aria-live="polite">
      {icon}
      {words}
    </span>
  )
}
