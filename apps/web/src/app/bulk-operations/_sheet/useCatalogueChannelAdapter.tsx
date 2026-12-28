'use client'

/**
 * Bulk operations › one channel × market at a time (PAGE-3; plan §4, P1 §3.2, board "Amazon IT") — the catalogue adapter
 * of the ONE product sheet (`SheetSurface`, contract C1) on a channel scope. It composes the studio's own channel parts,
 * so a cell saves through the same door and looks the same as in the studio: the read and the writer
 * (`useChannelSheet` + `useChannelSheetWriter`, through `useCatalogueChannelSheet`), the cell edit
 * (`channelCellValueChanged`), the column factory (`buildSheetColumns('channel')`), the column state and views, undo,
 * header paste, the cell control (reset, Set every row, Cell details), Amazon's "waits for Publish" controls, the save
 * status and the footer note. No mode flag inside any shared part.
 *
 * What this page does differently, each with its reason:
 *   - a title typed here becomes this listing's own (the studio's own acknowledgement, the `pin` answer) and goes with
 *     Publish; the footer says so after the save. A field that can only change every channel at once is put back:
 *     "Change it on the Shared product view.";
 *   - rows with no listing here take no value (the read holds them: "Not listed on eBay · IT. Use Publish… to start
 *     listings."); nothing starts a draft listing from this page;
 *   - formulas are kept in the studio: a cell that follows one is held, and the editor takes no "=";
 *   - Shopify's own fields (their editor is the studio's) and photos are not edited here;
 *   - Publish… (PAGE-3c) opens the products list's own Publish window for the ticked families, on this channel, market
 *     and account: it checks, then sends with one counted button (saved Amazon offer drafts included);
 *   - the record drawer, family verbs, import, live reads and alias listings are the studio's (Enter on a product opens
 *     it there).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BAND_WIDTH_FLOOR, GridExportRefused, GridSheetNote, SellingStatusCell, actionContextMenu, landOnCell, sheetEmptyState, sellingStatusModel, useActionConfirm,
  type ColDef, type FormulaWiring, type PrefsBridgeOptions, type SellingStatusValue, type SheetSurfaceModel,
} from '@/design-system/grid'
import { Banner, useToast, type MenuItemDef } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { exportGridCsv } from '@/design-system/grid/export/exportGrid'
import { useHeaderPaste } from '@/design-system/grid/sheet/headerPaste'
import { withoutClipboardEnd } from '@/app/_shared/paste/withoutClipboardEnd'
import { productSheetRowKey, filterProductSheetRows } from '@/design-system/grid/sheet/sheetRows'
import { carryShownCell } from '@/design-system/grid/sheet/sheetStamps'
import { inheritedCell } from '@/design-system/grid/sheet/sheetUndo'
import { useSheetSaveStatus } from '@/design-system/grid/sheet/useSheetSaveStatus'
import { useSheetUndo, type ResetCellBack } from '@/design-system/grid/sheet/useSheetUndo'
import { isViewChipVisible } from '@/design-system/grid/sheet/viewChips'
import { buildSheetColumns } from '@/app/products/[id]/edit/_studio/sheet/buildSheetColumns'
import { titleFindReplace, writeChangesAsOneOperation } from '@/app/products/[id]/edit/_studio/sheet/findReplaceTitles'
import { SCOPE_PROGRESS_COLUMN, progressColumn, progressSheetColumn, rowProgressValue, sheetFieldAction } from '@/app/products/[id]/edit/_studio/sheet/progressColumns'
import { SheetFooterNote } from '@/app/products/[id]/edit/_studio/sheet/SheetFooterNote'
import { buildSheetChips } from '@/app/products/[id]/edit/_studio/sheet/sheetChips'
import { withSheetGroups } from '@/app/products/[id]/edit/_studio/sheet/sheetGroups'
import { acknowledgePendingEdits, revertPendingEdit } from '@/app/products/[id]/edit/_studio/sheet/slotListColumns'
import { channelResetOffer, controlColumnFacts } from '@/app/products/[id]/edit/_studio/sheet/sheetReset'
import { useProductSheetInteraction } from '@/app/products/[id]/edit/_studio/sheet/useProductSheetInteraction'
import { useUnpinOnNarrowSheet } from '@/app/products/[id]/edit/_studio/sheet/useNarrowSheet'
import { useSheetColumns } from '@/app/products/[id]/edit/_studio/sheet/useSheetColumns'
import { useSheetControl } from '@/app/products/[id]/edit/_studio/sheet/useSheetControl'
import { useBandForDensity, useSheetGeometry } from '@/app/products/[id]/edit/_studio/sheet/useSheetGeometry'
import { useSheetGridBindings } from '@/app/products/[id]/edit/_studio/sheet/useSheetGridBindings'
import { useSheetPreferences } from '@/app/products/[id]/edit/_studio/sheet/useSheetPreferences'
import { flaggedColumnKeys, IDENTITY_COLUMN, orderColumnKeys, rankOfColumn, RESERVED_COLUMN_IDS } from '@/app/products/[id]/edit/_studio/sheet/views'
import { reloadImpact } from '@/app/products/[id]/edit/_studio/sheet/master/reloadGuard'
import type { SecondaryPlan } from '@/app/products/[id]/edit/_studio/sheet/master/identitySecondary'
import { ProductCell } from '@/app/products/[id]/edit/_studio/sheet/master/useMasterSheetAdapter'
import { channelCellDetails } from '@/app/products/[id]/edit/_studio/sheet/channel/channelCellDetails'
import { channelCellValueChanged, type ChannelCellEdit, type PendingContentEdit } from '@/app/products/[id]/edit/_studio/sheet/channel/channelCellValueChanged'
import { clearsSelectionOn } from '@/app/products/[id]/edit/_studio/sheet/channel/businessColumns'
import { discardOfferDrafts, offerDraftControls } from '@/app/products/[id]/edit/_studio/sheet/channel/offerDrafts'
import { wholeListWriteField } from '@/app/products/[id]/edit/_studio/sheet/channel/provenance'
import { offersCascade, rowIdOf, rowProgressUnscorable } from '@/app/products/[id]/edit/_studio/sheet/channel/rows'
import { studioRowId, type ChannelScopeChannel, type ChannelSheetRow, type SheetColumn, type StudioCellValue } from '@/app/products/[id]/edit/_studio/sheet/channel/types'
import type { CascadeIntent } from '@/app/products/[id]/edit/_studio/sheet/channel/provenance'
import { LOAD_FIELDS_PERMISSION, useMissingFieldsBanner } from '@/app/products/[id]/edit/_studio/sheet/channel/MissingFieldsBanner'
import { useAuth } from '@/lib/auth/AuthProvider'
import { IDENTITY_SKU_COLUMN } from '@/app/products/[id]/edit/_studio/sheet/identitySkuEdit'
import { destinationLabel as publishDestinationLabel } from '@/app/products/_publication/dialog/outcome'
import { ProductsPublishDialog } from '@/app/products/_publication/dialog/ProductsPublishDialog'
import { publicationScopeKey } from '@/app/products/_publication/dialog/model'
import type { CellFormulas } from '@/app/products/[id]/edit/_studio/useCellFormulas'
import { getBackendUrl } from '@/lib/backend-url'
import { refusedCells } from '@/lib/refused-cells'
import Link from '@/lib/workspaces/Link'
import { BulkActions } from '../_bulk/BulkActions'
import type { CatalogueReadFacts } from './useCatalogueSheetAdapter'
import { CATALOGUE_ABSENT, FAMILY_VERBS_ELSEWHERE, FORMULA_HELD, SEND_NOTE_MS, catalogueEmptyWords, pageCountOf, sendNoteWords, withheldWords } from './catalogueSheetModel'
import {
  LISTING_STATUS_COLUMN, LISTING_STATUS_LABEL, LISTING_STATUS_READ_ONLY, TITLE_KEY, boardChannelColumns, channelColumnsToRead, channelDefaultView,
  listingStatusSheetColumn, listingStatusValue, pinNoteWords, publishFamilies, waitingNoteWords,
} from './catalogueChannelColumns'
import type { ListedFilter } from '../_page/bulkOpsQuery'
import { DEFAULT_VIEW_ID, DEFAULT_VIEW_LABEL, sameColumns } from './catalogueViews'
import { useCatalogueChannelSheet } from './useCatalogueChannelSheet'
import styles from './catalogueSheet.module.css'

type CataloguePageState = Record<string, never>

const TITLE_MIN_WIDTH = 220
const READINESS_WIDTH = 112
const LISTING_STATUS_WIDTH = 132
/** A field that can only change every channel at once: on this page a channel view changes this listing only. */
export const SHARED_FIELD_HERE = 'This field changes every channel at once. Change it on the Shared product view.'
/** How long the title note stays after the save (the send note's own time). */
const PIN_NOTE_MS = SEND_NOTE_MS

export interface CatalogueChannelAdapterProps {
  channel: ChannelScopeChannel
  market: string
  accountId: string | null
  locale: string
  page: number
  limit: number
  search: string
  status: string | null
  productTypes: readonly string[]
  brands: readonly string[]
  /** "Listing here": `yes` · `no` · any. */
  listed: ListedFilter | null
  follows: 'yes' | 'no' | null
  priceMin: number | null
  priceMax: number | null
  stock: readonly string[]
  onSearch: (search: string) => void
  filtersOn: boolean
  onClearFilters: () => void
  onPage: (page: number) => void
  onPageSize: (size: number) => void
  onRead?: (facts: CatalogueReadFacts) => void
}

const formulaOf = (row: ChannelSheetRow | undefined, colId: string): string | null => {
  const formula = (row?.values?.[colId] as { formula?: unknown } | undefined)?.formula
  return typeof formula === 'string' ? formula : null
}

/**
 * Formulas are kept in the product's studio: here every cell's formula state is known from the read (a cell holds one or
 * not), a cell that holds one is held, and nothing saves a formula.
 */
function heldFormulas(rowsRef: { readonly current: readonly ChannelSheetRow[] }): CellFormulas {
  const refused = async () => ({ ok: false, error: FORMULA_HELD })
  const cellOf = (rowId: string, key: string) => rowsRef.current.find((row) => row.rowId === rowId)?.values?.[key] as { formula?: unknown; formulaError?: unknown } | undefined
  return {
    ready: true, loadError: null,
    knownFor: () => true,
    unavailableFor: () => null,
    whenKnown: (_rowId, _key, edit) => edit(),
    sourceLabel: '', sourceLabelFor: () => '',
    replace: refused, save: refused, pinOver: refused,
    exprFor: (rowId, key) => { const formula = cellOf(rowId, key)?.formula; return typeof formula === 'string' ? formula.replace(/^=/, '') : null },
    errorFor: (rowId, key) => { const error = cellOf(rowId, key)?.formulaError; return typeof error === 'string' ? error : null },
    functions: [],
    preview: () => Promise.reject(new Error(FORMULA_HELD)),
    reload: () => undefined,
  }
}

/** The photo and Shopify editors are the studio's (they live in its frame): this page builds no column that opens them. */
const NO_MEDIA_EDITOR = { open: () => undefined, actions: undefined, element: null } as const
const NO_SHOPIFY_EDITOR = { open: () => undefined, closed: () => undefined, historyRefused: () => undefined, element: null } as const

export function useCatalogueChannelAdapter(props: CatalogueChannelAdapterProps): SheetSurfaceModel<ChannelSheetRow, CataloguePageState> {
  const { channel, market, accountId, locale, page, limit } = props
  const { apiRef, gridReady, getGridApi, bindGridApi, releaseGrid, refusalReason, onCellFocused, onCellDoubleClicked, onCellKeyDown,
    onSelectionChanged, clearSelection, rowSelection, selectedRows, setSelectedRows, showRefusedOnly, setShowRefusedOnly, announceRefusals } = useProductSheetInteraction<ChannelSheetRow>('channel')
  const { toast } = useToast()
  const onValueRefused = useMemo(() => refusedCells((words) => toast(words, 'danger')), [toast])
  const scopeLabel = publishDestinationLabel(channel, market)

  /* A title saved here is this listing's own and goes with Publish: the footer says so once the save is confirmed. */
  const titleEditRef = useRef(false)
  const [pinNoteAt, setPinNoteAt] = useState(0)
  const savedAtRef = useRef<(at: string) => void>(() => undefined)

  const [readColumns, setReadColumns] = useState<string[]>(() => channelColumnsToRead(channel, [], []))
  const sheet = useCatalogueChannelSheet({
    channel, market, accountId, locale, page, limit, search: props.search, status: props.status, productTypes: props.productTypes, brands: props.brands,
    listed: props.listed, follows: props.follows, priceMin: props.priceMin, priceMax: props.priceMax, stock: props.stock, columns: readColumns, getGridApi,
    onRefused: announceRefusals,
    onSaved: (at) => {
      savedAtRef.current(at)
      if (titleEditRef.current) { titleEditRef.current = false; setPinNoteAt(Date.now()) }
    },
  })
  const { data, rows, rowsRef, dataRef, loading, error, reload, quietRefresh, tracker, writer, writeSeq, writeInstanceId, sent } = sheet
  const firstLoad = loading && rows.length === 0
  const reloading = loading && !firstLoad
  const { saveStatus, refused, refusedRowIds } = useSheetSaveStatus(writer, tracker, rows, data?.columns)
  savedAtRef.current = saveStatus.saved

  /* The writer is armed for the life of this sheet and knows every row's version (the studio's own two steps). */
  useEffect(() => {
    writer.arm()
    return () => writer.destroy()
  }, [writer])
  useEffect(() => {
    if (data) writer.seed(rows.map((r) => ({ id: r.rowId, version: r.version, row: r })))
  }, [data, rows, writer])

  /* The page header and the tiles read the server's counts from here (never a zero on a failed read). */
  const onRead = props.onRead
  const totals = data?.totals ?? null
  const familiesOnPage = data?.families?.length ?? 0
  useEffect(() => {
    onRead?.({ loading, failed: !!error, totals, familiesOnPage })
  }, [onRead, loading, error, totals, familiesOnPage])

  /* ⌘Z puts a cell that followed back by a reset (the write path's own `reset`), never by storing the value it showed. */
  const resetCellBack = useCallback<ResetCellBack>((rowId, colId, before, onOutcome) => {
    const api = getGridApi()
    const node = api?.getRowNode(rowId)
    const row = node?.data
    if (!api || !node || !row) { onOutcome('dropped'); return }
    const cell = row.values?.[colId]
    if (cell) {
      const shown = inheritedCell(cell, before)
      carryShownCell(cell, shown)
      row.values = { ...row.values, [colId]: shown }
    }
    api.refreshCells({ rowNodes: [node], columns: [colId], force: true })
    writer.set(rowId, colId, null, { row, intent: before.intent, onOutcome })
  }, [getGridApi, writer])
  const undo = useSheetUndo(writer, getGridApi, { tracker, resetCell: resetCellBack })

  const formulas = useMemo(() => heldFormulas(rowsRef), [rowsRef])
  const columnOf = useCallback((colId: string) => dataRef.current?.columns.find((column) => column.key === colId), [dataRef])

  /* A reset that follows the shared value or the base price again (the cell's own menu, Cell details). */
  const cascade = useCallback(async (row: ChannelSheetRow, cell: StudioCellValue, intent: CascadeIntent) => {
    if (!offersCascade(cell)) return
    const colKey = Object.keys(row.values).find((k) => row.values[k] === cell) ?? cell.writeField
    writer.set(row.rowId, colKey, intent.value, { row, intent: intent.action })
  }, [writer])
  const control = useSheetControl<ChannelSheetRow>({
    getGridApi, writer, operation: undo.operation,
    rowIdOf, skuOf: (row) => row.sku,
    offerOf: (row, colId) => (formulaOf(row, colId) ? null : channelResetOffer(row, colId, false, columnOf(colId))),
    listOf: (row, colId) => wholeListWriteField(row.values?.[colId]?.writeField ?? ''),
    columnFacts: (colId) => controlColumnFacts(columnOf(colId)),
    clearsSelection: (colId) => clearsSelectionOn(channel, colId),
    hidesInherited: () => true,
    removeFormula: async () => ({ ok: false, error: FORMULA_HELD }),
    say: (message, tone = 'danger') => toast(message, tone),
    details: {
      explains: (colId) => !!dataRef.current?.columns.some((column) => column.key === colId),
      describe: (row, colId) => {
        const column = columnOf(colId)
        return column ? channelCellDetails(row, column, {
          productLevelOnly: dataRef.current?.meta?.mapping?.productLevelOnly ?? false, scopeLabel, channel, marketplace: market,
          refusedReasonFor: (rowId, key) => formulas.errorFor(rowId, key), exprFor: (rowId, key) => formulas.exprFor(rowId, key), tracker,
          aliasLabel: () => 'Main listing',
          reset: (targets): Promise<void> => control.reset(targets), cascade,
        }) : null
      },
    },
  })
  refusalReason.current = (key, row) => {
    if (key === SCOPE_PROGRESS_COLUMN || key === LISTING_STATUS_COLUMN) return key === LISTING_STATUS_COLUMN ? LISTING_STATUS_READ_ONLY : null
    if (formulaOf(row, key)) return FORMULA_HELD
    const cell = row.values?.[key]
    return cell && (cell.editable === false || cell.writable === false) ? cell.writeBlockedReason ?? null : null
  }

  /* ── the cell edit: the studio's own (`channelCellValueChanged`) ───────────────────────────────────────────────── */
  const revertingRef = useRef(false)
  const acknowledgedRef = useRef(false)
  const editSource = useRef<string | undefined>(undefined)
  const latestValueChanged = useRef<(e: ChannelCellEdit) => void>(() => undefined)
  /* A value that would write through to the shared record: here it becomes THIS listing's own (the studio's `pin`
     answer, one cell at a time, in the same operation). A field with no listing-own address is put back with the reason. */
  const askPending = useCallback((edit: PendingContentEdit) => {
    const { apply } = acknowledgePendingEdits([edit], 'pin')
    if (apply.length) {
      latestValueChanged.current({ data: edit.row, colDef: { colId: edit.colId }, newValue: edit.value, oldValue: edit.previous, source: editSource.current ?? 'edit' })
      return
    }
    revertingRef.current = true
    try {
      revertPendingEdit(edit)
      const api = getGridApi()
      const node = api?.getRowNode(edit.rowId)
      if (node) api?.refreshCells({ rowNodes: [node], columns: [edit.colId], force: true })
    } finally {
      revertingRef.current = false
    }
    tracker.set(edit.rowId, edit.colId, 'refused', SHARED_FIELD_HERE)
    announceRefusals([{ colId: edit.colId, reason: SHARED_FIELD_HERE }])
  }, [getGridApi, tracker, announceRefusals])
  const handle = useMemo(() => channelCellValueChanged({
    getGridApi,
    columns: () => dataRef.current?.columns,
    identitySku: { onValueChanged: (e) => e.colDef.colId === IDENTITY_SKU_COLUMN },
    reverting: revertingRef,
    acknowledged: acknowledgedRef,
    askPending,
    formulas,
    tracker,
    undo,
    latest: latestValueChanged,
    writer,
    reporterRef: { current: { pending: () => undefined, resolved: () => undefined } },
    writeSeq,
    coord: { channel, marketplace: market, accountId: accountId ?? undefined, locale, instanceId: writeInstanceId },
  }), [getGridApi, dataRef, askPending, formulas, tracker, undo, writer, writeSeq, channel, market, accountId, locale, writeInstanceId])
  const onCellValueChanged = useCallback((e: ChannelCellEdit) => {
    if (e.colDef.colId === TITLE_KEY) titleEditRef.current = true
    const outer = editSource.current
    editSource.current = e.source
    try { handle(e) } finally { editSource.current = outer }
  }, [handle])
  latestValueChanged.current = onCellValueChanged

  const { bandWidth, bandWidthRef, bandDerivedRef, revealCell, replayReveal, remeasureSoon } = useSheetGeometry({ scope: 'channel', rows, getGridApi, gridReady, recordId: null })

  /* ── columns: the plan's channel list, then Listing status and Readiness ──────────────────────────────────────── */
  const readinessSpec = useMemo(() => ({ ...progressSheetColumn<SheetColumn>(SCOPE_PROGRESS_COLUMN, 'Readiness', `${scopeLabel}: filled ÷ every field ${scopeLabel} applies here.`), managedBy: undefined }), [scopeLabel])
  const columnsKey = JSON.stringify(data?.columns ?? [])
  const boardColumns = useMemo(() => boardChannelColumns(data?.columns ?? [], channel), [columnsKey, channel]) // eslint-disable-line react-hooks/exhaustive-deps
  const schemaColumns = useMemo(() => (data
    ? [...withSheetGroups(boardColumns), listingStatusSheetColumn(), readinessSpec]
    : []), [data, boardColumns, readinessSpec])
  const allColumnKeys = useMemo(() => schemaColumns.map((c) => c.key), [schemaColumns])
  const viewCtx = useMemo(() => ({ variationAxes: [], locale, scopeLabel, flaggedKeys: flaggedColumnKeys(rows) }), [rows, locale, scopeLabel])
  const prefsBridge = useMemo<PrefsBridgeOptions>(() => ({ columns: [{ key: 'product', locked: true }, ...allColumnKeys.map((key) => ({ key }))], treeColumnKey: 'product' }), [allColumnKeys])

  /* Rows ▾: the studio's chips, counted from the rows on this page. */
  const [activeChipId, setActiveChipId] = useState<string | null>(null)
  const chips = useMemo(() => (data ? buildSheetChips(rows, boardColumns, null, { scope: 'channel', warningsId: 'warnings' }) : [])
    .filter((chip) => isViewChipVisible(chip, activeChipId)), [data, rows, boardColumns, activeChipId])
  const activeChip = chips.find((chip) => chip.id === activeChipId) ?? null

  const serverViews = useMemo(() => [channelDefaultView(channel, SCOPE_PROGRESS_COLUMN, DEFAULT_VIEW_ID, DEFAULT_VIEW_LABEL)], [channel])
  const sheetColumns = useSheetColumns<ChannelSheetRow, CataloguePageState>({
    apiRef, gridReady, columns: schemaColumns, viewCtx, identityColumn: IDENTITY_COLUMN, prefsBridge, activeChip,
    serverViews, landingPresetId: DEFAULT_VIEW_ID,
    // Contract C4: one layout and one list of views per channel, on every market.
    layoutSurface: `bulk-operations:layout:${channel}`,
    productType: null,
    grid: {
      surface: `bulk-operations:${channel}`,
      viewsSurface: `bulk-operations:views:${channel}`,
      baseUrl: getBackendUrl(),
      getPageState: () => ({}),
      applyPageState: () => undefined,
    },
  })
  useBandForDensity(sheetColumns.density, remeasureSoon)
  const { onGridReady, onGridPreDestroyed } = useSheetGridBindings({ apiRef, sheetColumns, bindGridApi, releaseGrid, clearRows: () => setSelectedRows([]) })
  const { preferences, columnDialog, openCustomise, openNewView } = useSheetPreferences({ scope: 'channel', sheetColumns, getGridApi, bandWidthRef, bandDerivedRef, revealCell })
  useUnpinOnNarrowSheet(getGridApi, gridReady)

  const activeCellsRef = useRef<{ byRow: Record<string, string[]> } | null>(null)
  activeCellsRef.current = activeChip?.cells ?? null
  useEffect(() => { const api = getGridApi(); if (api && !api.isDestroyed()) api.refreshCells({ force: true }) }, [activeChip, getGridApi])

  /* Amazon: saved offer changes wait for Publish — the studio's toolbar mark, its filter and its ⋯ items. */
  const [showWaitingOnly, setShowWaitingOnly] = useState(false)
  const discardConfirm = useActionConfirm()
  const offerDrafts = useMemo(() => offerDraftControls(rows, {
    filterOn: showWaitingOnly, toggle: () => setShowWaitingOnly((v) => !v), destination: scopeLabel, labelOf: (colId) => columnOf(colId)?.label ?? colId,
    discard: (impact, targets) => void Promise.resolve(discardConfirm.ask(impact)).then((ok) => { if (ok) discardOfferDrafts(writer, targets, (rowId) => rowsRef.current.find((r) => r.rowId === rowId)) }),
  }), [rows, showWaitingOnly, scopeLabel, columnOf, discardConfirm.ask, writer, rowsRef])
  useEffect(() => { if (!offerDrafts.count.changes) setShowWaitingOnly(false) }, [offerDrafts.count.changes])

  const visibleRows = useMemo(() => {
    const afterRefused = showRefusedOnly && refusedRowIds.size ? filterProductSheetRows(rows, (row) => refusedRowIds.has(productSheetRowKey(row))) : rows
    const afterWaiting = offerDrafts.filterOn ? filterProductSheetRows(afterRefused, offerDrafts.keep) : afterRefused
    return activeChip ? filterProductSheetRows(afterWaiting, (row) => (activeChip.cells.byRow[productSheetRowKey(row)]?.length ?? 0) > 0) : afterWaiting
  }, [rows, showRefusedOnly, refusedRowIds, offerDrafts.filterOn, offerDrafts.keep, activeChip])

  /* The editor takes no formula here (a cell that holds one is held below). */
  const formulaWiring = useMemo<FormulaWiring<ChannelSheetRow>>(() => ({
    canEditRow: () => false,
    candidatesFor: () => [],
    preview: () => Promise.reject(new Error(FORMULA_HELD)),
    functions: () => [],
    exprFor: (rowId, key) => formulas.exprFor(rowId, key),
    errorFor: (rowId, key) => formulas.errorFor(rowId, key),
    colIdOfRef: () => null,
  }), [formulas])
  const scopePage = useMemo(() => (data ? { scope: data.scope } : null), [JSON.stringify(data?.scope ?? null)]) // eslint-disable-line react-hooks/exhaustive-deps
  /* The person's rights, read live (a cell the server serves writable is still written only with the right). */
  const authState = useAuth()
  const authRef = useRef(authState)
  authRef.current = authState
  const authKey = `${authState.status}:${authState.isOwner}:${[...authState.permissions].sort().join(',')}`
  const auth = useMemo(() => ({ has: (permission: string) => authRef.current.has(permission) }), [authKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const attributeColumns = useMemo(() => {
    if (!scopePage) return []
    const gridColumns = withSheetGroups(boardColumns).filter((col) => !RESERVED_COLUMN_IDS.includes(col.key as never))
    const built = control.decorate(buildSheetColumns('channel', {
      data: scopePage, gridColumns, formulaWiring, accountId: accountId ?? undefined, productLevelOnly: false, aliasLabelOf: () => null,
      refusedReasonFor: (rowId, key) => formulas.errorFor(rowId, key), onValueRefused, tracker, activeCellsRef, viewCtx,
      mediaEditor: NO_MEDIA_EDITOR as never, shopifyEditor: NO_SHOPIFY_EDITOR as never, shopifySchema: null,
      auth,
    }))
    // A cell that follows a formula is held, with its reason (formulas are kept in the product's studio).
    return built.map((def) => {
      if ('children' in def) return def
      const own = def.editable
      const colId = def.colId ?? ''
      const editable: ColDef<ChannelSheetRow>['editable'] = typeof own === 'function'
        ? (p) => !formulaOf(p.data, colId) && own(p)
        : (p) => !formulaOf(p.data, colId) && !!own
      return colId === TITLE_KEY ? { ...def, editable, flex: 1, minWidth: TITLE_MIN_WIDTH } : { ...def, editable }
    })
  }, [scopePage, boardColumns, formulaWiring, accountId, formulas, onValueRefused, tracker, viewCtx, auth, control.decorate])

  /* Listing status: the selling state Nexus holds for the row's listing here (read; it changes with Publish). */
  const notListed = `Not listed on ${scopeLabel}. Use Publish… to start listings.`
  const listingStatusColumn = useMemo<ColDef<ChannelSheetRow>>(() => ({
    colId: LISTING_STATUS_COLUMN, headerName: LISTING_STATUS_LABEL, headerTooltip: LISTING_STATUS_READ_ONLY,
    width: LISTING_STATUS_WIDTH, minWidth: LISTING_STATUS_WIDTH, editable: false, sortable: true,
    valueGetter: (p) => (p.data ? listingStatusValue(p.data.listing, channel, notListed) : undefined),
    valueFormatter: (p) => sellingStatusModel(p.value as SellingStatusValue | undefined).pill.label,
    cellRenderer: SellingStatusCell,
    tooltipValueGetter: (p) => sellingStatusModel(p.value as SellingStatusValue | undefined).tooltip,
    comparator: (a: SellingStatusValue | undefined, b: SellingStatusValue | undefined) => String(a?.state ?? '').localeCompare(String(b?.state ?? '')),
  }), [channel, notListed])

  /* Readiness on this channel × market: the studio's progress column, fed this page's rows. */
  const aliasByRow = useMemo(() => {
    const map = new Map<string, NonNullable<typeof data>['aliases'][number]>()
    for (const alias of data?.aliases ?? []) for (const id of alias.rowIds ?? []) map.set(id, alias)
    return map
  }, [data])
  const readinessColumn = useMemo<ColDef<ChannelSheetRow>>(() => ({ ...progressColumn<ChannelSheetRow>({
    colId: SCOPE_PROGRESS_COLUMN,
    headerName: 'Readiness',
    headerTooltip: `Progress on ${scopeLabel}: filled ÷ every field ${scopeLabel} applies here, required and optional. Completeness, not publish readiness.`,
    value: (row) => rowProgressValue(row, rowProgressUnscorable(row, aliasByRow.get(row.rowId) ?? aliasByRow.get(row.id))),
    cell: {
      scopeLabel,
      subjectOf: (p) => (p.data as ChannelSheetRow | undefined)?.sku ?? null,
      actionFor: (field, label) => sheetFieldAction(getGridApi()?.getColumn(field) ? 'visible' : 'absent', label, 'Open the product in the studio to fill it'),
      onGoTo: (field, p) => {
        const row = p.data as ChannelSheetRow | undefined
        const api = getGridApi()
        if (row && api && !api.isDestroyed()) landOnCell(api, { rowId: row.rowId, colId: field, reveal: (colId) => revealCell(colId, 'reveal'), root: document.querySelector('.nds-grid-sheet') ?? undefined })
      },
    },
  }), width: READINESS_WIDTH, minWidth: READINESS_WIDTH }), [scopeLabel, aliasByRow, getGridApi, revealCell])

  const columnDefs = useMemo(() => {
    if (!data) return []
    const rank = new Map(orderColumnKeys(schemaColumns, viewCtx).map((k, i) => [k, i]))
    const ordered = attributeColumns.map((c, i) => ({ c, r: rankOfColumn(c, rank), i })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.c)
    return [...ordered, listingStatusColumn, readinessColumn]
  }, [data, attributeColumns, listingStatusColumn, readinessColumn, schemaColumns, viewCtx])

  /* The Product cell's second line: none (no axis column is on this page's list; the studio's own rule, `secondaryPlan`). */
  const secondaryRef = useRef<SecondaryPlan>({ mode: 'none', axisKeys: [] })
  const autoGroupColumnDef = useMemo<ColDef<ChannelSheetRow>>(() => ({
    headerName: 'Product', colId: 'product', width: bandWidth, minWidth: BAND_WIDTH_FLOOR,
    pinned: 'left', lockPinned: true, lockPosition: 'left',
    cellRenderer: ProductCell, cellClass: 'nds-ag-cell', suppressHeaderMenuButton: true,
    cellRendererParams: { secondaryRef },
    headerTooltip: 'Family — a parent and its children. Enter opens the product in the studio.',
    tooltipValueGetter: () => 'Enter opens this product in the studio',
  }), [bandWidth])

  /* A hidden column turned on is read from then on (never every column). */
  const readColumnsRef = useRef(readColumns)
  readColumnsRef.current = readColumns
  const landedRef = useRef(false)
  landedRef.current = sheetColumns.landed
  const readShownColumns = useCallback(() => {
    const api = getGridApi()
    if (!landedRef.current || !api || api.isDestroyed()) return
    const next = channelColumnsToRead(channel, readColumnsRef.current, api.getAllDisplayedColumns().map((column) => column.getColId()))
    if (!sameColumns(next, readColumnsRef.current)) setReadColumns(next)
  }, [getGridApi, channel])
  const onDisplayedColumns = useCallback(() => { replayReveal(); readShownColumns() }, [replayReveal, readShownColumns])
  useEffect(() => { if (sheetColumns.landed) readShownColumns() }, [sheetColumns.landed, readShownColumns])

  const headerPaste = useHeaderPaste<ChannelSheetRow>(schemaColumns.map((c) => ({ colId: c.key, headerName: c.label, formerNames: c.formerNames })), (message, tone) => toast(message, tone))
  const pasteBlock = useMemo(() => withoutClipboardEnd(headerPaste.processDataFromClipboard), [headerPaste.processDataFromClipboard])
  const defaultColDef = useMemo<ColDef<ChannelSheetRow>>(() => ({ sortable: true, resizable: true, ...headerPaste.defaultColDef }), [headerPaste.defaultColDef])

  const cellMenuRef = useRef(control.cellMenuItems)
  cellMenuRef.current = control.cellMenuItems
  const clipboardMenu = useMemo(() => actionContextMenu<ChannelSheetRow>({ actions: [], onSelect: () => undefined, isRecord: (row) => !!row?.id }), [])
  const contextMenu = useCallback<typeof clipboardMenu>((p) => {
    const own = cellMenuRef.current(p)
    const rest = clipboardMenu(p)
    return own.length ? [...own, 'separator', ...rest] : rest
  }, [clipboardMenu])

  const reloadConfirm = useActionConfirm()
  const onReload = useCallback(async () => {
    const impact = reloadImpact({ pending: writer.pending, refused, unknown: writer.unknownCount })
    if (impact && !(await reloadConfirm.ask(impact))) return
    if (impact) writer.discard()
    reload()
  }, [writer, refused, reload, reloadConfirm])

  const onExport = useCallback(() => {
    const api = getGridApi()
    if (!api || api.isDestroyed() || !data) return
    try {
      const r = exportGridCsv<ChannelSheetRow>(api, `bulk-operations-${channel.toLowerCase()}-${market}-page-${page}`, {
        columns: sheetColumns.orderedKeys,
        leading: [{ colId: '__sku', header: 'SKU', value: (row) => row.sku }],
        narrowed: !!props.search,
      })
      toast(`Exported this page: ${r.rows} ${r.rows === 1 ? 'row' : 'rows'} · ${r.columns} columns to ${r.fileName}`, 'success')
    } catch (e) {
      toast(e instanceof GridExportRefused ? e.message : 'Could not build the file.', 'danger')
    }
  }, [getGridApi, data, channel, market, page, sheetColumns.orderedKeys, props.search, toast])

  /* Find and replace in the titles (DS-5): ONE operation, one save, one ⌘Z; each title becomes this listing's own. */
  const [findOpen, setFindOpen] = useState(false)
  const titles = titleFindReplace(data?.columns, sheetColumns.gridKeysOf, locale)
  const apply = useCallback((changes: Parameters<typeof writeChangesAsOneOperation>[2]) => writeChangesAsOneOperation(undo.operation, getGridApi, changes), [undo.operation, getGridApi])

  /* The footer's notes: what the last save queued (while ⌘Z can still stop it), a title that waits for Publish, and
     Amazon's saved changes on this page. */
  const [now, setNow] = useState(() => Date.now())
  const lastNote = Math.max(sent.at, pinNoteAt)
  useEffect(() => {
    if (!lastNote) return
    setNow(Date.now())
    const timer = setTimeout(() => setNow(Date.now()), SEND_NOTE_MS + 50)
    return () => clearTimeout(timer)
  }, [lastNote])
  const sendNote = sent.at && now - sent.at < SEND_NOTE_MS && !refused ? sendNoteWords(sent.sends) : null
  const pinNote = pinNoteAt && now - pinNoteAt < PIN_NOTE_MS ? pinNoteWords(scopeLabel) : null
  const waitingNote = waitingNoteWords(offerDrafts.count.rows, scopeLabel)

  const clearRowFilters = () => {
    setActiveChipId(null)
    setShowRefusedOnly(false)
    setShowWaitingOnly(false)
    getGridApi()?.setFilterModel(null)
  }
  const empty = catalogueEmptyWords(props.filtersOn)
  const emptyState = rows.length > 0 ? sheetEmptyState(rows.length, clearRowFilters, onReload)
    : empty.kind === 'filtered' ? { title: empty.title, message: empty.message, action: { label: empty.action, onClick: props.onClearFilters } }
      : { title: empty.title, message: empty.message, action: <span className={styles.emptyActions}>
        <Button asChild size="sm" variant="secondary"><Link href="/products">Products list</Link></Button>
      </span> }
  const withheldLine = withheldWords(data?.meta.withheldColumns ?? [])
  const families = data?.page?.families ?? 0
  const overflow: MenuItemDef[] = [
    control.cellDetails.overflowItem,
    ...offerDrafts.menu,
    { id: 'family-verbs', label: 'Add variations, classification, delete', disabled: true, description: FAMILY_VERBS_ELSEWHERE, onSelect: () => undefined },
  ]
  const notes = data?.meta.notes ?? []
  /* PAGE-3c — Publish… opens the Publish window for the ticked families, starting on this view's channel, market and
     account (the Listings window's own start, `initialKeys`). The families are frozen when it opens; on close the sheet reads
     its rows again quietly (a sent Status or a started listing shows), edits in flight kept. */
  const [publishing, setPublishing] = useState<{ productIds: string[]; familyCount: number } | null>(null)
  const publishStart = accountId ? [publicationScopeKey({ channel, marketplace: market, accountId })] : undefined
  /* The channel's rules for a product type are not loaded yet: the studio's banner (and its Load button). */
  const fieldsBanner = useMissingFieldsBanner({ channel, market, missing: data?.meta.schemaMissing ?? [], ready: !!data && !loading && authState.status !== 'loading',
    canLoad: authState.has(LOAD_FIELDS_PERMISSION), onLoaded: reload })

  return {
    scope: 'channel',
    loading, reloading, unavailable: !!error,
    errorLabel: `${scopeLabel} listings`,
    errorMessage: error,
    backendMissing: false,
    retry: reload,
    columns: sheetColumns,
    saveStatus,
    toolbar: {
      visible: visibleRows.length,
      total: rows.length,
      selected: selectedRows.length,
      selectionActions: <>
        <BulkActions scope="channel" rows={selectedRows} pageRows={rows} columns={boardColumns} apply={apply} tracker={tracker} sent={sent} market={market} locale={locale} channel={channel} accountId={accountId} reset={control.reset}
          onFindReplace={titles ? () => setFindOpen((open) => !open) : undefined} findReplaceOpen={findOpen} />
        <Button size="sm" onClick={() => setPublishing(publishFamilies(selectedRows))}>Publish…</Button>
      </>,
      onClearSelection: clearSelection,
      descriptor: <span className="nds-cell-muted"> · {scopeLabel}</span>,
      search: props.search,
      onSearch: props.onSearch,
      searchMode: 'server',
      onCustomise: openCustomise,
      onNewView: openNewView,
      onExport: () => onExport(),
      exportPurpose: 'review',
      exportCounts: { view: sheetColumns.visibleAttributeKeys().length, all: sheetColumns.orderedKeys.length },
      exportDisabled: !data || loading,
      onReload,
      loading,
      unavailable: !!error,
      overflow,
      status: offerDrafts.mark ? [offerDrafts.mark] : [],
      absent: CATALOGUE_ABSENT,
    },
    status: { rows: visibleRows.length },
    chips: { list: chips, activeId: activeChipId, onToggle: setActiveChipId },
    languagesView: false,
    findReplace: titles ? { ...titles, rowLabel: (row: ChannelSheetRow) => row.sku, apply, open: findOpen, onOpenChange: setFindOpen } : undefined,
    pager: { page, pageCount: pageCountOf(families, limit), pageSize: limit, onPage: props.onPage, onPageSize: props.onPageSize, families },
    footerLead: sendNote || pinNote || waitingNote ? <>
      {sendNote && <GridSheetNote kind="hint">{sendNote}</GridSheetNote>}
      {pinNote && <GridSheetNote kind="hint">{pinNote}</GridSheetNote>}
      {!sendNote && !pinNote && waitingNote && <GridSheetNote kind="hint">{waitingNote}</GridSheetNote>}
    </> : null,
    footerNote: <SheetFooterNote showRefusedOnly={showRefusedOnly} onToggleRefused={() => setShowRefusedOnly((v) => !v)} onRetry={() => { writer.retryFailed() }} source={saveStatus} layoutRecovery={sheetColumns.loadError ? { retry: sheetColumns.reloadSavedPreferences } : null} />,
    footerBefore: <>{reloadConfirm.element}{discardConfirm.element}</>,
    footerExtra: null,
    notice: <>
      {notes.map((note) => <Banner key={note} tone="info" title={note} />)}
      {fieldsBanner}
      {withheldLine && <Banner tone="info" title={withheldLine} />}
    </>,
    grid: {
      noRowsOverlayComponentParams: emptyState,
      getContextMenuItems: contextMenu,
      flatTree: true,
      groupDefaultExpanded: -1,
      rowData: firstLoad ? [] : visibleRows,
      onFirstDataRendered: remeasureSoon,
      onRowDataUpdated: remeasureSoon,
      onDisplayedColumnsChanged: onDisplayedColumns,
      onColumnResized: replayReveal,
      columnDefs,
      defaultColDef,
      autoGroupColumnDef,
      getRowId: (p: { data: ChannelSheetRow }) => p.data.rowId,
      // One family = its root and its variations (the read's main listing rows), never an alias band.
      getDataPath: (d: ChannelSheetRow) => (d.parentId ? [studioRowId(d.aliasId, d.parentId), d.rowId] : [d.rowId]),
      rowSelection,
      onSelectionChanged,
      onGridReady,
      onGridPreDestroyed,
      onCellValueChanged,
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
    beforePreferences: <>
      {control.element}
      {publishing && <ProductsPublishDialog productIds={publishing.productIds} familyCount={publishing.familyCount} initialKeys={publishStart}
        onClose={() => { setPublishing(null); void quietRefresh(() => !tracker.hasOpenChanges && (getGridApi()?.getEditingCells().length ?? 0) === 0) }} />}
    </>,
  }
}
