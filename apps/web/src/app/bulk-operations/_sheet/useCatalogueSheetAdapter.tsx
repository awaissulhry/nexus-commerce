'use client'

/**
 * Bulk operations › Edit in bulk — the third adapter of the ONE product sheet (`SheetSurface`, contract C1; plan D1, D12).
 * The studio's Shared product adapter (`useMasterSheetAdapter`) edits one family; this one edits a page of families on
 * the Shared product scope, with the plan's short column list (§4). It composes the studio's own parts — the read and
 * writer (`useMasterSheet`, through `useCatalogueSheet`), the column factory (`buildSheetColumns`), the column state and
 * views (`useSheetColumns`), undo, header paste, the cell control (reset, Set every row, Cell details), the save status,
 * the footer note — so a cell saves through the same door and looks the same as in the studio. No mode flag inside any
 * shared part.
 *
 * What the studio sheet has and this page does not, each with its reason: the record drawer (Enter on a product opens
 * the product in the studio instead), the family verbs and classification ("Open the product in the studio"), import
 * ("Import a file on Catalog transfer"), formulas (a cell that follows one is held; formulas are kept in the studio),
 * AI drafts, and the per-market progress columns (one Readiness column: the Shared product's).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BAND_WIDTH_FLOOR, GridExportRefused, GridSheetNote, actionContextMenu, landOnCell, sheetEmptyState, useActionConfirm, writeGate,
  type ColDef, type PrefsBridgeOptions, type SheetSurfaceModel,
} from '@/design-system/grid'
import { Banner, useToast, type MenuItemDef } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { exportGridCsv } from '@/design-system/grid/export/exportGrid'
import { useHeaderPaste } from '@/design-system/grid/sheet/headerPaste'
import { withoutClipboardEnd } from '@/app/_shared/paste/withoutClipboardEnd'
import { productSheetRowKey, filterProductSheetRows } from '@/design-system/grid/sheet/sheetRows'
import { carryShownCell } from '@/design-system/grid/sheet/sheetStamps'
import { inheritedCell, stateBefore, takeEditPrior } from '@/design-system/grid/sheet/sheetUndo'
import { useSheetSaveStatus } from '@/design-system/grid/sheet/useSheetSaveStatus'
import { useSheetUndo, type ResetCellBack } from '@/design-system/grid/sheet/useSheetUndo'
import { isViewChipVisible, viewChipHasCell } from '@/design-system/grid/sheet/viewChips'
import { buildSheetColumns } from '@/app/products/[id]/edit/_studio/sheet/buildSheetColumns'
import { titleFindReplace, writeChangesAsOneOperation } from '@/app/products/[id]/edit/_studio/sheet/findReplaceTitles'
import { SCOPE_PROGRESS_COLUMN, SHARED_PROGRESS_TIP, progressColumn, progressSheetColumn, rowProgressValue, sheetFieldAction } from '@/app/products/[id]/edit/_studio/sheet/progressColumns'
import { SheetFooterNote } from '@/app/products/[id]/edit/_studio/sheet/SheetFooterNote'
import { buildSheetChips } from '@/app/products/[id]/edit/_studio/sheet/sheetChips'
import { withSheetGroups } from '@/app/products/[id]/edit/_studio/sheet/sheetGroups'
import { SHEET_GROUPS } from '@nexus/shared/sheet-groups'
import { controlColumnFacts, masterResetOffer } from '@/app/products/[id]/edit/_studio/sheet/sheetReset'
import { useProductSheetInteraction } from '@/app/products/[id]/edit/_studio/sheet/useProductSheetInteraction'
import { useUnpinOnNarrowSheet } from '@/app/products/[id]/edit/_studio/sheet/useNarrowSheet'
import { useReferenceNames } from '@/app/products/[id]/edit/_studio/sheet/useReferenceNames'
import { useSheetColumns } from '@/app/products/[id]/edit/_studio/sheet/useSheetColumns'
import { useSheetControl } from '@/app/products/[id]/edit/_studio/sheet/useSheetControl'
import { useBandForDensity, useSheetGeometry } from '@/app/products/[id]/edit/_studio/sheet/useSheetGeometry'
import { useSheetGridBindings } from '@/app/products/[id]/edit/_studio/sheet/useSheetGridBindings'
import { useSheetPreferences } from '@/app/products/[id]/edit/_studio/sheet/useSheetPreferences'
import { flaggedColumnKeys, IDENTITY_COLUMN, orderColumnKeys, rankOfColumn, RESERVED_COLUMN_IDS } from '@/app/products/[id]/edit/_studio/sheet/views'
import { cellOf, editRefusalReason } from '@/app/products/[id]/edit/_studio/sheet/master/columnRules'
import { secondaryPlan, type SecondaryPlan } from '@/app/products/[id]/edit/_studio/sheet/master/identitySecondary'
import { reloadImpact } from '@/app/products/[id]/edit/_studio/sheet/master/reloadGuard'
import { sharedCellDetailsSource, type SharedCellDetailsContext } from '@/app/products/[id]/edit/_studio/sheet/master/sharedCellDetails'
import { ProductCell } from '@/app/products/[id]/edit/_studio/sheet/master/useMasterSheetAdapter'
import type { SheetColumn, StudioRow } from '@/app/products/[id]/edit/_studio/sheet/master/types'
import { BulkActions } from '../_bulk/BulkActions'
import { FAMILY_VERBS_ELSEWHERE, FORMULA_HELD, SEND_NOTE_MS, SHARED_SCOPE_LABEL, STATUS_WORDS, CATALOGUE_ABSENT, catalogueEmptyWords, pageCountOf, sendNoteWords, withheldWords } from './catalogueSheetModel'
import Link from '@/lib/workspaces/Link'
import styles from './catalogueSheet.module.css'
import { DEFAULT_VIEW_ID, OFFERED_COLUMN_KEYS, columnsToRead, defaultView, sameColumns, unreadHiddenColumns } from './catalogueViews'
import { useCatalogueSheet } from './useCatalogueSheet'
import type { CatalogueRead, CatalogueTotals } from './catalogueRead'
import { getBackendUrl } from '@/lib/backend-url'
import { refusedCells } from '@/lib/refused-cells'

/** The views keep no page state here: the page's search, filters and page live in its address (contract C5). */
type CataloguePageState = Record<string, never>

/** P2-15 — the honest Status column: a Nexus status; the channels change through Publish. */
export const STATUS_HELP = 'Nexus only — does not stop selling. The listings change with Publish.'

const NO_ROWS: readonly StudioRow[] = []
const SHARED_ORDER = new Map<string, number>(OFFERED_COLUMN_KEYS.map((key, index) => [key, index]))
/**
 * Default widths: the board's, widened only as far as each column's name needs beside its header menu (measured; a
 * person's own widths are kept in their layout and win). The title has none: it takes the room that is left, so a wide
 * screen has no dead space on the right (P3 P2-14).
 */
const BOARD_WIDTHS: Record<string, number> = { status: 104, basePrice: 112, minPrice: 108, maxPrice: 108, costPrice: 92, minMargin: 128, stock_own: 88, lowStockThreshold: 136, stock_fba: 76, brand: 120, gtin: 140, ean: 140 }
const TITLE_MIN_WIDTH = 220
const READINESS_WIDTH = 112

export interface CatalogueSheetAdapterProps {
  market: string
  locale: string
  page: number
  limit: number
  search: string
  status: string | null
  productTypes: readonly string[]
  brands: readonly string[]
  /** The tiles' filters: "Missing required", "No base price". */
  missing: boolean
  noBase: boolean
  /** PAGE-2b: Listed on, the base price range, Stock. */
  listedOn: readonly string[]
  priceMin: number | null
  priceMax: number | null
  stock: readonly string[]
  /** Server search: the page writes it in its address (a new search is a new sheet). */
  onSearch: (search: string) => void
  /** A search or a filter is on (the empty sheet then offers to clear them). */
  filtersOn: boolean
  onClearFilters: () => void
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  /** What the page header and the frame read from this sheet. */
  onRead?: (facts: CatalogueReadFacts) => void
}

/** The read's facts the page shows outside the sheet: the subtitle, the tiles and the reach banner. */
export interface CatalogueReadFacts {
  loading: boolean
  failed: boolean
  /** Over every page of the current filters (the scope's counts: `scope` says which). */
  totals: CatalogueTotals | null
  /** The families on this page. */
  familiesOnPage: number
}

/**
 * The Shared product's columns of the plan, in board order (the read sends them in its own order), each in the sheet
 * group the server gives it — the same groups and tints as in the studio. The read's identity columns (product role,
 * parent SKU) are left out: the Product cell shows both. The title names its language ("Title · IT", P1 §3.1).
 */
function boardColumns(columns: readonly SheetColumn[], locale: string): SheetColumn[] {
  return columns
    .filter((column) => SHARED_ORDER.has(column.key))
    .sort((a, b) => SHARED_ORDER.get(a.key)! - SHARED_ORDER.get(b.key)!)
    .map((column) => column.key === 'status' ? { ...column, helpText: STATUS_HELP, width: BOARD_WIDTHS.status, optionLabels: { ...STATUS_WORDS, ...column.optionLabels } }
      : column.key === 'name' ? { ...column, label: `${column.label} · ${locale.toUpperCase()}`, formerNames: [...(column.formerNames ?? []), column.label] }
        : BOARD_WIDTHS[column.key] ? { ...column, width: BOARD_WIDTHS[column.key] } : column)
}

const formulaOf = (row: StudioRow | undefined, colId: string): string | null => {
  const formula = (row?.values?.[colId] as { formula?: unknown } | undefined)?.formula
  return typeof formula === 'string' ? formula : null
}

export function useCatalogueSheetAdapter(props: CatalogueSheetAdapterProps): SheetSurfaceModel<StudioRow, CataloguePageState> {
  const { market, locale, page, limit } = props
  const { apiRef, gridReady, getGridApi, bindGridApi, releaseGrid, refusalReason, onCellFocused, onCellDoubleClicked, onCellKeyDown,
    onSelectionChanged, clearSelection, rowSelection, selectedRows, setSelectedRows, showRefusedOnly, setShowRefusedOnly, announceRefusals } = useProductSheetInteraction<StudioRow>('master')
  const { toast } = useToast()
  const onValueRefused = useMemo(() => refusedCells((words) => toast(words, 'danger')), [toast])
  const savedAtRef = useRef<(at: string) => void>(() => undefined)
  const columnByKeyRef = useRef<Map<string, SheetColumn>>(new Map())

  /* The read is asked only for the columns on screen (lead ruling PAGE-2): the Default view's, then each hidden column the
     moment someone turns it on (read again, rows kept on screen). Never every column. */
  const [readColumns, setReadColumns] = useState<string[]>(() => columnsToRead([], []))
  const { sheet: loadedSheet, loading, reloading: sheetReloading, error, contractProblems, reload, writer, tracker, conflicts, bindGrid, sent } = useCatalogueSheet({
    market, locale, page, limit, search: props.search, status: props.status, productTypes: props.productTypes, brands: props.brands,
    missing: props.missing, noBase: props.noBase, listedOn: props.listedOn, priceMin: props.priceMin, priceMax: props.priceMax, stock: props.stock, columns: readColumns,
    onSettled: ({ ok, savedAt }) => { if (ok) savedAtRef.current(savedAt) },
    onRefused: announceRefusals,
  })
  const sheet = useReferenceNames(loadedSheet, 'MASTER', market)
  const firstLoad = loading && !sheetReloading
  const reloading = loading && !firstLoad
  const rows = useMemo(() => (sheet?.rows ?? NO_ROWS) as StudioRow[], [sheet])
  const read = sheet as CatalogueRead | null
  const rowsRef = useRef<StudioRow[]>(rows)
  rowsRef.current = rows
  const { saveStatus, refused, refusedRowIds } = useSheetSaveStatus(writer, tracker, rows, sheet?.columns)
  savedAtRef.current = saveStatus.saved

  /* The page header reads the server's counts from here (never a zero on a failed read). */
  const onRead = props.onRead
  const totals = read?.totals?.scope === 'master' ? read.totals : null
  const familiesOnPage = read?.families.length ?? 0
  useEffect(() => {
    onRead?.({ loading, failed: !!error, totals, familiesOnPage })
  }, [onRead, loading, error, totals, familiesOnPage])

  /* ⌘Z puts a cell that inherited back by a reset (the write path's own `reset`), never by storing the value it showed
     (the studio's rule, G3). A cell that follows a formula is held here, so it never needs the formula branch. */
  const resetCellBack = useCallback<ResetCellBack>((rowId, colId, before, onOutcome) => {
    const api = getGridApi()
    const node = api?.getRowNode(rowId)
    const row = node?.data
    if (!api || !node || !row) { onOutcome('dropped'); return }
    const cell = cellOf(row, colId)
    if (cell) {
      const shown = inheritedCell(cell, before)
      carryShownCell(cell, shown)
      row.values = { ...row.values, [colId]: shown }
    }
    api.refreshCells({ rowNodes: [node], columns: [colId], force: true })
    writer.set(rowId, colId, null, { row, intent: before.intent, onOutcome })
  }, [getGridApi, writer])
  const undo = useSheetUndo(writer, getGridApi, { tracker, resetCell: resetCellBack })

  /* Cell details, reset, Set every row…, Clear — the studio's control, the same on every sheet. */
  const detailsLive = useRef<SharedCellDetailsContext>({ rows: [], reset: () => undefined })
  const details = useMemo(() => sharedCellDetailsSource((colId) => columnByKeyRef.current.get(colId), () => detailsLive.current), [])
  const control = useSheetControl<StudioRow>({
    getGridApi, writer, operation: undo.operation,
    rowIdOf: (row) => row.id, skuOf: (row) => row.sku,
    offerOf: (row, colId) => { const column = columnByKeyRef.current.get(colId); return column && !formulaOf(row, colId) ? masterResetOffer(row, column) : null },
    columnFacts: (colId) => controlColumnFacts(columnByKeyRef.current.get(colId)),
    hidesInherited: (row) => !!row.parentId,
    // A formula is never removed from here: the cell that holds one is held (formulas are kept in the studio).
    removeFormula: async () => ({ ok: false, error: FORMULA_HELD }),
    details,
    say: (message, tone = 'danger') => toast(message, tone),
  })
  detailsLive.current = {
    rows, saveOf: (rowId, colId) => tracker.get(rowId, colId),
    exprFor: (rowId, colId) => { const formula = formulaOf(rowsRef.current.find((row) => row.id === rowId), colId); return formula ? formula.replace(/^=/, '') : null },
    errorFor: (rowId, colId) => { const error = (rowsRef.current.find((row) => row.id === rowId)?.values?.[colId] as { formulaError?: unknown } | undefined)?.formulaError; return typeof error === 'string' ? error : null },
    reset: (targets) => { void control.reset(targets) },
  }
  refusalReason.current = (key, row) => {
    if (key === SCOPE_PROGRESS_COLUMN) return null
    if (formulaOf(row, key)) return FORMULA_HELD
    const column = columnByKeyRef.current.get(key)
    return column ? editRefusalReason(column, row) : null
  }

  const { bandWidth, bandWidthRef, bandDerivedRef, revealCell, replayReveal, remeasureSoon } = useSheetGeometry({ scope: 'master', rows, getGridApi, gridReady, recordId: null })

  /* ── columns: the plan's list, in board order, then the Shared product's Readiness ───────────────────────────────── */
  /* The studio's progress column for the Shared product, named Readiness and kept LAST, as on the board: it joins the
     column list as a plain read-only column (the views put "progress" columns first, which is the studio's order). */
  const readinessSpec = useMemo(() => ({ ...progressSheetColumn<SheetColumn>(SCOPE_PROGRESS_COLUMN, 'Readiness', SHARED_PROGRESS_TIP), managedBy: undefined }), [])
  /* Readiness is last, as on the board, in the Offer Identity group the studio gives the progress columns. The hidden
     columns not read yet join as read-only entries, so Customise offers them (each is read when it is turned on). */
  const withheld = read?.meta.withheldColumns
  const schemaColumns = useMemo(() => (sheet
    ? [...withSheetGroups(boardColumns([...sheet.columns, ...unreadHiddenColumns(sheet.columns, withheld ?? [])], locale)), { ...readinessSpec, group: SHEET_GROUPS.offerIdentity.label, groupKey: SHEET_GROUPS.offerIdentity.key, groupTone: SHEET_GROUPS.offerIdentity.tone }]
    : []), [sheet, withheld, readinessSpec, locale])
  columnByKeyRef.current = useMemo(() => new Map(schemaColumns.map((c) => [c.key, c])), [schemaColumns])
  const allColumnKeys = useMemo(() => schemaColumns.map((c) => c.key), [schemaColumns])
  const viewCtx = useMemo(() => ({ variationAxes: [], locale, scopeLabel: SHARED_SCOPE_LABEL, flaggedKeys: flaggedColumnKeys(sheet?.rows) }), [sheet, locale])
  const prefsBridge = useMemo<PrefsBridgeOptions>(() => ({ columns: [{ key: 'product', locked: true }, ...allColumnKeys.map((key) => ({ key }))], treeColumnKey: 'product' }), [allColumnKeys])

  /* ── Rows ▾: the studio's own chips (missing required, warnings, validation), counted from the rows on this page ───── */
  const [activeChipId, setActiveChipId] = useState<string | null>(null)
  const chips = useMemo(() => (sheet ? buildSheetChips(rows, schemaColumns, null, { scope: 'master', warningsId: 'warnings' }) : [])
    .filter((chip) => isViewChipVisible(chip, activeChipId)), [sheet, rows, schemaColumns, activeChipId])
  const activeChip = chips.find((chip) => chip.id === activeChipId) ?? null

  const serverViews = useMemo(() => [defaultView(SCOPE_PROGRESS_COLUMN)], [])
  const sheetColumns = useSheetColumns<StudioRow, CataloguePageState>({
    apiRef, gridReady, columns: schemaColumns, viewCtx, identityColumn: IDENTITY_COLUMN, prefsBridge, activeChip,
    // The built-in Default view, and the sheet opens on it for a person with no pick and no layout of their own.
    serverViews, landingPresetId: DEFAULT_VIEW_ID,
    // Contract C4: this page's own surfaces (the server accepts `bulk-operations:*` since API-2).
    layoutSurface: 'bulk-operations:layout:master',
    productType: null,
    grid: {
      surface: 'bulk-operations:master',
      viewsSurface: 'bulk-operations:views:master',
      baseUrl: getBackendUrl(),
      getPageState: () => ({}),
      applyPageState: () => undefined,
    },
  })
  useBandForDensity(sheetColumns.density, remeasureSoon)
  const { onGridReady, onGridPreDestroyed } = useSheetGridBindings({ apiRef, sheetColumns, bindGridApi, releaseGrid, bindWriter: bindGrid, clearRows: () => setSelectedRows([]) })
  const { preferences, columnDialog, openCustomise, openNewView } = useSheetPreferences({ scope: 'master', sheetColumns, getGridApi, bandWidthRef, bandDerivedRef, revealCell })
  useUnpinOnNarrowSheet(getGridApi, gridReady)

  const chipCellsRef = useRef(activeChip?.cells ?? null)
  chipCellsRef.current = activeChip?.cells ?? null
  const isChipCell = useCallback((rowId: string, colId: string) => (chipCellsRef.current ? viewChipHasCell(chipCellsRef.current, rowId, colId) : false), [])
  useEffect(() => { const api = getGridApi(); if (api && !api.isDestroyed()) api.refreshCells({ force: true }) }, [activeChip, getGridApi])
  const visibleRows = useMemo(() => {
    const afterRefused = showRefusedOnly && refusedRowIds.size ? filterProductSheetRows(rows, (row) => refusedRowIds.has(productSheetRowKey(row))) : rows
    return activeChip ? filterProductSheetRows(afterRefused, (row) => (activeChip.cells.byRow[productSheetRowKey(row)]?.length ?? 0) > 0) : afterRefused
  }, [rows, showRefusedOnly, refusedRowIds, activeChip])

  const attributeColumns = useMemo(() => {
    if (!sheet) return []
    const built = control.decorate(buildSheetColumns('master', { columns: schemaColumns.filter((c) => c.key !== SCOPE_PROGRESS_COLUMN), tracker, locale, market, reservedColumnIds: RESERVED_COLUMN_IDS, isChipCell, onValueRefused }, rowsRef))
    // A cell that follows a formula is held here, with its reason (formulas are kept in the product's studio).
    return built.map((def) => {
      if ('children' in def) return def
      const own = def.editable
      const colId = def.colId ?? ''
      const editable: ColDef<StudioRow>['editable'] = typeof own === 'function'
        ? (p) => !formulaOf(p.data, colId) && own(p)
        : (p) => !formulaOf(p.data, colId) && !!own
      return colId === 'name' ? { ...def, editable, flex: 1, minWidth: TITLE_MIN_WIDTH } : { ...def, editable }
    })
  }, [sheet, schemaColumns, tracker, locale, market, isChipCell, onValueRefused, control.decorate])

  const readinessColumn = useMemo<ColDef<StudioRow>>(() => ({ ...progressColumn<StudioRow>({
    colId: SCOPE_PROGRESS_COLUMN,
    headerName: 'Readiness',
    headerTooltip: SHARED_PROGRESS_TIP,
    value: (row) => rowProgressValue(row),
    cell: {
      scopeLabel: SHARED_SCOPE_LABEL,
      subjectOf: (p) => (p.data as StudioRow | undefined)?.sku ?? null,
      actionFor: (field, label) => sheetFieldAction(getGridApi()?.getColumn(field) ? 'visible' : 'absent', label, 'Open the product in the studio to fill it'),
      onGoTo: (field, p) => {
        const row = p.data as StudioRow | undefined
        const api = getGridApi()
        if (row && api && !api.isDestroyed()) landOnCell(api, { rowId: row.id, colId: field, reveal: (colId) => revealCell(colId, 'reveal'), root: document.querySelector('.nds-grid-sheet') ?? undefined })
      },
    },
  }), width: READINESS_WIDTH, minWidth: READINESS_WIDTH }), [getGridApi, revealCell])

  const columnDefs = useMemo(() => {
    const rank = new Map(orderColumnKeys(schemaColumns, viewCtx).map((k, i) => [k, i]))
    const ordered = attributeColumns.map((c, i) => ({ c, r: rankOfColumn(c, rank), i })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c)
    return sheet ? [...ordered, readinessColumn] : []
  }, [sheet, attributeColumns, readinessColumn, schemaColumns, viewCtx])

  const secondaryRef = useRef<SecondaryPlan>({ mode: 'none', axisKeys: [] })
  secondaryRef.current = useMemo(() => secondaryPlan(rows, schemaColumns), [rows, schemaColumns])
  const autoGroupColumnDef = useMemo<ColDef<StudioRow>>(() => ({
    headerName: 'Product', colId: 'product', width: bandWidth, minWidth: BAND_WIDTH_FLOOR,
    pinned: 'left', lockPinned: true, lockPosition: 'left',
    cellRenderer: ProductCell, cellClass: 'nds-ag-cell', suppressHeaderMenuButton: true,
    cellRendererParams: { secondaryRef },
    headerTooltip: 'Family — a parent and its children. Enter opens the product in the studio.',
    tooltipValueGetter: () => 'Enter opens this product in the studio',
  }), [bandWidth])

  /* A hidden column turned on (Customise, a saved view, a header menu) is read: the read asks for it from now on. Only
     once the sheet has landed on its view: before that the grid briefly shows every column it was given. */
  const readColumnsRef = useRef(readColumns)
  readColumnsRef.current = readColumns
  const landedRef = useRef(false)
  landedRef.current = sheetColumns.landed
  const readShownColumns = useCallback(() => {
    const api = getGridApi()
    if (!landedRef.current || !api || api.isDestroyed()) return
    const next = columnsToRead(readColumnsRef.current, api.getAllDisplayedColumns().map((column) => column.getColId()))
    if (!sameColumns(next, readColumnsRef.current)) setReadColumns(next)
  }, [getGridApi])
  const onDisplayedColumns = useCallback(() => { replayReveal(); readShownColumns() }, [replayReveal, readShownColumns])
  useEffect(() => { if (sheetColumns.landed) readShownColumns() }, [sheetColumns.landed, readShownColumns])

  const headerPaste = useHeaderPaste<StudioRow>(schemaColumns.map((c) => ({ colId: c.key, headerName: c.label, formerNames: c.formerNames })), (message, tone) => toast(message, tone))
  const pasteBlock = useMemo(() => withoutClipboardEnd(headerPaste.processDataFromClipboard), [headerPaste.processDataFromClipboard])
  const defaultColDef = useMemo<ColDef<StudioRow>>(() => ({ sortable: true, resizable: true, ...headerPaste.defaultColDef }), [headerPaste.defaultColDef])

  /* The cell's own verbs first (Reset to inherited, Cell details), then the clipboard. No family verbs here. */
  const cellMenuRef = useRef(control.cellMenuItems)
  cellMenuRef.current = control.cellMenuItems
  const clipboardMenu = useMemo(() => actionContextMenu<StudioRow>({ actions: [], onSelect: () => undefined, isRecord: (row) => !!row?.id }), [])
  const contextMenu = useCallback<typeof clipboardMenu>((p) => {
    const own = cellMenuRef.current(p)
    const rest = clipboardMenu(p)
    return own.length ? [...own, 'separator', ...rest] : rest
  }, [clipboardMenu])

  const onCellValueChanged = useCallback((e: { data: StudioRow; colDef: { colId?: string }; oldValue?: unknown; newValue: unknown; source?: string }) => {
    const colId = e.colDef.colId
    if (!colId || !writeGate({ colId, source: e.source, selfInflicted: false, oldValue: e.oldValue, newValue: e.newValue }).write) return
    const column = columnByKeyRef.current.get(colId)
    const before = column ? stateBefore(e.oldValue, e.data, colId, takeEditPrior(e.data.values?.[colId]), (row, key) => key === colId ? masterResetOffer(row, column) : null) : e.oldValue
    writer.set(e.data.id, colId, e.newValue, { row: e.data, onOutcome: undo.edit({ rowId: e.data.id, colId, before, after: e.newValue }, e.source) })
  }, [writer, undo.edit])

  const reloadConfirm = useActionConfirm()
  const onReload = useCallback(async () => {
    const impact = reloadImpact({ pending: writer.pending, refused, unknown: writer.unknownCount })
    if (impact && !(await reloadConfirm.ask(impact))) return
    if (impact) writer.discard()
    reload()
  }, [writer, refused, reload, reloadConfirm])

  const onExport = useCallback(() => {
    const api = getGridApi()
    if (!api || api.isDestroyed() || !sheet) return
    try {
      const r = exportGridCsv<StudioRow>(api, `bulk-operations-shared-product-page-${page}`, {
        columns: sheetColumns.orderedKeys,
        leading: [{ colId: '__sku', header: 'SKU', value: (row) => row.sku }],
        narrowed: !!props.search,
      })
      toast(`Exported this page: ${r.rows} ${r.rows === 1 ? 'row' : 'rows'} · ${r.columns} columns to ${r.fileName}`, 'success')
    } catch (e) {
      toast(e instanceof GridExportRefused ? e.message : 'Could not build the file.', 'danger')
    }
  }, [getGridApi, sheet, page, sheetColumns.orderedKeys, props.search, toast])

  /* Find and replace in the titles (DS-5): ONE operation, one save, one ⌘Z. The selection bar's button opens it too. */
  const [findOpen, setFindOpen] = useState(false)
  const titles = titleFindReplace(sheet?.columns, sheetColumns.gridKeysOf, locale)
  const apply = useCallback((changes: Parameters<typeof writeChangesAsOneOperation>[2]) => writeChangesAsOneOperation(undo.operation, getGridApi, changes), [undo.operation, getGridApi])

  /* The footer's send note: what the last save queued for the channels, while ⌘Z can still stop it (30 s). */
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!sent.at) return
    setNow(Date.now())
    const timer = setTimeout(() => setNow(Date.now()), SEND_NOTE_MS + 50)
    return () => clearTimeout(timer)
  }, [sent.at])
  const sendNote = sent.at && now - sent.at < SEND_NOTE_MS && !refused ? sendNoteWords(sent.sends) : null

  const clearRowFilters = () => {
    setActiveChipId(null)
    setShowRefusedOnly(false)
    getGridApi()?.setFilterModel(null)
  }
  /* Rows were read and the sheet's own row filter hides them: the studio's words. Nothing was read: the page's. */
  const empty = catalogueEmptyWords(props.filtersOn)
  const emptyState = rows.length > 0 ? sheetEmptyState(rows.length, clearRowFilters, onReload)
    : empty.kind === 'filtered' ? { title: empty.title, message: empty.message, action: { label: empty.action, onClick: props.onClearFilters } }
      : { title: empty.title, message: empty.message, action: <span className={styles.emptyActions}>
        <Button asChild size="sm" variant="secondary"><Link href="/products">Products list</Link></Button>
        <Button asChild size="sm" variant="secondary"><Link href="/products/catalog-transfer?tab=sources">Import a file</Link></Button>
      </span> }
  const withheldLine = withheldWords(read?.meta.withheldColumns ?? [])
  const families = sheet?.page.families ?? 0
  const overflow: MenuItemDef[] = [
    control.cellDetails.overflowItem,
    { id: 'family-verbs', label: 'Add variations, classification, delete', disabled: true, description: FAMILY_VERBS_ELSEWHERE, onSelect: () => undefined },
  ]

  return {
    scope: 'master',
    loading, reloading, unavailable: !!error,
    errorLabel: 'products',
    errorMessage: error,
    backendMissing: false,
    retry: reload,
    columns: sheetColumns,
    saveStatus,
    toolbar: {
      visible: visibleRows.length,
      total: rows.length,
      selected: selectedRows.length,
      selectionActions: <BulkActions scope="master" rows={selectedRows} pageRows={rows} columns={schemaColumns} apply={apply} tracker={tracker} sent={sent} market={market} locale={locale}
        onFindReplace={titles ? () => setFindOpen((open) => !open) : undefined} findReplaceOpen={findOpen} />,
      onClearSelection: clearSelection,
      descriptor: <span className="nds-cell-muted"> · {SHARED_SCOPE_LABEL}</span>,
      search: props.search,
      onSearch: props.onSearch,
      searchMode: 'server',
      onCustomise: openCustomise,
      onNewView: openNewView,
      onExport: () => onExport(),
      exportPurpose: 'review',
      exportCounts: { view: sheetColumns.visibleAttributeKeys().length, all: sheetColumns.orderedKeys.length },
      exportDisabled: !sheet || loading,
      onReload,
      loading,
      unavailable: !!error,
      overflow,
      status: [],
      absent: CATALOGUE_ABSENT,
    },
    status: { rows: visibleRows.length },
    chips: { list: chips, activeId: activeChipId, onToggle: setActiveChipId },
    languagesView: false,
    findReplace: titles ? { ...titles, rowLabel: (row: StudioRow) => row.sku, apply, open: findOpen, onOpenChange: setFindOpen } : undefined,
    pager: { page, pageCount: pageCountOf(families, limit), pageSize: limit, onPage: props.onPage, onPageSize: props.onPageSize, families },
    footerLead: sendNote ? <GridSheetNote kind="hint">{sendNote}</GridSheetNote> : null,
    footerNote: <SheetFooterNote showRefusedOnly={showRefusedOnly} onToggleRefused={() => setShowRefusedOnly((v) => !v)} onRetry={() => { writer.retryFailed() }} source={saveStatus} layoutRecovery={sheetColumns.loadError ? { retry: sheetColumns.reloadSavedPreferences } : null} />,
    footerBefore: reloadConfirm.element,
    footerExtra: <>
      {conflicts.length > 0 && <Button size="sm" variant="link" onClick={reload}>{conflicts.length} {conflicts.length === 1 ? 'row' : 'rows'} changed elsewhere — refresh</Button>}
    </>,
    notice: <>
      {withheldLine && <Banner tone="info" title={withheldLine} />}
      {contractProblems.length > 0 && <Banner tone="warning" title="The sheet read did not match its contract">{contractProblems.join(' · ')}</Banner>}
    </>,
    grid: {
      noRowsOverlayComponentParams: emptyState,
      getContextMenuItems: contextMenu,
      flatTree: true,
      // D7: families open, as in the studio; ⋯ Open all · Close all (the DS family pager's sheet).
      groupDefaultExpanded: -1,
      rowData: firstLoad ? [] : visibleRows,
      onFirstDataRendered: remeasureSoon,
      onRowDataUpdated: remeasureSoon,
      onDisplayedColumnsChanged: onDisplayedColumns,
      onColumnResized: replayReveal,
      columnDefs,
      defaultColDef,
      autoGroupColumnDef,
      getRowId: (p: { data: StudioRow }) => p.data.id,
      getDataPath: (d: StudioRow) => (d.parentId ? [d.parentId, d.id] : [d.id]),
      rowSelection,
      onSelectionChanged,
      onGridReady,
      onGridPreDestroyed,
      onCellValueChanged,
      // One operation (fill, paste, range delete, undo) = one undo step and one save.
      ...undo.gridProps,
      processDataFromClipboard: pasteBlock,
      suppressLastEmptyLineOnPaste: true,
      loading: firstLoad,
      columnDialog,
      initialState: sheetColumns.initialState,
      onCellDoubleClicked,
      onCellKeyDown: (event: Parameters<typeof onCellKeyDown>[0]) => { if (control.onKeyDown(event as never)) return; if (!undo.onKeyDown(event.event)) onCellKeyDown(event) },
      onCellFocused,
    },
    gridOverlay: null,
    drawer: null,
    preferences,
    beforePreferences: control.element,
  }
}
