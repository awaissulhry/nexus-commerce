'use client'

/**
 * MX.P — the Matrix page (design `docs/2026-09-13-matrix-page-design.md`, Revision + §3): rows = the
 * family's variants, columns = every coordinate the family is listed on, cells = the offer and
 * inventory controls the operator turns.
 *
 *     [ 21 rows · 1 parent · 20 variants   Find…   chips   Views Customise Export ⋯ ]   40px
 *     [ Selected 12 rows   Edit…   Stock source…   Send to FBA…   Clear ]          (while rows are ticked)
 *     [ PRODUCT │ SHARED                 │ AMAZON EU · INVENTORY · IT DE │ AMAZON · IT │ … ]   30px
 *     [ Product │ Base price Stock Case FBA qty │ Fulfilment From Mode Qty Buffer │ Listing Status Price Sale ] 28px
 *     [ … 36px rows … ]
 *     [ 21 rows · 20 variants · Not listed: Amazon NL BE · eBay FR ]
 *
 * ## What this file composes, and what it refuses to re-implement
 *
 * The ROWS are the master sheet's (`useMasterSheet` — identity, version, completeness, the writer
 * and the tracker), the axis values and face images the family read's (`useFamilyProjections`), the
 * CELLS the Matrix read's (`useMatrix`), the cell DEFINITIONS the engine's (`matrixColumnDef`, MX.G),
 * the toolbar `SheetToolbar`, the Customise dialog the ONE `PreferencesModal`, and every change to the
 * ticked rows ONE dialog (`bulk/`, Owner 2026-10-07: "Edit…" — any field, on the markets chosen, preview,
 * apply, Undo). ONE state: every coordinate at once; the scope bar FILTERS the groups
 * (`filters.ts`). Nothing here derives a number — quantities, prices and states arrive on the read.
 *
 * Owner 2026-10-08: no Sync column — a failed push is the Qty / Price cell's ✗ and the Amazon EU conflict the Qty cell's
 * ⚠ (`matrixCells.ts`); no preview mode — a failed read is the load-error state, never fixture numbers; the Amazon EU
 * shared quantity is said by the group's label and the Edit preview only; `Not listed` columns start hidden (one footer
 * line names them, Customise shows them).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { Banner, useToast, type MenuItemDef } from '@/design-system/components'
import { Button, InfoTip } from '@/design-system/primitives'
import { PreferencesModal, type PreferencesColumnSpec, type PreferencesValue } from '@/design-system/patterns'
import {
  ALL_VIEW_ID,
  columnStateToPrefs,
  columnsViewPayload,
  exportGridCsv,
  GridExportRefused,
  GridSheet,
  GridSheetNote,
  GridSheetStatus,
  gridGeometry,
  gridSelection,
  isColumnsViewPayload,
  matrixCellEditable,
  matrixCellOpens,
  matrixCellText,
  matrixWrite,
  MATRIX_UNCHANGED,
  NexusGrid,
  prefsToColumnState,
  SHEET_GRID_OPTIONS,
  SHEET_STATE_OVERLAYS,
  SheetLoadError,
  sheetEmptyState,
  useGridLifetime,
  useGridState,
  writeGate,
  type ColDef,
  type ColumnsViewPayload,
  type GridApi,
  type GridReadyEvent,
  type GridViewPreset,
  type ICellRendererParams,
  type SavedGridView,
} from '@/design-system/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { FBA_SEND_COPY } from '@nexus/shared/fba-send'
import { emitInvalidation, useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { InventoryEditorModal } from '@/app/products/next/InventoryEditorModal'
import type { InventoryEditorTarget } from '@/app/products/next/useInventoryEditor'
import { DEFAULT_DENSITY } from '@/app/products/next/density'

import { usePublicationBarrier, useRegisterViewChip, useSaveReporter, useStudioScope, useViewChips } from '../contracts'
import { useMasterSheet } from '../sheet/master/useMasterSheet'
import { useReferenceNames } from '../sheet/useReferenceNames'
import { useEditorRoom } from '../sheet/useEditorRoom'
import { useNarrowSheet, useUnpinOnNarrowSheet } from '../sheet/useNarrowSheet'
import type { PublishActionCell } from '@nexus/shared/publish-actions'
import { usePublishActions } from '../sheet/usePublishActions'
import type { PublishActionsDestination } from '../sheet/publishActionsApi'
import { usePublishCellEditing, type PublishCellPlace } from '../sheet/usePublishCellEditing'
import { STATUS_COLUMN_LABEL, STATUS_READ_FAILED, statusCellText, statusCellValue, statusColumn, type PublishCellReadState } from '../sheet/channel/statusColumn'
import { ACTION_ROLE_CANNOT_PUBLISH } from '../sheet/channel/channelActions'
import { listingLabel } from '../sheet/master/sharedActionColumn'
import type { StudioRow } from '../sheet/master/types'
import { orderByAxisValues, type AxisSummary } from '../variants/family/coverage'
import { familyAxes, familyAxisValues, familyReadScope } from '../sheet/familyOrder'
import { useFamilyProjections } from '../variants/family/useFamilyProjections'

import { matrixChip, matrixChips } from './chips'
import { absentHint, absentLine, BASE_PRICE_COL, buildMatrixColumns, CASE_COL, caseViewOf, channelTone, drawnCells, FBA_COL, fbaUnitsOf, hasMatrixStatus, IDENTITY_COL, isMatrixStatusColId, matrixColId, matrixGroupKeyOf, matrixStatusColId, MATRIX_GROUP_TONES, notListedLine, parseMatrixColId, STOCK_COL } from './columns'
import { SCOPE_PROGRESS_COLUMN } from '../sheet/progressColumns'
import type { BusinessPriceSetting } from '@nexus/shared/business-price'
import { MATRIX_CELL_LABELS, MATRIX_COPY, type CoordinateKey, type FulfilmentMethod, type MatrixCellKind, type MatrixCells, type MatrixCoordinate, type MatrixWriteCell, type MatrixWriteOutcome } from './contract'
import { filterCoordinates, filterNote, visibleCoordinateKeys } from './filters'
import { MatrixSelectionActions } from './MatrixSelectionActions'
import { StockSourceDialog, type StockSourceSwitched, type StockSourceTarget } from './StockSourceDialog'
import { sharingApi } from '@/app/settings/sharing/sharingApi'
import { MatrixToolbar, type MatrixPageState } from './MatrixToolbar'
import { useMatrix } from './useMatrix'
import { forgetUnsaved, isMatrixHistoryValue, matrixHistoryAfter, matrixHistoryBefore, matrixHistoryColId, matrixStepReplay, MATRIX_UNDO_COPY, type MatrixHistoryNote } from './matrixUndo'
import { baseRowResult, BULK_EDIT_SOURCE, createBaseLine, type BaseRowAnswer } from './baseLine'
import { createInFlight, matrixPublicationBarrier } from './publishGuard'
import { withStamp } from './stamps'
import { SheetUndoHistory, undoShortcut, writeHistoryValues, type ApplyCellValues } from '@/design-system/grid/sheet/sheetUndo'
import { clearsNothing, matrixStatusCell, publishCellsByPlace, savedBeforeMatrixBusiness, savedBeforeMatrixCase, savedBeforeMatrixFrom, savedBeforeMatrixStatus } from './statusCells'
import { FROM_LABEL, fromBefore, fromCellText, fromCellView, fromGroupKey, isMatrixFromColId, matrixFromColId } from './sellsFrom'
import { SellsFromDialog, type SellsFromSaved, type SellsFromTarget, type SellsFromWrite } from './SellsFromDialog'
import { CaseDialog, type CaseSaved, type CaseTarget } from './CaseDialog'
import { BusinessPricingDialog, type BusinessSaved, type BusinessTarget, type BusinessWrite } from './BusinessPricingDialog'
import { allVariants, CASE_MIXED } from './casePack'
import { refusalLead, refusedRowIds, type RefusedMark } from './refusals'
import { BulkEditDialog } from './bulk/BulkEditDialog'
import { SendToFbaDialog, type SendToFbaAdded, type SendToFbaTarget } from './fba/SendToFbaDialog'
import { DONE_COPY, deleteDraft, fbaPageHref, footerLinks, hasAmazonListing, openPlans, postDraftAdd, sendDescription, sendHeld, sendProductIds, underWayPlans } from './fba/sendToFba'
import { FBA_ROUTES, readOnePlanAnswer } from './fba/plansDrawer'
import { FbaPlansDrawer } from './fba/FbaPlansDrawer'
import { createBulkSource, type BulkDoors } from './bulk/bulkSource'
import { BULK_NOT_ON_SCREEN, bulkFieldOfKind, caseHandoffHeld, type BulkContext } from './bulk/fields'
import type { BulkEditSource, BulkFieldId, BulkInitial } from './bulk/types'
import styles from './matrix.module.css'

/** One ⌘Z record of a Matrix write: the cell, and what the write saved (`matrixHistoryAfter`). */
type HistoryNote = MatrixHistoryNote
/** The page's one way to send cells: in line, with their ⌘Z step taken when they are sent. */
type SendCells = (cells: readonly MatrixWriteCell[] | (() => readonly MatrixWriteCell[]), opts?: { quiet?: boolean; notes?: readonly HistoryNote[] }) => Promise<MatrixWriteOutcome[]>

/** Saved views live here (design D-MX8); widths, pins and sort are remembered per surface. */
export const MATRIX_VIEWS_SURFACE = 'product-edit:views:matrix'
export const MATRIX_LAYOUT_SURFACE = 'product-edit:matrix'
const PERSIST_KEYS = ['columnSizing', 'columnPinning', 'sort'] as const

const INVENTORY_KINDS: readonly MatrixCellKind[] = ['fulfilment', 'syncMode', 'syncQty', 'syncBuffer']
const PRICING_KINDS: readonly MatrixCellKind[] = ['price', 'salePrice', 'businessPrice', 'businessTiers']
const BUSINESS_KINDS: readonly MatrixCellKind[] = ['businessPrice', 'businessTiers']
/** For `useEditorRoom`: the cells of these columns open a window of their own, so the table need not move for them. */
const matrixEditorColumn = (colId: string) => (colId === STOCK_COL || colId === CASE_COL || colId === FBA_COL || isMatrixFromColId(colId)
  || BUSINESS_KINDS.includes(parseMatrixColId(colId)?.kind as MatrixCellKind) ? null : undefined)

/** The Status columns' read: every market, each as its own channel sheet reads it (new rows on each main listing). */
const MATRIX_PUBLISH_DESTINATION: PublishActionsDestination = { newRows: 'every' }

const channelLabelOf = (channel: string): string =>
  ({ AMAZON: 'Amazon', EBAY: 'eBay', SHOPIFY: 'Shopify', ETSY: 'Etsy', WOOCOMMERCE: 'WooCommerce' } as Record<string, string>)[channel] ?? channel

export function MatrixSurface({ productId }: { productId: string }) {
  const { getApi: getGridApi, bind: bindGridApi, onGridPreDestroyed: releaseGrid } = useGridLifetime<GridApi<StudioRow>>()
  const reporter = useSaveReporter()
  const { has, status: authStatus } = useAuth()
  const toast = useToast()
  const studioScope = useStudioScope()
  const { scope, market, locale, accountId } = studioScope
  /* The family read's market and language — the Information page asks with the same rule (`familyReadScope`). */
  const { market: marketOrFirst, locale: localeOrFirst } = familyReadScope(studioScope)

  /* ── the rows: the sheet's, with the family read's axis values and images merged in ─────── */

  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null)
  const onWriteStart = useCallback((id: string, rowId: string) => reporter.pending(id, rowId), [reporter])
  const onWriteEnd = useCallback((id: string, ok: boolean, msg?: string, rowId?: string) => reporter.resolved(id, ok, msg, rowId), [reporter])
  const onSettled = useCallback(({ ok, savedAt }: { rowId?: string; ok: boolean; savedAt: string }) => { if (ok) setLastSavedAt(savedAt) }, [])
  const { sheet: loadedSheet, loading, reloading: sheetReloading, error, contractProblems, reload, writer, tracker, conflicts, bindGrid } = useMasterSheet({
    productId, market: marketOrFirst, locale: localeOrFirst, onWriteStart, onWriteEnd, onSettled,
  })
  const sheet = useReferenceNames(loadedSheet, 'MASTER', marketOrFirst)
  const projectionsQuery = useFamilyProjections(productId, marketOrFirst, localeOrFirst)
  const projections = projectionsQuery.projections
  const axisKeys = useMemo(() => projections.axes.map((a) => a.key), [projections.axes])

  const rows = useMemo<StudioRow[]>(() => {
    const base = sheet?.rows ?? []
    if (axisKeys.length === 0 && Object.keys(projections.images).length === 0) return base
    return base.map((row) => {
      const axisValues = familyAxisValues(projections, row)
      const mine = projections.images[row.id]
      return { ...row, axisValues, imageUrl: row.imageUrl ?? mine?.url ?? null, imageInherited: row.imageUrl ? row.imageInherited : mine?.inherited, axisValuesSuspect: projections.suspect?.[row.id] ?? [] }
    })
  }, [sheet, axisKeys, projections.axisValues, projections.images, projections.suspect])
  const rowsRef = useRef<StudioRow[]>(rows)
  rowsRef.current = rows

  /* The family order the Information page shares — it builds the same axes with the same rule (`sheet/familyOrder.ts`). */
  const axes = useMemo<AxisSummary[]>(() => familyAxes(projections, sheet?.columns ?? [], rows), [projections.axes, sheet, rows])
  const axesRef = useRef<AxisSummary[]>(axes)
  axesRef.current = axes
  const ordered = useMemo(() => orderByAxisValues(rows, axes), [rows, axes])
  const orderedRef = useRef(ordered)
  orderedRef.current = ordered

  /* ── the Matrix read ─────────────────────────────────────────────────────────────────────── */

  const getApiForMatrix = useCallback(() => getGridApi() as GridApi<{ id: string }> | null, [getGridApi])
  /* A server refusal is said the way the page says its own (`sayReason`, defined below with the verbs). */
  const sayRefusal = useRef<(reason: string) => void>(() => {})
  const onRefused = useCallback((reason: string) => sayRefusal.current(reason), [])
  /* A Matrix write (Fulfilment, Mode, Qty, a verb…) can move what a market's Status offers (an FBA warning, what may be
     paused): the Status read follows it, once per burst — as the Information page reads its own fresh. */
  const readStatusAgain = useRef<() => void>(() => {})
  const statusReread = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (statusReread.current) clearTimeout(statusReread.current) }, [])
  const onMatrixSettled = useCallback((info: { ok: boolean; savedAt: string }) => {
    onSettled(info)
    if (!info.ok) return
    if (statusReread.current) clearTimeout(statusReread.current)
    statusReread.current = setTimeout(() => { statusReread.current = null; readStatusAgain.current() }, 400)
  }, [onSettled])
  const matrix = useMatrix({ productId, accountId: accountId ?? null, locale, tracker, getApi: getApiForMatrix, onSettled: onMatrixSettled, onRefused })
  const read = matrix.read

  /* ── the scope bar FILTERS the groups (filters.ts) ───────────────────────────────────────── */

  const filter = useMemo(() => ({ scope, market }), [scope, market])
  const visibleCoordinates = useMemo(() => (read ? filterCoordinates(read.coordinates, filter) : []), [read, filter])
  const visibleKeys = useMemo(() => (read ? visibleCoordinateKeys(read.coordinates, filter) : null), [read, filter])
  const scopeNote = useMemo(() => (read ? filterNote(read.coordinates, filter, channelLabelOf) : null), [read, filter])
  /* Owner 2026-10-08: the coordinates with no listing start hidden — ONE footer line names them (Customise shows them). */
  const notListed = useMemo(() => notListedLine(visibleCoordinates), [visibleCoordinates])

  /* ── chips ───────────────────────────────────────────────────────────────────────────────── */

  const chipBar = useViewChips()
  const chips = useMemo(() => matrixChips(read, visibleKeys), [read, visibleKeys])
  /* By id, never by place (P12): a chip added to `matrixChips` cannot shift another chip's count onto the wrong id. */
  useRegisterViewChip('matrix-pinned', matrixChip(chips, 'matrix-pinned'))
  useRegisterViewChip('matrix-paused', matrixChip(chips, 'matrix-paused'))
  useRegisterViewChip('matrix-oversold', matrixChip(chips, 'matrix-oversold'))
  useRegisterViewChip('matrix-sync-issues', matrixChip(chips, 'matrix-sync-issues'))
  useRegisterViewChip('matrix-suppressed', matrixChip(chips, 'matrix-suppressed'))
  useRegisterViewChip('matrix-not-selling', matrixChip(chips, 'matrix-not-selling'))

  /* ── refusals: every refused cell, its reason, and a view of the rows they are on ────────── */

  const [refusedMarks, setRefusedMarks] = useState<RefusedMark[]>([])
  useEffect(() => {
    const collect = () => {
      const marks: RefusedMark[] = []
      for (const row of rowsRef.current) for (const c of visibleCoordinates) for (const k of drawnCells(c)) {
        const m = tracker.get(row.id, matrixColId(c.key, k))
        if (m?.state === 'refused') marks.push({ rowId: row.id, coordinate: c, kind: k, reason: m.reason })
      }
      setRefusedMarks(marks)
    }
    collect()
    return tracker.subscribe(collect)
  }, [tracker, visibleCoordinates])
  const [showRefusedOnly, setShowRefusedOnly] = useState(false)
  useEffect(() => { if (refusedMarks.length === 0) setShowRefusedOnly(false) }, [refusedMarks.length])
  const refusedIds = useMemo(() => refusedRowIds(refusedMarks), [refusedMarks])
  const refusalExample = useMemo(() => refusalLead(refusedMarks), [refusedMarks])
  const refusalReason = refusedMarks.find((mark) => mark.reason)?.reason ?? refusalExample

  const [search, setSearch] = useState('')
  /* The parent's chevron (the Information page's tree control): the variants fold away under it and come back. */
  const [variantsCollapsed, setVariantsCollapsed] = useState(false)
  const variantsCollapsedRef = useRef(false)
  variantsCollapsedRef.current = variantsCollapsed
  const onToggleVariants = useCallback(() => setVariantsCollapsed((v) => !v), [])
  const visibleRows = useMemo(() => {
    const chipRows = chipBar.active?.cells.byRow
    const needle = search.trim().toLowerCase()
    return ordered.filter((row) => {
      if (variantsCollapsed && !row.isParent) return false
      if (showRefusedOnly && refusedIds.size > 0 && !refusedIds.has(row.id)) return false
      if (chipRows && !(row.id in chipRows)) return false
      if (!needle) return true
      const line = axesRef.current.map((a) => String(row.axisValues?.[a.key] ?? '')).join(' ')
      return `${row.sku} ${row.name ?? ''} ${line}`.toLowerCase().includes(needle)
    })
  }, [ordered, chipBar.active, search, showRefusedOnly, refusedIds, variantsCollapsed])

  /* ── the bulk Edit: one dialog for every change (Owner 2026-10-07) ─────────────────────────── */

  /* ONE way a refusal sentence reaches the operator, de-duplicated the way the sheet does it (a fill
     refused twenty times for one reason is one sentence). */
  const lastSaid = useRef({ text: '', at: 0 })
  const sayReason = useCallback((reason: string, tone: 'info' | 'danger') => {
    const now = Date.now()
    if (reason === lastSaid.current.text && now - lastSaid.current.at < 2500) return
    lastSaid.current = { text: reason, at: now }
    toast.toast(reason, tone)
  }, [toast])
  sayRefusal.current = (reason: string) => sayReason(reason, 'danger')
  const [selectedRows, setSelectedRows] = useState<StudioRow[]>([])
  // Shared stock by SKU (2026-10-01): "Stock source…" — the ticked SKUs, or the whole family when the parent is ticked.
  const [stockSourceTargets, setStockSourceTargets] = useState<StockSourceTarget[] | null>(null)
  const canSwitchStock = has('inventory.adjust')
  /* Stock per location (Owner 2026-10-07): the Stock cell opens the Products page's inventory editor — the SAME
     component — for its row: a parent opens the family, a variant its own SKU. */
  const [stockRow, setStockRow] = useState<InventoryEditorTarget | null>(null)
  const openStock = useCallback((rowId: string) => {
    const r = rowsRef.current.find((x) => x.id === rowId)
    const m = matrix.rowOf(rowId)
    if (!r || !m) return
    // A variant often has no name of its own: the editor's title is then the family's name.
    const parent = rowsRef.current.find((x) => matrix.rowOf(x.id)?.role === 'parent')
    const name = r.name?.trim() || parent?.name?.trim() || r.sku
    setStockRow({ id: r.id, sku: r.sku, name, isParent: m.role === 'parent', imageUrl: r.imageUrl ?? null })
  }, [matrix])
  const stockDoor = canSwitchStock ? openStock : undefined
  // The editor's Apply says `stock.adjusted` (this tab and the others): the Matrix re-reads its numbers quietly.
  useInvalidationChannel('stock.adjusted', () => { matrix.refresh() })
  /* "Sells from" (Step 2, Owner 2026-10-07): each market group's From cell opens one small pop-up — this product's
     warehouses, or the market default for every product. Read through refs so the door stays one function. */
  const readRef = useRef(read)
  readRef.current = read
  const [fromTarget, setFromTarget] = useState<SellsFromTarget | null>(null)
  const openFrom = useCallback((rowId: string, key: CoordinateKey, anchor: HTMLElement | null) => {
    const r = rowsRef.current.find((x) => x.id === rowId)
    const coord = readRef.current?.coordinates.find((c) => c.key === key)
    if (!r || !coord || !matrix.cellsOf(rowId, key)?.source?.writable) return
    setFromTarget({ rowId, sku: r.sku, coordinate: coord, anchor })
  }, [matrix.cellsOf])
  const fromDoor = canSwitchStock && (read?.locations?.length ?? 0) > 0 ? openFrom : undefined
  /** The page's one way to send cells (defined with the history below); the pop-ups' saves go through it too. */
  const sendCellsRef = useRef<SendCells | null>(null)
  /** A pop-up toast's Undo: THE ⌘Z step its save was recorded as (defined with the history below) — one way back, not two. */
  const undoNotesRef = useRef<(notes: readonly HistoryNote[]) => Promise<void>>(async () => {})
  /**
   * This product's choice, through the Matrix door at the cell's current version: in line with every other write and one
   * ⌘Z step like a typed cell (2026-10-13); quiet: the pop-up says a refusal. Its toast's Undo is that ⌘Z step.
   */
  const writeSource = useCallback(async (rowId: string, key: CoordinateKey, codes: string[]): Promise<SellsFromWrite | null> => {
    const cells = matrix.cellsOf(rowId, key)
    if (!cells?.source || !cells.listingId || !sendCellsRef.current) return null
    const note: HistoryNote = { rowId, key, colId: matrixHistoryColId(key, 'source'), after: matrixHistoryAfter(codes) }
    const cell = withStamp({ rowId, coordinateKey: key, cell: 'source', value: codes, expectedVersion: cells.version, expectedListingId: cells.listingId }, matrix.savedCellsOf(rowId, key))
    const [outcome] = await sendCellsRef.current([cell], { quiet: true, notes: [note] })
    return outcome ? { outcome, undo: () => undoNotesRef.current([note]) } : null
  }, [matrix])
  /** After a save: one toast with Undo (the bulk Edit's pattern). A market default re-pushes in the background: read again now and once more soon. */
  const onFromSaved = useCallback((saved: SellsFromSaved) => {
    const soon = () => { if (saved.scope === 'market') { matrix.refresh(); setTimeout(() => matrix.refresh(), 1500) } }
    let used = false
    const undo = async () => {
      if (used) return
      used = true
      try { toast.toast(await saved.undo(), 'info') } catch (e) { toast.toast(e instanceof Error ? e.message : String(e), 'danger') } finally { soon() }
    }
    toast.toast(
      <span className="nds-matrix-toast">{saved.sentence} <Button size="sm" variant="link" onClick={() => { void undo() }}>Undo</Button></span>,
      'success',
      { duration: 12000 },
    )
    soon()
  }, [toast, matrix])
  /* The Case pop-up (Step 3, Owner 2026-10-07): units per case, case size and weight, FBA prep and labels. A variant
     writes its own SKU; the parent every variant at once. */
  const [caseTarget, setCaseTarget] = useState<CaseTarget | null>(null)
  const openCase = useCallback((rowId: string, anchor: HTMLElement | null) => {
    const r = rowsRef.current.find((x) => x.id === rowId)
    const m = matrix.rowOf(rowId)
    if (!r || !m || !caseViewOf(rowId, matrix.rowOf, rowsRef.current).door) return
    if (m.role !== 'parent') { setCaseTarget({ rowId, label: r.sku, members: [{ id: r.id, sku: r.sku, pack: m.pack }], anchor }); return }
    const members = rowsRef.current.flatMap((x) => { const v = x.id === rowId ? null : matrix.rowOf(x.id); return v && v.role !== 'parent' ? [{ id: x.id, sku: x.sku, pack: v.pack }] : [] })
    setCaseTarget({ rowId, label: allVariants(members.length), subtitle: r.sku, members, anchor })
  }, [matrix])
  const caseDoor = canSwitchStock ? openCase : undefined
  /* Amazon Business (step 5): a market's B2B price and Tiers cells open ONE pop-up — the business price and its quantity
     discounts, saved together through the Matrix door — on Enter, F2, a double-click (the engine's editor) or the pencil.
     Typing, paste, fill, Delete and ⌘Z work on the cells like on any other. The server decides who may (`writable`). */
  const [businessTarget, setBusinessTarget] = useState<BusinessTarget | null>(null)
  /** The cells the business pop-up opened on, as the server read them: its save is stamped with what it showed then. */
  const businessSeen = useRef<{ rowId: string; key: CoordinateKey; cells: MatrixCells | null } | null>(null)
  const openBusiness = useCallback((rowId: string, key: CoordinateKey, anchor: HTMLElement | null) => {
    const r = rowsRef.current.find((x) => x.id === rowId)
    const coord = readRef.current?.coordinates.find((c) => c.key === key)
    const cells = matrix.cellsOf(rowId, key)
    if (!r || !coord || !cells?.business || !matrixCellOpens('businessPrice', cells)) return
    businessSeen.current = { rowId, key, cells: matrix.savedCellsOf(rowId, key) }
    setBusinessTarget({ rowId, sku: r.sku, coordinate: coord, business: cells.business, version: cells.version, salePrice: cells.sale?.value ?? null, anchor })
  }, [matrix.cellsOf, matrix.savedCellsOf])
  /**
   * The whole setting through the Matrix door at the version the pop-up opened on, quiet (the pop-up says a refusal). In
   * line with every other write, and one ⌘Z step like a typed cell — its toast's Undo is that step (2026-10-13: the toast
   * no longer writes the old setting at the current version unchecked, beside a ⌘Z step that held the same change).
   */
  const writeBusiness = useCallback(async (rowId: string, key: CoordinateKey, setting: BusinessPriceSetting | null, expectedVersion: number): Promise<BusinessWrite | null> => {
    const cells = matrix.cellsOf(rowId, key)
    if (!cells?.business || !cells.listingId || !sendCellsRef.current) return null
    const opened = businessSeen.current
    const seen = opened?.rowId === rowId && opened.key === key ? opened.cells : matrix.savedCellsOf(rowId, key)
    const cell = withStamp({ rowId, coordinateKey: key, cell: 'businessPrice', value: setting, expectedVersion, expectedListingId: cells.listingId }, seen)
    const note: HistoryNote = { rowId, key, colId: matrixColId(key, 'businessPrice'), after: matrixHistoryAfter(setting) }
    const [outcome] = await sendCellsRef.current([cell], { quiet: true, notes: [note] })
    return outcome ? { outcome, undo: () => undoNotesRef.current([note]) } : null
  }, [matrix])
  /** After a save: one toast with Undo (none when the old business price was set outside Nexus). */
  const onBusinessSaved = useCallback((saved: BusinessSaved) => {
    let used = false
    const undo = saved.undo
      ? async () => {
          if (used) return
          used = true
          try { toast.toast(await saved.undo!(), 'info') } catch (e) { toast.toast(e instanceof Error ? e.message : String(e), 'danger') }
        }
      : null
    toast.toast(
      undo ? <span className="nds-matrix-toast">{saved.sentence} <Button size="sm" variant="link" onClick={() => { void undo() }}>Undo</Button></span> : saved.sentence,
      'success',
      { duration: undo ? 12000 : undefined },
    )
  }, [toast])
  /** After a save: the Matrix (and every page that shows stock) reads again, and one toast with Undo. */
  const onCaseSaved = useCallback((saved: CaseSaved) => {
    const reread = () => emitInvalidation({ type: 'stock.adjusted', id: productId, meta: { productId, source: 'matrix-case', subtype: 'cases' } })
    let used = false
    const undo = saved.undo
      ? async () => {
          if (used) return
          used = true
          try { toast.toast(await saved.undo!(), 'info') } catch (e) { toast.toast(e instanceof Error ? e.message : String(e), 'danger') } finally { reread() }
        }
      : null
    toast.toast(
      undo ? <span className="nds-matrix-toast">{saved.sentence} <Button size="sm" variant="link" onClick={() => { void undo() }}>Undo</Button></span> : saved.sentence,
      'success',
      { duration: undo ? 12000 : undefined },
    )
    reread()
  }, [toast, productId])
  /* Send to FBA (Step 4, Owner 2026-10-07; drafts 2026-10-08): the toolbar's `Send to FBA…` opens ONE dialog on the ticked
     SKUs; "Add to draft" puts them into the open draft for that From + To (no hold, no Amazon call); the FBA shipments
     page (Fulfillment › Outbound) sends it. The footer links to the page; the FBA qty cell shows Amazon's inbound "+N" and
     opens the plans drawer. Nexus never writes the FBA quantity. */
  const canInbound = has('inbound.manage')
  const [fbaSend, setFbaSend] = useState<SendToFbaTarget | null>(null)
  /** The plans drawer: open on one plan (`Follow it`), or on the family's open plans (`planId: null`). */
  const [plansDrawer, setPlansDrawer] = useState<{ planId: string | null } | null>(null)
  /** The FBA cell's "in Nexus plan": the plans under way only (a draft holds nothing yet). */
  const fbaPlansOf = useCallback(() => underWayPlans(readRef.current), [])
  /** A draft changed: the Matrix (its footer link) and the drawer read again — the same hint the event bridge gives. */
  const onFbaChanged = useCallback((planId: string, productIds: readonly string[]) => {
    for (const id of new Set([productId, ...productIds])) {
      emitInvalidation({ type: 'inventory.stock_changed', id, meta: { source: 'matrix-fba-send', subtype: 'fba-plan', planId, productId: id } })
    }
  }, [productId])
  /** Closed after "Add to draft": one toast with Open (the FBA shipments page on the draft) and Undo. */
  const onFbaClosed = useCallback((added: SendToFbaAdded | null) => {
    setFbaSend(null)
    if (!added) return
    onFbaChanged(added.planId, added.productIds)
    let used = false
    const undo = async () => {
      if (used) return
      used = true
      try {
        const outcome = await postDraftAdd(added.undo)
        if (!outcome.ok) { toast.toast(outcome.message, 'danger'); return }
        // This add made the draft: when the Undo left it empty, it goes too.
        if (added.made) {
          const read = await fetch(`${getBackendUrl()}${FBA_ROUTES.plan(added.planId)}`)
          const plan = readOnePlanAnswer(read.status, await read.json().catch(() => null))
          if (plan && plan.status === 'DRAFT' && plan.units === 0) await deleteDraft(added.planId)
        }
        toast.toast(DONE_COPY.undoneToast, 'info')
      } catch (e) {
        toast.toast(e instanceof Error ? e.message : String(e), 'danger')
      } finally {
        onFbaChanged(added.planId, added.productIds)
      }
    }
    toast.toast(
      <span className="nds-matrix-toast">
        {DONE_COPY.added(added.units)}{' '}
        <Button asChild size="sm" variant="link"><Link href={fbaPageHref({ plan: added.planId })}>{DONE_COPY.open}</Link></Button>{' '}
        <Button size="sm" variant="link" onClick={() => { void undo() }}>{FBA_SEND_COPY.undo}</Button>
      </span>,
      'success',
      { duration: 12000 },
    )
  }, [toast, onFbaChanged])
  const onReloadRef = useRef<() => void>(() => {})

  /**
   * The market group the operator is in — the Edit dialog ticks it first when the field lives there.
   *
   * 🔴 React state fed by AG's `cellFocused`, not a read of `api.getFocusedCell()` inside a memo — measured 17:1x: a
   * memo kept the old group after the focus had moved, because nothing re-ran it when only the focus moved.
   */
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const onCellFocused = useCallback((e: { column?: { getColId?: () => string } | string | null }) => {
    const col = e.column
    const colId = typeof col === 'string' ? col : col?.getColId?.()
    // A market's Status cell belongs to its group too.
    setFocusedKey(matrixGroupKeyOf(colId))
  }, [])
  /** Opens the Edit dialog on these rows (defined below, once the Status cells it reaches are). */
  const openBulkRef = useRef<(rows: readonly StudioRow[], initial?: BulkInitial) => void>(() => {})

  /* ── the grid ────────────────────────────────────────────────────────────────────────────── */

  /* The Fulfilment cell's select: the choice opens the Edit dialog on that row and market, method chosen — the same
     preview, confirm word and Undo as a change made for many rows (§3.4: the cell itself writes nothing). */
  const onPickFulfilment = useCallback((method: FulfilmentMethod, params: ICellRendererParams) => {
    const parsed = parseMatrixColId(params.colDef?.colId)
    const row = params.data as StudioRow | undefined
    const coord = parsed ? read?.coordinates.find((c) => c.key === parsed.key) : null
    if (!coord || !row) return
    openBulkRef.current([row], { field: 'fulfilment', mode: 'method', input: { choice: method }, coordinateKeys: [coord.key] })
  }, [read])

  /* A phone: the Product column is unpinned, as on the Information page (its own hook), so it scrolls away with the row
     and keeps its whole SKU. */
  const [gridReady, setGridReady] = useState(0)
  useUnpinOnNarrowSheet(getGridApi, gridReady)
  const narrow = useNarrowSheet()
  /* A cell at the right edge gets room for its editor first, as on the Information page: its window was 50 px wide there. */
  useEditorRoom(getGridApi, gridReady, matrixEditorColumn)
  /* The parent's chevron reads the fold at paint time: redraw the Product cells when it turns. */
  useEffect(() => {
    const api = getGridApi()
    if (api && !api.isDestroyed()) api.refreshCells({ columns: [IDENTITY_COL], force: true })
  }, [variantsCollapsed, getGridApi])
  /* The group colours' start edge follows the columns on screen (a hidden first column hands its edge to the next one):
     AG keeps a header cell's classes until the header is redrawn. */
  const onDisplayedColumnsChanged = useCallback((e: { api: GridApi<StudioRow> }) => {
    setTimeout(() => { if (!e.api.isDestroyed()) e.api.refreshHeader() }, 0)
  }, [])
  /* ── Status per market (Owner 2026-10-07): the Information page's Status column itself, once per market ──────────────
     The values are the publish actions' — ONE read of every market, each exactly as that market's own sheet reads it
     (`newRows: 'every'`), kept live by the same store: a change on the Information page (any tab) reads again, and one
     made here reaches it the same way. Edits, fills, pastes and Delete go through the sheet's own editing
     (`usePublishCellEditing`): staged, written per value, one toast — and Publish sends them. */

  const publishActions = usePublishActions(productId, MATRIX_PUBLISH_DESTINATION, { familyId: sheet?.family.id ?? null })
  const publishActionsRef = useRef(publishActions)
  publishActionsRef.current = publishActions
  readStatusAgain.current = () => { void publishActionsRef.current.reload() }
  const cellsOfRef = useRef(matrix.cellsOf)
  cellsOfRef.current = matrix.cellsOf
  const publishByPlace = useMemo(() => publishCellsByPlace(publishActions.rows), [publishActions.rows])
  const publishByPlaceRef = useRef(publishByPlace)
  publishByPlaceRef.current = publishByPlace
  /** A row's Status cell on a market: its listing's (the Matrix's listing id), else the row that market's sheet shows for it. */
  const statusCellOf = useCallback((row: StudioRow, coord: MatrixCoordinate): PublishActionCell | null =>
    matrixStatusCell(row.id, coord, cellsOfRef.current(row.id, coord.key)?.listingId, publishActionsRef.current.byListingId, publishByPlaceRef.current), [])
  const publishRead = useMemo<PublishCellReadState>(() => ({
    loaded: publishActions.status === 'ready' || publishActions.status === 'error',
    failed: publishActions.status === 'error',
    lockedReason: authStatus !== 'loading' && !has('products.publish') ? ACTION_ROLE_CANNOT_PUBLISH : null,
  }), [publishActions.status, authStatus, has])
  const publishReadRef = useRef(publishRead)
  publishReadRef.current = publishRead
  const statusCoordinates = useMemo(() => visibleCoordinates.filter(hasMatrixStatus), [visibleCoordinates])
  const statusCoordinatesRef = useRef(statusCoordinates)
  statusCoordinatesRef.current = statusCoordinates
  const statusColIds = useMemo(() => statusCoordinates.map((c) => matrixStatusColId(c.key)), [statusCoordinates])
  const statusColIdsRef = useRef(statusColIds)
  statusColIdsRef.current = statusColIds
  const repaintStatusCells = useCallback((rowIds?: Iterable<string>) => {
    const api = getGridApi()
    if (!api || api.isDestroyed() || statusColIdsRef.current.length === 0) return
    const nodes = rowIds ? [...new Set(rowIds)].flatMap((id) => { const node = api.getRowNode(id); return node ? [node] : [] }) : undefined
    api.refreshCells({ ...(nodes ? { rowNodes: nodes } : {}), columns: [...statusColIdsRef.current], force: true })
  }, [getGridApi])
  /** A row's Status cell on a market, as the shared editing takes it: where it is, its value, and how the toast names it. */
  const statusPlaceOf = useCallback((row: StudioRow, coord: MatrixCoordinate): PublishCellPlace => {
    const cell = statusCellOf(row, coord)
    return { rowId: row.id, colId: matrixStatusColId(coord.key), column: 'status', cell, sku: cell ? listingLabel(row.sku, cell) : row.sku }
  }, [statusCellOf])
  /* Each market's Status writes, counted: Publish waits for them before it reviews (`publishGuard.ts`). */
  const statusLine = useMemo(() => createInFlight(), [])
  const statusEditing = usePublishCellEditing({
    write: (change, listingIds) => statusLine.track(publishActionsRef.current.write(change, listingIds)),
    places: () => {
      const at = new Map<string, { rowId: string; colId: string; label: string }>()
      for (const coord of statusCoordinatesRef.current) for (const row of rowsRef.current) {
        const cell = statusCellOf(row, coord)
        if (cell) at.set(cell.listingId, { rowId: row.id, colId: matrixStatusColId(coord.key), label: listingLabel(row.sku, cell) })
      }
      return { place: (listingId, column) => (column === 'status' ? at.get(listingId) ?? null : null), label: (listingId) => at.get(listingId)?.label ?? null }
    },
    read: () => publishReadRef.current,
    repaint: repaintStatusCells,
    toast: (message, tone, options) => toast.toast(message, tone, options),
    // New listings: a choice started drafts — the Matrix reads again QUIETLY (its live re-read: the grid keeps its rows and
    // columns, and waits for an open editor) to hold their ids.
    onStarted: () => matrix.refresh(),
  })
  const { stage: stageStatus, tracker: statusTracker, onClearKey: clearStatusCells, begin: beginStatusOperation, end: endStatusOperation } = statusEditing
  /* Publish (2026-10-13, one save line): it reviews only after the Matrix's writes, its Status writes and its Base price have
     saved, and holds while one is in flight or a cell editor is open (`publishGuard.ts`). */
  const registerPublicationBarrier = usePublicationBarrier()
  const settledMatrix = matrix.settled
  const pendingMatrix = matrix.pending
  useEffect(() => registerPublicationBarrier(matrixPublicationBarrier({
    matrix: { settled: settledMatrix, pending: pendingMatrix },
    status: statusLine,
    base: writer,
    editing: () => (getGridApi()?.getEditingCells().length ?? 0) > 0,
    // A save that got no answer (connection lost): the Information page's rule — Publish waits until it is resolved.
    unanswered: () => tracker.hasOpenChanges || statusTracker.hasOpenChanges || writer.unknownCount > 0,
  })), [registerPublicationBarrier, settledMatrix, pendingMatrix, statusLine, writer, getGridApi, tracker, statusTracker])
  const statusColumnOf = useCallback((coord: MatrixCoordinate): ColDef<StudioRow> | null => statusColumn<StudioRow>({
    colId: matrixStatusColId(coord.key),
    cell: (row) => statusCellOf(row, coord),
    read: () => publishReadRef.current,
    onInput: (row, input) => {
      const place = statusPlaceOf(row, coord)
      /* A range Delete begun on another Matrix cell (AG's own clear) reaches each Status cell as a clear: like the sheet's
         Delete rule (`onClearKey`), only a cell with a value waiting has one to clear — the rest are left as they are. */
      if (clearsNothing(input, place.cell)) return
      stageStatus(place, input)
    },
    tracker: statusTracker,
    rowIdOf: (row) => row.id,
  }), [statusCellOf, statusPlaceOf, stageStatus, statusTracker])
  /* A new read (or a permission answer) repaints only the Status cells whose value changed (`equals`). */
  useEffect(() => { const api = getGridApi(); if (api && !api.isDestroyed() && statusColIds.length) api.refreshCells({ columns: statusColIds }) }, [publishActions.version, publishRead, statusColIds, getGridApi])
  /* ── ⌘Z / ⌘⇧Z: the Matrix's own history — AG's forgets everything at each re-read (`matrixUndo.ts`) ───────────────── */

  // eslint-disable-next-line react-hooks/exhaustive-deps -- another product starts with nothing to undo
  const history = useMemo(() => new SheetUndoHistory(), [productId])
  /* Base price (the Shared column): the master writer, its ⌘Z step kept only when the save stores it (`baseLine.ts`). */
  const baseLine = useMemo(() => createBaseLine<StudioRow>({
    history, writer,
    unconfirmed: (rowId, colId) => { const state = tracker.get(rowId, colId)?.state; return state === 'refused' || state === 'unknown' },
  }), [history, writer, tracker])
  const writeMatrix = matrix.write
  const savedCellsOf = matrix.savedCellsOf
  /**
   * One write through the page's one door, IN LINE with every other (`useMatrix.write`). Its ⌘Z step (`notes`) is taken
   * right before it is sent — "before" = the cells as the writes ahead of it left them — and a cell the server did not
   * change (refused, a conflict, nothing to change) leaves the step: an undo never puts back, and a redo never sends, what
   * was not saved.
   */
  const sendCells = useCallback<SendCells>((cells, sopts = {}) => {
    const notes = sopts.notes ?? []
    const sent = writeMatrix(cells, {
      quiet: sopts.quiet,
      // The undo side carries what the write sent: an undo puts the cell back only while it still holds it.
      onSend: notes.length ? () => { for (const n of notes) history.record({ rowId: n.rowId, colId: n.colId, before: matrixHistoryBefore(savedCellsOf(n.rowId, n.key), n.after), after: n.after }) } : undefined,
    })
    if (notes.length) void sent.then((outcomes) => forgetUnsaved(history, notes, outcomes))
    return sent
  }, [writeMatrix, history, savedCellsOf])
  sendCellsRef.current = sendCells
  /** One history step's values on their way back: the Matrix cells' writes (in line), and why any could not be put back. */
  const replayHistory = useCallback((values: Parameters<ApplyCellValues>[0], direction: 'undo' | 'redo', quiet = false): { sent: Promise<MatrixWriteOutcome[]> | null; refused: readonly string[] } => {
    const api = getGridApi()
    if (!api || api.isDestroyed()) return { sent: null, refused: [] }
    /* Base price: back through the grid, as the Information page's undo does — one operation, one save. */
    const shared = values.filter((v) => !isMatrixHistoryValue(v.value))
    if (shared.length) {
      writer.beginOperation()
      try { writeHistoryValues(api, shared, direction) } finally { setTimeout(() => writer.endOperation(), 0) }
    }
    /* A Matrix cell (and a market's Sells from): the write that puts it back as it was — only while it still holds what the
       edit wrote — or sends the edit again, all in one request, built when its turn in line comes from the cells as the
       writes before it left them. An undo refused (here or by the server) leaves the redo stack (`matrixStepReplay`). */
    const cells = values.filter((v) => isMatrixHistoryValue(v.value))
    if (cells.length === 0) return { sent: null, refused: [] }
    const step = matrixStepReplay(cells, direction, {
      liveOf: savedCellsOf, history, stamp: withStamp, say: quiet ? undefined : (reason) => sayReason(reason, 'info'),
    })
    const sent = sendCells(() => step.build(), { quiet })
    void sent.then((outcomes) => step.settle(outcomes))
    return { sent, refused: step.refused }
  }, [getGridApi, writer, savedCellsOf, sendCells, sayReason, history])
  const applyHistory = useCallback<ApplyCellValues>((values, direction) => { void replayHistory(values, direction) }, [replayHistory])
  /* ⌘Z / ⌘⇧Z take their step only once every write asked before has settled — a step is recorded when its write is sent —
     and one after another: a second ⌘Z works from what the first put back. */
  const undoLine = useRef<Promise<void>>(Promise.resolve())
  const settledMatrixWrites = matrix.settled
  /* Every write asked before — the Matrix line AND the Base price writer (its write-backs reach the writer on AG's next
     turn) — has settled: two undos of one Base price cell never queue together, the later replacing the earlier. */
  const settledWrites = useCallback(async (): Promise<void> => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await Promise.all([settledMatrixWrites(), writer.flush()])
  }, [settledMatrixWrites, writer])
  /** True when the key was ⌘Z / ⌘⇧Z and was handled. An open editor keeps its own text undo. */
  const onUndoKey = useCallback((key: KeyboardEvent): boolean => {
    const action = undoShortcut(key)
    if (!action || (getGridApi()?.getEditingCells().length ?? 0) > 0) return false
    key.preventDefault()
    undoLine.current = undoLine.current
      .then(() => settledWrites())
      .then(() => { if (action === 'undo') history.undo(applyHistory); else history.redo(applyHistory) })
      .catch(() => undefined)
    return true
  }, [history, applyHistory, getGridApi, settledWrites])
  /**
   * A pop-up toast's Undo (B2B price, Sells from): THE ⌘Z step its save was recorded as (`SheetUndoHistory.undoStep`), so
   * the toast and ⌘Z are one way back — whichever comes first takes the step, the other finds it gone (never a second
   * write, never a new step ⌘Z would re-apply). In line like ⌘Z; quiet: the toast says the result. Throws with the reason
   * when nothing was put back.
   */
  const undoNotes = useCallback((notes: readonly HistoryNote[]): Promise<void> => {
    const run = undoLine.current.then(() => settledWrites()).then(async () => {
      // A refused Undo takes its change off the redo stack (`matrixStepReplay`): ⌘⇧Z never re-sends it over the newer value.
      const got: { replay?: ReturnType<typeof replayHistory> } = {}
      const taken = history.undoStep((c) => notes.some((n) => c.after === n.after), (values, direction) => { got.replay = replayHistory(values, direction, true) })
      if (taken === 0 || !got.replay) throw new Error(MATRIX_UNDO_COPY.done)
      const outcomes = got.replay.sent ? await got.replay.sent : []
      const failed = outcomes.find((o) => o.outcome === 'refused' || o.outcome === 'conflict')
      if (failed) throw new Error(failed.reason ?? MATRIX_COPY.changedElsewhere)
      if (got.replay.refused.length) throw new Error(got.replay.refused[0])
    })
    undoLine.current = run.catch(() => undefined)
    return run
  }, [history, settledWrites, replayHistory])
  undoNotesRef.current = undoNotes

  /* A value a cell cannot hold (a paste of "abc" or "1,050", a sale with dates) keeps the old one, and the page says why —
     once per paste or fill, with how many cells. A range Delete says nothing: it asked for no value. */
  const refusedInOperation = useRef<{ verb: 'pasted' | 'filled' | null; reasons: Map<string, number> } | null>(null)
  /* A paste, a fill or a range Delete is ONE request (and one ⌘Z step): its cells wait here until the operation ends. */
  const operationCells = useRef<{ cells: MatrixWriteCell[]; notes: HistoryNote[] } | null>(null)
  const onValueRefused = useCallback((reason: string) => {
    const open = refusedInOperation.current
    if (!open) { sayReason(reason, 'danger'); return }
    if (open.verb) open.reasons.set(reason, (open.reasons.get(reason) ?? 0) + 1)
  }, [sayReason])
  const beginOperation = useCallback((verb: 'pasted' | 'filled' | null) => {
    beginStatusOperation()
    history.begin()
    refusedInOperation.current ??= { verb, reasons: new Map() }
    operationCells.current ??= { cells: [], notes: [] }
  }, [beginStatusOperation, history])
  const endOperation = useCallback(() => {
    endStatusOperation()
    history.end()
    const batch = operationCells.current
    operationCells.current = null
    if (batch?.cells.length) void sendCells(batch.cells, { notes: batch.notes })
    const open = refusedInOperation.current
    refusedInOperation.current = null
    if (open?.verb) for (const [reason, n] of open.reasons) sayReason(`${n} ${n === 1 ? 'cell was' : 'cells were'} not ${open.verb}: ${reason}`, 'danger')
  }, [endStatusOperation, history, sayReason, sendCells])
  /* A fill, a paste or a range Delete is one operation: one Status write per value and one toast, one undo step. */
  const operationProps = useMemo(() => ({
    onFillStart: () => beginOperation('filled'), onFillEnd: endOperation,
    onPasteStart: () => beginOperation('pasted'), onPasteEnd: endOperation,
    onCellSelectionDeleteStart: () => beginOperation(null), onCellSelectionDeleteEnd: endOperation,
  }), [beginOperation, endOperation])

  /* ── the bulk Edit's doors ──────────────────────────────────────────────────────────────────
     Read at every preview and Apply through refs: a write moves cells and versions while the dialog is open. */

  const bulkLive = useRef({ visibleCoordinates, focusedKey, publishRead, canEdit: false, canPrice: false, canStock: false })
  bulkLive.current = {
    visibleCoordinates, focusedKey, publishRead,
    // "Sells from" and Case size need `inventory.adjust` (the server's preview refuses it per row too).
    canStock: has('inventory.adjust'),
    // Every Matrix write but a market's Status needs `products.edit` (without it the server answers 403).
    canEdit: has('products.edit'),
    // The server refuses every price write without both (`products.edit` on the route, `products.price.edit` in the service).
    canPrice: has('products.edit') && has('products.price.edit'),
  }
  const statusEditingRef = useRef(statusEditing)
  statusEditingRef.current = statusEditing
  const statusPlaceOfRef = useRef(statusPlaceOf)
  statusPlaceOfRef.current = statusPlaceOf

  /* Case size from the bulk Edit (a hand-off): the rows' variants as members — a ticked parent stands for every variant,
     as the parent row's own Case cell opens it (`openCase`). Null = no variant to open it on. */
  const caseTargetOf = useCallback((rows: readonly StudioRow[]): CaseTarget | null => {
    const parent = rows.find((r) => r.isParent)
    const pool = parent ? rowsRef.current : rows
    const members = pool.flatMap((x) => { const v = matrix.rowOf(x.id); return v && v.role !== 'parent' ? [{ id: x.id, sku: x.sku, pack: v.pack }] : [] })
    if (members.length === 0) return null
    if (parent) return { rowId: parent.id, label: allVariants(members.length), subtitle: parent.sku, members, anchor: null }
    if (members.length === 1) return { rowId: members[0]!.id, label: members[0]!.sku, members, anchor: null }
    return { rowId: members[0]!.id, label: `${members.length} variants`, subtitle: sheet?.family.sku, members, anchor: null }
  }, [matrix, sheet])

  /** A ticked row's short name, as its Product cell says it under the SKU: the axis values (`Nero · S`), else its name. */
  const bulkNameOf = useCallback((r: StudioRow): string | null => {
    const axes = r.isParent ? '' : axesRef.current.map((a) => r.axisValues?.[a.key] ?? '—').join(' · ')
    return axes || r.name?.trim() || null
  }, [])

  const bulkDoors = useCallback((rows: readonly StudioRow[]): BulkDoors => {
    const context = (): BulkContext => {
      const live = bulkLive.current
      const now = new Map(rowsRef.current.map((r) => [r.id, r]))
      const caseTarget = caseTargetOf(rows)
      return {
        rows: rows.map((r) => { const fresh = now.get(r.id) ?? r; return { id: r.id, sku: r.sku, name: bulkNameOf(fresh), isParent: r.isParent, basePrice: fresh.basePrice ?? null } }),
        coordinates: live.visibleCoordinates,
        cellsOf: (rowId, key) => cellsOfRef.current(rowId, key),
        statusCellOf: (rowId, coord) => { const row = now.get(rowId); return row ? statusCellOf(row, coord) : null },
        canEdit: live.canEdit,
        canPrice: live.canPrice,
        statusHeld: !live.publishRead.loaded ? 'The markets\' Status is still being read. Try again in a moment.'
          : live.publishRead.failed ? STATUS_READ_FAILED : live.publishRead.lockedReason,
        focusedKey: live.focusedKey,
        locations: readRef.current?.locations,
        canStock: live.canStock,
        rowOf: (rowId) => matrix.rowOf(rowId),
        caseTextOf: (rowId) => caseViewOf(rowId, matrix.rowOf, rowsRef.current).text,
        // The Base price the grid holds now (a save lands there before the read catches up): what the bulk Undo checks.
        basePriceNow: (rowId) => {
          const row = now.get(rowId)
          const cell = row?.values?.[BASE_PRICE_COL]
          if (!cell) return row?.basePrice ?? null
          const v = cell.value
          return typeof v === 'number' ? v : v == null || v === '' ? null : Number(v)
        },
        handoffHeld: {
          casePack: caseHandoffHeld({
            canStock: live.canStock, onAmazon: hasAmazonListing(readRef.current),
            members: caseTarget?.members.length ?? 0, packsRead: !!caseTarget && caseTarget.members.every((m) => m.pack !== undefined),
          }),
          // The toolbar offers Stock source… for any ticked rows (its dialog says when the role cannot switch).
          stockPool: null,
        },
      }
    }
    return {
      context,
      previewVerb: (req) => matrix.previewVerbRun(req),
      applyVerb: (preview) => matrix.applyVerbRun(preview),
      revertVerb: (op) => matrix.revert(op),
      /* Quiet: the dialog (or its Undo receipt) says every refusal — no toast behind it. In line, built at its turn (a
         function is called then), each cell stamped with what the cell showed then. No ⌘Z step: the bulk Undo is the way back. */
      writeCells: (cells) => matrix.write(() => (typeof cells === 'function' ? cells() : cells).map((c) => withStamp(c, matrix.savedCellsOf(c.rowId, c.coordinateKey))), { quiet: true }),
      /* Base price: the grid's own road (as the Information page's "Set every row…"): each value lands on its row and
         reaches `onCellValueChanged` → the master writer (`baseLine.ts`), fenced as ONE operation so it leaves as one save,
         and each row answered by its own save (refused, or no answer, is never reported as saved). AG reports the changes
         on its next turn: the fence closes after them. A row the grid does not show (filtered, folded) has no node to take
         it: refused. The rows are no ⌘Z step: the bulk Edit's Undo is their one way back. */
      masterWrite: async (writes) => {
        const api = getGridApi()
        if (!api || api.isDestroyed()) throw new Error('The grid is not ready. Try again in a moment.')
        const offScreen = new Set<string>()
        const answers = new Map<string, Promise<BaseRowAnswer>>()
        writer.beginOperation()
        try {
          for (const w of writes) {
            const node = api.getRowNode(w.rowId)
            if (!node) { offScreen.add(w.rowId); continue }
            answers.set(w.rowId, baseLine.awaitRow(w.rowId))
            node.setDataValue(BASE_PRICE_COL, w.value, BULK_EDIT_SOURCE)
          }
          await new Promise((resolve) => setTimeout(resolve, 0))
        } finally {
          writer.endOperation()
        }
        // A row AG reported no change for already held the value: nothing to save.
        baseLine.settleUnchanged(answers.keys())
        await writer.flush()
        // A row whose save never answered (the row is unreachable) is said as such, never waited for forever.
        const noAnswer = new Promise<BaseRowAnswer>((resolve) => setTimeout(() => resolve('unknown'), 0))
        const answered = new Map<string, BaseRowAnswer>()
        for (const [rowId, answer] of answers) answered.set(rowId, await Promise.race([answer, noAnswer]))
        const refusalOf = (rowId: string) => { const mark = tracker.get(rowId, BASE_PRICE_COL); return mark?.state === 'refused' || mark?.state === 'unknown' ? mark.reason : undefined }
        return writes.map((w) => (offScreen.has(w.rowId) ? { rowId: w.rowId, ok: false, reason: BULK_NOT_ON_SCREEN } : baseRowResult(w.rowId, answered.get(w.rowId), refusalOf)))
      },
      /* Each market's Status: the Status column's own editing (one write per value, the cells marked), answered, quiet —
         the dialog says the result. */
      statusWrite: async (target, places) => {
        const coords = bulkLive.current.visibleCoordinates
        const now = new Map(rowsRef.current.map((r) => [r.id, r]))
        const at = places.flatMap((p) => {
          const row = now.get(p.rowId)
          const coord = coords.find((c) => c.key === p.coordinateKey)
          return row && coord ? [{ ...p, place: statusPlaceOfRef.current(row, coord) }] : []
        })
        const answer = await statusEditingRef.current.fillNow({ column: 'status', target }, at.map((a) => a.place), { quiet: true })
        // Each cell's answer, by its listing: saved, or the server's reason (a whole write that failed refuses its cells).
        const saved = new Set(answer.outcomes.flatMap((o) => (o.ok ? o.applied : [])))
        const why = new Map<string, string>()
        for (const o of answer.outcomes) {
          if (!o.ok) for (const id of o.requested) why.set(id, o.error ?? 'The change could not be saved')
          for (const r of o.refused) why.set(r.listingId, r.reason)
          for (const c of o.conflicts) why.set(c.listingId, `${c.setByName ?? 'Someone else'} changed it first`)
        }
        const early = new Map(answer.refused.map((r) => [r.sku, r.reason]))
        const applied: Array<{ rowId: string; coordinateKey: string }> = []
        const refused: Array<{ rowId: string; coordinateKey: string; reason: string }> = []
        for (const a of at) {
          const id = a.place.cell?.listingId
          if (id && saved.has(id)) applied.push({ rowId: a.rowId, coordinateKey: a.coordinateKey })
          else refused.push({ rowId: a.rowId, coordinateKey: a.coordinateKey, reason: (id ? why.get(id) : undefined) ?? early.get(a.place.sku) ?? 'Not saved' })
        }
        return { applied, refused }
      },
    }
  }, [matrix, getGridApi, writer, tracker, statusCellOf, caseTargetOf, bulkNameOf, baseLine])

  const [bulk, setBulk] = useState<{ source: BulkEditSource; initial?: BulkInitial } | null>(null)
  /** The last change the dialog applied that can still be put back — offered again as a toast when the dialog closes. */
  const bulkUndo = useRef<{ sentence: string; undo: () => Promise<string>; used: boolean } | null>(null)
  const closeBulk = useCallback(() => {
    setBulk(null)
    const last = bulkUndo.current
    bulkUndo.current = null
    if (!last || last.used) return
    const undo = async () => {
      if (last.used) return
      last.used = true
      try { toast.toast(await last.undo(), 'info') } catch (e) { toast.toast(e instanceof Error ? e.message : String(e), 'danger') }
    }
    toast.toast(
      <span className="nds-matrix-toast">{last.sentence} <Button size="sm" variant="link" onClick={() => { void undo() }}>Undo</Button></span>,
      'success',
      { duration: 12000 },
    )
  }, [toast])
  /* The hand-offs (Case size, Stock source): the bulk Edit closes and the field's own dialog opens on the same rows — a
     ticked parent stands for the whole family, as the toolbar's Stock source… and the parent's Case cell do. */
  const handOff = useCallback((field: BulkFieldId, rows: readonly StudioRow[]) => {
    if (field === 'casePack') {
      const target = caseTargetOf(rows)
      if (!target) return
      closeBulk()
      setCaseTarget(target)
      return
    }
    if (field === 'stockPool') {
      const family = rows.some((r) => r.isParent) ? rowsRef.current : rows
      closeBulk()
      setStockSourceTargets(family.map((r) => ({ id: r.id, sku: r.sku, source: matrix.rowOf(r.id)?.stock.source ?? null })))
    }
  }, [caseTargetOf, closeBulk, matrix])
  const openBulk = useCallback((picked: readonly StudioRow[], initial?: BulkInitial) => {
    if (!read || picked.length === 0) return
    /* The grid's order (AG hands the ticked rows in the order they were ticked): rows on screen by their place, the rest
       after them in the family's order. */
    const api = getGridApi()
    const family = new Map(orderedRef.current.map((r, i) => [r.id, i]))
    const place = (r: StudioRow) => (api && !api.isDestroyed() ? api.getRowNode(r.id)?.rowIndex ?? null : null) ?? 1e6 + (family.get(r.id) ?? 1e6)
    const rows = [...picked].sort((a, b) => place(a) - place(b))
    const variantsTicked = rows.filter((r) => !r.isParent).length
    const parentTicked = rows.some((r) => r.isParent)
    const familySku = sheet?.family.sku ?? ''
    const total = rowsRef.current.filter((r) => !r.isParent).length
    const variantWord = (n: number) => `${n} ${n === 1 ? 'variant' : 'variants'}`
    const title = rows.length === 1
      ? (rows[0]!.isParent ? 'Edit the parent row' : `Edit ${rows[0]!.sku}`)
      : `Edit ${variantWord(variantsTicked)}${parentTicked ? ' and the parent row' : ''}`
    const base = createBulkSource({ ...bulkDoors(rows), openElsewhere: (field) => handOff(field, rows) }, {
      title,
      subtitle: [familySku, rows.length === 1 && rows[0]!.isParent ? 'the parent row' : `${variantsTicked} of ${variantWord(total)}`].filter(Boolean).join(' · '),
    })
    bulkUndo.current = null
    setBulk({
      initial,
      source: {
        ...base,
        apply: async (preview) => {
          const result = await base.apply(preview)
          if (!result.undo) { bulkUndo.current = null; return result }
          const entry = { sentence: result.sentence, undo: result.undo, used: false }
          bulkUndo.current = entry
          return { ...result, undo: async () => { entry.used = true; return result.undo!() } }
        },
      },
    })
  }, [read, sheet, bulkDoors, handOff, getGridApi])
  openBulkRef.current = openBulk
  /** The toolbar's Edit… opens on the field of the column the operator was in (the grid's focused cell), when it has one. */
  const bulkInitialFromFocus = useCallback((): BulkInitial | undefined => {
    const api = getGridApi()
    const colId = api && !api.isDestroyed() ? api.getFocusedCell()?.column.getColId() : undefined
    if (!colId) return undefined
    const parsed = parseMatrixColId(colId)
    const field: BulkFieldId | null = colId === BASE_PRICE_COL ? 'basePrice'
      : colId === CASE_COL ? 'casePack'
      : isMatrixFromColId(colId) ? 'stockSource'
      : isMatrixStatusColId(colId) ? 'listingStatus'
      : parsed ? bulkFieldOfKind(parsed.kind) : null
    return field ? { field } : undefined
  }, [getGridApi])

  /* The row ⋯: Edit that one row, and the two stock-sync actions on it — each opens the same dialog, preview first. */
  const rowMenuRef = useRef<(row: StudioRow) => MenuItemDef[]>(() => [])
  rowMenuRef.current = useMemo(() => (row: StudioRow): MenuItemDef[] => {
    if (!read) return []
    const edit: MenuItemDef = { id: 'matrix-row-edit', label: 'Edit…', description: `${row.sku} · price, status, fulfilment, quantity…`, onSelect: () => openBulk([row]) }
    if (row.isParent) return [edit]
    const coords = visibleCoordinates.filter((c) => c.connected)
    const cells = coords.map((c) => matrix.cellsOf(row.id, c.key)).filter((c): c is NonNullable<typeof c> => !!c)
    const noInventory = cells.some((c) => !!c.sync) ? null : 'Nothing on this row carries inventory'
    const noFailure = cells.some((c) => c.queue?.state === 'failed' || c.queue?.state === 'dead') ? null : 'Nothing on this row has failed'
    return [
      edit,
      { id: 'matrix-row-push-now', label: 'Push quantity now…', description: noInventory ?? 'Sends the quantity each market should show — preview first', disabled: !!noInventory, onSelect: () => openBulk([row], { field: 'stockSync', mode: 'push' }) },
      { id: 'matrix-row-retry-sync', label: 'Retry…', description: noFailure ?? 'Sends the failed push again — preview first', disabled: !!noFailure, onSelect: () => openBulk([row], { field: 'stockSync', mode: 'retry' }) },
    ]
  }, [read, visibleCoordinates, matrix, openBulk])

  const columnDefs = useMemo(
    () => buildMatrixColumns({
      coordinates: visibleCoordinates, cellsOf: matrix.cellsOf, rowOf: matrix.rowOf, tracker,
      sheetColumns: sheet?.columns ?? [], locale: localeOrFirst, market: marketOrFirst,
      axesRef, rowMenuRef, onPickFulfilment, rowsRef, variantsCollapsedRef, onToggleVariants,
      statusColumnOf, onOpenStock: stockDoor, onOpenFrom: fromDoor, onOpenCase: caseDoor, onOpenBusiness: openBusiness, fbaPlansOf, onValueRefused, narrow,
    }),
    [visibleCoordinates, matrix.cellsOf, matrix.rowOf, tracker, sheet?.columns, localeOrFirst, marketOrFirst, onPickFulfilment, onToggleVariants, statusColumnOf, stockDoor, fromDoor, caseDoor, openBusiness, fbaPlansOf, onValueRefused, narrow],
  )
  const defaultColDef = useMemo<ColDef<StudioRow>>(() => ({ sortable: true, resizable: true }), [])
  const rowSelection = useMemo(() => gridSelection<StudioRow>(), [])
  const getRowId = useCallback((p: { data: StudioRow }) => p.data.id, [])

  const onSelectionChanged = useCallback((e: { api: GridApi<StudioRow> }) => {
    setSelectedRows(e.api.getSelectedNodes().map((n) => n.data).filter((d): d is StudioRow => !!d))
  }, [])

  const onCellValueChanged = useCallback(
    (e: { data: StudioRow; colDef: { colId?: string }; oldValue?: unknown; newValue: unknown; source?: string }) => {
      const colId = e.colDef.colId
      /* A market's Status column never writes here: its setter stages the value (`usePublishCellEditing`) and returns
         false, so AG fires no change — and should one arrive anyway, it is not a Matrix or a master cell. */
      if (isMatrixStatusColId(colId) || isMatrixFromColId(colId) || colId === CASE_COL) return
      if (!writeGate({ colId, source: e.source, oldValue: e.oldValue, newValue: e.newValue }).write) return
      const parsed = parseMatrixColId(colId)
      if (!parsed) {
        /* A SHARED column (`Base price`): the sheet's own write path (`baseLine.ts`) — its ⌘Z step kept only when the save
           stores it; an undo's or redo's own write-back, and the bulk Edit's rows, are no step. */
        if (!colId) return
        baseLine.changed({ rowId: e.data.id, colId, before: e.oldValue, after: e.newValue, source: e.source, row: e.data })
        return
      }
      /* `fulfilment` never arrives here: the engine's setter hands the choice to `onPickFulfilment`
         and returns false, so AG fires no change (§3.4). Everything else goes through the engine's
         ONE routing branch, then the page's one door. */
      const cells = matrix.cellsOf(e.data.id, parsed.key)
      const decision = matrixWrite({ kind: parsed.kind, coordinateKey: parsed.key, rowId: e.data.id }, cells, e.oldValue, e.newValue)
      if (!decision.send) {
        if (decision.reason !== MATRIX_UNCHANGED) {
          tracker.set(e.data.id, colId!, 'refused', decision.reason)
          const api = getGridApi(); const node = api?.getRowNode(e.data.id)
          if (api && node) api.refreshCells({ rowNodes: [node], columns: [colId!], force: true })
          sayReason(decision.reason, 'danger')
        }
        return
      }
      /* The history keeps the cell as the server last read it (its mode, its price source), not only its number — taken
         when the write is sent (`sendCells`). Inside a paste, a fill or a range Delete the cell waits for the rest. */
      const note: HistoryNote = { rowId: e.data.id, colId: colId!, key: parsed.key, after: matrixHistoryAfter(decision.cell.value) }
      /* Stamped NOW with what the cell showed (the pristine read, never the grid's edited clone): a sale or a cascade that
         moves the listing's version before this write lands no longer refuses it — only a change to this field does. */
      const cell = withStamp(decision.cell, matrix.savedCellsOf(e.data.id, parsed.key))
      const batch = operationCells.current
      if (batch) { batch.cells.push(cell); batch.notes.push(note); return }
      void sendCells([cell], { notes: [note] })
    },
    [matrix, baseLine, tracker, getGridApi, sayReason, sendCells],
  )

  /* ── a held cell EXPLAINS itself on an open gesture (the sheet's `explainRefusal` rule) ──── */

  const explainHeld = useCallback((e: { data?: StudioRow; colDef?: { colId?: string } }) => {
    const colId = e.colDef?.colId
    /* The FBA qty column is locked on every row: an open gesture says why, as any held Matrix cell does. */
    if (colId === FBA_COL && e.data) { sayReason(MATRIX_COPY.fbaLocked, 'info'); return true }
    /* A From cell that cannot open says why (the parent, FBA, shared stock, no right to adjust stock). */
    if (isMatrixFromColId(colId) && e.data) {
      const coord = read?.coordinates.find((c) => c.key === fromGroupKey(colId!))
      const held = coord ? fromCellView(matrix.rowOf(e.data.id), matrix.cellsOf(e.data.id, coord.key), coord).held : null
      if (held) { sayReason(held, 'info'); return true }
      return false
    }
    const parsed = parseMatrixColId(colId)
    if (!parsed || !e.data || !colId) return false
    const marked = tracker.get(e.data.id, colId)
    if (marked?.state === 'refused' && marked.reason) { sayReason(marked.reason, 'info'); return true }
    const held = matrixCellEditable(parsed.kind, matrix.cellsOf(e.data.id, parsed.key))
    if (held.editable || !held.reason) return false
    sayReason(held.reason, 'info')
    return true
  }, [tracker, matrix, sayReason, read])
  /** The From door on an open gesture (double-click, Enter, F2), when the cell has one; anchored on the cell. */
  const openFromCell = useCallback((e: { data?: StudioRow; colDef?: { colId?: string }; event?: Event | null }): boolean => {
    const colId = e.colDef?.colId
    if (!isMatrixFromColId(colId) || !e.data || !fromDoor) return false
    const key = fromGroupKey(colId!)
    if (!matrix.cellsOf(e.data.id, key)?.source?.writable || matrix.rowOf(e.data.id)?.stock.source) return false
    const target = e.event?.target
    fromDoor(e.data.id, key, target instanceof Element ? target.closest<HTMLElement>('[role="gridcell"]') : null)
    return true
  }, [fromDoor, matrix])
  /** The FBA qty cell on an open gesture (double-click, Enter, F2): a row with inbound or planned units, or a family with
   *  open plans, opens the plans drawer; otherwise the locked sentence, as before (`explainHeld`). */
  const openFbaCell = useCallback((e: { data?: StudioRow; colDef?: { colId?: string } }): boolean => {
    if (e.colDef?.colId !== FBA_COL || !e.data || !canInbound) return false
    const inbound = matrix.rowOf(e.data.id)?.fbaInbound
    if (!((inbound?.units ?? 0) > 0 || (inbound?.planned ?? 0) > 0 || openPlans(readRef.current).length > 0)) return false
    setPlansDrawer({ planId: null })
    return true
  }, [canInbound, matrix])
  /** The Case door on an open gesture (double-click, Enter, F2), when the cell has one; anchored on the cell. */
  const openCaseCell = useCallback((e: { data?: StudioRow; colDef?: { colId?: string }; event?: Event | null }): boolean => {
    if (e.colDef?.colId !== CASE_COL || !e.data || !caseDoor) return false
    const target = e.event?.target
    caseDoor(e.data.id, target instanceof Element ? target.closest<HTMLElement>('[role="gridcell"]') : null)
    return true
  }, [caseDoor])
  const onCellDoubleClicked = useCallback((e: { data?: StudioRow; colDef?: { colId?: string }; event?: Event | null }) => {
    if (e.colDef?.colId === STOCK_COL && e.data && stockDoor) { stockDoor(e.data.id); return }
    if (openCaseCell(e)) return
    if (openFromCell(e)) return
    if (openFbaCell(e)) return
    explainHeld(e)
  }, [explainHeld, stockDoor, openFromCell, openCaseCell, openFbaCell])
  /* AG's union includes a full-width variant without `colDef`; both are typed loosely and guarded. */
  const onCellKeyDown = useCallback((e: { data?: StudioRow; colDef?: { colId?: string }; event?: Event | null; column?: { getColId(): string } | null }) => {
    /* Delete / Backspace on a market's Status: the selected Status cells go back to "no change" (the sheet's rule). */
    if (clearStatusCells<StudioRow>({ event: e.event, column: e.column ?? null }, getGridApi() ?? null, (row) => row.id, isMatrixStatusColId, (target) => {
      const coord = statusCoordinatesRef.current.find((c) => matrixStatusColId(c.key) === target.colId)
      return coord ? statusPlaceOf(target.row, coord) : null
    })) return
    const key = e.event as KeyboardEvent | undefined
    if (key && onUndoKey(key)) return
    if (!key || key.altKey || key.ctrlKey || key.metaKey) return
    if ((key.key === 'Enter' || key.key === 'F2') && e.colDef?.colId === STOCK_COL && e.data && stockDoor) { stockDoor(e.data.id); return }
    if ((key.key === 'Enter' || key.key === 'F2') && openFromCell(e)) return
    if ((key.key === 'Enter' || key.key === 'F2') && openCaseCell(e)) return
    if ((key.key === 'Enter' || key.key === 'F2') && openFbaCell(e)) return
    const opens = key.key === 'Enter' || key.key === 'F2' || (key.key.length === 1 && key.key !== ' ')
    if (opens) explainHeld(e)
  }, [explainHeld, clearStatusCells, getGridApi, statusPlaceOf, stockDoor, openFromCell, openCaseCell, openFbaCell, onUndoKey])

  /* ── views: presets + saved views on the Matrix surface ─────────────────────────────────── */

  const allColIds = useMemo(() => {
    const ids: string[] = [IDENTITY_COL, BASE_PRICE_COL, STOCK_COL, CASE_COL, FBA_COL]
    for (const c of visibleCoordinates) {
      if (!c.connected || c.cells.length === 0) ids.push(matrixColId(c.key, 'notListed'))
      else for (const k of drawnCells(c)) {
        if (k === fromBefore(c)) ids.push(matrixFromColId(c.key))
        ids.push(matrixColId(c.key, k))
        if (k === 'listing' && statusColIds.includes(matrixStatusColId(c.key))) ids.push(matrixStatusColId(c.key))
      }
    }
    return ids
  }, [visibleCoordinates, statusColIds])
  /* `Not listed` columns are not in any preset (Owner 2026-10-08): they start hidden, the footer names them, and Customise
     shows them. */
  const listedColIds = useMemo(() => allColIds.filter((id) => !id.endsWith('.notListed')), [allColIds])
  const presets = useMemo<GridViewPreset[]>(() => {
    const byKind = (kinds: readonly MatrixCellKind[], shared: readonly string[]) => [IDENTITY_COL, ...shared, ...allColIds.filter((id) => { const p = parseMatrixColId(id); return !!p && kinds.includes(p.kind) })]
    return [
      /* "All columns" and its count, as the Information page's Columns menu says it (audit 2026-10-08). */
      { id: ALL_VIEW_ID, label: 'All columns', description: 'Every place where it is listed, every column', columns: listedColIds },
      { id: 'inventory', label: 'Inventory', description: 'Stock, Case, FBA qty, and for each place: Fulfilment · From · Mode · Qty · Buffer', columns: [...byKind(INVENTORY_KINDS, [STOCK_COL, CASE_COL, FBA_COL]), ...allColIds.filter(isMatrixFromColId)] },
      { id: 'pricing', label: 'Pricing', description: 'Base price, and each place\'s Price and Sale; B2B price and Tiers on Amazon Business markets', columns: byKind(PRICING_KINDS, [BASE_PRICE_COL]) },
      { id: 'listings', label: 'Listings', description: 'Every market\'s Listing state and selling Status', columns: [...byKind(['listing'], []), ...allColIds.filter(isMatrixStatusColId)] },
    ]
  }, [allColIds, listedColIds])

  const visibleColIds = useCallback((): string[] => {
    const api = getGridApi()
    return api ? api.getAllDisplayedColumns().map((c) => c.getColId()).filter((id) => allColIds.includes(id)) : allColIds
  }, [getGridApi, allColIds])
  const [activePresetId, setActivePresetId] = useState<string | null>(ALL_VIEW_ID)
  const applyVisible = useCallback((keys: readonly string[], savedBefore: { status?: boolean; from?: boolean; case?: boolean; business?: boolean } = {}) => {
    const api = getGridApi()
    if (!api) return
    /* The progress column is kept like the Product cell: every saved view and preset predates it, and a view that
       could not have listed it must not hide it (the sheet's structural-column rule, views.ts). */
    const want = new Set([IDENTITY_COL, SCOPE_PROGRESS_COLUMN, ...keys])
    /* A view saved before the markets' Status columns existed (`MATRIX_STATUS_SINCE`) could not name them: it shows the
       Status of each Listing it shows, rather than hiding them all. A view saved since keeps exactly what it names. */
    if (savedBefore.status && !keys.some(isMatrixStatusColId))
      for (const colId of allColIds) if (isMatrixStatusColId(colId) && want.has(matrixColId(colId.slice(0, colId.lastIndexOf('.')), 'listing'))) want.add(colId)
    /* The same for the From columns (Step 2): a view saved before them shows From wherever it shows that group's Qty. */
    if (savedBefore.from && !keys.some(isMatrixFromColId))
      for (const colId of allColIds) if (isMatrixFromColId(colId) && want.has(matrixColId(fromGroupKey(colId), 'syncQty'))) want.add(colId)
    /* And the Case column (Step 3): a view saved before it shows Case wherever it shows Stock. */
    if (savedBefore.case && !keys.includes(CASE_COL) && want.has(STOCK_COL)) want.add(CASE_COL)
    /* And the business columns (Amazon Business): a view saved before them shows them wherever it shows that group's Price. */
    if (savedBefore.business && !keys.some((id) => BUSINESS_KINDS.includes(parseMatrixColId(id)?.kind as MatrixCellKind)))
      for (const colId of allColIds) { const p = parseMatrixColId(colId); if (p && BUSINESS_KINDS.includes(p.kind) && want.has(matrixColId(p.key, 'price'))) want.add(colId) }
    api.applyColumnState({ state: allColIds.map((colId) => ({ colId, hide: !want.has(colId) })) })
  }, [getGridApi, allColIds])
  const applyPreset = useCallback((preset: GridViewPreset) => { applyVisible(preset.columns); setActivePresetId(preset.id); views.markActive(null) }, [applyVisible]) // eslint-disable-line react-hooks/exhaustive-deps
  const applyColumnsView = useCallback((payload: ColumnsViewPayload, view?: { updatedAt?: string }) => {
    applyVisible(payload.columns, { status: savedBeforeMatrixStatus(view?.updatedAt), from: savedBeforeMatrixFrom(view?.updatedAt), case: savedBeforeMatrixCase(view?.updatedAt), business: savedBeforeMatrixBusiness(view?.updatedAt) })
    setActivePresetId(null)
  }, [applyVisible])
  const getPageState = useCallback((): MatrixPageState => ({ search }), [search])
  const applyPageState = useCallback((s: MatrixPageState) => { if (typeof s?.search === 'string') setSearch(s.search) }, [])
  const views = useGridState<MatrixPageState>({
    surface: MATRIX_LAYOUT_SURFACE, viewsSurface: MATRIX_VIEWS_SURFACE, baseUrl: getBackendUrl(),
    getPageState, applyPageState, applyColumnsView, persistKeys: PERSIST_KEYS, omitScroll: true,
  })
  const saveCurrentView = useCallback(async (name: string) => {
    const id = await views.save(name, { payload: columnsViewPayload(visibleColIds(), chipBar.activeId) })
    views.markActive(id); setActivePresetId(null)
    return id
  }, [views, visibleColIds, chipBar.activeId])
  const updateCurrentView = useCallback(async (view: SavedGridView<MatrixPageState>) => {
    const id = await views.save(view.name, { id: view.id, payload: columnsViewPayload(visibleColIds(), chipBar.activeId) })
    views.markActive(id)
    return id
  }, [views, visibleColIds, chipBar.activeId])
  /* A default saved COLUMNS view lands once the grid is up; the ground state stays All columns. */
  const landedDefault = useRef<string | null>(null)
  useEffect(() => {
    const v = views.defaultView
    if (!v || !getGridApi() || landedDefault.current === v.id) return
    if (v.payload && isColumnsViewPayload(v.payload)) { landedDefault.current = v.id; applyColumnsView(v.payload, v); views.markActive(v.id) }
  }, [views, applyColumnsView, getGridApi])

  /* ── Customise: the ONE PreferencesModal ────────────────────────────────────────────────── */

  const [prefs, setPrefs] = useState<PreferencesValue | null>(null)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const preferenceColumns = useMemo<PreferencesColumnSpec[]>(() => {
    const out: PreferencesColumnSpec[] = [
      { key: IDENTITY_COL, label: 'Product', locked: true, group: 'Product' },
      /* The groups as the grid draws them, in their colours (Owner 2026-10-08: Progress is its own group there). */
      { key: SCOPE_PROGRESS_COLUMN, label: 'Shared product (progress)', group: 'Progress', groupTone: MATRIX_GROUP_TONES.progress },
      { key: BASE_PRICE_COL, label: 'Base price', group: 'Shared', groupTone: MATRIX_GROUP_TONES.shared },
      { key: STOCK_COL, label: 'Stock', group: 'Shared', groupTone: MATRIX_GROUP_TONES.shared },
      { key: CASE_COL, label: 'Case', group: 'Shared', groupTone: MATRIX_GROUP_TONES.shared },
      { key: FBA_COL, label: 'FBA qty', group: 'Shared', groupTone: MATRIX_GROUP_TONES.shared },
    ]
    for (const c of visibleCoordinates) {
      const at = { group: c.label, groupTone: channelTone(c.channel) }
      if (!c.connected || c.cells.length === 0) { out.push({ key: matrixColId(c.key, 'notListed'), label: MATRIX_COPY.notListed, ...at }); continue }
      for (const k of drawnCells(c)) {
        if (k === fromBefore(c)) out.push({ key: matrixFromColId(c.key), label: FROM_LABEL, ...at })
        out.push({ key: matrixColId(c.key, k), label: MATRIX_CELL_LABELS[k], ...at })
        if (k === 'listing' && statusColIds.includes(matrixStatusColId(c.key))) out.push({ key: matrixStatusColId(c.key), label: STATUS_COLUMN_LABEL, ...at })
      }
    }
    return out
  }, [visibleCoordinates, statusColIds])
  /* The kinds a coordinate has NO store for, with their sentences — in the dialog's hint, since the DS list has no per-row
     "absent" slot (honest absence: §3.1 rule 6). Grouped by cell (Owner 2026-10-08), not one line per coordinate. */
  const absent = useMemo(() => { const line = absentLine(visibleCoordinates); return line ? { line, why: absentHint(visibleCoordinates) ?? line } : null }, [visibleCoordinates])
  /* The ground state: every column but the `Not listed` ones (Customise shows them). */
  const defaultVisible = useMemo(() => preferenceColumns.map((c) => c.key).filter((k) => !k.endsWith('.notListed')), [preferenceColumns])
  const defaultPrefs = useMemo<PreferencesValue>(() => ({ visibleColumns: defaultVisible, lockedColumns: [], stickyFirstColumn: true, stickyLastColumn: false, pageSize: 0, sortBy: '', sortDir: 'asc' }), [defaultVisible])
  const bridge = useMemo(() => ({ columns: preferenceColumns.map((c) => ({ key: c.key, locked: c.locked })) }), [preferenceColumns])
  const openCustomise = useCallback(() => {
    const api = getGridApi()
    if (!api) return
    setPrefs((current) => columnStateToPrefs(api.getColumnState(), current ?? defaultPrefs, bridge))
    setPrefsOpen(true)
  }, [getGridApi, defaultPrefs, bridge])
  const applyPrefs = useCallback(async (next: PreferencesValue) => {
    const api = getGridApi()
    if (!api) return
    api.applyColumnState({ state: prefsToColumnState(next, bridge), applyOrder: true })
    setPrefs(next); setActivePresetId(null); views.markActive(null)
  }, [getGridApi, bridge, views])
  const columnDialog = useMemo(() => ({ customise: openCustomise, reset: () => { getGridApi()?.resetColumnState(); setPrefs(defaultPrefs); setActivePresetId(ALL_VIEW_ID) } }), [openCustomise, getGridApi, defaultPrefs])
  const activeViewName = views.views.find((v) => v.id === views.activeId)?.name ?? null
  const viewSave = useMemo(() => ({
    activeName: activeViewName,
    onSaveAs: async (name: string, value: PreferencesValue) => { await applyPrefs(value); await saveCurrentView(name) },
    onUpdate: activeViewName ? async (value: PreferencesValue) => { await applyPrefs(value); const v = views.views.find((x) => x.id === views.activeId); if (v) await updateCurrentView(v) } : undefined,
  }), [activeViewName, applyPrefs, saveCurrentView, updateCurrentView, views])

  /* ── export: what is on screen, D15.2 key row `sku` + `<key>.<kind>` ────────────────────── */

  const onExport = useCallback(() => {
    const api = getGridApi()
    if (!api || !read) return
    try {
      const r = exportGridCsv<StudioRow>(api, `${sheet?.family.sku ?? productId}-matrix`, {
        columns: 'displayed',
        keyOf: (colId) => (parseMatrixColId(colId) || isMatrixStatusColId(colId) || isMatrixFromColId(colId) ? colId : colId === BASE_PRICE_COL ? 'basePrice' : null),
        valueOf: (colId, row) => {
          if (isMatrixStatusColId(colId)) {
            /* The words the cell shows (the sheet's `statusCellText`): the waiting target, else the live state. */
            const coord = statusCoordinatesRef.current.find((c) => matrixStatusColId(c.key) === colId)
            return coord ? statusCellText(statusCellValue(statusCellOf(row, coord), publishReadRef.current)) || null : null
          }
          if (isMatrixFromColId(colId)) {
            const coord = read.coordinates.find((c) => c.key === fromGroupKey(colId))
            return coord ? fromCellText(matrix.rowOf(row.id), matrix.cellsOf(row.id, coord.key), coord) : null
          }
          const p = parseMatrixColId(colId)
          if (colId === CASE_COL) { const v = caseViewOf(row.id, matrix.rowOf, rowsRef.current); return v.value ?? (v.look === 'mixed' ? CASE_MIXED : null) }
          if (!p) return colId === STOCK_COL ? matrix.rowOf(row.id)?.stock.available ?? null : colId === FBA_COL ? fbaUnitsOf(matrix.rowOf(row.id)) : undefined
          const coord = read.coordinates.find((c) => c.key === p.key)
          return coord ? matrixCellText(p.kind, matrix.cellsOf(row.id, p.key), coord, MATRIX_COPY) : null
        },
        leading: [{ colId: '__export_sku', header: 'SKU', key: 'sku', value: (row) => row.sku }],
        narrowed: !!search.trim() || !!chipBar.activeId,
      })
      toast.toast(`Exported ${r.rows} ${r.rows === 1 ? 'row' : 'rows'} · ${r.columns} columns`, 'success')
    } catch (e) {
      toast.toast(e instanceof GridExportRefused ? e.message : e instanceof Error ? e.message : String(e), 'danger')
    }
  }, [getGridApi, read, sheet, productId, matrix, search, chipBar.activeId, toast, statusCellOf])

  /* ── lifecycle ───────────────────────────────────────────────────────────────────────────── */

  const onGridReady = useCallback((e: GridReadyEvent<StudioRow>) => { bindGridApi(e.api); bindGrid(e.api); views.bind(e.api as unknown as GridApi); setGridReady((n) => n + 1) }, [bindGridApi, bindGrid, views])
  const onGridPreDestroyed = useCallback((e: { api: GridApi<StudioRow> }) => { releaseGrid(e); bindGrid(null) }, [releaseGrid, bindGrid])
  const onReload = useCallback(() => { matrix.reload(); reload(); projectionsQuery.reload() }, [matrix, reload, projectionsQuery])
  onReloadRef.current = onReload

  const [pending, setPending] = useState(0)
  useEffect(() => writer.subscribe(() => setPending(writer.pending)), [writer])
  const refused = refusedMarks.length

  const total = rows.length
  const variants = rows.filter((r) => !r.isParent).length
  const hasParent = rows.some((r) => r.isParent)
  const busy = loading || matrix.status === 'loading' || matrix.reloading
  /* Grid audit F8: skeleton rows only before the first read. A Reload — the toolbar's, the one after a stock-source switch
     (twice), "changed elsewhere — refresh" — keeps the rows and cells on screen under the loading veil; `busy` still holds
     every action until it lands. */
  const firstLoad = (loading && !sheetReloading) || matrix.status === 'loading'
  const reloading = !firstLoad && busy
  const emptyState = useMemo(() => sheetEmptyState(total, () => { setSearch(''); chipBar.setActive(null) }, onReload), [total, chipBar, onReload])
  // The lent stock most of this family's SKUs sell from now (the dialog's default for SKUs that use their own).
  const familyGrantId = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of rows) { const g = matrix.rowOf(r.id)?.stock.source?.grantId; if (g) counts.set(g, (counts.get(g) ?? 0) + 1) }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
  }, [rows, matrix])
  const stockSource = useMemo(() => {
    if (selectedRows.length === 0) return null
    const wholeFamily = selectedRows.some((r) => r.isParent)
    const family = wholeFamily ? rows : selectedRows
    return {
      description: wholeFamily ? `The whole family: ${family.length} SKUs — own stock, or the stock another business lends` : 'Own stock, or the stock another business lends',
      onSelect: () => setStockSourceTargets(family.map((r) => ({ id: r.id, sku: r.sku, source: matrix.rowOf(r.id)?.stock.source ?? null }))),
    }
  }, [selectedRows, rows, matrix])
  // Send to FBA: the ticked SKUs (a ticked parent = every variation); a person who may manage inbound, a family on Amazon.
  const sendToFba = useMemo(() => {
    if (selectedRows.length === 0 || !canInbound || !hasAmazonListing(read)) return null
    const productIds = sendProductIds(selectedRows, rows)
    const wholeFamily = selectedRows.some((r) => r.isParent)
    return {
      description: sendDescription(productIds.length, wholeFamily),
      held: sendHeld({ loading: !read || busy, productIds }),
      onSelect: () => setFbaSend({ productIds, subtitle: sheet?.family.sku }),
    }
  }, [selectedRows, rows, canInbound, read, busy, sheet])
  const fbaLinks = useMemo(() => (canInbound ? footerLinks(read) : []), [canInbound, read])

  // After a switch: the Matrix re-reads now, and once more when the background has sent the new numbers.
  const reloadSoonAgain = useCallback(() => { onReloadRef.current(); setTimeout(() => onReloadRef.current(), 1500) }, [])
  const undoStockSource = useCallback(async (result: StockSourceSwitched) => {
    try {
      if (result.to === 'pool') {
        await sharingApi('stock-pool/products/switch', { productIds: result.switched.map((s) => s.id), to: 'own', withVariations: false })
      } else {
        const byGrant = new Map<string, string[]>()
        for (const s of result.switched) if (s.previous) byGrant.set(s.previous.grantId, [...(byGrant.get(s.previous.grantId) ?? []), s.id])
        for (const [grantId, productIds] of byGrant) await sharingApi('stock-pool/products/switch', { productIds, to: 'pool', grantId, withVariations: false })
      }
      toast.toast(`Undone: ${result.switched.length} ${result.switched.length === 1 ? 'SKU uses' : 'SKUs use'} the stock ${result.switched.length === 1 ? 'it' : 'they'} used before`, 'info')
    } catch (e) {
      toast.toast(e instanceof Error ? e.message : String(e), 'danger')
    } finally {
      reloadSoonAgain()
    }
  }, [toast, reloadSoonAgain])
  const onStockSourceSwitched = useCallback(async (result: StockSourceSwitched) => {
    setStockSourceTargets(null)
    const n = result.switched.length
    const what = result.to === 'pool' ? `${n} ${n === 1 ? 'SKU uses' : 'SKUs use'} ${result.lenderName ?? 'the lent'}’s stock` : `${n} ${n === 1 ? 'SKU uses' : 'SKUs use'} this business’s own stock`
    toast.toast(
      <span className="nds-matrix-toast">{what} <Button size="sm" variant="link" onClick={() => { void undoStockSource(result) }}>Undo</Button></span>,
      'success',
      { duration: 12000 },
    )
    reloadSoonAgain()
  }, [toast, undoStockSource, reloadSoonAgain])

  const shownColumns = visibleColIds().length
  const viewsEmptyLabel = `Custom (${shownColumns})`

  return (
    <div className={styles.surface} data-matrix-surface data-matrix-source={read ? 'live' : matrix.status}>
      <GridSheet
        toolbar={
          <MatrixToolbar
            visible={visibleRows.length} total={total} selected={selectedRows.length}
            hasParent={hasParent} variants={variants}
            loading={busy} unavailable={!!error || matrix.status === 'error'}
            search={search} onSearch={setSearch}
            chips={chipBar.chips} activeChipId={chipBar.activeId} onChipToggle={chipBar.setActive}
            views={views} presets={presets} activePresetId={activePresetId} onApplyPreset={applyPreset}
            onSaveCurrentView={saveCurrentView} onUpdateCurrentView={updateCurrentView} viewsEmptyLabel={viewsEmptyLabel} activeCount={shownColumns}
            onCustomise={openCustomise} onExport={onExport} exportDisabled={!read || busy} onReload={onReload}
            /* Selection in the TOOLBAR, as on the sheet and the Variants tab (Owner, 2026-09-26). */
            selectionActions={<MatrixSelectionActions onEdit={() => openBulk(selectedRows, bulkInitialFromFocus())} editHeld={!read || busy ? 'The Matrix is still loading' : null} stockSource={stockSource} sendToFba={sendToFba} />}
            onClearSelection={() => getGridApi()?.deselectAll()}
          />
        }
        footer={
          !firstLoad && !error && (
            <>
              {/* The selection is counted ONCE, on the toolbar ("Selected N rows"), not again here. */}
              <GridSheetStatus rows={visibleRows.length} pending={pending} saving={writer.busy} lastSavedAt={lastSavedAt}>
                {/* The sheet's refusal note (`SheetFooterNote`'s): the count is a VIEW — it narrows the grid to the affected
                    rows — and it carries ONE phrased example, so the reason is never only behind a hover. */}
                {refused > 0 && (
                  <span className="nds-grid-sheet-noteslot is-urgent">
                    <GridSheetNote
                      kind="refusal" count={refused} noun="cell" title={refusalExample}
                      lead={refusalReason}
                      onShow={() => setShowRefusedOnly((v) => !v)}
                    />
                  </span>
                )}
                {/* The variants are counted once, on the toolbar ("21 rows · 1 parent · 20 variants"). */}
                {notListed && <span className={styles.footerDetails}><span className="nds-cell-muted">{notListed}</span></span>}
                {scopeNote && <span className="nds-cell-muted" title={scopeNote}>{scopeNote.split(' — ')[0]}</span>}
                {/* Send to FBA: the family's draft and its plans under way, one click to the FBA shipments page (the FBA qty
                    cell opens the plans drawer). */}
                {fbaLinks.map((l) => (
                  <Button key={l.key} asChild size="sm" variant="link" title={l.title}><Link href={l.href}>{l.label}</Link></Button>
                ))}
                {conflicts.length > 0 && (
                  <Button size="sm" variant="link" onClick={reload}>{conflicts.length} {conflicts.length === 1 ? 'row' : 'rows'} changed elsewhere — refresh</Button>
                )}
              </GridSheetStatus>
            </>
          )
        }
      >
        {error ? (
          <SheetLoadError label="this family" onRetry={onReload} />
        ) : matrix.status === 'error' ? (
          <SheetLoadError label="the Matrix" onRetry={onReload} />
        ) : (
          <>
            {contractProblems.length > 0 && <Banner tone="warning" title="Some data of this family is not complete">{contractProblems.join(' · ')}</Banner>}
            {projectionsQuery.error && (
              <Banner tone="warning" title="The family's axis values could not be read" action={<Button size="sm" onClick={projectionsQuery.reload}>Try again</Button>}>
                {projectionsQuery.error} The rows below are right; only the colour and size under each SKU are missing.
              </Banner>
            )}
            {visibleCoordinates.length === 0 && read && (
              <Banner tone="info">{scopeNote ?? 'This family is not listed in the place you chose. Choose another one, or Shared product to see them all.'}</Banner>
            )}
            <NexusGrid<StudioRow>
              fill
              {...SHEET_GRID_OPTIONS}
              suppressLastEmptyLineOnPaste
              {...SHEET_STATE_OVERLAYS}
              noRowsOverlayComponentParams={emptyState}
              rows="media-line"
              groupHeaderHeight={gridGeometry.stripH}
              rowData={firstLoad ? [] : visibleRows}
              columnDefs={columnDefs}
              defaultColDef={defaultColDef}
              getRowId={getRowId}
              rowSelection={rowSelection}
              onSelectionChanged={onSelectionChanged}
              onGridReady={onGridReady}
              onDisplayedColumnsChanged={onDisplayedColumnsChanged}
              onGridPreDestroyed={onGridPreDestroyed}
              onCellValueChanged={onCellValueChanged}
              {...operationProps}
              undoRedoCellEditing={false}
              onCellDoubleClicked={onCellDoubleClicked}
              onCellKeyDown={onCellKeyDown}
              onCellFocused={onCellFocused}
              loading={firstLoad}
              reloading={reloading}
              columnDialog={columnDialog}
            />
          </>
        )}
      </GridSheet>

      <StockSourceDialog
        open={!!stockSourceTargets}
        targets={stockSourceTargets ?? []}
        suggestedGrantId={familyGrantId}
        canSwitch={canSwitchStock}
        onClose={() => setStockSourceTargets(null)}
        onSwitched={onStockSourceSwitched}
      />

      <InventoryEditorModal row={stockRow} density={DEFAULT_DENSITY} onClose={() => setStockRow(null)}
        title={stockRow ? `Stock · ${stockRow.sku}` : undefined} subtitle={stockRow?.name} />

      {fromTarget && (
        <SellsFromDialog
          target={fromTarget}
          cellsOf={matrix.cellsOf}
          rowOf={matrix.rowOf}
          locations={read?.locations ?? []}
          writeSource={writeSource}
          onClose={() => setFromTarget(null)}
          onSaved={onFromSaved}
        />
      )}

      {caseTarget && <CaseDialog target={caseTarget} onClose={() => setCaseTarget(null)} onSaved={onCaseSaved} />}
      {businessTarget && <BusinessPricingDialog target={businessTarget} writeBusiness={writeBusiness} onClose={() => setBusinessTarget(null)} onSaved={onBusinessSaved} />}

      {fbaSend && <SendToFbaDialog target={fbaSend} onClose={onFbaClosed} />}

      {/* The plans drawer (Part E2): it reads only while open, and after its own clicks it tells the stock pages (the
          Matrix included) to read again. */}
      {canInbound && (
        <FbaPlansDrawer open={!!plansDrawer} onClose={() => setPlansDrawer(null)} productId={read?.productId ?? productId} planId={plansDrawer?.planId ?? null} />
      )}

      <BulkEditDialog
        open={!!bulk}
        source={bulk?.source ?? null}
        initial={bulk?.initial}
        onClose={closeBulk}
      />

      <PreferencesModal
        open={prefsOpen}
        onClose={() => setPrefsOpen(false)}
        value={prefs ?? defaultPrefs}
        onConfirm={applyPrefs}
        allColumns={preferenceColumns}
        defaultVisible={defaultVisible}
        pageSizeChoices={[]}
        sortFieldOptions={[]}
        showSticky={false}
        groupToggles
        inViewCount
        title="Customise columns"
        listHint={absent ? <span className={styles.hintLine}>{absent.line}<InfoTip tip={absent.why} /></span> : 'Choose the coordinates and cells on screen. Save the arrangement as a view to keep it.'}
        viewSave={viewSave}
      />
    </div>
  )
}
