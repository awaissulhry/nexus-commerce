'use client'

// No design-system stylesheet imports here on purpose. The root layout (app/layout.tsx)
// loads tokens-global -> primitives -> components -> patterns -> a11y for the whole app, in
// that exact cascade order. This page used to re-import `tokens.css`, which additionally
// republishes the eleven platform aliases (--text-*, --surface-*, --border-*) at :root for as
// long as the page is mounted — the same names `.h10-shell` pins as RGB channels (and
// app/globals.css defined for Tailwind until 2026-10-01). Nothing here needs them any more:
// this page's CSS is entirely on `--nds-*`.

import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import Link from '@/lib/workspaces/Link'
import { useSearchParams } from 'next/navigation'
import { useRouter } from '@/lib/workspaces/navigation'
import { AlertTriangle, Copy, Download, Globe, Images, ListChecks, MoreHorizontal, Plus, Printer, Search, Send, SlidersHorizontal, Tag as TagIcon, Trash2, Upload, X } from 'lucide-react'

import { getBackendUrl } from '@/lib/backend-url'
import { useAuth } from '@/lib/auth/AuthProvider'
import { isSilence, readFailure, readTime } from '@/components/no-answer/noAnswerWords'
import { usePageKeys } from '@/lib/page-keys'
import { useTypedRange } from '@/lib/typed-range'
import { PageRowsSelectionHeader } from '@/app/_shared/page-selection/PageRowsSelectionHeader'
import { needsPermission } from '@/app/fulfillment/_lib/heldWords'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { ProductRow, Tag as ProductTag } from '@/app/products/_types'

import { Button, FilterChip, Input, Spinner } from '@/design-system/primitives'
import { Banner, EmptyState, Menu, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import { DetailHeader, GridToolbar, PreferencesModal, type PreferencesValue } from '@/design-system/patterns'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import {
  VARIATION_MAPPING_LABELS,
  VARIATION_MAPPING_TITLE,
  VARIATION_MAPPING_URL_KEY,
  VARIATION_MAPPING_VALUES,
  isVariationMappingValue,
  parseVariationMappingFilter,
  serialiseVariationMappingFilter,
} from './variationMappingFilter'
import { eur0 } from '@/design-system/lib'

// The grid. One engine (AG Grid Enterprise, Server-Side Row Model), and the four things this
// product owns around it: the theme and defaults (NexusGrid), the server contract
// (productsServerContract), the Customise bridge (columnPrefs) and state persistence
// (useGridViews). Nothing else.
import { NexusGrid, type ColDef, type GridApi, type GridReadyEvent, type GridState, type ICellRendererParams } from '@/design-system/grid'
import { createProductsDatasource, isFamilyFooter, type FamilyFooterRow, type ProductsDatasource, type ProductsListStats } from '@/app/products/next/productsDatasource'
import { gridFilterDef } from '@/design-system/grid/filters/gridFilters'
import {
  buildGridRequest,
  EMPTY_CONTEXT_FILTERS,
  GRID_FILTER_COLUMNS,
  type GridFilterModel,
  type GridFilterModelEntry,
  type KpiTile,
  type ProductGridContextFilters,
} from '@/app/products/next/productsServerContract'
import { GridSearchSlot, GridSelectionActions, GridSheet, GridSheetFooter, SelectionLabel, SelectionNote, useGridShortcuts, useGridState, type GridShortcut } from '@/design-system/grid'
import { AG_AUTO_COL, columnStateToPrefs, prefsToColumnState, type AgMenuItemDef, type DefaultMenuItem, type GetContextMenuItemsParams, type PrefsBridgeOptions } from '@/design-system/grid'

import styles from './styles.module.css'
import sheetStyles from './_shell/sheetPage.module.css'
import {
  buildPageColumns,
  columnLabel,
  composeLocks,
  isGroupRow,
  isStructuralColumn,
  pageColumnExportValue,
  projectColDefs,
  rowActions,
  structuralPinState,
  withStructuralLocks,
  CHANNEL_OPTS,
  SALES_WINDOW_DAYS,
  SOURCE_OPTS,
  STATUS_OPTS,
  STRUCTURAL_COLUMNS,
  type RowActionDeps,
} from './columns'
import { csvFileName, downloadCsv, toCsv, type CsvColumn } from '@/design-system/grid/export/gridCsv'
import { fetchAllRowsForExport } from './productsExport'
import { ProductTreeCell, type ProductTreeCellParams } from './ProductTreeCell'
import { BULK_MAX } from './quickChangeModel'
import { useProductChanges } from './useProductChanges'
import { readFilterLink, unknownWords, writeFilterLink } from './filterLink'
import { useReadAhead } from './readAhead'
import { ProductCellActionsContext, type ProductCellActions } from './cells/cellActions'
import { ProductCard, CARD_HEIGHT, FAMILY_CARD_HEIGHT } from './ProductCard'
import { ProductPhotos } from './ProductPhotos'
import { DeletedProducts } from './DeletedProducts'
import { DeleteQuestion } from './DeleteQuestion'
import { useColumnFit } from './_shell/fitColumn'
import { LoadingRow, LoadingSheet } from './_shell/LoadingRow'
import { SheetPage } from './_shell/SheetPage'
import { ProductsTabs } from '../_tabs/TabsBand'
import tabsBand from '../_tabs/band.module.css'
import { UnfinishedClient } from '../_unfinished/UnfinishedClient'
import { DensityControl, NumberChips, type NumberChip } from './_shell/SheetControls'
import { FiltersButton, FiltersRow, useFilterBar } from '@/app/_shared/filter-bar'
import { BAR_CODE_HINT, BAR_CODE_OPTS, CHANNEL_DIFFERS_HINT, CHANNEL_DIFFERS_OPTS, PRODUCT_FILTER_GROUPS, STOCK_HINT, type ProductFilter } from './_shell/filterGroups'
import { openPrintSheets } from '../_print/printSheets'
import { openCopyMany } from '../_copy-many/ask'
import { CopyManyHost } from '../_copy-many/CopyManyHost'
import { LiveManyHost } from '../_live-many/LiveManyHost'
import { openReadLive } from '../_live-many/readLive'
import { openPhotosMany } from '../_photos-many/ask'
import { PhotosManyHost } from '../_photos-many/PhotosManyHost'
import { ProductsPublishDialog } from '../_publication/dialog/ProductsPublishDialog'
import { GridViewsMenu } from './GridViewsMenu'
import { FamilyFooter } from './FamilyFooter'
import { BulkEditModal, type BulkEditChanges } from './BulkEditModal'
import { TagDialog } from './TagDialog'
import { InventoryEditorModal } from './InventoryEditorModal'
import { NewProductDialog } from './NewProductDialog'
import { loadWorkingLayout, saveWorkingLayout, type StoredSheetLayout } from '@/design-system/grid/views/savedViewTransport'
import { preferencesFromLayout, mergeVisibleColumnOrder } from '@/design-system/grid/views/columnLayout'
import { isGridStatePayload, type GridViewPayload, type SavedGridView } from '@/design-system/grid/hooks/useGridViews'
import type { SheetLayoutPayload } from '@/design-system/grid/views/viewPayload'
import type { PreferencesColumnSpec } from '@/design-system/patterns/PreferencesModal'
import { buildProductsLayout, openingLayout, readProductsLayout, withoutProductSelection } from './productsLayout'
import { gridGeometry } from '@/design-system/tokens/grid'
import { DEFAULT_DENSITY, SHEET_ROW, type DensityMode } from './density'
import { typeName } from '@/lib/type-name'

// ─────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────

/**
 * Columns that START padlocked in the Customise dialog: the identity column and the row actions.
 *
 * A LOCK is one thing on both pages (the lock contract, 2026-09-05): the column is FROZEN — AG
 * `pinned` — always visible, not draggable, and released back into the scrolling band when the
 * operator unlocks it. These two are the grid's STRUCTURAL lead and trail (`STRUCTURAL_COLUMNS`),
 * frozen left and right; every other lock is the operator's and forms one block between them. The
 * Owner holds the key to all of them: unlock either bookend in Customise and it moves or hides like
 * any other column.
 */
const DEFAULT_LOCKED_COLUMNS: readonly string[] = STRUCTURAL_COLUMNS

/**
 * A `previous` for `columnStateToPrefs` when only its DERIVED half is read.
 *
 * `columnStateToPrefs` spreads `previous` and overwrites what the grid has an opinion about, so a
 * caller that reads only `lockedColumns` off the result must not hand it a real draft: the values it
 * carries through (the sort fallback, the page size) would come back attached to a value nobody
 * asked for. `lockedColumns: []` is what makes the field appear at all — the engine withholds it
 * from a caller that never opted into locks.
 */
const LOCKS_ONLY_PREVIOUS: PreferencesValue = {
  visibleColumns: [],
  lockedColumns: [],
  stickyFirstColumn: false,
  stickyLastColumn: false,
  pageSize: 0,
  sortBy: '',
  sortDir: 'asc',
}

/**
 * The same lock set in the same frozen order.
 *
 * `composeLocks` returns a new array every time, and this page's column definitions are memoised on
 * `lockedColumns` — so writing an equal-but-new set re-runs AG's column model for nothing, on every
 * column event and every view application. Kept referentially stable when it has not moved.
 */
const sameLocks = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((k, i) => k === b[i])

/** One server block — the unit the datasource fetches, whatever page size the operator picks. */
const BLOCK_SIZE = 100
/** The product column never gets narrower than this; it takes whatever room the other columns leave (`fitColumn`). */
const PRODUCT_MIN_W = 280
/** From here on there is room for "12 variations" beside a usual SKU. */
const PRODUCT_ROOMY_W = 340
/** AG says "No Matching Rows" for every empty answer; the page says which one it is (`emptyState`). */
const NO_AG_OVERLAYS: ComponentProps<typeof NexusGrid>['suppressOverlays'] = ['noRows', 'noMatchingRows']
/** Grey rows drawn while the products are read: a screen of them. */
const LOADING_ROWS = 16
/** AG draws ONE waiting row after a purge; a screen of them keeps the page the same height while the answer is on its way. */
const greyRows = (api: GridApi<ProductRow>) => { if (!api.isDestroyed() && api.getRowGroupColumns().length === 0) api.setRowCount(LOADING_ROWS, false) }
/** The family footer row: a single line with a small button; on a phone its words wrap. */
const FAMILY_FOOTER_PX = 40
const FAMILY_FOOTER_PHONE_PX = 84
/** The keys of this page, behind the one information mark in the footer. */
const KEY_HINTS = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: '↑ ↓ ← →', label: 'Move' },
  { keyLabel: 'Enter', label: 'Open or change the cell' },
  { keyLabel: 'Space', label: 'Tick the row' },
  { keyLabel: 'Shift + click', label: 'Tick a range' },
  { keyLabel: 'F', label: 'Open or close the filters' },
  { keyLabel: 'r', label: 'Refresh' },
  { keyLabel: 'Esc', label: 'Close the filters, clear the ticks' },
]

// ─────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────

type KpiTileKey = KpiTile

/**
 * The page's OWN filter state: the accordion dimensions that are not grid columns. Everything
 * column-backed — Product search, Status, Channels, Brand, Product type, Tags, Price, Available —
 * is an AG column filter and lives in the grid's `filterModel`.
 */
type ProductFilters = ProductGridContextFilters
const EMPTY_FILTERS: ProductFilters = EMPTY_CONTEXT_FILTERS

/** What a saved view stores BESIDE the grid state — the page's own knobs. */
interface PageViewState {
  filters: ProductFilters
  tile: KpiTileKey
  density: DensityMode
  /** Columns the operator padlocked in Customise: not removable, not draggable, until unlocked. */
  lockedColumns: string[]
  /** Rows per page, from the footer. Absent on views saved before it existed. */
  pageSize?: number
  columnLayout?: SheetLayoutPayload
  /** The filter bar is open. Only in what this browser remembers of the last visit, never in a named view: a view must not open or close it. */
  filtersOpen?: boolean
}

const WORKING_LAYOUT_SURFACE = 'products-next:layout'
function isProductsWorkingPayload(value: unknown): value is GridViewPayload<PageViewState> {
  return isGridStatePayload<PageViewState>(value) && !!value.gridState && typeof value.gridState === 'object' && readProductsLayout(value) !== null
}

/** GET /api/products/facets — the subset this page reads. */
interface ServerFacets {
  productTypes: Array<{ value: string; count: number }>
  brands: Array<{ value: string; count: number }>
  families: Array<{ value: string; label: string; code: string | null; count: number }>
  workflowStages: Array<{ value: string; label: string; code: string | null; count: number }>
  /** The markets in which this business has a listing. */
  marketplaces?: Array<{ value: string; channel: string; label: string }>
}

/** The grid's selection, as the page reads it. The GRID owns it; this is a read. */
interface Selection {
  ids: string[]
  rows: ProductRow[]
}
const EMPTY_SELECTION: Selection = { ids: [], rows: [] }
const NO_ROWS: ProductRow[] = []

/**
 * Walk the loaded nodes rather than trust `getSelectedNodes()`: under SSRM a header select-all is
 * recorded as a selection STATE, and the loaded nodes answer `isSelected()` correctly while the
 * convenience list lagged behind it (measured: 12 rows ticked, count still "14 products").
 */
function readSelection(api: GridApi<ProductRow>): Selection {
  const rows: ProductRow[] = []
  api.forEachNode((n) => { if (n.data && !isGroupRow(n.data) && !isFamilyFooter(n.data) && n.isSelected()) rows.push(n.data) })
  return { ids: rows.map((r) => r.id), rows }
}

/** A family parent: the row AG may expand to its variations. ONE predicate for the grid and the cell. */
const isFamilyParent = (d: ProductRow): boolean => d.isParent || (d.childCount ?? 0) > 0

// ─────────────────────────────────────────────────────────────────
// Inner component (uses DS toast context)
// ─────────────────────────────────────────────────────────────────

function ProductsNextInner({ onShowDeleted }: { onShowDeleted: () => void }) {
  const { toast } = useToast()
  const router = useRouter()

  // The family scope. Null on the normal catalogue view. `?parent=<id>` scopes the whole page to
  // ONE variation family — the same grid, the same columns, the same filters, showing only that
  // parent's variants; the endpoint scopes its `stats` block to the query too.
  const searchParams = useSearchParams()
  const familyId = searchParams?.get('parent') ?? null

  // ── State ─────────────────────────────────────────────────────
  /** What a link asks for (`?filter=bar-code:none`): an instruction, so it stands above the saved layout. */
  const filterLink = searchParams?.get('filter') ?? ''
  const [filters, setFilters] = useState<ProductFilters>(() => ({ ...EMPTY_FILTERS, ...readFilterLink(filterLink) }))
  const [density, setDensity] = useState<DensityMode>(DEFAULT_DENSITY)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [activeTile, setActiveTile] = useState<KpiTileKey>(null)
  const phone = useNarrow()
  const { status: authStatus, has } = useAuth()
  /** The products the delete question is about; null = no question. */
  const [deleting, setDeleting] = useState<ProductRow[] | null>(null)
  const [photosOf, setPhotosOf] = useState<ProductRow | null>(null)
  /** The tag window's products: the selection, or one row. */
  const [tagging, setTagging] = useState<ProductRow[] | null>(null)
  const [modalRow, setModalRow] = useState<ProductRow | null>(null)
  const [bulkEditOpen, setBulkEditOpen] = useState(false)
  /** T1 — the products to publish, frozen when the dialog opens (the grid selection may change underneath it). */
  const [publishing, setPublishing] = useState<{ ids: string[]; families: number; end?: boolean } | null>(null)
  const [customizeOpen, setCustomizeOpen] = useState(false)
  /**
   * "New product". `?new=1` opens it too, so every entry point can be a link: the command palette's "Create new
   * product" / `g n`, Organize's quick action and the retired `/products/new` and `/catalog/add` (next.config.js).
   * Closing drops the parameter (the same `replaceState({}, …)` as the filter below), so a reload does not reopen it
   * and the next `?new=1` link opens it again.
   */
  const [newProductOpen, setNewProductOpen] = useState(false)
  const newProductRequested = searchParams?.get('new') === '1'
  useEffect(() => { if (newProductRequested) setNewProductOpen(true) }, [newProductRequested])
  const closeNewProduct = useCallback(() => {
    setNewProductOpen(false)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    if (!url.searchParams.has('new')) return
    url.searchParams.delete('new')
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  }, [])
  /**
   * VT.4 — the `Variation mapping` dimension (VX §11.4, values `docs/vt1-contracts.md` §5).
   *
   * It is page state and not a `ProductGridContextFilters` key, because that contract lives in
   * `packages/shared/products-grid.ts` and the server half of this dimension does not exist yet: the
   * `ReadinessIndex` rows it reads are VT.1b's (VT.1 emits the three variation readiness kinds with the
   * SHEET payload, not into the index, and the index has no provenance column at all). Adding the key to
   * the shared contract now would declare a dimension the API silently ignores — `reference_api_accepts_a_flag_it_ignores`.
   *
   * So the selection is REAL and VISIBLE: it seeds from the URL (design §3.7's
   * `?filter=variation-mapping:derived|rule|overridden`, which VT.3's `[List]` button writes), it writes
   * back to the URL, and while the server cannot honour it the page says so through the SAME
   * `unsupported` banner every other unhonoured filter uses. It never looks applied when it is not.
   */
  const urlVariationFilter = useMemo(
    () => parseVariationMappingFilter(searchParams?.get('filter')),
    [searchParams],
  )
  /**
   * 🔴 VT.4b — it is no longer page state. The selection lives in `filters.variationMapping`, a key of the
   * SHARED `ProductGridContextFilters`, so it rides in the grid request the datasource already sends and
   * `restrictVariationMapping` narrows on it server-side (VT.1b). While it was local state the dimension could
   * only be honest ABOUT not narrowing; now it narrows, and the `unsupported` banner reports only what the
   * server itself could not apply.
   */
  /**
   * 🔴 The URL is this dimension's ONE owner, and it is deliberately NOT stored in `filters`.
   *
   * Measured on screen first: with the selection held in `filters`, the saved-layout restore
   * (`restorePageState`, which runs after mount) overwrote it with the saved `[]`, so a pasted
   * `?filter=variation-mapping:collides` link produced a grid request carrying `variationMapping: []` —
   * captured, 4 visits, every one of them. A saved layout is a DEFAULT; a link an operator pasted is an
   * INSTRUCTION, and the instruction has to win. Keeping it out of `filters` removes the race instead of
   * ordering two writers, and it is merged into the grid context below, so the request still carries it.
   */
  const [variationMapping, setVariationMapping] = useState<string[]>(urlVariationFilter.values)
  useEffect(() => { setVariationMapping(urlVariationFilter.values) }, [urlVariationFilter.values])
  /**
   * Write the selection into `?filter=` so the state is shareable and a reload keeps it.
   *
   * 🔴 `history.replaceState({}, …)` and NOT `window.history.state` (`reference_next_query_cursor`, #626):
   * a state object carrying Next's `__NA` makes the app router SKIP its apply, so the URL moves while
   * `useSearchParams` never re-renders and every chip that depends on it goes inert. An empty object is the
   * one safe argument. `replaceState` rather than `router.replace` because this is a filter, not a
   * navigation: `router.replace` would fire an RSC request and re-run the page's force-dynamic loader for a
   * change the grid re-queries itself.
   */
  const setVariationMappingFilter = useCallback((next: string[]) => {
    const values = next.filter(isVariationMappingValue)
    setVariationMapping(values)
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const term = serialiseVariationMappingFilter(values)
    // Only this lane's term is rewritten; any other `filter=` term in the parameter survives untouched.
    const others = (url.searchParams.get('filter') ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t && t.split(':')[0] !== 'variation-mapping')
    const merged = [...others, ...(term ? [term] : [])].join(',')
    if (merged) url.searchParams.set('filter', merged)
    else url.searchParams.delete('filter')
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  }, [])

  // ── The grid's own state ───────────────────────────────────────
  // Sort, column order, widths, visibility, pinning, filters and selection all live IN the grid
  // (`api.getState()` snapshots them for a saved view). The page keeps only what the grid cannot
  // know: the accordion filters, the density, the clicked tile — and READS the rest.
  const [gridApi, setGridApi] = useState<GridApi<ProductRow> | null>(null)
  /**
   * The same api, available SYNCHRONOUSLY from the moment the grid is ready.
   *
   * `setGridApi` is a state write, so the render that sets it has not happened yet while
   * `onGridReady` is still running — and the last-used restore happens inside that call
   * (`gridViews.bind` → `applyPageState`), which has to read the grid back.
   */
  const gridApiRef = useRef<GridApi<ProductRow> | null>(null)
  /** Mirror of AG's filter model, kept current by `onFilterChanged`; the accordion reads it. */
  const [filterModel, setFilterModelState] = useState<GridFilterModel>({})
  /** Mirror of AG's selection, kept current by `onSelectionChanged`; the toolbar reads it. */
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION)
  // What the last top-level block said about the whole result: the "of N" count and the KPI
  // stats. Null until a response lands — a count of zero for something never counted is a lie.
  const [listMeta, setListMeta] = useState<{
    total: number
    stats?: ProductsListStats
    salesUnattributed: Array<{ channel: string; orders: number; units: number; revenueCents: number }> | null
  } | null>(null)
  /** The last read failed. `kept`: the rows of the last good answer are still on screen. */
  const [listError, setListError] = useState<{ message: string; kept: boolean; before?: boolean } | null>(null)
  const [readAt, setReadAt] = useState<number | null>(null)
  const [reading, setReading] = useState(false)
  /** The rows on screen belong to the question before this one: they stand paler until the new ones are read. */
  const [oldRows, setOldRows] = useState(false)
  // Things the request could not express (a tag with no id, a sort the server lacks). Shown,
  // never swallowed: a filter that silently stops filtering widens the result behind the
  // operator's back.
  const [unsupported, setUnsupported] = useState<string[]>([])
  /**
   * The LOCK SET, in frozen order (`composeLocks`): the identity column, the operator's frozen
   * block, the actions column. The two structural padlocks cannot be read back out of AG's column
   * state — a pin says "frozen", not "padlocked", and the actions pin is on the right — so the set
   * lives here and rides into the saved view with the other page knobs. The operator's own locks
   * ARE readable from the grid, and the grid is their truth: see `locksFromGrid`.
   */
  const [lockedColumns, setLockedColumns] = useState<string[]>([...DEFAULT_LOCKED_COLUMNS])
  const lockedRef = useRef(lockedColumns)
  lockedRef.current = lockedColumns
  /**
   * Grouped is a VIEW MODE: AG's auto column is either the family tree or the group column, never
   * both. While a grouping is active the tree is off and families do not expand.
   */
  const [grouped, setGrouped] = useState(false)
  const [pageSize, setPageSize] = useState(BLOCK_SIZE)
  const [pager, setPager] = useState<{ page: number; pageCount: number }>({ page: 1, pageCount: 1 })

  const columnLayoutRef = useRef<SheetLayoutPayload | null>(null)
  const initialPayloadRef = useRef<GridViewPayload<PageViewState> | null>(null)
  const layoutLanded = useRef(false)
  const [layoutBootstrapped, setLayoutBootstrapped] = useState(false)
  const [workingState, setWorkingState] = useState<{ loaded: boolean; error: string | null; record: StoredSheetLayout<GridViewPayload<PageViewState>> | null }>({ loaded: false, error: null, record: null })
  const workingRef = useRef(workingState)
  const workingRequest = useRef(0)
  const layoutSaving = useRef(false)
  const backendUrl = getBackendUrl()
  const loadSavedLayout = useCallback(async () => {
    const request = ++workingRequest.current
    try {
      const record = await loadWorkingLayout(backendUrl, WORKING_LAYOUT_SURFACE, isProductsWorkingPayload)
      if (request !== workingRequest.current) throw new Error('A newer layout load is already in progress')
      workingRef.current = { loaded: true, error: null, record }
      setWorkingState(workingRef.current)
      return record
    } catch (error) {
      if (request === workingRequest.current) {
        workingRef.current = { ...workingRef.current, loaded: true, error: error instanceof Error ? error.message : 'Could not load your saved layout' }
        setWorkingState(workingRef.current)
      }
      throw error
    }
  }, [backendUrl])
  useEffect(() => {
    void loadSavedLayout().catch(() => {})
    return () => { workingRequest.current += 1 }
  }, [loadSavedLayout])

  // The address and the filters: a link opened while the page is up is taken over once; after that its terms follow the filters.
  const linkSeen = useRef(filterLink)
  useEffect(() => {
    if (linkSeen.current === filterLink) return
    linkSeen.current = filterLink
    const asked = readFilterLink(filterLink)
    setFilters((prev) => (writeFilterLink(filterLink, prev) === filterLink ? prev : { ...prev, ...asked }))
  }, [filterLink])
  useEffect(() => {
    const url = new URL(window.location.href)
    const now = url.searchParams.get('filter') ?? '', next = writeFilterLink(now, filters)
    if (next === now) return
    linkSeen.current = next
    if (next) url.searchParams.set('filter', next)
    else url.searchParams.delete('filter')
    // `{}`: see `setVariationMappingFilter`.
    window.history.replaceState({}, '', `${url.pathname}${url.search}`)
  }, [filters])

  const pageSnapshot = useCallback((): PageViewState => ({ filters, tile: activeTile, density, lockedColumns, pageSize, ...(columnLayoutRef.current ? { columnLayout: columnLayoutRef.current } : {}) }), [filters, activeTile, density, lockedColumns, pageSize])
  const restorePageState = useCallback((pg: PageViewState) => {
    columnLayoutRef.current = pg.columnLayout ?? null
    /**
     * 🔴 VT.4b — MERGED over `EMPTY_FILTERS`, not assigned.
     *
     * A saved layout is JSON written before `variationMapping` existed, so `pg.filters` has no such key and a
     * plain assignment left `filters.variationMapping` UNDEFINED — measured on screen: every `/products` route
     * rendered the error boundary, `TypeError: Cannot read properties of undefined (reading 'filter')`. Any
     * future context key has the same shape, so the merge is the fix, not a guard on one field.
     */
    setFilters({ ...EMPTY_FILTERS, ...(pg.filters ?? {}), ...(layoutLanded.current ? {} : readFilterLink(linkSeen.current)) })
    setActiveTile(pg.tile ?? null)
    setDensity(pg.density ?? DEFAULT_DENSITY)
    const viewLocks = composeLocks(pg.lockedColumns ?? DEFAULT_LOCKED_COLUMNS)
    lockedRef.current = viewLocks
    setLockedColumns((prev) => sameLocks(prev, viewLocks) ? prev : viewLocks)
    if (pg.pageSize) setPageSize(pg.pageSize)
  }, [])

  // Current layout and named views use the same payload; named Save writes both atomically.
  const gridViews = useGridState<PageViewState>({
    surface: 'products-next',
    baseUrl: backendUrl,
    getPageState: () => ({ ...pageSnapshot(), filtersOpen }),
    applyPageState: (pg) => restorePageState(!layoutLanded.current && initialPayloadRef.current ? initialPayloadRef.current.page : pg),
  })
  useEffect(() => {
    if (layoutBootstrapped || !workingState.loaded || (!gridViews.loaded && !gridViews.loadError)) return
    const named = gridViews.defaultView
    const last = gridViews.lastUsed
    const { filtersOpen: barWasOpen, ...lastPage } = last?.page ?? {} as PageViewState
    if (barWasOpen) setFiltersOpen(true)
    const payload = openingLayout<GridViewPayload<PageViewState>>({
      saved: workingState.record,
      defaultView: named && isGridStatePayload<PageViewState>(named.payload) ? named.payload : null,
      last: last && { savedAt: last.savedAt, payload: { v: 1, gridState: last.gridState, page: lastPage } },
    })
    initialPayloadRef.current = payload
    if (payload) {
      restorePageState(payload.page)
      setGrouped(!!payload.gridState.rowGroup?.groupColIds.length)
      const matching = gridViews.views.find((view) => JSON.stringify(view.payload) === JSON.stringify(payload))
      gridViews.markActive(matching?.id ?? null)
    }
    setLayoutBootstrapped(true)
  }, [layoutBootstrapped, workingState, gridViews, restorePageState])
  const gridViewsBind = gridViews.bind
  // What AG's state cannot hold — density, page size, the accordion, a tile, the padlocks — is the
  // page's; the state hook is told when it moves so the last-used state carries it too.
  const gridViewsMarkDirty = gridViews.markDirty
  useEffect(() => { gridViewsMarkDirty() }, [gridViewsMarkDirty, filters, activeTile, density, lockedColumns, pageSize, filtersOpen])

  // ── Data the page fetches itself ───────────────────────────────
  // The grid asks the server for blocks (see the datasource below). The page's own fetches are
  // the facets (accordion option lists, the "Needs attention" tile), the merchant's active
  // channels, the tag list, and — in family scope — the family's own row for the header.
  const [facets, setFacets] = useState<ServerFacets | null>(null)
  const refreshFacets = useCallback(() => {
    fetch(`${getBackendUrl()}/api/products/facets`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: ServerFacets) => setFacets(d))
      .catch(() => { /* option lists stay empty — visibly, not silently */ })
  }, [])
  useEffect(() => { refreshFacets() }, [refreshFacets])

  const [family, setFamily] = useState<ProductRow | null>(null)
  useEffect(() => {
    if (!familyId) { setFamily(null); return }
    let cancelled = false
    fetch(`${getBackendUrl()}/api/products/${encodeURIComponent(familyId)}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: ProductRow) => { if (!cancelled) setFamily(d) })
      .catch(() => { /* header falls back to the SKU-less wording */ })
    return () => { cancelled = true }
  }, [familyId])

  /**
   * Which channels COUNT for this merchant — the active connections, not every channel the
   * platform supports. Driving it from here is also the scalability answer: connect Etsy and the
   * column includes it with no code change, drop a connection and it stops being a gap.
   */
  const [activeChannels, setActiveChannels] = useState<string[]>([])
  useEffect(() => {
    let cancelled = false
    fetch(`${getBackendUrl()}/api/connections`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { connections?: Array<{ channel: string; isActive: boolean }> }) => {
        if (cancelled) return
        setActiveChannels([...new Set((d.connections ?? []).filter((c) => c.isActive).map((c) => c.channel))])
      })
      .catch(() => { /* no roster ⇒ the cell says "no channels" rather than inventing one */ })
    return () => { cancelled = true }
  }, [])

  const [allTags, setAllTags] = useState<ProductTag[]>([])
  const exportRef = useRef<() => Promise<void>>(async () => {})
  const refreshTags = useCallback(() => {
    fetch(`${getBackendUrl()}/api/tags`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { items?: ProductTag[] }) => setAllTags(d.items ?? []))
      .catch(() => { /* tags are optional; the dialog offers to create the first one */ })
  }, [])
  useEffect(() => { refreshTags() }, [refreshTags])

  /**
   * Re-ask the server for whatever is on screen, IN PLACE. Called on every invalidation and by
   * every "Try again" (the old rows stay until the answer is there). `purge: false` on purpose: a purge throws away every loaded
   * block AND collapses every expanded family, so a stock event landing while an operator is
   * looking at a family's variations would fold them away mid-read.
   */
  /** The element that holds the grid: the page's keys and the column fit look inside it. */
  const hostRef = useRef<HTMLDivElement>(null)
  const datasourceRef = useRef<ProductsDatasource<ProductRow> | null>(null)
  const refetch = useCallback(() => {
    if (gridApi && !gridApi.isDestroyed()) {
      const open: string[][] = []
      gridApi.forEachNode(node => { if (node.group && node.expanded) { const route = node.getRoute(); if (route?.length) open.push(route) } })
      datasourceRef.current?.expectFresh(open.map(route => route[route.length - 1]))
      gridApi.refreshServerSide({ purge: false })
      for (const route of open) gridApi.refreshServerSide({ route, purge: false })
    }
    refreshFacets()
  }, [gridApi, refreshFacets])
  // Orders can arrive without a product event. Revalidate visible rows periodically and on return.
  useEffect(() => {
    const refreshVisible = () => { if (document.visibilityState === 'visible') refetch() }
    const timer = window.setInterval(refreshVisible, 30_000)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [refetch])
  /**
   * The SERVER's events, not just this tab's.
   *
   * `useInvalidationChannel` is a BroadcastChannel: until this hook was mounted (2026-08-31) the
   * only thing feeding it here was the page's own optimistic emits, so a sale landing by webhook, a
   * cron sync, a bulk job or another operator's edit never reached the grid — it sat on whatever it
   * had until someone reloaded. This route is standalone (`AppShell` suppresses global chrome), so
   * no provider above it mounts the stream; every other workspace mounts this hook itself.
   *
   * It is self-contained — one `EventSource` per tab, auto-reconnecting — and dispatches into the
   * same invalidation channel subscribed to below, so nothing else here changes.
   *
   */
  useListingEvents(streamsEnabled())
  useInvalidationChannel(
    ['product.updated', 'product.created', 'product.deleted', 'stock.adjusted', 'listing.updated', 'listing.created', 'listing.deleted'],
    () => refetch(),
  )

  const stats = listMeta?.stats
  const totalCount = listMeta?.total ?? null

  /** How many products lie in Deleted; null until it is read (the chip then shows no number). */
  const [deletedCount, setDeletedCount] = useState<number | null>(null)
  const refreshDeleted = useCallback(() => {
    fetch(`${getBackendUrl()}/api/products/deleted?pageSize=1`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: { total?: number }) => setDeletedCount(d.total ?? 0))
      .catch(() => { /* the chip stays, without a number */ })
  }, [])
  useEffect(() => { refreshDeleted() }, [refreshDeleted])

  // Filter options from the server's facets. Families and stages carry an id (`value`) AND a
  // code; the accordion keeps showing codes, and the contract maps code → id on the way out.
  const facetOptions = useMemo(() => {
    const byStr = (a: string, b: string) => a.localeCompare(b)
    const fam = (facets?.families ?? []).map((f) => [f.code ?? 'null', f.label] as [string, string])
    const stg = (facets?.workflowStages ?? []).map((f) => [f.code ?? 'null', f.label] as [string, string])
    return {
      types: (facets?.productTypes ?? []).map((t) => t.value).sort(byStr),
      brands: (facets?.brands ?? []).map((b) => b.value).sort(byStr),
      families: fam.sort((a, b) => a[1].localeCompare(b[1])),
      stages: stg.sort((a, b) => a[1].localeCompare(b[1])),
      markets: (facets?.marketplaces ?? []).map((m) => ({ value: `${m.channel}:${m.value}`, label: m.label })).sort((a, b) => byStr(a.label, b.label)),
    }
  }, [facets])

  // ── Selection: the grid owns it, the page reads it ─────────────
  // One direction. The grid reports every change; "Clear" and every consuming bulk action ask
  // the grid to deselect, and the report comes back through the same event.
  const clearSelection = useCallback(() => {
    if (gridApi && !gridApi.isDestroyed()) gridApi.deselectAll()
  }, [gridApi])
  const onSelectionChanged = useCallback((e: { api: GridApi<ProductRow> }) => {
    const next = readSelection(e.api)
    setSelection((prev) => (prev.ids.length === next.ids.length && prev.ids.every((id, i) => id === next.ids[i]) ? { ...prev, rows: next.rows } : next))
  }, [])
  /**
   * How many VARIATIONS the current selection reaches. Selecting a parent selects the parent — one
   * row, one tick — because the depth differs per action and folding them together would make
   * select-all unusable (14 parents expand to 315, and every bulk endpoint caps at 200). So the
   * reach is stated instead of implied, and stated BEFORE the click rather than in the toast.
   */
  const selectionReach = useMemo(
    () => {
      const parents = new Set(selection.rows.filter(row => row.parentId === null).map(row => row.id))
      const children = selection.rows.filter(row => row.parentId !== null && parents.has(row.parentId)).length
      return selection.rows.filter(row => parents.has(row.id)).reduce((n, row) => n + (row.childCount ?? 0), 0) - children
    },
    [selection.rows],
  )

  // ── Changes ───────────────────────────────────────────────────
  // The source is made below; the changes reach it through its ref (they run on a press, long after).
  const patchSource = useMemo(() => ({ patch: (id: string, values: Partial<ProductRow>) => datasourceRef.current?.patch(id, values) ?? (() => {}) }), [])
  const changes = useProductChanges({ gridApi: gridApiRef, source: patchSource, onConsumed: clearSelection, onDeleted: refreshDeleted })
  const { busy } = changes
  /** The selection as the grid has it now. `most`: an action that takes no more than one request holds says so. */
  const reviewed = useCallback((what: string, most = Number.POSITIVE_INFINITY): ProductRow[] | null => {
    if (!gridApi || gridApi.isDestroyed() || busy) return null
    const { rows } = readSelection(gridApi)
    if (rows.length > most) { toast(`At most ${most} products at once to ${what}; ${rows.length} are selected.`, 'danger'); return null }
    return rows.length ? rows : null
  }, [gridApi, busy, toast])
  const applyBulkEdit = useCallback(async (c: BulkEditChanges) => {
    setBulkEditOpen(false)
    if (c.status) await changes.setStatusBulk(selection.rows, c.status, c.includeChildren)
  }, [changes, selection.rows])
  // A selected variation publishes its whole family: count families, not rows.
  const publishRows = useCallback((rows: readonly ProductRow[]) => setPublishing({ ids: rows.map(row => row.id), families: new Set(rows.map(row => row.parentId ?? row.id)).size }), [])

  /**
   * "End the listings first…" in the delete question: the Publish window on ending the listings, which checks and asks as always. The
   * window works on whole families, so with a variation among the rows it would offer to end its sisters too: those go to
   * the Listings page, where each listing has its own row.
   */
  const endListingsOf = useCallback((rows: readonly ProductRow[]) => {
    if (rows.some((row) => row.parentId)) router.push(`/listings?${new URLSearchParams({ productIds: [...new Set(rows.map((row) => row.parentId ?? row.id))].join(',') })}`)
    else setPublishing({ ids: rows.map((row) => row.id), families: rows.length, end: true })
  }, [router])

  // ── Columns ───────────────────────────────────────────────────
  const { duplicateBulk } = changes
  const checking = authStatus === 'loading'
  const mayNot = (right: string, name: string, what: string) => (checking ? 'Checking your access…' : authStatus !== 'authed' || has(right) ? null : needsPermission(name, what))
  const editHeld = mayNot('products.edit', 'Edit products', 'change it here')
  const publishHeld = mayNot('products.publish', 'Publish products', 'send it to a channel')
  const readHeld = mayNot('listings.flatfile.edit', 'Edit listings in bulk', 'read from a shop here')
  const createHeld = mayNot('products.create', 'Create products', 'make a new one')
  /** What the ⋯ column, the right-click menu and a phone card offer for one row: one list (`rowActions`). */
  const verbs = useMemo<RowActionDeps>(() => {
    const rowOf = (id: string) => { let found: ProductRow | null = null; gridApiRef.current?.forEachNode((n) => { if (n.data?.id === id) found = n.data }); return found as ProductRow | null }
    return {
      onDuplicate: (id) => { const row = rowOf(id); if (row) void duplicateBulk([row]) },
      navigate: (href) => router.push(href),
      onPhotos: setPhotosOf,
      onStock: setModalRow,
      onPublish: (row) => publishRows([row]),
      onDelete: (row) => setDeleting([row]),
      editHeld, publishHeld,
    }
  }, [duplicateBulk, router, publishRows, editHeld, publishHeld])
  /**
   * Right-click a row. The SAME actions the `⋯` column offers, read from `rowActions` — a context
   * menu that drifted from the row menu would be two answers to one question.
   *
   * AG's own items (copy, CSV export) stay below a rule: the operator gains this menu without
   * losing what the grid already gave them. A group row and the family-footer sentinel are not
   * products, so they get AG's defaults alone — "Edit" on a footer would navigate to an id that is
   * not one.
   *
   * Memoised: an inline callback re-runs AG's column model on every render.
   */
  const getContextMenuItems = useCallback(
    (p: GetContextMenuItemsParams<ProductRow>) => {
      const defaults = (p.defaultItems ?? []) as (DefaultMenuItem | AgMenuItemDef<ProductRow>)[]
      const data = p.node?.data
      if (!data || isGroupRow(data) || isFamilyFooter(data)) return defaults
      const own: AgMenuItemDef<ProductRow>[] = rowActions(data, verbs).map((item) => ({
        // AG takes `name: string`; `rowActions` keeps its labels plain so both menus can read it.
        name: typeof item.label === 'string' ? item.label : item.id,
        disabled: item.disabled,
        tooltip: typeof item.description === 'string' ? item.description : undefined,
        action: item.onSelect,
      }))
      // AG's own copy stays; its cut and paste do nothing in a grid that reads, and its export would write only the rows it
      // has loaded, footers included. The file is the page's own: every product the filters select.
      const copy = defaults.filter((item) => item === 'copy' || item === 'copyWithHeaders')
      return [...own, 'separator' as DefaultMenuItem, ...copy, { name: 'Export the table (CSV)', action: () => void exportRef.current() }]
    },
    [verbs],
  )

  const columns = useMemo(
    // The Channels cell reads `activeChannels`; omitting it froze the column on the empty roster
    // it was built with, so every row read "no channels" while /api/connections answered 200.
    () => buildPageColumns({ activeChannels, ...verbs }),
    [activeChannels, verbs],
  )

  const preferenceColumns = useMemo<PreferencesColumnSpec[]>(() => columns.map((c) => ({
    key: c.key, label: columnLabel(c), group: c.group, groupKey: c.groupKey,
    defaultLocked: DEFAULT_LOCKED_COLUMNS.includes(c.key),
    ...(c.key === 'actions' ? { lockSide: 'right' as const } : {}),
  })), [columns])

  /**
   * Which column carries which filter, from the shared contract — the same table the server
   * reads. Set-filter options come from the facets the accordion already loads.
   */
  const filterDefFor = useCallback(
    (key: string): Partial<ColDef<ProductRow>> => {
      const kind = (GRID_FILTER_COLUMNS as Record<string, 'set' | 'number' | 'text' | undefined>)[key]
      if (!kind) return {}
      if (kind === 'text') return gridFilterDef('text')
      if (kind === 'number') return gridFilterDef('number', key === 'price' ? { unit: '€' } : {})
      const options =
        key === 'status' ? STATUS_OPTS
        : key === 'channels' ? CHANNEL_OPTS
        : key === 'brand' ? facetOptions.brands.map((b) => ({ value: b, label: b }))
        : key === 'productType' ? facetOptions.types.map((t) => ({ value: t, label: typeName(t) }))
        : key === 'tags' ? allTags.map((t) => ({ value: t.name, label: t.name }))
        : key === 'source' ? SOURCE_OPTS
        : []
      return gridFilterDef('set', { options, searchable: key === 'brand' || key === 'productType' || key === 'tags' })
    },
    [facetOptions, allTags],
  )

  const colDefs = useMemo(() => projectColDefs(columns, { lockedColumns, filterDefFor }), [columns, lockedColumns, filterDefFor])

  /**
   * The Product column IS the tree column. Its cell is this page's own (`ProductTreeCell`), which
   * is AG's way to draw a custom group cell: the DS expander wired to `node.setExpanded`, a
   * variation directly under its parent, a group's products stepped in under the group.
   */
  const groupHeader = useMemo(() => {
    if (!gridApi || !grouped) return 'Product'
    const labels = gridApi.getRowGroupColumns().map((col) => {
      const c = columns.find((x) => x.key === col.getColId())
      return c ? columnLabel(c) : (col.getColDef().headerName ?? col.getColId())
    })
    return labels.length ? labels.join(' › ') : 'Product'
  }, [gridApi, grouped, columns])
  const autoGroupColumnDef = useMemo<ColDef<ProductRow>>(
    () => ({
      colId: 'product',
      headerName: groupHeader,
      // A value on every row: the CSV export and the sort indicator read it.
      valueGetter: (p) => (isGroupRow(p.data) ? p.data.groupKey : p.data?.name ?? null),
      flex: 1,
      minWidth: PRODUCT_MIN_W,
      /**
       * FROZEN at the left edge, always visible, not draggable WHILE padlocked — the default — and
       * an ordinary scrolling column the moment the operator unlocks it in Customise.
       *
       * 🔴 No `pinned` here, deliberately, though this column IS pinned left while locked. AG
       * ignores `flex` on a pinned column (`ColumnFlexService` sizes `visibleCols.centerCols` only),
       * so a definition that pins it before the first flex pass would freeze it at its `minWidth`
       * — measured: 320px in a 1,552px card, leaving a 143px dead strip between "Last updated" and
       * "Actions". Pinned by the page AFTER the grid has sized it (`applyStructuralPins`, run from
       * the reconciliation effect and from every apply), it keeps the width flex gave it: measured
       * 463px, total column width 1,552 = the card, no gap. `lockPinned` still belongs in the
       * definition — it is what takes "Pin column" out of a structural column's header menu.
       */
      lockPosition: lockedColumns.includes('product') ? 'left' : undefined,
      lockPinned: lockedColumns.includes('product'),
      lockVisible: lockedColumns.includes('product'),
      suppressMovable: lockedColumns.includes('product'),
      sortable: true,
      cellClass: 'nds-ag-cell',
      ...gridFilterDef('text'),
      cellRenderer: ProductTreeCell,
      cellRendererParams: { grouped, columns, canExpand: isFamilyParent, flat: !!familyId } satisfies ProductTreeCellParams,
    }),
    [lockedColumns, groupHeader, columns, grouped, familyId],
  )

  // ── The datasource ────────────────────────────────────────────
  // Stable identity, live context: a ref lets one datasource read the CURRENT page context on
  // every request, and the effect below tells the grid to re-ask whenever that context changes.
  // Names and codes travel as the operator sees them; the server resolves them to ids.
  /**
   * VT.4b — the context the datasource posts. `variationMapping` is merged in HERE, from its own owner (the
   * URL), so the grid request carries it whatever a saved layout held. Everything else is `filters` verbatim.
   */
  /**
   * 🔴 R-VT-11 — the request carries the URL's UNKNOWN words too, so the server narrows on them.
   *
   * `variationMapping` is the CHIP state and holds only words the page can draw a chip for. The request must
   * carry what the operator actually asked for: with `?filter=variation-mapping:teleport` the page used to
   * send nothing, so the grid answered 31 rows under a banner saying the filter was not applied — while the
   * same word sent to `GET ?variationMapping=teleport` answered 0. A filter that widens is a lie.
   * `restrictVariationMapping` is the single arbiter (VT.4b) and already narrows an unanswerable filter to
   * nothing; handing it the raw words makes the two layers agree, and the banner then explains a row set that
   * is actually correct.
   */
  const variationMappingRequest = useMemo(
    () => [...variationMapping, ...urlVariationFilter.unknown.filter((w) => !variationMapping.includes(w))],
    [variationMapping, urlVariationFilter.unknown],
  )
  const ctxFilters = useMemo(() => ({ ...filters, variationMapping: variationMappingRequest }), [filters, variationMappingRequest])
  const ctxRef = useRef({ filters: ctxFilters, tile: activeTile, familyId, salesDays: SALES_WINDOW_DAYS })
  ctxRef.current = { filters: ctxFilters, tile: activeTile, familyId, salesDays: SALES_WINDOW_DAYS }
  const datasource = useMemo(
    () =>
      createProductsDatasource<ProductRow>({
        getContext: () => ctxRef.current,
        onRequest: () => setReading(true),
        onTopLevel: ({ total, stats, response }) => {
          setListError(null)
          setReading(false)
          setOldRows(false)
          setReadAt(Date.now())
          // A later block does not count again what products lack: the numbers of the first one stay.
          setListMeta((prev) => ({ total, stats: stats && { ...stats, missing: stats.missing ?? prev?.stats?.missing }, salesUnattributed: response.salesUnattributed ?? null }))
        },
        onUnsupported: (items) => setUnsupported((prev) => (prev.join('|') === items.join('|') ? prev : items)),
        onError: (message, kept, before) => { setListError({ message, kept, before }); setReading(false); setOldRows(before) },
      }),
    [],
  )

  datasourceRef.current = datasource
  useReadAhead(hostRef, gridApi, datasourceRef, BLOCK_SIZE)

  /**
   * A NEW QUERY re-asks from the first page. The rows of before stay (paler: `data-old`) until the new ones are read: a purge
   * put a screen of grey rows between two filters. What counts as a new query is decided by the
   * contract itself — the effect keys on the context the datasource would send, not on the
   * inputs that feed it. Keying on the inputs was a real bug: facets and tags arrive one to
   * three seconds after load and used to re-ask the grid — collapsing every expanded family —
   * exactly when an operator had just expanded one.
   */
  const querySignature = useMemo(
    // The sort and the column filters are AG's own; AG re-asks on its own when they change.
    () => JSON.stringify(buildGridRequest(ctxRef.current, { sortModel: [], groupKeys: [] }).context),
    // ctxRef mirrors exactly these; listing them keeps the memo honest.
    // VT.4b: `ctxFilters` (which carries `variationMapping`) rather than `filters`, so a change to the
    // catalogue's Variation mapping term re-asks the server exactly as every other context filter does.
    [ctxFilters, activeTile, familyId],
  )
  const lastSignature = useRef<string | null>(null)
  useEffect(() => {
    if (!gridApi) return
    if (lastSignature.current === querySignature) return
    const isFirst = lastSignature.current === null
    lastSignature.current = querySignature
    if (isFirst) return // the grid's own first load already asked with this query
    setUnsupported([])
    if (gridApi.isDestroyed()) return
    setOldRows(true)
    gridApi.refreshServerSide({ purge: false })
    gridApi.paginationGoToFirstPage()
  }, [gridApi, querySignature])

  // Row height is a grid option; when the density changes AG must re-measure the rows it holds.
  useEffect(() => {
    if (gridApi && !gridApi.isDestroyed()) gridApi.resetRowHeights()
  }, [gridApi, density])

  // ── Customise: the DS dialog, backed by AG's column state ──────
  // Opening reads the grid's LIVE state — a column dragged in the header shows up in that order —
  // and confirming applies the dialog's answer in one call. Views persist it as part of the grid
  // state they already snapshot, so there is no separate store to drift.
  /**
   * The bridge for a GIVEN lock set, not for the current one.
   *
   * `PrefsColumnMeta.locked` is what tells the engine which columns are the grid's structural lead
   * and trail — it pins those itself and keeps them out of the operator's block. On this page that
   * is a function of the lock set, because the Owner can unlock either bookend, so an apply must be
   * bridged with the lock set it is APPLYING. Bridging the operator's new answer with the old locks
   * was the bug this shape prevents: unlock Product in the dialog and the engine would still treat
   * it as its own lead, pin it, and drop it from `lockedColumns` — the padlock would come back.
   */
  const bridgeFor = useCallback(
    (locks: readonly string[]): PrefsBridgeOptions => ({
      columns: columns.map((c) => ({ key: c.key, locked: isStructuralColumn(c.key) && locks.includes(c.key) })),
      treeColumnKey: 'product',
      sortKeyToColumn: { product: 'product', available: 'available', price: 'price' },
    }),
    [columns],
  )
  const defaultPrefs = useMemo<PreferencesValue>(
    () => ({
      visibleColumns: columns.filter((c) => !c.defaultHidden).map((c) => c.key),
      lockedColumns,
      rowGroups: [],
      aggregations: {},
      // The two structural pins, in the engine's vocabulary: the lead is frozen left while `product`
      // is padlocked, the trail frozen right while `actions` is. There are no Display toggles for
      // them on this page (`showSticky={false}`) — the padlocks ARE the control.
      stickyFirstColumn: lockedColumns.includes('product'),
      stickyLastColumn: lockedColumns.includes('actions'),
      pageSize: BLOCK_SIZE,
      sortBy: 'product',
      sortDir: 'asc',
    }),
    [columns, lockedColumns],
  )
  const [prefsDraft, setPrefsDraft] = useState<PreferencesValue | null>(null)
  /**
   * The operator's locks AS THE GRID HAS THEM, plus the structural padlocks the page holds.
   *
   * The lock contract's rule for callers: never apply a `lockedColumns` that was not read from the
   * grid or confirmed in the dialog moments ago. `columnStateToPrefs` derives the operator's block
   * from `pinned === 'left'`, so a pin made in the header menu or by dragging a column into the
   * pinned area IS a lock, and survives the next view application instead of being overwritten by
   * a stale copy the page was keeping.
   *
   * The structural pair cannot come from there: the engine keeps them out of the operator's set by
   * construction, and a right pin is not a left pin. They come from `lockedRef` — the page's own
   * padlock state, which the dialog and the saved views round-trip.
   */
  const locksFromGrid = useCallback(
    (api: GridApi<ProductRow>, padlocks: readonly string[] = lockedRef.current): string[] => {
      const read = columnStateToPrefs(api.getColumnState(), LOCKS_ONLY_PREVIOUS, bridgeFor(padlocks))
      return composeLocks([...padlocks.filter(isStructuralColumn), ...(read.lockedColumns ?? [])])
    },
    [bridgeFor],
  )
  /** Make the grid's structural pins say what the padlocks say. Pins only — never order or sort. */
  const applyStructuralPins = useCallback((api: GridApi<ProductRow>, locks: readonly string[]) => {
    if (api.isDestroyed()) return
    const state = structuralPinState(locks, AG_AUTO_COL).filter((s) => (api.getColumn(s.colId)?.getPinned() ?? null) !== s.pinned)
    if (state.length > 0) api.applyColumnState({ state })
  }, [])
  /**
   * Reconcile after somebody ELSE applied a whole column state: the mount restore, a saved view.
   *
   * Reads the pins back (the operator's locks are the grid's), re-asserts the two structural ones
   * (they are the page's — `padlocks` names them, defaulting to what the page holds now), and
   * leaves the lock set and the grid's pins saying the same thing. Idempotent, so the effect below
   * and the view application may both run it.
   */
  const reconcileLocks = useCallback(
    (api: GridApi<ProductRow>, padlocks?: readonly string[]) => {
      const locks = locksFromGrid(api, padlocks)
      applyStructuralPins(api, locks)
      setLockedColumns((prev) => (sameLocks(prev, locks) ? prev : locks))
    },
    [locksFromGrid, applyStructuralPins],
  )
  // 🔴 The grid appearing is itself an unreconciled state: whatever `initialState` restored — a
  // last-used blob, a default view — was written before this contract or by another lane, and AG
  // releases every pin its `columnPinning` slice does not name.
  useEffect(() => {
    if (!gridApi || gridApi.isDestroyed()) return
    reconcileLocks(gridApi)
  }, [gridApi, reconcileLocks])
  /** Read live pins and visibility while retaining saved group assignments and hidden-column order. */
  const currentPreferences = useCallback((): PreferencesValue => {
    const api = gridApiRef.current
    const stored = columnLayoutRef.current
    const previous = { ...defaultPrefs, ...(stored ? preferencesFromLayout(stored, preferenceColumns) : {}) }
    if (!api || api.isDestroyed()) return previous
    const locks = locksFromGrid(api)
    const read = withStructuralLocks(columnStateToPrefs(api.getColumnState(), { ...previous, lockedColumns: locks }, bridgeFor(locks)), locks)
    const keys = new Set(preferenceColumns.map((c) => c.key))
    return {
      ...read,
      columnOrder: mergeVisibleColumnOrder(stored?.columnOrder ?? preferenceColumns.map((column) => column.key), read.visibleColumns.filter((key) => !locks.includes(key) && !read.rowGroups?.includes(key))),
      visibleColumns: [...read.visibleColumns, ...(stored?.columns.filter((key) => !keys.has(key)) ?? [])],
    }
  }, [defaultPrefs, preferenceColumns, locksFromGrid, bridgeFor])
  const syncPrefsFromGrid = useCallback(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) return
    const read = currentPreferences()
    setPrefsDraft(read)
    const locks = read.lockedColumns ?? []
    setLockedColumns((prev) => sameLocks(prev, locks) ? prev : locks)
  }, [currentPreferences])
  const openCustomize = useCallback(() => {
    if (!gridApi) return
    setPrefsDraft(currentPreferences())
    setCustomizeOpen(true)
  }, [gridApi, currentPreferences])
  /** Tree or groups — decided BEFORE the column state applies, so the first request is right. */
  const applyViewMode = useCallback(
    (next: PreferencesValue) => {
      const isGrouped = (next.rowGroups ?? []).length > 0
      gridApi?.setGridOption('treeData', !isGrouped)
      setGrouped(isGrouped)
    },
    [gridApi],
  )
  /**
   * The operator's answer, applied. `next.lockedColumns` is the one thing here that is theirs by
   * construction — they were just looking at the padlocks — so the contract's rule is satisfied and
   * the engine may state a pin for every togglable column.
   *
   * Normalised first, because the dialog's list and the engine's two pin flags have to agree: the
   * set is put back in frozen order, and the structural pins follow the bookends' padlocks (the
   * dialog's own "Reset to default" writes `stickyFirst/LastColumn: true` from the shared defaults,
   * which on a page with no Display toggles would otherwise decide the lead pin by accident).
   */
  const applyPrefs = useCallback(
    (next: PreferencesValue) => {
      const locks = composeLocks(next.lockedColumns ?? DEFAULT_LOCKED_COLUMNS)
      const value: PreferencesValue = {
        ...next,
        lockedColumns: locks,
        stickyFirstColumn: locks.includes('product'),
        stickyLastColumn: locks.includes('actions'),
      }
      applyViewMode(value)
      const api = gridApi
      if (api) {
        api.applyColumnState({ state: prefsToColumnState(value, bridgeFor(locks)), applyOrder: true })
        // The lead pin belongs to the auto column, which the engine states as `AG_AUTO_COL`; the
        // trail pin also lives in the actions definition. Asserted again so an unlock RELEASES.
        applyStructuralPins(api, locks)
      }
      setLockedColumns((prev) => (sameLocks(prev, locks) ? prev : locks))
      setPrefsDraft(value)
    },
    [gridApi, bridgeFor, applyViewMode, applyStructuralPins],
  )
  const applyStoredLayout = useCallback((payload: GridViewPayload<PageViewState>) => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) return
    columnLayoutRef.current = readProductsLayout(payload)
    const isGrouped = !!payload.gridState.rowGroup?.groupColIds.length
    api.setGridOption('treeData', !isGrouped)
    setGrouped(isGrouped)
    api.setState(withoutProductSelection(payload.gridState), ['rowSelection'])
    restorePageState(payload.page)
    reconcileLocks(api, composeLocks(payload.page.lockedColumns ?? DEFAULT_LOCKED_COLUMNS))
    gridViews.markDirty()
  }, [restorePageState, reconcileLocks, gridViews])
  const applyNamedView = useCallback((view: SavedGridView<PageViewState>) => {
    if (!isGridStatePayload<PageViewState>(view.payload)) return
    applyStoredLayout(view.payload)
    gridViews.markActive(view.id)
  }, [applyStoredLayout, gridViews])

  const saveLayout = useCallback(async (draft: PreferencesValue, named?: { name: string; view?: SavedGridView<PageViewState> }) => {
    if (layoutSaving.current) throw new Error('A layout save is already in progress')
    const working = workingRef.current
    if (!working.loaded || working.error) throw new Error('Load your saved layout before saving. Use Reload saved layout to retry.')
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) throw new Error('The products grid is not ready to save')
    const payload = buildProductsLayout({ v: 1, gridState: api.getState(), page: pageSnapshot() }, { ...draft, sortBy: '' }, preferenceColumns, bridgeFor(draft.lockedColumns ?? []))
    layoutSaving.current = true
    try {
      let record: StoredSheetLayout<GridViewPayload<PageViewState>>
      let namedId: string | null = null
      if (named) {
        const saved = await gridViews.saveRecord(named.name, {
          id: named.view?.id, isDefault: named.view?.isDefault, expectedUpdatedAt: named.view?.updatedAt, payload,
          workingLayout: { surface: WORKING_LAYOUT_SURFACE, filters: payload, expectedUpdatedAt: working.record?.updatedAt ?? null },
        })
        if (!saved.workingLayout || !isProductsWorkingPayload(saved.workingLayout.filters)) throw new Error('The server did not acknowledge your layout. Reload saved layout before retrying.')
        record = { ...saved.workingLayout, filters: saved.workingLayout.filters }
        namedId = saved.id
      } else record = await saveWorkingLayout(backendUrl, WORKING_LAYOUT_SURFACE, payload, working.record)
      workingRef.current = { loaded: true, error: null, record }
      setWorkingState(workingRef.current)
      columnLayoutRef.current = payload.page.columnLayout
      // Only the column preferences apply here; current product selection and filters stay live.
      applyPrefs({ ...draft, ...preferencesFromLayout(payload.page.columnLayout, preferenceColumns),
        rowGroups: draft.rowGroups, aggregations: draft.aggregations, sortBy: '', sortDir: draft.sortDir })
      gridViews.markActive(namedId)
      return namedId
    } finally { layoutSaving.current = false }
  }, [pageSnapshot, preferenceColumns, bridgeFor, gridViews, backendUrl, applyPrefs])
  const confirmCustomize = useCallback(async (draft: PreferencesValue) => { await saveLayout(draft) }, [saveLayout])
  const reloadSavedPreferences = useCallback(async () => {
    const record = await loadSavedLayout()
    await gridViews.refresh()
    if (record) {
      applyStoredLayout(record.filters)
      gridViews.markActive(null)
      return { ...currentPreferences(), ...preferencesFromLayout(record.filters.page.columnLayout ?? null, preferenceColumns) }
    }
    // No working layout yet: refresh named revisions while preserving the current draft's context.
    return currentPreferences()
  }, [loadSavedLayout, gridViews, applyStoredLayout, currentPreferences, preferenceColumns])
  const activeSavedView = gridViews.views.find((view) => view.id === gridViews.activeId) ?? null

  // ── The product column takes the room that is left ─────────────
  const { fit: fitProduct, onColumnResized, forget: forgetProductWidth } = useColumnFit(gridApiRef, hostRef, AG_AUTO_COL, PRODUCT_MIN_W)
  // A narrow product column says "6 var." in every row, so that the SKU and the number stay whole (`cells/cells.module.css`).
  useEffect(() => {
    if (!gridApi || gridApi.isDestroyed()) return
    const say = () => { const width = gridApi.isDestroyed() ? undefined : gridApi.getColumn(AG_AUTO_COL)?.getActualWidth(); if (width) hostRef.current?.toggleAttribute('data-name-narrow', width < PRODUCT_ROOMY_W) }
    say()
    const events = ['columnResized', 'displayedColumnsChanged', 'gridSizeChanged'] as const
    for (const event of events) gridApi.addEventListener(event, say)
    return () => { if (!gridApi.isDestroyed()) for (const event of events) gridApi.removeEventListener(event, say) }
  }, [gridApi])

  /**
   * "Reset columns" from a header menu: the page's defaults, in ONE column-state call. Each
   * column's width, flex and pin go back to its definition. `api.resetColumnState()` would do the
   * widths but would also clear the sort first, and under SSRM every sort change is a round-trip.
   */
  const resetColumns = useCallback(() => {
    if (!gridApi) return
    // The default locks, and only them: the identity column frozen left, actions frozen right,
    // every other column released back into the scrolling band.
    columnLayoutRef.current = null
    const locks = composeLocks(DEFAULT_LOCKED_COLUMNS)
    const next: PreferencesValue = { ...defaultPrefs, lockedColumns: locks, stickyFirstColumn: true, stickyLastColumn: true }
    applyViewMode(next)
    const state = prefsToColumnState(next, bridgeFor(locks)).map((s) => {
      const def = gridApi.getColumn(s.colId)?.getColDef()
      // The grid keeps a definition's width as `initialWidth`: read as `width` it was never found, and a dragged width survived a reset.
      return { ...s, width: def?.width ?? def?.initialWidth, flex: def?.flex ?? def?.initialFlex ?? null }
    })
    gridApi.applyColumnState({ state, applyOrder: true })
    applyStructuralPins(gridApi, locks)
    forgetProductWidth()
    setLockedColumns((prev) => (sameLocks(prev, locks) ? prev : locks))
    setPrefsDraft(next)
    // A layout saved in Customise opens on every device: without this the old one came back there, and here after a reload.
    if (workingRef.current.record) saveLayout(next).catch((error: unknown) => toast(`The columns are reset here. Your saved layout stays as it was: ${error instanceof Error ? error.message : String(error)}`, 'warning'))
  }, [gridApi, defaultPrefs, bridgeFor, applyViewMode, applyStructuralPins, forgetProductWidth, saveLayout, toast])

  const onGridReady = useCallback((e: GridReadyEvent<ProductRow>) => {
    // The ref FIRST: `gridViewsBind` applies the last-used state inside this call, and its
    // `applyPageState` reconciles the locks against the grid through it.
    gridApiRef.current = e.api
    setGridApi(e.api)
    setFilterModelState(e.api.getFilterModel() as GridFilterModel)
    gridViewsBind(e.api)
    layoutLanded.current = true
  }, [gridViewsBind])

  const onPage = useCallback((n: number) => gridApi?.paginationGoToPage(n - 1), [gridApi])
  const onPageSize = useCallback((n: number) => { setPageSize(n); gridApi?.paginationGoToPage(0) }, [gridApi])
  const onPaginationChanged = useCallback((e: { api: GridApi<ProductRow> }) => {
    setPager({ page: e.api.paginationGetCurrentPage() + 1, pageCount: Math.max(1, e.api.paginationGetTotalPages()) })
  }, [])

  // ── The numbers that filter ─────────────────────────────────────
  // Each one counts what the OTHER filters select, so a pressed number never changes the ones beside it.
  const numberChips = useMemo<NumberChip[]>(() => {
    const missing = stats?.missing
    const chips: Array<Omit<NumberChip, 'pressed' | 'onPress' | 'id'> & { tile: NonNullable<KpiTileKey> }> = [
      { tile: 'active', label: 'Active', value: stats?.active ?? null, tone: 'success', hint: 'Catalog status Active. Nexus only: no channel changes with it' },
      { tile: 'out-of-stock', label: 'Out of stock', value: stats?.outOfStock ?? null, tone: 'danger', hint: 'None of your own pieces is free, all variations together. A product that is only at Amazon counts its pieces there' },
      { tile: 'attention', label: 'No photos', value: missing?.photos ?? null, tone: 'warning', hint: 'Needs attention: the product itself has no photo' },
      // What a product lacks, by its name. In one family's page these belong to the main product, not to each variation.
      ...(!familyId && (missing?.description || activeTile === 'no-description') ? [{ tile: 'no-description' as const, label: 'No text', value: missing?.description ?? null, tone: 'warning' as const, hint: 'Needs attention: no description' }] : []),
      ...(!familyId && (missing?.brand || activeTile === 'no-brand') ? [{ tile: 'no-brand' as const, label: 'No brand', value: missing?.brand ?? null, tone: 'warning' as const, hint: 'Needs attention: no brand' }] : []),
    ]
    return chips.map(({ tile, ...chip }) => ({
      ...chip, id: tile, pressed: activeTile === tile,
      onPress: () => setActiveTile((prev) => (prev === tile ? null : tile)),
    }))
  }, [stats, activeTile, familyId])

  // Fold the per-channel orphan rows into one honest sentence. Null when sales were not
  // requested, or when every line attributed cleanly — there is nothing to say then.
  const unattributed = useMemo(() => {
    const rows = listMeta?.salesUnattributed
    if (!rows || rows.length === 0) return null
    const cents = rows.reduce((sum, r) => sum + r.revenueCents, 0)
    const orders = rows.reduce((sum, r) => sum + r.orders, 0)
    if (cents === 0) return null
    const channels = rows
      .filter((r) => r.revenueCents > 0)
      .sort((a, b) => b.revenueCents - a.revenueCents)
      .map((r) => `${r.channel.toLowerCase()} ${eur0(r.revenueCents)}`)
      .join(' · ')
    return {
      text: `${eur0(cents)} in ${orders} ${orders === 1 ? 'order' : 'orders'} not in Sales`,
      why: `These order lines carry no product link, so no product can show them: ${channels}.`,
    }
  }, [listMeta])

  // ── Filter bar config ──────────────────────────────────────────
  const setF = useCallback(<K extends keyof ProductFilters>(key: K, value: ProductFilters[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }))
  }, [])
  /**
   * One column filter, written into AG's model. AG then re-asks the server, fires
   * `filterChanged`, and the mirror above follows — the accordion never holds its own copy.
   *
   * AG empties the grid the moment its model changes, so the new rows are read first and the model follows them: the old rows
   * stay meanwhile, and the control shows its new value at once. A second press before the answer adds to the first.
   */
  const wantedFilters = useRef<GridFilterModel | null>(null)
  const setColumnFilter = useCallback(
    (colId: string, entry: GridFilterModelEntry | null) => {
      if (!gridApi) return
      const next = { ...(wantedFilters.current ?? (gridApi.getFilterModel() as GridFilterModel)) }
      if (entry) next[colId] = entry
      else delete next[colId]
      if (JSON.stringify(next) === JSON.stringify(gridApi.getFilterModel())) { wantedFilters.current = null; setFilterModelState(next); return }
      wantedFilters.current = next
      setFilterModelState(next)
      setReading(true)
      setOldRows(true)
      void (datasourceRef.current?.readAhead({ filterModel: next }) ?? Promise.resolve()).then(() => {
        if (wantedFilters.current !== next) return
        wantedFilters.current = null
        if (!gridApi.isDestroyed()) gridApi.setFilterModel(next)
      })
    },
    [gridApi],
  )
  const setValuesOf = useCallback((colId: string): string[] => {
    const m = filterModel[colId]
    return m?.filterType === 'set' ? m.values : []
  }, [filterModel])
  const rangeOf = (colId: string): { min: number | null; max: number | null } => {
    const m = filterModel[colId]
    return m?.filterType === 'number' ? { min: m.filter ?? null, max: m.filterTo ?? null } : { min: null, max: null }
  }
  const setSetFilter = useCallback((colId: string) => (values: string[]) => setColumnFilter(colId, values.length ? { filterType: 'set', values } : null), [setColumnFilter])
  const setRangeFilter = (colId: string) => ({ min, max }: { min: number | null; max: number | null }) =>
    setColumnFilter(colId, min === null && max === null ? null : { filterType: 'number', type: 'inRange', filter: min, filterTo: max })
  const priceRange = useTypedRange(rangeOf('price'), setRangeFilter('price'))
  const unitsRange = useTypedRange(rangeOf('available'), setRangeFilter('available'))

  // The search box IS the Product column's text filter, debounced so a keystroke is not a
  // request. In the LIVE model AG keys it by its own auto-column id; the wire says `product`.
  const searchModel = filterModel[AG_AUTO_COL]
  const searchApplied = searchModel?.filterType === 'text' ? searchModel.filter : ''
  const [searchDraft, setSearchDraft] = useState('')
  const searchDirty = useRef(false)
  useEffect(() => {
    if (!searchDirty.current) setSearchDraft(searchApplied)
  }, [searchApplied])
  useEffect(() => {
    if (!searchDirty.current) return
    const t = setTimeout(() => {
      searchDirty.current = false
      const v = searchDraft.trim()
      setColumnFilter(AG_AUTO_COL, v ? { filterType: 'text', type: 'contains', filter: v } : null)
    }, 250)
    return () => clearTimeout(t)
  }, [searchDraft, setColumnFilter])

  const activeFilterCount = useMemo(() => {
    const f = filters
    // Every column filter except the Product search, which has its own box, plus the page's own.
    const columnFilters = Object.keys(filterModel).filter((k) => k !== AG_AUTO_COL && k !== 'product').length
    /* R-VT-11: an unknown word in the URL IS an active filter — it narrows the grid to nothing — so it
       counts. A toolbar reading "no filters" over an empty grid is the same lie one layer up. */
    return columnFilters + f.stock.length + f.fulfillment.length + f.families.length + f.workflowStages.length + f.missingChannels.length + f.markets.length + f.barCode.length + f.channelDiffers.length + variationMappingRequest.length
  }, [filters, filterModel, variationMappingRequest])

  /**
   * Export the QUERY, not the viewport.
   *
   * The columns are the ones on screen, in the operator's order, read from the grid — so the
   * Customise dialog decides the file too. The VALUES are `pageColumnExportValue`, which is the
   * cell's own `valueGetter` unless the column declares an `exportValue` — a renderer-drawn column
   * (Product, Channels, Tags) has no scalar to write, and said so by exporting blank until it did. The ROWS are re-asked of the server for the whole
   * filtered scope; AG's own exporter would have written only the blocks it had loaded, plus the
   * family-footer sentinels this page injects for layout.
   */
  const [exporting, setExporting] = useState(false)
  const runExport = useCallback(async () => {
    if (!gridApi || gridApi.isDestroyed()) return
    setExporting(true)
    try {
      const byKey = new Map(columns.map((c) => [c.key, c]))
      const csvColumns = gridApi
        .getAllDisplayedColumns()
        .map((col): CsvColumn<ProductRow> | null => {
          // AG names the tree column `ag-Grid-AutoColumn`; the page knows it as `product`.
          const key = col.getColId() === AG_AUTO_COL ? 'product' : col.getColId()
          const c = byKey.get(key)
          // `actions` is a button, and a selection checkbox is not data.
          if (!c || key === 'actions') return null
          return { header: columnLabel(c), value: (row: ProductRow) => pageColumnExportValue(c, row) }
        })
        .filter((c): c is CsvColumn<ProductRow> => c !== null)
      // The SKU is on screen inside the product cell; a file without it names no product.
      const at = csvColumns.findIndex((c) => c.header === 'Product')
      csvColumns.splice(at + 1, 0, { header: 'SKU', value: (row: ProductRow) => row.sku })

      const { rows, total, truncated } = await fetchAllRowsForExport<ProductRow>({
        context: ctxRef.current,
        sortModel: gridApi.getState().sort?.sortModel ?? [],
        filterModel,
      })

      downloadCsv(
        csvFileName('products', { filtered: activeFilterCount > 0 || !!activeTile || !!searchDraft.trim() }),
        toCsv(rows, csvColumns),
      )
      if (truncated) {
        toast(`Exported the first ${rows.length.toLocaleString()} of ${total.toLocaleString()} ${familyId ? 'variations' : 'products'}. Narrow the filters to export the rest.`, 'warning')
      } else {
        toast(`Exported ${rows.length.toLocaleString()} ${familyId ? 'variation' : 'product'}${rows.length === 1 ? '' : 's'}.`, 'success')
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Export failed.', 'danger')
    } finally {
      setExporting(false)
    }
  }, [gridApi, columns, filterModel, activeFilterCount, activeTile, searchDraft, familyId, toast])
  exportRef.current = runExport

  /** Every filter of the page, each with its group (`_shell/filterGroups.ts`): a new filter is one more entry here. */
  const barFilters = useMemo<ProductFilter[]>(() => {
    // While the lists are read the fields are there already, so none pushes the others aside a moment later. A filter that is on
    // always has its field, also when its list is empty: it must be seen, and it must come off.
    const loadingLists = facets === null
    const column = (colId: string) => ({ value: setValuesOf(colId), onChange: setSetFilter(colId) })
    const page = (key: 'stock' | 'fulfillment' | 'families' | 'workflowStages' | 'missingChannels' | 'markets' | 'barCode' | 'channelDiffers') => ({ value: filters[key], onChange: (value: string[]) => setF(key, value) })
    const offered = (list: readonly unknown[], value: readonly string[]) => loadingLists || list.length > 0 || value.length > 0
    const words = (list: readonly string[]) => list.map((value) => ({ value, label: value }))
    const all: Array<ProductFilter | false> = [
      { group: 'sells', key: 'channels', label: 'Channel', kind: 'multiselect', options: CHANNEL_OPTS, ...column('channels') },
      offered(facetOptions.markets, filters.markets) && { group: 'sells', key: 'markets', label: 'Market', kind: 'multiselect', options: facetOptions.markets, ...page('markets') },
      { group: 'sells', key: 'missingChannels', label: 'Missing on', kind: 'multiselect', options: CHANNEL_OPTS, ...page('missingChannels') },
      { group: 'sells', key: 'fulfillment', label: 'Fulfilment', kind: 'multiselect', options: words(['FBA', 'FBM']), ...page('fulfillment') },
      { group: 'sells', key: 'channelDiffers', label: 'Differs from the channel', kind: 'multiselect', wide: true, hint: CHANNEL_DIFFERS_HINT, options: CHANNEL_DIFFERS_OPTS, ...page('channelDiffers') },
      // Only the column's own menu sets it; here it is seen and taken off.
      setValuesOf('source').length > 0 && { group: 'sells', key: 'source', label: 'Source', kind: 'multiselect', options: SOURCE_OPTS, ...column('source') },
      // Build shape v2 (P11): the product's status in Nexus only — a listing's selling state is set in the Publish window.
      { group: 'product', key: 'status', label: 'Status', kind: 'multiselect', options: STATUS_OPTS, ...column('status') },
      offered(facetOptions.types, setValuesOf('productType')) && { group: 'product', key: 'productTypes', label: 'Type', kind: 'multiselect', options: facetOptions.types.map((value) => ({ value, label: typeName(value) })), searchable: true, ...column('productType') },
      offered(facetOptions.brands, setValuesOf('brand')) && { group: 'product', key: 'brands', label: 'Brand', kind: 'multiselect', options: words(facetOptions.brands), searchable: true, ...column('brand') },
      offered(facetOptions.families, filters.families) && { group: 'product', key: 'families', label: 'Family', kind: 'multiselect', options: facetOptions.families.map(([value, label]) => ({ value, label })), searchable: true, ...page('families') },
      // Sourced from every tag that EXISTS, not from the tags found on loaded rows.
      offered(allTags, setValuesOf('tags')) && { group: 'product', key: 'tags', label: 'Tags', kind: 'multiselect', options: words(allTags.map((tag) => tag.name)), searchable: true, ...column('tags') },
      offered(facetOptions.stages, filters.workflowStages) && { group: 'product', key: 'workflowStages', label: 'Stage', kind: 'multiselect', options: facetOptions.stages.map(([value, label]) => ({ value, label })), searchable: true, ...page('workflowStages') },
      { group: 'product', key: 'barCode', label: 'Bar code', kind: 'multiselect', hint: BAR_CODE_HINT, options: BAR_CODE_OPTS, ...page('barCode') },
      /* VT.4 — VX §11.4. No `count` on the options: the facet numbers come from the `ReadinessIndex` variation rows (VT.1b), and an
         option labelled with a count nobody measured is worse than one with none. A word of the link that is no value stands here too. */
      { group: 'product', key: 'variationMapping', label: VARIATION_MAPPING_TITLE, kind: 'multiselect', wide: true, value: variationMappingRequest, onChange: setVariationMappingFilter,
        options: VARIATION_MAPPING_VALUES.map((value) => ({ value, label: VARIATION_MAPPING_LABELS[value] })) },
      { group: 'stock', key: 'stock', label: 'Stock', kind: 'multiselect', hint: STOCK_HINT, options: [{ value: 'in', label: 'In stock' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }], ...page('stock') },
      { group: 'stock', key: 'stockUnits', label: 'Units', kind: 'range', ...unitsRange },
      { group: 'stock', key: 'price', label: 'Price', kind: 'range', unit: '€', ...priceRange },
    ]
    return all.filter((filter): filter is ProductFilter => filter !== false)
  }, [filters, facets, facetOptions, setF, allTags, setValuesOf, setSetFilter, priceRange.min, priceRange.max, unitsRange.min, unitsRange.max, variationMappingRequest, setVariationMappingFilter])

  const selectedCount = selection.ids.length
  const clearFilters = useCallback(() => {
    // `setVariationMappingFilter([])` also clears the URL term; EMPTY_FILTERS already carries [].
    setFilters(EMPTY_FILTERS)
    setVariationMappingFilter([])
    // Column filters clear too; the search box is not one of them and stays.
    const keep = gridApi?.getFilterModel()?.[AG_AUTO_COL]
    wantedFilters.current = null
    gridApi?.setFilterModel(keep ? { [AG_AUTO_COL]: keep } : null)
  }, [gridApi, setVariationMappingFilter])
  const bar = useFilterBar({
    groups: PRODUCT_FILTER_GROUPS, filters: barFilters, open: filtersOpen, onOpenChange: setFiltersOpen, onClear: clearFilters, host: hostRef,
    saveView: { onSave: (name) => saveLayout(currentPreferences(), { name }), heldReason: editHeld },
  })
  /** "Show all products" of an empty result: the number, the filters and the search. */
  const showAll = useCallback(() => {
    clearFilters()
    setActiveTile(null)
    searchDirty.current = false
    setSearchDraft('')
    wantedFilters.current = null
    gridApi?.setFilterModel(null)
  }, [clearFilters, gridApi])

  // ── Grid options with STABLE identities ─────────────────────────
  // AgGridReact shallow-compares every prop and calls `setGridOption` for each one whose identity
  // changed. An object literal in JSX is a new identity on every render — and this page re-renders
  // on every selection change — so `rowSelection`, `selectionColumnDef` and the rest were being
  // "changed" on every tick of a checkbox, and AG re-ran its column model each time (measured:
  // `aria-colindex` rewritten on every Product cell per selection). Declared once, they change
  // only when their inputs do.
  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<ProductRow>>['rowSelection']>>(
    () => ({
      mode: 'multiRow',
      checkboxes: true,
      headerCheckbox: false,
      enableClickSelection: false,
      // Select-all reaches what is LOADED on this page. Under SSRM the alternative — selecting every
      // row the query matches, loaded or not — is a larger promise that the bulk endpoints (capped
      // at 200) could not keep.
      // A group row cannot be selected, and the footer is arithmetic, not a product.
      isRowSelectable: (n) => !isGroupRow(n.data) && !isFamilyFooter(n.data),
      hideDisabledCheckboxes: true,
    }),
    [],
  )
  // The DS grid's checkbox column measures 43px; AG's default is 50.
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: PageRowsSelectionHeader }), [])
  const columnDialog = useMemo(() => ({ customise: openCustomize, reset: resetColumns }), [openCustomize, resetColumns])
  // AG's own words for the aggregate submenu; the operator sees what it does.
  const localeText = useMemo(() => ({ valueAggregation: 'Total on group rows' }), [])
  const getRowHeight = useCallback((p: { data?: ProductRow }) => (isFamilyFooter(p.data) ? (phone ? FAMILY_FOOTER_PHONE_PX : FAMILY_FOOTER_PX) : phone && !isGroupRow(p.data) ? (p.data && !familyId && !grouped && isFamilyParent(p.data) ? FAMILY_CARD_HEIGHT : CARD_HEIGHT) : SHEET_ROW[density].row), [density, phone, familyId, grouped])
  // On a phone every product is a card: a full-width row of the same grid, so paging, ticks, filters and open families are
  // the desktop's own. A group row stays a row.
  const isFullWidthRow = useCallback((p: { rowNode: { data?: ProductRow } }) => isFamilyFooter(p.rowNode.data) || (phone && !!p.rowNode.data && !isGroupRow(p.rowNode.data)), [phone])
  const fullWidthParams = useMemo(() => ({ verbs, activeChannels, canExpand: isFamilyParent, flat: !!familyId || grouped }), [verbs, activeChannels, familyId, grouped])
  // Families are a TREE the server serves lazily: a row that can expand asks for its children by
  // its own id. Tree OR groups: while a grouping is active the auto column is the group column.
  const isServerSideGroup = useCallback((d: ProductRow) => (isGroupRow(d) ? true : !grouped && !isFamilyFooter(d) && isFamilyParent(d)), [grouped])
  const getServerSideGroupKey = useCallback((d: ProductRow) => (isGroupRow(d) ? d.groupKey : d.id), [])
  const getRowId = useCallback((p: { data: ProductRow }) => p.data.id, [])
  const onFilterChanged = useCallback((e: { api: GridApi<ProductRow> }) => {
    setFilterModelState(e.api.getFilterModel() as GridFilterModel)
    greyRows(e.api)
  }, [])
  // A refetch replaces every `node.data`; the selection's rows are re-read so a dialog opened
  // afterwards sees what the grid shows (e.g. the tags just applied).
  const onStoreRefreshed = useCallback((e: { api: GridApi<ProductRow> }) => { if (e.api.getSelectedNodes().length || selectedCount > 0) setSelection(readSelection(e.api)) }, [selectedCount])
  // The group column takes the sort with it when it goes: without one the products came back in no order a person can see.
  // In the next frame, when the Product column is there again.
  const wasGrouped = useRef(grouped)
  useEffect(() => {
    const left = wasGrouped.current && !grouped
    wasGrouped.current = grouped
    if (!left) return
    const frame = requestAnimationFrame(() => {
      const api = gridApiRef.current
      if (api && !api.isDestroyed() && !api.getColumnState().some((c) => c.sort)) api.applyColumnState({ state: [{ colId: AG_AUTO_COL, sort: 'asc' }] })
    })
    return () => cancelAnimationFrame(frame)
  }, [grouped])
  const onColumnRowGroupChanged = useCallback((e: { api: GridApi<ProductRow> }) => { setGrouped(e.api.getRowGroupColumns().length > 0); syncPrefsFromGrid() }, [syncPrefsFromGrid])
  const onColumnMoved = useCallback((e: { finished: boolean }) => { if (e.finished) syncPrefsFromGrid() }, [syncPrefsFromGrid])
  /**
   * The live page opens sorted by Product ↑, with the two by-default-hidden columns hidden. A saved
   * default view or the last-used state overrides the whole thing. Initial-only.
   *
   * 🔴 The `columnVisibility` slice is not decoration (measured 2026-09-05). AG treats a state that
   * names NO column slice as a full reset of the ones it does not mention: with a sort-only state,
   * `defaultState.hide = null` is applied to every column and `initialHide` in the definitions is
   * overridden — Brand and Product type opened VISIBLE on a fresh profile, 1,699px of columns in a
   * 1,552px card. The page's own default has to say what it hides, in the same object AG reads it
   * from, and the list is derived from the registry rather than spelled out again here.
   */
  const initialState = useMemo<GridState>(
    () =>
      withoutProductSelection(initialPayloadRef.current?.gridState ?? gridViews.initialState ?? {
        sort: { sortModel: [{ colId: AG_AUTO_COL, sort: 'asc' }] },
        columnVisibility: { hiddenColIds: columns.filter((c) => c.defaultHidden).map((c) => c.key) },
      }),
    [gridViews.initialState, columns, layoutBootstrapped],
  )

  // ── What the cells may do ──────────────────────────────────────
  const { setStatus, setTag, stockSaved } = changes
  const stockHeld = mayNot('inventory.adjust', 'Adjust stock', 'set a count')
  const cellActions = useMemo<ProductCellActions>(() => ({
    tags: allTags, editHeld, stockHeld, setStatus, setTag, stockSaved,
    openTags: (row) => setTagging([row]), openPhotos: setPhotosOf, openStock: setModalRow,
    prepareFamily: (parentId) => {
      const api = gridApiRef.current
      if (api && !api.isDestroyed()) datasourceRef.current?.prefetch(parentId, api.getState().sort?.sortModel ?? [])
    },
  }), [allTags, editHeld, stockHeld, setStatus, setTag, stockSaved])

  // ── Keys ──────────────────────────────────────────────────────
  const searchRef = useRef<HTMLInputElement>(null)
  const escapeBar = bar.escape
  const shortcuts = useMemo<GridShortcut[]>(() => [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'r', label: 'Refresh', run: () => refetch() },
    // One step at a time: an open list, then the filter bar, then the ticks. In the grid the key is the ticks' own.
    { key: 'Escape', label: 'Close the filters, clear the ticks', run: (e) => { if (!escapeBar(e.target)) clearSelection() } },
  ], [refetch, clearSelection, escapeBar])
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  usePageKeys(KEY_HINTS)

  // A phone turns: the same rows become cards, or rows again.
  useEffect(() => { if (gridApi && !gridApi.isDestroyed()) { gridApi.resetRowHeights(); gridApi.redrawRows() } }, [gridApi, phone])

  // ── Render ────────────────────────────────────────────────────
  // In family scope the band names the FAMILY, not the catalogue: the page is the same grid, and the band is the only thing
  // that tells you which of the two you are looking at. "Import & export" and "New product" are catalogue actions.
  const band = (
    <DetailHeader
      dense
      backAsChild={!!familyId}
      backLabel={familyId ? <Link href="/products">Products</Link> : undefined}
      title={familyId ? (family?.name ?? 'Variation family') : 'Products'}
      // The catalogue has its pages as tabs in the band (2026-12-24); how many products there are stands in the footer.
      tabs={familyId ? undefined : <ProductsTabs active="all" />}
      meta={familyId ? (
        <span className={styles.bandMeta}>
          {family?.sku && <span className={styles.bandSku}>{family.sku}</span>}{phone ? null : <>{stats?.total ?? '…'} {stats?.total === 1 ? 'variation' : 'variations'}</>}
        </span>
      ) : undefined}
      status={!phone && <LiveNote updatedAt={readAt} live={streamsEnabled()} failed={!!listError} reading={reading} onRefresh={refetch} />}
      actions={phone ? (
        // One line on a phone: the page's main button stays in sight, the ways to other pages and files are one press away.
        <>
          <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': 'Listings, import and export' }} items={[
            ...(familyId ? [] : [{ id: 'listings', label: 'Listings', onSelect: () => router.push('/listings') }, { id: 'transfer', label: 'Import & export', onSelect: () => router.push('/products/catalog-transfer') }]),
            { id: 'export', label: 'Export this table (CSV)', disabled: !gridApi || !totalCount || exporting, onSelect: () => void exportRef.current() },
          ]} />
          {!familyId && <Button size="sm" variant="primary" aria-label="New product" heldReason={createHeld} onClick={() => setNewProductOpen(true)}><Plus size={13} /> New</Button>}
        </>
      ) : familyId ? undefined : (
        <>
          <Button asChild size="sm"><Link href="/listings">Listings</Link></Button>
          <Button asChild size="sm"><Link href="/products/catalog-transfer"><Upload size={13} /> Import &amp; export</Link></Button>
          <Button size="sm" variant="primary" heldReason={createHeld} onClick={() => setNewProductOpen(true)}><Plus size={13} /> New product</Button>
        </>
      )}
    />
  )

  /* Rare words above the sheet. They scroll away; the sheet then docks under the band. */
  const { nothing: foundNothing, ignored } = unknownWords(unsupported)
  const notices = (unsupported.length > 0 || urlVariationFilter.unknown.length > 0 || workingState.error || gridViews.loadError) ? (
    <>
      {/**
        * R-VT-11 — the sentence is chosen by WHICH layer could not apply the filter: a word the server rejected narrows to
        * nothing and says so; a filter the server ignored genuinely widens the rows. The word is named once.
        */}
      {foundNothing.length > 0 && (
        <Banner tone="warning">
          Nexus does not know {foundNothing.map((one) => `${one.filter} “${one.word}”`).join(', ')}, so nothing is found for it. Take that filter off to see more.
        </Banner>
      )}
      {(ignored.length > 0 || urlVariationFilter.unknown.length > 0) && (
        <Banner tone="warning">
          {urlVariationFilter.unknown.length > 0
            ? `No rows can match: the link asked for variation mapping "${urlVariationFilter.unknown.join('", "')}", which is not one of ${VARIATION_MAPPING_VALUES.join(' · ')}. Remove it to see the rows your other filters select.`
            : `Not applied by the server: ${ignored.map((u) => u.replace(':', ' ')).join(', ')} — the rows below are wider than the filters you set.`}
          {/* Both layers had something to say: name the server's OTHER unapplied filters too, without
              repeating the variation-mapping word the sentence above already named. */}
          {urlVariationFilter.unknown.length > 0 && ignored.some((u) => !u.startsWith(`${VARIATION_MAPPING_URL_KEY}:`)) && (
            <>
              {' '}Also not applied by the server:{' '}
              {ignored.filter((u) => !u.startsWith(`${VARIATION_MAPPING_URL_KEY}:`)).map((u) => u.replace(':', ' ')).join(', ')}
              {' '}— those rows are wider than the filters you set.
            </>
          )}
        </Banner>
      )}
      {(workingState.error || gridViews.loadError) && (
        <Banner tone="warning" action={<Button size="sm" onClick={() => void reloadSavedPreferences().catch(() => {})}>Reload saved layout</Button>}>
          {workingState.error || gridViews.loadError}
        </Banner>
      )}
    </>
  ) : null

  const searchBox = (
    <GridSearchSlot compact={!phone}>
      <Input
        ref={searchRef}
        type="search"
        size="sm"
        touch={phone}
        leadingIcon={<Search size={13} aria-hidden />}
        placeholder={familyId ? 'Search variations' : 'Name, SKU or barcode'}
        /* Step 4 (D6) — a placeholder is not a name: the field says what it searches. */
        aria-label={familyId ? 'Search variations by name, SKU or barcode' : 'Search products by name, SKU or barcode, their variations included'}
        value={searchDraft}
        onChange={(e) => { searchDirty.current = true; setSearchDraft(e.target.value) }}
      />
    </GridSearchSlot>
  )
  const viewName = activeSavedView?.name
  const viewsMenu = (
    <GridViewsMenu
      // A long name of a view pushed Export off the screen.
      triggerLabel={viewName ? <span className={styles.viewName} title={viewName}>{viewName}</span> : undefined}
      triggerAriaLabel={viewName ? `Views: ${viewName}` : undefined}
      heldReason={editHeld}
      views={{ ...gridViews, apply: applyNamedView }}
      onNewView={openCustomize}
      onSaveCurrent={(name) => saveLayout(currentPreferences(), { name })}
      onUpdateCurrent={(view) => saveLayout(currentPreferences(), { name: view.name, view })}
    />
  )
  /** The way to the deleted products: a small bin with their number. */
  const bin = !familyId && (
    <Button size="sm" aria-label={deletedCount === null ? 'Deleted' : `Deleted: ${deletedCount}`} title="Deleted products. Bring them back, or delete them for good" onClick={onShowDeleted}>
      <Trash2 size={13} aria-hidden /> {deletedCount !== null && <b className={styles.deletedCount}>{deletedCount}</b>}
    </Button>
  )
  const viewTools = (
    <>
      {/* A phone draws cards: there are no columns to arrange and no row heights to choose. */}
      {!phone && <DensityControl value={density} onChange={setDensity} />}
      {!phone && <Button size="sm" aria-label="Customise" title="Customise columns" onClick={openCustomize} disabled={!gridApi || !layoutBootstrapped}><SlidersHorizontal size={13} aria-hidden /> <span className={sheetStyles.roomyWords}>Customise</span></Button>}
      {!phone && viewsMenu}
      {!phone && <Button size="sm" aria-label={exporting ? 'Exporting…' : 'Export'} onClick={() => void runExport()} disabled={!gridApi || !totalCount || exporting} title="Export: download the filtered table as a CSV file. Use Import & export for a catalog workbook you can edit.">
        {exporting ? <Spinner size={13} /> : <Download size={13} aria-hidden />} <span className={sheetStyles.roomyWords}>Export</span>
      </Button>}
      {!phone && bin}
    </>
  )
  /* What the products are grouped by, on screen with its way back: the only other way out was a column's menu. */
  const groupNames = grouped && gridApi && !gridApi.isDestroyed()
    ? gridApi.getRowGroupColumns().flatMap((column) => { const c = columns.find((one) => one.key === column.getColId()); return c ? [columnLabel(c)] : [] })
    : []
  /* What was done on the older file pages, for many products in one window. */
  const manyWork = [
    { id: 'read', label: 'Read from the shop', icon: <Download size={14} aria-hidden />, held: readHeld ?? editHeld, most: BULK_MAX, open: openReadLive },
    { id: 'copy to other markets', label: 'Copy to other markets', icon: <Globe size={14} aria-hidden />, held: editHeld, most: BULK_MAX, open: openCopyMany },
    { id: 'send photos of', label: 'Send only the photos', icon: <Images size={14} aria-hidden />, held: publishHeld, most: BULK_MAX, open: openPhotosMany },
  ]
  /* Ticked rows: one bar in the same place and of the same height, with the number, the reach and every action in sight. */
  const working = busy ? 'Working…' : null
  const selectionBar = (
    <div className={styles.selecting}>
      <GridToolbar
        count={(
          <>
            <b>{selectedCount}</b> selected
            {selectionReach > 0 && <SelectionNote>{' · '}with <b>{selectionReach}</b> {selectionReach === 1 ? 'variation' : 'variations'}</SelectionNote>}
            {/* A phone: beside the number, where a line of its own took a row of products. */}
            {phone && <Button variant="link" touch onClick={clearSelection}>Clear</Button>}
          </>
        )}
        right={!phone && <><Button variant="link" size="sm" onClick={clearSelection}>Clear</Button><FiltersButton bar={bar} /></>}
      >
        <GridSelectionActions>
          <Button size="sm" variant="primary" heldReason={editHeld ?? working} onClick={() => { if (reviewed('edit')) setBulkEditOpen(true) }}><SlidersHorizontal size={13} /> <SelectionLabel>Bulk edit</SelectionLabel></Button>
          <Button size="sm" heldReason={publishHeld ?? working} title="Publish…" onClick={() => { const rows = reviewed('publish', BULK_MAX); if (rows) publishRows(rows) }}><Send size={13} /> <SelectionLabel>Publish…</SelectionLabel></Button>
          <Button size="sm" heldReason={editHeld ?? working} title="Tag" onClick={() => { const rows = reviewed('tag'); if (rows) setTagging(rows) }}><TagIcon size={13} /> <SelectionLabel>Tag</SelectionLabel></Button>
          <Button size="sm" heldReason={working} title="Check listing readiness" onClick={() => { const rows = reviewed('check', BULK_MAX); if (rows) router.push(`/listings?${new URLSearchParams({ productIds: rows.map((r) => r.id).join(',') })}`) }}><ListChecks size={13} /> <SelectionLabel>Check readiness</SelectionLabel></Button>
          <Button size="sm" heldReason={working} title="Print sheets" onClick={() => { const rows = reviewed('print', BULK_MAX); if (rows) openPrintSheets(rows.map((r) => r.id)) }}><Printer size={13} /> <SelectionLabel>Print sheets</SelectionLabel></Button>
          <Button size="sm" heldReason={editHeld ?? working} title="Duplicate" onClick={() => { const rows = reviewed('copy', BULK_MAX); if (rows) void changes.duplicateBulk(rows) }}><Copy size={13} /> <SelectionLabel>Duplicate</SelectionLabel></Button>
          <Button size="sm" heldReason={editHeld ?? working} title="Delete" onClick={() => { const rows = reviewed('delete'); if (rows) setDeleting(rows) }}><Trash2 size={13} /> <SelectionLabel>Delete</SelectionLabel></Button>
          <Menu align="right" touch={phone} label={<MoreHorizontal size={14} aria-hidden />} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': 'More for the selected products' }} items={manyWork.map(({ id, label, icon, held, most, open }) => ({
            id, label, icon, disabled: !!(held ?? working), description: held ?? working ?? undefined, onSelect: () => { const rows = reviewed(id, most); if (rows) open(rows.map((r) => r.id)) },
          }))} />
        </GridSelectionActions>
      </GridToolbar>
    </div>
  )

  const filtered = activeFilterCount > 0 || !!activeTile || !!searchApplied
  const emptyState = listError && !listError.kept ? (
    // A failed read is NOT an empty catalogue and NOT a slow one.
    <EmptyState icon={<AlertTriangle size={20} />} title="Could not load the products" description={readFailure(listError.message).page}
      action={<Button size="sm" onClick={refetch}>Try again</Button>} />
  ) : filtered ? (
    <EmptyState title={searchApplied ? `Nothing found for “${searchApplied}”` : 'No products match'} description={searchApplied ? 'The search reads names, SKUs, brands and barcodes, those of the variations too.' : 'Take a filter off to see more.'}
      action={<Button size="sm" onClick={showAll}>Show all {familyId ? 'variations' : 'products'}</Button>} />
  ) : familyId ? <EmptyState title="No variations" description="This product has no variations." /> : (
    <EmptyState title="No products yet" description="Create the first one, or bring your catalog in from a file."
      action={<Button size="sm" variant="primary" heldReason={createHeld} onClick={() => setNewProductOpen(true)}><Plus size={13} /> New product</Button>} />
  )

  const countWords = (
    <span className={styles.footWords}>
      {listError?.kept ? (
        // The old rows stay; the strip says what failed, since when they are old, and asks again.
        <span className={styles.footError} role="alert">
          <AlertTriangle size={13} aria-hidden /> <span className={styles.footSay}>{phone ? null : `${readFailure(listError.message).strip} `}{phone ? 'Rows' : 'These rows are'} from {listError.before ? 'before your change' : readTime(readAt)}{phone ? '' : '.'}</span>
          {!(phone && isSilence(listError.message)) && <Button size="xs" onClick={refetch}>Try again</Button>}
        </span>
      ) : (
        <>
          <span>
            <b>{totalCount ?? '…'}</b> {familyId ? (totalCount === 1 ? 'variation' : 'variations') : grouped ? (totalCount === 1 ? 'group' : 'groups') : (totalCount === 1 ? 'product' : 'products')}
            {grouped && <> · <b>{stats?.total ?? '…'}</b> {stats?.total === 1 ? 'product' : 'products'}</>}
          </span>
          {/* Revenue the Sales column cannot show: without these words the column silently under-reports. */}
          {unattributed && !phone && <span className={styles.footNote} title={unattributed.why}><AlertTriangle size={12} aria-hidden /> {unattributed.text}</span>}
        </>
      )}
    </span>
  )

  return (
    <ProductCellActionsContext.Provider value={cellActions}>
    <SheetPage band={familyId ? band : <div className={tabsBand.band}>{band}</div>} notices={notices}>
      <div ref={hostRef} className={styles.host} data-old={oldRows || undefined}>
        <GridSheet
          className={[sheetStyles.sheet, density === 'spacious' ? styles.tall : '', bar.open ? sheetStyles.withFilters : ''].filter(Boolean).join(' ')}
          density={density}
          toolbar={(
            <>
              {selectedCount > 0 ? selectionBar : (
                <GridToolbar right={viewTools}>
                  {searchBox}
                  {!phone && <FiltersButton bar={bar} />}
                  <NumberChips chips={numberChips} label="Numbers that filter" />
                </GridToolbar>
              )}
              <FiltersRow
                bar={bar}
                lead={groupNames.length > 0 && (
                  <FilterChip size="md" pressed onClick={() => gridApi?.setRowGroupColumns([])} title="Show the products without groups again">
                    Grouped by {groupNames.join(', ')} <X size={12} aria-hidden />
                  </FilterChip>
                )}
                phoneEnd={<>{viewsMenu}{bin}</>}
              />
            </>
          )}
          footer={(
            <GridSheetFooter count={countWords} hints={KEY_HINTS} touch={phone}
              pager={{ page: pager.page, pageCount: pager.pageCount, pageSize, onPage, onPageSize }} />
          )}
        >
          {!layoutBootstrapped ? (
            <LoadingSheet row={phone ? CARD_HEIGHT : SHEET_ROW[density].row} header={phone ? 0 : SHEET_ROW[density].header} />
          ) : (
            <div className={`${sheetStyles.body} ${styles.rows}`}>
            <NexusGrid<ProductRow>
              className={sheetStyles.cards}
              fill
              getContextMenuItems={getContextMenuItems}
              density={density}
              rows="media"
              rowHeight={SHEET_ROW[density].row}
              headerHeight={phone ? 0 : SHEET_ROW[density].header}
              getRowHeight={getRowHeight}
              isFullWidthRow={isFullWidthRow}
              fullWidthCellRenderer={FullWidthRow}
              fullWidthCellRendererParams={fullWidthParams}
              suppressCellFocus={false}
              pagination
              paginationPageSize={pageSize}
              // The footer below is the page-size control; AG's own selector is off.
              paginationPageSizeSelector={false}
              suppressPaginationPanel
              onPaginationChanged={onPaginationChanged}
              rowModelType="serverSide"
              serverSideDatasource={datasource}
              cacheBlockSize={BLOCK_SIZE}
              // Grey rows at the right height while the first block, or a new filter's, is on its way.
              serverSideInitialRowCount={LOADING_ROWS}
              loadingCellRenderer={LoadingRow}
              getRowId={getRowId}
              onGridReady={onGridReady}
              treeData={!grouped}
              // The DS tint + rail on child rows; the cell itself decides the indent.
              flatTree={!grouped}
              isServerSideGroup={isServerSideGroup}
              getServerSideGroupKey={getServerSideGroupKey}
              // Header text stays the column's name; the aggregate is chosen in Customise.
              suppressAggFuncInHeader
              onGridSizeChanged={fitProduct}
              onFirstDataRendered={fitProduct}
              onDisplayedColumnsChanged={fitProduct}
              onColumnResized={onColumnResized}
              onColumnRowGroupChanged={onColumnRowGroupChanged}
              onColumnValueChanged={syncPrefsFromGrid}
              onColumnMoved={onColumnMoved}
              onColumnVisible={syncPrefsFromGrid}
              // A pin IS a lock (the lock contract). Pin a column from the header menu, or drag
              // one into the frozen area, and the padlock is on it in Customise — the same set
              // the saved views carry. Without this the grid and the dialog disagree silently.
              onColumnPinned={syncPrefsFromGrid}
              /**
               * 🔴 A COLUMN-DEFINITION SWEEP MUST NOT REORDER THE GRID (measured 2026-09-05).
               *
               * AG's default is `maintainColumnOrder: false`, which means "when new column
               * definitions arrive, put the columns back in the definitions' order" — and this
               * page re-derives `columnDefs` whenever the lock set, the channel roster or the
               * filter facets move. Measured: unlock Price in Customise and the engine correctly
               * applied it back to the front of the scrolling band, then the definition sweep in
               * the very next render dropped it at its declared position instead. Every column
               * the operator had dragged went with it, and locking anything was enough to do it.
               *
               * The order belongs to the operator and to the engine's `applyOrder`, not to the
               * order this file happens to declare its columns in. "Reset columns" still restores
               * the default order — it applies it explicitly.
               */
              maintainColumnOrder
              localeText={localeText}
              autoGroupColumnDef={autoGroupColumnDef}
              columnDefs={colDefs}
              columnDialog={columnDialog}
              selectionColumnDef={selectionColumnDef}
              rowSelection={rowSelection}
              onFilterChanged={onFilterChanged}
              onSelectionChanged={onSelectionChanged}
              onStoreRefreshed={onStoreRefreshed}
              initialState={initialState}
              suppressOverlays={NO_AG_OVERLAYS}
            />
            {/* The page's own words, and they follow it: what failed, what was searched, how to get back. */}
            {(totalCount === 0 || (listError && !listError.kept)) && !reading && <div className={sheetStyles.empty}>{emptyState}</div>}
            </div>
          )}
        </GridSheet>
      </div>

      {/* Customise — the DS dialog over AG's column state (see openCustomize). */}
      {prefsDraft && (
        <PreferencesModal
          open={customizeOpen}
          onClose={() => setCustomizeOpen(false)}
          title="Customise columns"
          value={prefsDraft}
          onConfirm={confirmCustomize}
          allColumns={preferenceColumns}
          attributeGroups
          groupToggles
          inViewCount
          onReloadSaved={reloadSavedPreferences}
          listHint="Organise columns into groups and choose their order. Save keeps your personal products layout after a reload."
          viewSave={{
            activeName: activeSavedView?.name ?? null,
            onSaveAs: (name, draft) => saveLayout(draft, { name }),
            onUpdate: activeSavedView ? (draft) => saveLayout(draft, { name: activeSavedView.name, view: activeSavedView }) : undefined,
          }}
          defaultVisible={defaultPrefs.visibleColumns}
          groupByOptions={columns.filter((c) => c.groupable).map((c) => ({ key: c.key, label: columnLabel(c) }))}
          aggregationOptions={columns.filter((c) => c.aggregate).map((c) => ({ key: c.key, label: columnLabel(c), funcs: c.aggregate! }))}
          // Headers sort, the footer sets rows per page, sticky is off: no Display tab here.
          sortFieldOptions={[]}
          pageSizeChoices={[]}
          showSticky={false}
        />
      )}

      <BulkEditModal open={bulkEditOpen} onClose={() => setBulkEditOpen(false)} selection={selection.rows} busy={busy} onSubmit={applyBulkEdit} />
      <LiveManyHost onSaved={refetch} />
      <PhotosManyHost />
      <CopyManyHost onSaved={refetch} />
      {publishing && <ProductsPublishDialog productIds={publishing.ids} familyCount={publishing.families} stopSelling={publishing.end} onClose={() => setPublishing(null)} />}
      {deleting && (
        <DeleteQuestion
          rows={deleting}
          onCancel={() => setDeleting(null)}
          onDelete={() => { const rows = deleting; setDeleting(null); void changes.deleteBulk(rows) }}
          // The Publish window ends listings (Set Ended, Set Inactive) with its own review and question.
          onEndListings={() => { const rows = deleting; setDeleting(null); endListingsOf(rows) }}
        />
      )}
      {photosOf && <ProductPhotos row={photosOf} onClose={() => setPhotosOf(null)} />}

      {/* Tag dialog — the tags of the selection (or of one row), tri-state across the rows it covers. */}
      <TagDialog
        open={tagging !== null}
        onClose={() => setTagging(null)}
        selection={tagging ?? NO_ROWS}
        allTags={allTags}
        onTagsChanged={refreshTags}
        onApplied={(done) => {
          changes.tagsSaved(tagging ?? [], done)
          refreshTags()
        }}
      />

      {/* Inventory editor modal — opened by clicking the Available cell */}
      <InventoryEditorModal row={modalRow} density={density} onClose={() => setModalRow(null)} />

      {/* New product — a DRAFT in this business, then its studio. */}
      <NewProductDialog open={newProductOpen} onClose={closeNewProduct} />
    </SheetPage>
    </ProductCellActionsContext.Provider>
  )
}

/** A full-width row: the strip under an open family, or on a phone the product as a card. */
function FullWidthRow(p: ICellRendererParams & { verbs: RowActionDeps; activeChannels: readonly string[]; canExpand: (row: ProductRow) => boolean; flat: boolean }) {
  return isFamilyFooter(p.data) ? <FamilyFooter {...(p as ICellRendererParams<FamilyFooterRow>)} /> : <ProductCard {...p} />
}

/**
 * The page: the products, the ones that are not finished (`?view=unfinished`), or the deleted ones (`?view=deleted`). Views and not one grid with a flag: a deleted product
 * has no stock, price or status to work on, only a way back. The products grid remembers where it was (its last-used state).
 * Provides the DS ToastProvider for this subtree (the root layout's is the old library's).
 */
export function ProductsNextClient() {
  const params = useSearchParams()
  // `?deleted=true` is the older address (the recycle bin page links with it).
  const deleted = params?.get('view') === 'deleted' || params?.get('deleted') === 'true'
  /** `pushState`, so the browser's Back leaves the view it opened. */
  const go = useCallback((view: 'deleted' | null) => {
    const url = new URL(window.location.href)
    url.searchParams.delete('deleted')
    if (view) url.searchParams.set('view', view)
    else url.searchParams.delete('view')
    window.history.pushState({}, '', `${url.pathname}${url.search}`)
  }, [])
  return (
    <ToastProvider>
      {deleted ? <DeletedProducts onBack={() => go(null)} /> : params?.get('view') === 'unfinished' ? <UnfinishedClient /> : <ProductsNextInner onShowDeleted={() => go('deleted')} />}
    </ToastProvider>
  )
}
