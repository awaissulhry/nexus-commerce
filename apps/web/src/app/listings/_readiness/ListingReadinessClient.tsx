'use client'

/**
 * /listings — the Listings page: what is ready, what needs work, and where to fix it (rebuild 2026-10-23, layout A;
 * docs/listings/READINESS-REBUILD-2026-10-23.md §2). It took over the Listings menu entry on 2026-10-24
 * (docs/listings/LISTINGS-SWAP-2026-10-24.md); the old page is gone since the legacy exit (step 8 of
 * docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md), and its old address options are read here (`readinessQuery.ts`).
 *
 * The Products page's frame and parts (`products/next/_shell`, the low layout of 2026-12-24): one 48px band, a row with the
 * search and the numbers that filter, a row with every filter as a chip, and the server-side tree grid down to the bottom of
 * the screen with its header and footer docked. On a phone a row is a card (`ListingCard.tsx`). One row per product family; a family folds open to a 10-row preview and the
 * family footer. Every verdict, count and order is the API's (`GET /api/catalog-transfer/readiness/families`); the
 * page never decides one.
 *
 * Live like Products: the server's events (`readiness.updated` names the family that changed), a re-read every 30 s
 * and when the tab comes back. A refresh is `refreshServerSide({ purge: false })`, so an open family stays open.
 *
 * The address is the page's state (`readinessQuery.ts`): every older link keeps working, and the page writes its
 * filters back with `history.replaceState` so a reload or a shared link shows the same thing.
 *
 * The menu's store pages are this page with a lock (`readinessScope.ts`, 2026-10-24): `/listings/amazon`,
 * `/listings/amazon/it`, `/listings/ebay`, `/listings/ebay/de`, `/listings/shopify` show that store (and market) only.
 *
 * The live layer (step 3 of docs/listings/LISTINGS-LIVE-LAYER-PLAN-2026-10-25.md, read only): what the channel shows,
 * as far as Nexus knows — each chip's mark, the "On the channel" column, the live tiles (Live · Errors · Suppressed ·
 * Out of sync) and the Channel state and Stock filters. All of it only when the answer carries live data
 * (`pageHasLive`); an older API, or a person without `listings.view`, sees the page as it was. The Amazon suppression
 * banner the page showed then is gone with the old Amazon page it sent to (step 8): the Suppressed tile says it.
 *
 * Step 4: a store or market page's per-listing columns (Status · Price · Qty · Channel ID · Last push · Synced ·
 * Channel messages, `listingColumns.ts`), header clicks that sort on the server, a market page's column filters, and
 * Export ▾ (CSV or Excel of the result in view). AG owns a sort or a column filter while its column exists; the address
 * mirrors it, and a saved view or the Filters bar puts its values back into AG.
 * Step 7 adds the Problems view (`ProblemsView.tsx`): a Products | Problems switch in the toolbar (`?view=problems`), one
 * row per problem × destination, and Show products back here with `?problem=<id>` and its removable chip. The Products
 * grid stays mounted off stage meanwhile, so the header, the tiles and the saved views keep reading it.
 * The Listing window (step 5): a chip, Open, or a link `?listing=<listingId>` opens one product or family on one
 * destination (`ListingDialog.tsx`); ▲ / ▼ (J / K) walk the grid's rows in view. It replaced the Fix window.
 *
 * Selection and the bulk bar (step 6), like Products: a tick box per row (Space ticks the focused row, Shift-click a
 * range), the header box ticks this page's rows, and a family row stands for its family. While rows are ticked the
 * toolbar says which listings an action reaches and offers the bulk actions (`useListingsBulk.tsx`); the destinations
 * in scope are the page's, narrowed by its Channel, Market and Store filters (`listingsBulk.ts`). A right-click on a row
 * opens the row's ⋯ menu — on the chip under the pointer — with AG's own copy items after a rule.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { AlertTriangle, ChevronDown, Download, History, MoreHorizontal, Search, SlidersHorizontal } from 'lucide-react'
import { READINESS_DESTINATION_SORTS, READINESS_EXPORT_MAX_ROWS, type ReadinessDestination, type ReadinessFamiliesPage } from '@nexus/shared/listing-readiness'
import type { GridFilterModel } from '@nexus/shared/products-grid'

import { PageRowsSelectionHeader } from '@/app/_shared/page-selection/PageRowsSelectionHeader'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { WORKSPACES_ENABLED, browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { getBackendUrl } from '@/lib/backend-url'
import { usePageKeys } from '@/lib/page-keys'
import { isSilence, readFailure, readTime } from '@/components/no-answer/noAnswerWords'
import { useInvalidationChannel, type InvalidationEvent, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import { Button, Input, TokenChip } from '@/design-system/primitives'
import { Banner, EmptyState, Menu, ToastProvider, useNarrow, useToast, type MenuItemDef } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns/LiveNote'
import { DetailHeader, GridToolbar, PreferencesModal, type DetailNav, type FilterDimension, type PreferencesValue } from '@/design-system/patterns'
import type { PreferencesColumnSpec } from '@/design-system/patterns/PreferencesModal'
import {
  AG_AUTO_COL,
  GRID_DENSITIES,
  GridDensityProvider,
  GridSearchSlot,
  GridSheet,
  GridSheetFooter,
  GridViewsMenu,
  NexusGrid,
  columnStateToPrefs,
  gridGeometry,
  prefsToColumnState,
  useGridShortcuts,
  useGridState,
  type AgMenuItemDef,
  type DefaultMenuItem,
  type GetContextMenuItemsParams,
  type GridApi,
  type GridReadyEvent,
  type GridState,
  type GridStateKey,
  type GridShortcut,
  type PrefsBridgeOptions,
} from '@/design-system/grid'

import { transferApi } from '@/app/products/catalog-transfer/transferApi'
import { TranslateDialog, useCatalogLanguages } from '@/app/products/next/TranslateDialog'
import { DEFAULT_DENSITY, SHEET_ROW, type DensityMode } from '@/app/products/next/density'
import { useColumnFit } from '@/app/products/next/_shell/fitColumn'
import { SheetPage } from '@/app/products/next/_shell/SheetPage'
import { LoadingRow, LoadingSheet } from '@/app/products/next/_shell/LoadingRow'
import { DensityControl, FilterChipRow, NumberChips, type NumberChip } from '@/app/products/next/_shell/SheetControls'
import sheetStyles from '@/app/products/next/_shell/sheetPage.module.css'
import { LISTING_CARD_HEIGHT, LISTING_FAMILY_CARD_HEIGHT, ListingFullWidthRow } from './ListingCard'
import { ListingDialog } from './ListingDialog'
import { destinationForRow, navIds, openDestination, tabForChip, type ListingTab, type ViewRow } from './listingDialogModel'
import { usePermission } from '@/lib/auth/AuthProvider'
import { EMPTY_SELECTION, PUBLISH_PERMISSION_REASON, TRANSLATE_PERMISSION_REASON, bulkSelection, destinationsInScope, isSelectableRow, menuDestination, publishKeys, rowMenuItems } from './listingsBulk'
import { useListingsBulk } from './useListingsBulk'
import styles from './readiness.module.css'
import { readinessColumns, readinessTreeColumn, type ReadinessGridContext } from './readinessColumns'
import { createReadinessDatasource, type ReadinessTopLevel } from './readinessDatasource'
import { addToPlan, EMPTY_PLAN, familiesToRefresh, LIVE_DEBOUNCE_MS, LIVE_INTERVAL_MS, mayRefreshAgain, READINESS_EVENT, type RefreshPlan } from './readinessLive'
import {
  DEFAULT_READINESS_PAGE_SIZE,
  EMPTY_READINESS_QUERY,
  READINESS_PAGE_SIZES,
  activeFilterCount,
  columnFilterCount,
  apiFilterParams,
  exportHref,
  familyPageHref,
  isPageSize,
  notFoundWords,
  parseReadinessQuery,
  selectorChipText,
  serializeReadinessQuery,
  translateScope,
  viewFiltersOf,
  withFilter,
  withLock,
  withViewFilters,
  withoutFilters,
  type ReadinessFilterKey,
  type ReadinessPageQuery,
  type ReadinessPageSize,
  type ReadinessViewFilters,
} from './readinessQuery'
import { canExpand, isFamilyRow, isReadinessFooter, readinessRowId, type ReadinessDataRow, type ReadinessGridRow } from './readinessRows'
import { NOT_CHECKED_LABEL, listingsInView, readinessFilterOptions, rowReadinessTiles, stateForTile, tileCount, tileHint, tileIsLit, tileLabel, tileTone } from './readinessTiles'
import { channelLabel, destinationLookup, orderedChips, plural, storeOptions } from './marketChips'
import { MARKETS_MIN_WIDTH, withoutMarketsFlex } from './marketsWidth'
import { relativeTime } from './relativeTime'
import { hasLiveColumn, LIVE_COLUMN, orderWithLiveAfterMarkets, pageHasLive } from './liveMarks'
import {
  FILTER_COLUMNS,
  LIVE_COLUMN_ORDER,
  SORT_OF_COLUMN,
  destinationColumnsReady,
  filtersFromModel,
  gridStateToApply,
  initialColumnIds,
  initialGridState,
  listingChips,
  listingColumnsFor,
  listingFacts,
  lastUsedSurface,
  pageScopeOf,
  readinessColumnSpecs,
  requestQuery,
  sortFromModel,
  sortableColumns,
  type PageScope,
  type SortEntry,
  searchWords,
} from './listingColumns'
import {
  CHANNEL_STATE_OPTIONS,
  LIVE_TILE_HINT,
  CHANNEL_PROBLEM_OPTIONS,
  ROW_LIVE_TILES,
  anyLiveTileFilter,
  withoutLiveTiles,
  channelProblemOf,
  withChannelProblem,
  STOCK_OPTIONS,
  channelStatesOf,
  liveTileCount,
  liveTileIsLit,
  liveTileLabel,
  liveTileTone,
  stockOf,
  withChannelStates,
  withLiveTile,
  withStock,
} from './liveFilters'
import { lockedKeys, marketCount, readinessPath, scopeWords, type ReadinessLock } from './readinessScope'
// Live layer step 7: the Problems view.
import type { ReadinessProblemRow, ReadinessProblemsPage } from '@nexus/shared/listing-readiness'
import { ListingsTabs } from '@/app/products/_tabs/TabsBand'
import tabsBand from '@/app/products/_tabs/band.module.css'
import { ProblemsView, useProblemWords } from './ProblemsView'
import problemsStyles from './ProblemsView.module.css'
import { problemsCountWords } from './problemsModel'
import { withProblem, withView, type ReadinessView } from './readinessQuery'

/* ── Constants ──────────────────────────────────────────────────────────────────────────────────────────────────── */

/** One family's readiness changed (`id` = the family root), plus the product and listing events Products listens to. */
const LIVE_TYPES: InvalidationType[] = [
  READINESS_EVENT,
  'product.updated',
  'product.created',
  'product.deleted',
  'listing.updated',
]
/** What the page remembers between visits: the columns only. Filters live in the address, paging in the pager. */
const PERSIST_KEYS: readonly GridStateKey[] = ['columnSizing', 'columnOrder', 'columnVisibility', 'columnPinning']
/** AG says "No Matching Rows" for every empty answer; the page says which one it is (`emptyState`). */
const NO_AG_OVERLAYS: ComponentProps<typeof NexusGrid>['suppressOverlays'] = ['noRows', 'noMatchingRows']
/** Grey rows drawn while the listings are read: a screen of them. */
const LOADING_ROWS = 16
/** AG draws ONE waiting row after a purge; a screen of them keeps the page the same height while the answer is on its way. */
const greyRows = (api: GridApi<ReadinessGridRow>) => { if (!api.isDestroyed()) api.setRowCount(LOADING_ROWS, false) }
const KEY_HINTS = [
  { keyLabel: '/', label: 'Search' },
  { keyLabel: '↑ ↓ ← →', label: 'Move' },
  { keyLabel: 'Enter', label: 'Open what the cell holds' },
  { keyLabel: 'Space', label: 'Tick the row' },
  { keyLabel: 'Shift + click', label: 'Tick a range' },
  { keyLabel: 'r', label: 'Refresh' },
  { keyLabel: 'Esc', label: 'Clear the ticks' },
]
const NO_CHOICES: number[] = []
const NO_SORT_OPTIONS: Array<{ value: string; label: string }> = []
const REFRESH_ALL: RefreshPlan = { all: true, roots: new Set() }

/**
 * The Customise dialog's columns, its bridge to AG and its defaults. On the channel is one only with live data; the
 * per-listing columns (step 4) only on a store or market page with live data, hidden at first on a store page.
 */
interface ColumnSetup { bridge: PrefsBridgeOptions; specs: PreferencesColumnSpec[]; defaults: PreferencesValue }
function columnSetup(live: boolean, scope: PageScope = 'all', currencies: readonly string[] = [], channel: string | null = null): ColumnSetup {
  const columns = readinessColumnSpecs(scope, { live, listingColumns: listingColumnsFor(scope, { live, currencies }), channel })
  return {
    bridge: { columns: columns.map((c) => ({ key: c.key, locked: !!c.locked })), treeColumnKey: 'product' },
    specs: columns.map((c) => ({ key: c.key, label: c.label, ...(c.locked ? { locked: true, uncounted: true } : {}) })),
    defaults: {
      visibleColumns: columns.filter((c) => c.shown).map((c) => c.key),
      lockedColumns: [],
      stickyFirstColumn: true,
      stickyLastColumn: true,
      pageSize: 0,
      sortBy: '',
      sortDir: 'asc',
    },
  }
}

/** A number's dot: the readiness colour; the grey states have none. */
function toneOfTile(tile: Parameters<typeof tileTone>[0]): NumberChip['tone'] {
  const tone = tileTone(tile)
  return tile === 'all' || tone === 'neutral' || tone === 'info' ? 'none' : tone
}

const isDensity = (value: unknown): value is DensityMode => (GRID_DENSITIES as readonly unknown[]).includes(value)

/* ── Types ──────────────────────────────────────────────────────────────────────────────────────────────────────── */

/** GET /api/catalog-transfer/readiness/options — the subset this page reads. */
interface ReadinessOptions {
  families: Array<{ id: string; code?: string | null; label: string }>
  accounts: Array<{ id: string; channelType: string; marketplace?: string | null; accountLabel?: string | null; displayName: string }>
  /** `currency`: step 4 (a store page offers Price only when its markets share one); absent from an older API. */
  markets: Array<{ channel: string; code: string; name: string; currency?: string | null }>
}

/** What a saved view keeps beside the grid's own column state. */
interface ReadinessViewState {
  density: DensityMode
  pageSize: ReadinessPageSize
  filters: ReadinessViewFilters
}

/** What the Listing window shows: one product or family on one destination, on one tab. */
interface ListingTarget {
  productId: string
  family: boolean
  destinationKey: string
  /** The row's own destinations, in chip order: the window's switcher. */
  destinations: ReadinessDestination[]
  productName: string
  tab: ListingTab
  /** The grid row it shows (Prev / Next); null when opened from a link (the row is then looked up by product). */
  rowId: string | null
  /** Prev / Next moved on: closing returns the focus to this row's chip, not to what opened the window. */
  moved: boolean
  /** A `?listing=` link: the listing the per-listing tabs open on. */
  listingId: string | null
}

/** `GET /api/catalog-transfer/readiness/listing/:id` — where one listing sits on the page. */
interface ListingLink { productId: string; rootId: string; destinationKey: string; sku: string; name: string | null }

/** A select filter whose value the options do not list (still loading, or an older link) still shows that value. */
function withCurrent(options: Array<{ value: string; label: string }>, value: string): Array<{ value: string; label: string }> {
  return !value || options.some((o) => o.value === value) ? options : [...options, { value, label: value }]
}

/** What a new query is, for the purge (`signature`): what the datasource would send, and the family page and page size. */
const signatureOf = (q: ReadinessPageQuery) => JSON.stringify({ filters: apiFilterParams(q), parent: q.parent, pageSize: q.pageSize })

/** AG's sort, as a list in its order. */
function sortModelOfGrid(api: GridApi<ReadinessGridRow>): SortEntry[] {
  return api.getColumnState().filter((c) => c.sort).sort((a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0))
    .map((c) => ({ colId: c.colId, sort: c.sort === 'desc' ? 'desc' : 'asc' }))
}

/** A live sort reads one destination: elsewhere (a saved view, an older link) the page keeps its default order. */
const isDestinationSort = (sort: string) => (READINESS_DESTINATION_SORTS as readonly string[]).includes(sort)

/** The way back, before the title (the DS band clones it and puts its arrow in front: `className`, `children`). */
function ScopeCrumbs({ crumbs, className, children }: { crumbs: Array<{ label: string; href: string }>; className?: string; children?: ReactNode }) {
  return (
    <nav aria-label="Breadcrumb" className={`${styles.crumbs} ${className ?? ''}`}>
      {children}
      {crumbs.map((c, i) => (
        <span key={c.href}>
          {i > 0 && <span aria-hidden> › </span>}
          <Link href={c.href}>{c.label}</Link>
        </span>
      ))}
    </nav>
  )
}

/**
 * " · checked 2 min ago", and " · 12 listings last checked over a day ago" when there are any: the newest check, so
 * one family waiting for its nightly turn does not make the whole page read as stale (2026-10-25).
 */
function checkedWords(checked: ReadinessFamiliesPage['checked'] | undefined, now: number): string {
  if (!checked?.latest) return ''
  const old = checked.olderThanDay > 0 ? ` · ${plural(checked.olderThanDay, 'listing')} last checked over a day ago` : ''
  return ` · checked ${relativeTime(checked.latest, now)}${old}`
}

/** The eBay page's own tools: before 2026-10-24 two tiles and a button on the old eBay page. */
function ebayTools(lock: ReadinessLock): Array<{ id: string; label: string; href: string }> {
  const inBusiness = (href: string) => workspaceHref(browserWorkspaceId(), href)
  return [
    { id: 'markdowns', label: 'Sales and offers', href: inBusiness('/pricing/sales') },
    { id: 'campaigns', label: 'Promoted campaigns', href: inBusiness('/marketing/ads/ebay/campaigns') },
    { id: 'gaps', label: 'Not listed yet', href: inBusiness(`${readinessPath(lock)}?view=missing`) },
  ]
}

/**
 * The ticked rows, read from the loaded nodes (as Products reads them: under the server-side model a header tick is a
 * selection STATE, and the loaded nodes answer `isSelected()` correctly). AG's node ids, for a cheap "same as before".
 */
function readTicked(api: GridApi<ReadinessGridRow>): { ids: string[]; rows: ReadinessDataRow[] } {
  const ids: string[] = []
  const rows: ReadinessDataRow[] = []
  api.forEachNode((node) => {
    if (node.data && isSelectableRow(node.data) && !isReadinessFooter(node.data) && node.isSelected()) {
      ids.push(node.id ?? '')
      rows.push(node.data)
    }
  })
  return { ids, rows }
}
const NO_TICKS: { ids: string[]; rows: ReadinessDataRow[] } = { ids: [], rows: [] }

/** A row-menu item in AG's right-click menu: AG takes plain names; a link opens as the ⋯ menu's would. */
function agMenuItem(item: MenuItemDef): AgMenuItemDef<ReadinessGridRow> {
  const href = item.href
  const action = item.onSelect ?? (href ? () => { window.open(href, item.target === '_blank' ? '_blank' : '_self', 'noopener,noreferrer') } : undefined)
  return {
    name: typeof item.label === 'string' ? item.label : item.id,
    disabled: item.disabled,
    ...(typeof item.description === 'string' ? { tooltip: item.description } : {}),
    ...(action ? { action } : {}),
  }
}

/* ── The page ───────────────────────────────────────────────────────────────────────────────────────────────────── */

function ListingReadinessInner({ lock }: { lock: ReadinessLock | null }) {
  const backendUrl = getBackendUrl()

  // ── The query (the address is its owner) ──────────────────────
  const [query, setQueryState] = useState<ReadinessPageQuery | null>(null)
  const queryRef = useRef(query)
  queryRef.current = query
  // Every change keeps the store page's lock (`withLock`): a tile, Clear, a saved view, a view that answers late.
  const setQuery = useCallback((update: (q: ReadinessPageQuery) => ReadinessPageQuery) => {
    setQueryState((prev) => (prev ? withLock(update(prev)) : prev))
  }, [])
  const [density, setDensity] = useState<DensityMode>(DEFAULT_DENSITY)
  const densityRef = useRef(density)
  densityRef.current = density
  /** The page a link asked for (`?page=3`), until the grid knows how many pages there are. */
  const initialPageRef = useRef<number | null>(null)
  /** The search box; it reaches the query ~300 ms after the last keystroke. */
  const [searchDraft, setSearchDraft] = useState('')
  const searchDirty = useRef(false)

  // ── Saved views and the last-used columns ─────────────────────
  /** True once the grid is up: from then on an applied view brings its filters too. */
  const boundRef = useRef(false)
  /** A plain visit lands on a default view that answers late; a link with its own filters is an instruction and keeps them. */
  const [plainVisit] = useState(() => typeof window !== 'undefined' && window.location.search.length <= 1)
  const gridViews = useGridState<ReadinessViewState>({
    // The last-used layout per kind of page (2026-10-26): a market page starts On the channel hidden and shows the
    // per-listing columns, and that must not hide or add columns on /listings. Named views stay shared by every page.
    surface: lastUsedSurface(lock),
    viewsSurface: 'listing-readiness',
    baseUrl: backendUrl,
    persistKeys: PERSIST_KEYS,
    landOnLateDefault: plainVisit,
    getPageState: () => ({
      density: densityRef.current,
      pageSize: queryRef.current?.pageSize ?? DEFAULT_READINESS_PAGE_SIZE,
      filters: viewFiltersOf(queryRef.current ?? EMPTY_READINESS_QUERY),
    }),
    applyPageState: (page) => {
      if (!page) return
      if (isDensity(page.density)) setDensity(page.density)
      if (!boundRef.current) return
      setQuery((q) => ({ ...withViewFilters(q, page.filters), ...(isPageSize(page.pageSize) ? { pageSize: page.pageSize } : {}) }))
    },
  })
  const scope = pageScopeOf(lock)
  /** The last visit had live data (its layout has the On the channel column): start with the column, as it was left. */
  const [liveAtMount] = useState(() => hasLiveColumn(gridViews.initialState))
  // An older saved layout remembers Markets' `flex`: it is read without (`marketsWidth.ts`). Step 4: the address's
  // order and column filters, for the columns the grid starts with (a column that arrives later gets them from the
  // effect that puts the address into AG, below).
  const [initialState] = useState(() => {
    const sized = withoutMarketsFlex(gridViews.initialState)
    const url = typeof window !== 'undefined' ? parseReadinessQuery(window.location.search, lock) : EMPTY_READINESS_QUERY
    const owned = [...initialColumnIds(listingColumnsFor(scope, { live: hasLiveColumn(gridViews.initialState), currencies: [] }))]
      .filter((id) => (SORT_OF_COLUMN[id] && !(isDestinationSort(SORT_OF_COLUMN[id]) && scope !== 'market')) || (scope === 'market' && (FILTER_COLUMNS as readonly string[]).includes(id)))
    return initialGridState(sized, url, new Set(owned)) as GridState | undefined
  })
  /** What the latest answer says, for the cells (set before its rows draw). */
  const liveRef = useRef(liveAtMount)

  // Read the address once, on the client. A remembered page size applies unless the link names its own paging.
  useEffect(() => {
    const search = new URLSearchParams(window.location.search)
    const parsed = parseReadinessQuery(search, lock)
    const remembered = gridViews.lastUsed?.page
    if (remembered && isDensity(remembered.density)) setDensity(remembered.density)
    const pageSize = !search.has('pageSize') && !search.has('page') && remembered && isPageSize(remembered.pageSize) ? remembered.pageSize : parsed.pageSize
    initialPageRef.current = parsed.page > 1 ? parsed.page : null
    setQueryState({ ...parsed, pageSize })
    setSearchDraft(parsed.q)
    // Once, on mount: the address is read when the page opens, then the page writes it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── The filter lists (the store's currencies decide the Price column on a store page) ──
  const [options, setOptions] = useState<ReadinessOptions | null>(null)
  const [optionsError, setOptionsError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void transferApi<ReadinessOptions>('catalog-transfer/readiness/options', undefined, controller.signal)
      .then(setOptions)
      .catch((error: Error) => { if (!controller.signal.aborted) setOptionsError(error.message) })
    return () => controller.abort()
  }, [])

  // ── The grid ──────────────────────────────────────────────────
  const [gridApi, setGridApi] = useState<GridApi<ReadinessGridRow> | null>(null)
  /** Step 4: the columns whose sort or filter AG owns now (they exist, and may sort or filter here). */
  const ownedRef = useRef<ReadonlySet<string>>(new Set())
  /** Step 4: the page names one destination (the live sorts may run). */
  const destinationReadyRef = useRef(false)
  const gridApiRef = useRef<GridApi<ReadinessGridRow> | null>(null)
  const [pager, setPager] = useState<{ page: number; pageCount: number }>({ page: 1, pageCount: 1 })
  const router = useRouter()

  // ── Selection: the grid owns it, the page reads it (as on Products) ──
  const [ticked, setTicked] = useState(NO_TICKS)
  const selection = useMemo(() => bulkSelection(ticked.rows), [ticked.rows])
  const onSelectionChanged = useCallback((e: { api: GridApi<ReadinessGridRow> }) => {
    const next = readTicked(e.api)
    setTicked((prev) => (prev.ids.length === next.ids.length && prev.ids.every((id, i) => id === next.ids[i]) ? { ...prev, rows: next.rows } : next))
  }, [])
  // A re-read replaces every row's data: the ticked rows are read again, so the bar acts on what the grid shows.
  const tickedCount = ticked.ids.length
  const onStoreRefreshed = useCallback((e: { api: GridApi<ReadinessGridRow> }) => { if (tickedCount > 0) setTicked(readTicked(e.api)) }, [tickedCount])
  const clearSelection = useCallback(() => {
    const api = gridApiRef.current
    if (api && !api.isDestroyed()) api.deselectAll()
  }, [])
  /** The row menu (⋯ and right-click), filled in once the bulk bar exists; the grid's context reads it. */
  const rowMenuRef = useRef<(row: ReadinessDataRow, destinationKey: string | null) => MenuItemDef[]>(() => [])

  // ── What the last top-level answer said ───────────────────────
  const [top, setTop] = useState<ReadinessTopLevel | null>(null)
  const [listError, setListError] = useState<{ message: string; kept: boolean; before: boolean } | null>(null)
  /** When the rows on the screen were read. */
  const [readAt, setReadAt] = useState<number | null>(null)
  const phone = useNarrow()
  const [updating, setUpdating] = useState(false)
  const destinationsRef = useRef<readonly ReadinessDestination[]>([])
  /** Every destination seen this visit: a family's own page reads members, which carry keys but no labels. */
  const knownRef = useRef(new Map<string, ReadinessDestination>())
  const lookupRef = useRef(destinationLookup([]))
  const topLoadedRef = useRef(false)
  const families = top?.kind === 'families' ? top.page : null
  const members = top?.kind === 'members' ? top.page : null

  const datasource = useMemo(
    () =>
      createReadinessDatasource({
        // Step 4: this request's own sort and column filters (AG's) where AG owns them; a live sort only on one destination.
        getQuery: (grid) => {
          const next = requestQuery(queryRef.current ?? EMPTY_READINESS_QUERY, { ...grid, columns: ownedRef.current })
          return next.sort && isDestinationSort(next.sort) && !destinationReadyRef.current ? { ...next, sort: '', dir: 'asc' } : next
        },
        onRequest: () => setUpdating(true),
        onTopLevel: (next) => {
          liveRef.current = pageHasLive(next.page)
          if (next.kind === 'families') {
            destinationsRef.current = next.page.destinations
            for (const d of next.page.destinations) knownRef.current.set(d.key, d)
          } else {
            // One family's own page, opened by its link: its places come with their stores' names (two stores of one
            // channel read "eBay" twice before).
            for (const d of next.page.destinations ?? []) if (!knownRef.current.has(d.key)) knownRef.current.set(d.key, d)
          }
          lookupRef.current = destinationLookup([...knownRef.current.values()])
          topLoadedRef.current = true
          setTop(next)
          setListError(null)
          setReadAt(Date.now())
          setUpdating(false)
        },
        onError: (message, kept, before) => {
          setListError({ message, kept, before })
          setUpdating(false)
        },
      }),
    [],
  )

  // ── The Listing window ────────────────────────────────────────
  const [target, setTarget] = useState<ListingTarget | null>(null)
  const targetRef = useRef(target)
  targetRef.current = target

  /** The grid's rows in view (the page on screen, open families included), in order: what Prev / Next walk. */
  const rowsInView = useCallback((): ViewRow[] => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) return []
    const rows: ViewRow[] = []
    for (let i = Math.max(0, api.getFirstDisplayedRowIndex()); i <= api.getLastDisplayedRowIndex(); i++) {
      const node = api.getDisplayedRowAtIndex(i)
      if (node?.id && node.data && !isReadinessFooter(node.data)) rows.push({ id: node.id, data: node.data })
    }
    return rows
  }, [])

  /** The window on one row: a family row's chip is the family's verdict, so the window reads the whole family there. */
  const targetFor = useCallback((row: ReadinessDataRow, destinationKey: string, rowId: string | null): Omit<ListingTarget, 'tab' | 'moved' | 'listingId'> => {
    const own = orderedChips(row.chips, queryRef.current?.parent ? [...knownRef.current.values()] : destinationsRef.current)
    return {
      productId: row.id,
      family: isFamilyRow(row) && row.isParent && !queryRef.current?.parent,
      destinationKey,
      destinations: own.map((chip) => lookupRef.current(chip.destinationKey)),
      productName: row.name || row.sku,
      rowId,
    }
  }, [])

  /** One object for the life of the page (AG `context`); its functions read the page's current state. */
  const cellContext = useMemo<ReadinessGridContext>(
    () => ({
      destinations: () => (queryRef.current?.parent ? [...knownRef.current.values()] : destinationsRef.current),
      destinationOf: (key) => lookupRef.current(key),
      openListing: (row, destinationKey, opts) => {
        const rowId = opts?.rowId ?? rowsInView().find((r) => r.data === row)?.id ?? null
        setTarget({ ...targetFor(row, destinationKey, rowId), tab: opts?.tab ?? 'readiness', moved: false, listingId: null })
      },
      familyHref: (rootId) => familyPageHref(queryRef.current ?? EMPTY_READINESS_QUERY, rootId),
      flat: () => !!queryRef.current?.parent,
      liveShown: () => liveRef.current,
      // Step 4: the row's main listings on this store and market (and the store chosen in Filters).
      listingFactsOf: (row) => listingFacts(listingChips(row.chips, lookupRef.current, { lock, accountId: queryRef.current?.accountId })),
      pageChannel: () => lock?.channel ?? null,
      now: () => Date.now(),
      rowMenu: (row, destinationKey) => rowMenuRef.current(row, destinationKey),
    }),
    [lock, rowsInView, targetFor],
  )
  // Live data, as the latest answer says; until the first answer, as the last visit left it.
  const liveShown = top ? pageHasLive(top.page) : liveAtMount
  // Step 4: the per-listing columns (a store or market page with live data), what sorts and what filters.
  const currencies = useMemo(() => (options?.markets ?? []).filter((m) => lock && m.channel === lock.channel).map((m) => m.currency ?? ''), [options, lock])
  const listingCols = useMemo(() => listingColumnsFor(scope, { live: liveShown, currencies }), [scope, liveShown, currencies])
  const destinationReady = destinationColumnsReady(scope, lock, query?.accountId ?? '', families?.destinations ?? [...knownRef.current.values()])
  const sortable = useMemo(() => sortableColumns(destinationReady), [destinationReady])
  const filterable = liveShown && destinationReady
  const columnDefs = useMemo(
    () => readinessColumns(cellContext, { live: liveShown, scope, listingColumns: listingCols, sortable, filterable, channel: lock?.channel ?? null }),
    [cellContext, liveShown, scope, listingCols, sortable, filterable, lock],
  )
  const ownedColumns = useMemo(() => {
    const ids = [AG_AUTO_COL, ...columnDefs.flatMap((c) => ('colId' in c && c.colId ? [c.colId] : []))]
    return new Set(ids.filter((id) => sortable.has(id) || (filterable && (FILTER_COLUMNS as readonly string[]).includes(id))))
  }, [columnDefs, sortable, filterable])
  ownedRef.current = ownedColumns
  destinationReadyRef.current = destinationReady
  // On the channel arrives with the first answer that has live data, and AG puts a new column last: it goes after
  // Markets, once. A column the grid started with sits where the person left it.
  const livePlacedRef = useRef(liveAtMount)
  useEffect(() => { if (!liveShown) livePlacedRef.current = false }, [liveShown])
  useEffect(() => {
    if (!gridApi || gridApi.isDestroyed()) return
    const place = () => {
      if (livePlacedRef.current || gridApi.isDestroyed()) return
      const ids = gridApi.getColumnState().map((c) => c.colId)
      if (!ids.includes(LIVE_COLUMN)) return
      livePlacedRef.current = true
      const order = orderWithLiveAfterMarkets(ids, LIVE_COLUMN_ORDER)
      if (order) gridApi.applyColumnState({ state: order.map((colId) => ({ colId })), applyOrder: true })
    }
    place()
    gridApi.addEventListener('gridColumnsChanged', place)
    return () => { if (!gridApi.isDestroyed()) gridApi.removeEventListener('gridColumnsChanged', place) }
  }, [gridApi, columnDefs])
  // A header click on Product sorts by name (step 4).
  const autoGroupColumnDef = useMemo(() => readinessTreeColumn({ sortable: true }), [])

  /**
   * A NEW QUERY purges and re-asks from page 1. What counts as new is what the datasource would SEND — the filters,
   * the family page, the page size — so the pager moving or a refresh never folds the open families away.
   */
  const signature = query ? signatureOf(query) : ''
  const lastSignature = useRef<string | null>(null)
  /**
   * Step 4 — the address's order and column filters, put into AG where AG owns them (a saved view, the Filters bar's
   * Channel state, a live tile, Clear, a column that just arrived). AG then reads the page again itself, so the purge
   * below is skipped for that change.
   */
  useEffect(() => {
    if (!gridApi || gridApi.isDestroyed() || !query) return
    const apply = gridStateToApply(query, { sortModel: sortModelOfGrid(gridApi), filterModel: gridApi.getFilterModel() as GridFilterModel, columns: ownedColumns })
    if (!apply.sort && !apply.filter) return
    if (apply.sort) gridApi.applyColumnState({ state: apply.sort.map((e) => ({ colId: e.colId, sort: e.sort })), defaultState: { sort: null } })
    if (apply.filter) gridApi.setFilterModel(apply.filter)
    if (lastSignature.current !== null && lastSignature.current !== signatureOf(query)) gridApi.paginationGoToPage(0)
    lastSignature.current = signatureOf(query)
  }, [gridApi, query, ownedColumns])
  useEffect(() => {
    if (!gridApi || !signature) return
    if (lastSignature.current === signature) return
    const first = lastSignature.current === null
    lastSignature.current = signature
    if (first || gridApi.isDestroyed()) return // the grid's own first load already asked with this query
    gridApi.paginationGoToPage(0)
    gridApi.refreshServerSide({ purge: true })
    greyRows(gridApi)
  }, [gridApi, signature])

  // No `resetRowHeights()` on a density change: the Markets column is `autoHeight`, so AG measures every row itself
  // (and warns that a reset "makes no sense"); the new `getRowHeight` is the floor it measures against.

  // ── The address, kept in step ─────────────────────────────────
  useEffect(() => {
    if (!query) return
    const search = serializeReadinessQuery({ ...query, page: initialPageRef.current ?? pager.page })
    const next = `${window.location.pathname}${search ? `?${search}` : ''}`
    // `{}`, not `history.state`: Next's own state object makes the app router skip its apply (see the Products page).
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState({}, '', next)
  }, [query, pager.page])

  // ── Live ──────────────────────────────────────────────────────
  /** Live layer step 7: the Problems view reads again with every refresh of the grid. */
  const [problemsTick, setProblemsTick] = useState(0)
  /** Read the screen again in place: the top level, and the open families the plan names. */
  const refreshGrid = useCallback((plan: RefreshPlan) => {
    setProblemsTick((n) => n + 1)
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) return
    api.refreshServerSide({ purge: false })
    const open: Array<{ id: string; route: string[] }> = []
    api.forEachNode((node) => {
      if (node.group && node.expanded && node.key != null) open.push({ id: String(node.key), route: node.getRoute() ?? [String(node.key)] })
    })
    const ids = new Set(familiesToRefresh(plan, open.map((o) => o.id)))
    for (const o of open) if (ids.has(o.id)) api.refreshServerSide({ route: o.route, purge: false })
  }, [])

  const planRef = useRef<RefreshPlan>(EMPTY_PLAN)
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onLiveEvent = useCallback((event: InvalidationEvent) => {
    planRef.current = addToPlan(planRef.current, event)
    if (liveTimer.current != null) return
    // About a second: a burst of family rebuilds is one refresh.
    liveTimer.current = setTimeout(() => {
      liveTimer.current = null
      const plan = planRef.current
      planRef.current = EMPTY_PLAN
      refreshGrid(plan)
    }, LIVE_DEBOUNCE_MS)
  }, [refreshGrid])
  useEffect(() => () => { if (liveTimer.current != null) clearTimeout(liveTimer.current) }, [])
  // The server's events (one stream per tab), into the same invalidation channel the page listens to.
  useListingEvents(streamsEnabled())
  useInvalidationChannel(LIVE_TYPES, onLiveEvent)
  // A re-read every 30 s and when the tab comes back, as on Products — and the "checked 2 min ago" words move on.
  const [now, setNow] = useState(() => Date.now())
  const lastReadAt = useRef<number | null>(null)
  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState !== 'visible') return
      const at = Date.now()
      if (!mayRefreshAgain(lastReadAt.current, at)) return
      lastReadAt.current = at
      setNow(at)
      refreshGrid(REFRESH_ALL)
    }
    const timer = window.setInterval(refreshVisible, LIVE_INTERVAL_MS)
    window.addEventListener('focus', refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshVisible)
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [refreshGrid])

  // ── The Listing window: Prev / Next, the switcher, the link ───
  /** The grid changed under an open window (a refresh, a family folded open): "3 of 50" is counted again. */
  const [, setGridTick] = useState(0)
  const onModelUpdated = useCallback(() => { if (targetRef.current) setGridTick((n) => n + 1) }, [])
  const goToRow = useCallback((id: string) => {
    const row = rowsInView().find((r) => r.id === id)
    if (!row) return
    setTarget((t) => {
      if (!t) return t
      const key = destinationForRow(row.data, t.destinationKey)
      return key ? { ...targetFor(row.data, key, row.id), tab: t.tab, moved: true, listingId: null } : t
    })
  }, [rowsInView, targetFor])
  const closeWindow = useCallback(() => {
    setTarget(null)
    // A link's window closes for good: the address no longer opens it.
    if (queryRef.current?.listing) setQuery((q) => ({ ...q, listing: '' }))
  }, [setQuery])
  // After Prev / Next the opener was another row's chip: the focus goes back to this row's chip instead.
  const returnFocus = useCallback(() => {
    const t = targetRef.current
    if (!t?.moved || !t.rowId) return null
    return document.querySelector<HTMLElement>(`.ag-row[row-id="${CSS.escape(t.rowId)}"] [data-destination-key="${CSS.escape(t.destinationKey)}"]`)
  }, [])
  // `?listing=<id>`: where that listing sits, then the window on it ("On the channel" first).
  const { toast } = useToast()
  const linkedListing = query?.listing ?? ''
  useEffect(() => {
    if (!linkedListing) return
    const controller = new AbortController()
    void transferApi<ListingLink>(`catalog-transfer/readiness/listing/${encodeURIComponent(linkedListing)}`, undefined, controller.signal)
      .then((link) => {
        if (controller.signal.aborted) return
        setTarget({
          productId: link.productId, family: false, destinationKey: link.destinationKey, destinations: [lookupRef.current(link.destinationKey)],
          productName: link.name || link.sku, tab: 'channel', rowId: null, moved: false, listingId: linkedListing,
        })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        toast(`The listing in the link could not be opened: ${error instanceof Error ? error.message : String(error)}`, 'warning')
        setQuery((q) => ({ ...q, listing: '' }))
      })
    return () => controller.abort()
  }, [linkedListing, setQuery, toast])
  let nav: DetailNav | undefined
  if (target) {
    const rows = rowsInView()
    // A link's window has no row: the product's own row, when it is in view.
    const current = target.rowId ?? rows.find((r) => r.data.id === target.productId)?.id ?? ''
    nav = { ids: navIds(rows), current, onGo: goToRow, noun: 'product' }
  }

  // ── Filters ───────────────────────────────────────────────────
  const languages = useCatalogLanguages()

  const filterDimensions = useMemo<FilterDimension[]>(() => {
    if (!query) return []
    const set = (key: ReadinessFilterKey) => (value: string) => setQuery((q) => withFilter(q, key, value))
    const markets = options?.markets ?? []
    const channels = [...new Set(markets.map((m) => m.channel))]
    const marketOptions = [...new Map(markets.filter((m) => !query.channel || m.channel === query.channel).map((m) => [m.code, m])).values()]
    const accounts = (options?.accounts ?? []).filter((a) => !query.channel || a.channelType === query.channel)
    // A store page's store (and market) is the page itself, not a filter: those two are not offered.
    const locked: readonly string[] = lockedKeys(query.lock)
    const dimensions: FilterDimension[] = [
      { key: 'channel', label: 'Channel', kind: 'select', value: query.channel, onChange: set('channel'),
        options: withCurrent([{ value: '', label: 'All channels' }, { value: 'SHARED', label: 'Shared product' }, ...channels.map((c) => ({ value: c, label: channelLabel(c) }))], query.channel) },
      { key: 'marketplace', label: 'Market', kind: 'select', value: query.marketplace, onChange: set('marketplace'),
        options: withCurrent([{ value: '', label: 'All markets' }, ...marketOptions.map((m) => ({ value: m.code, label: m.name }))], query.marketplace) },
      { key: 'accountId', label: 'Store', kind: 'select', value: query.accountId, onChange: set('accountId'),
        options: withCurrent([{ value: '', label: 'All stores' }, ...storeOptions(accounts)], query.accountId) },
      { key: 'language', label: 'Language', kind: 'select', value: query.language, onChange: set('language'),
        options: withCurrent([{ value: '', label: 'All languages' }, ...languages.options], query.language) },
      { key: 'familyId', label: 'Product family', kind: 'select', value: query.familyId, onChange: set('familyId'),
        options: withCurrent([{ value: '', label: 'All families' }, ...(options?.families ?? []).map((f) => ({ value: f.id, label: f.label }))], query.familyId) },
      // 2026-10-26 (one tile row): the readiness states the row has no tile for live here — the same `state` the tiles set.
      { key: 'state', label: 'Readiness', kind: 'select' as const, value: query.state,
        onChange: (value: string) => setQuery((q) => ({ ...q, state: value as ReadinessPageQuery['state'], page: 1 })),
        options: readinessFilterOptions(query.state) },
      // What the channel shows: only when the answer carries it.
      ...(liveShown ? [
        { key: 'live', label: 'Channel state', kind: 'multiselect' as const, value: channelStatesOf(query),
          onChange: (values: string[]) => setQuery((q) => withChannelStates(q, values)),
          options: CHANNEL_STATE_OPTIONS.map((o) => ({ value: o.value, label: o.label })) },
        { key: 'flags', label: 'Channel problem', kind: 'select' as const, value: channelProblemOf(query),
          onChange: (value: string) => setQuery((q) => withChannelProblem(q, value)),
          options: CHANNEL_PROBLEM_OPTIONS.map((o) => ({ value: o.value, label: o.label })) },
        { key: 'stock', label: 'Stock', kind: 'select' as const, value: stockOf(query),
          onChange: (value: string) => setQuery((q) => withStock(q, value)),
          options: STOCK_OPTIONS.map((o) => ({ value: o.value, label: o.label })) },
      ] : []),
    ]
    return dimensions.filter((d) => !locked.includes(d.key))
  }, [query, options, languages.options, setQuery, liveShown])

  // ── Search (debounced, like Products) ─────────────────────────
  useEffect(() => {
    if (!searchDirty.current) return
    const timer = setTimeout(() => {
      searchDirty.current = false
      const value = searchDraft.trim()
      setQuery((q) => (q.q === value ? q : { ...q, q: value, page: 1 }))
    }, 300)
    return () => clearTimeout(timer)
  }, [searchDraft, setQuery])

  // ── One family's page: its name for the header and the chip ───
  const parent = query?.parent ?? ''
  const [family, setFamily] = useState<{ name: string | null; sku: string } | null>(null)
  useEffect(() => {
    if (!parent) { setFamily(null); return }
    const controller = new AbortController()
    void transferApi<{ name?: string | null; sku?: string }>(`products/${encodeURIComponent(parent)}`, undefined, controller.signal)
      .then((d) => { if (!controller.signal.aborted) setFamily({ name: d.name ?? null, sku: d.sku ?? '' }) })
      .catch(() => { /* the header falls back to the parent listing's own name, then to "Variation family" */ })
    return () => controller.abort()
  }, [parent])
  const parentRow = members?.rows.find((r) => r.isParentListing) ?? null
  const familyName = family?.name || family?.sku || parentRow?.name || parentRow?.sku || 'Variation family'

  // ── Saved views remember what AG state cannot hold ────────────
  const viewKey = query ? JSON.stringify(viewFiltersOf(query)) : ''
  const markDirty = gridViews.markDirty
  useEffect(() => { markDirty() }, [markDirty, density, query?.pageSize, viewKey])

  // ── Grid callbacks with stable identities ─────────────────────
  /** The element that holds the grid: the page's keys and the column fit look inside it. */
  const hostRef = useRef<HTMLDivElement>(null)
  /** Markets takes the room the other columns leave, again whenever one of them changes. */
  const { fit: fitMarkets, onColumnResized, forget: forgetMarketsWidth } = useColumnFit(gridApiRef, hostRef, 'markets', MARKETS_MIN_WIDTH[scope])
  const getRowHeight = useCallback((p: { data?: ReadinessGridRow }) => (isReadinessFooter(p.data) ? (phone ? 84 : gridGeometry.footerRowH)
    : phone ? (!queryRef.current?.parent && canExpand(p.data) ? LISTING_FAMILY_CARD_HEIGHT : LISTING_CARD_HEIGHT) : SHEET_ROW[density].row), [density, phone])
  // On a phone every product is a card of the screen's width; the columns stay for the desktop.
  const isFullWidthRow = useCallback((p: { rowNode: { data?: ReadinessGridRow } }) => isReadinessFooter(p.rowNode.data) || (phone && !!p.rowNode.data), [phone])
  const isServerSideGroup = useCallback((d: ReadinessGridRow) => !queryRef.current?.parent && canExpand(d), [])
  const getServerSideGroupKey = useCallback((d: ReadinessGridRow) => d.id, [])
  const getRowId = useCallback((p: { data: ReadinessGridRow; parentKeys?: string[] }) => readinessRowId(p.data, p.parentKeys), [])
  // Ticking, as on Products: a box per row, the header box ticks this page's rows (never rows not loaded), Space ticks
  // the focused row and Shift-click a range (AG's own). Not the family footer, not a family's own parent listing.
  const rowSelection = useMemo<NonNullable<ComponentProps<typeof NexusGrid<ReadinessGridRow>>['rowSelection']>>(
    () => ({
      mode: 'multiRow',
      checkboxes: true,
      headerCheckbox: false,
      enableClickSelection: false,
      isRowSelectable: (node) => isSelectableRow(node.data),
      hideDisabledCheckboxes: true,
    }),
    [],
  )
  const selectionColumnDef = useMemo(() => ({ width: gridGeometry.selectColW, maxWidth: gridGeometry.selectColW, resizable: false, headerComponent: PageRowsSelectionHeader }), [])
  /** Right-click a row: its ⋯ menu (on the chip under the pointer), then AG's own items (copy, export) below a rule. */
  const getContextMenuItems = useCallback((p: GetContextMenuItemsParams<ReadinessGridRow>) => {
    const defaults = (p.defaultItems ?? []) as (DefaultMenuItem | AgMenuItemDef<ReadinessGridRow>)[]
    const data = p.node?.data
    if (!data || isReadinessFooter(data)) return defaults
    const target = (p.event as { target?: EventTarget | null } | null | undefined)?.target
    const chip = target instanceof Element ? target.closest('[data-destination-key]')?.getAttribute('data-destination-key') ?? null : null
    const own = rowMenuRef.current(data, chip).map(agMenuItem)
    return defaults.length ? [...own, 'separator' as DefaultMenuItem, ...defaults] : own
  }, [])
  const bindViews = gridViews.bind
  const onGridReady = useCallback((e: GridReadyEvent<ReadinessGridRow>) => {
    gridApiRef.current = e.api
    setGridApi(e.api)
    bindViews(e.api)
    boundRef.current = true
  }, [bindViews])
  const onPaginationChanged = useCallback((e: { api: GridApi<ReadinessGridRow> }) => {
    const pageCount = Math.max(1, e.api.paginationGetTotalPages())
    const wanted = initialPageRef.current
    if (wanted && topLoadedRef.current) {
      initialPageRef.current = null
      if (wanted <= pageCount && wanted !== e.api.paginationGetCurrentPage() + 1) { e.api.paginationGoToPage(wanted - 1); return }
    }
    setPager({ page: e.api.paginationGetCurrentPage() + 1, pageCount })
  }, [])
  const onPage = useCallback((n: number) => gridApiRef.current?.paginationGoToPage(n - 1), [])
  const onPageSize = useCallback((n: number) => { if (isPageSize(n)) setQuery((q) => ({ ...q, pageSize: n, page: 1 })) }, [setQuery])
  /**
   * Step 4 — a header click or a column filter: AG has already started the read with it (`requestQuery`), so the
   * address only mirrors it (no purge), from page 1.
   */
  const mirrorGrid = useCallback((patch: (q: ReadinessPageQuery) => Partial<ReadinessPageQuery>) => {
    initialPageRef.current = null
    setQueryState((prev) => {
      if (!prev) return prev
      const next = withLock({ ...prev, ...patch(prev) })
      if (signatureOf(next) === signatureOf(prev)) return prev
      lastSignature.current = signatureOf(next)
      return { ...next, page: 1 }
    })
  }, [])
  const onSortChanged = useCallback((e: { api: GridApi<ReadinessGridRow> }) => {
    const model = sortModelOfGrid(e.api)
    mirrorGrid(() => sortFromModel(model))
    if (!e.api.isDestroyed()) e.api.paginationGoToPage(0)
  }, [mirrorGrid])
  const onFilterChanged = useCallback((e: { api: GridApi<ReadinessGridRow> }) => {
    const model = e.api.getFilterModel() as GridFilterModel
    mirrorGrid((q) => filtersFromModel(model, ownedRef.current, q))
    if (!e.api.isDestroyed()) e.api.paginationGoToPage(0)
    greyRows(e.api)
  }, [mirrorGrid])

  // ── Customise: the DS dialog over AG's column state ───────────
  const columns = useMemo(() => columnSetup(liveShown, scope, currencies, lock?.channel ?? null), [liveShown, scope, currencies, lock])
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [prefs, setPrefs] = useState<PreferencesValue>(() => columnSetup(liveAtMount, scope, [], lock?.channel ?? null).defaults)
  const openCustomise = useCallback(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) return
    setPrefs((current) => columnStateToPrefs(api.getColumnState(), current, columns.bridge))
    setPrefsOpen(true)
  }, [columns])
  const applyPrefs = useCallback((next: PreferencesValue) => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed()) return
    api.applyColumnState({ state: prefsToColumnState(next, columns.bridge), applyOrder: true })
    setPrefs(next)
  }, [columns])
  const resetColumns = useCallback(() => {
    // Next to the order and what is shown, a width a person dragged goes back too (the grid keeps a definition's width as `initialWidth`).
    gridApiRef.current?.resetColumnState()
    forgetMarketsWidth()
    setPrefs(columns.defaults)
  }, [columns, forgetMarketsWidth])
  const columnDialog = useMemo(() => ({ customise: openCustomise, reset: resetColumns }), [openCustomise, resetColumns])

  // ── Tiles ─────────────────────────────────────────────────────
  const state = query?.state ?? ''
  const liveTileFilters = useMemo(() => ({ live: query?.live ?? [], flags: query?.flags ?? [] }), [query?.live, query?.flags])
  const readinessNumbers = useMemo<NumberChip[]>(
    () =>
      rowReadinessTiles(liveShown).map((tile) => ({
        id: tile,
        label: tileLabel(tile),
        value: families ? tileCount(families.stats, tile) : null,
        hint: tile === 'all' ? 'Every listing: one product on one market' : `Listings: ${tileHint(tile)}`,
        tone: toneOfTile(tile),
        // One row (2026-10-26): All is lit only when no tile filters at all, and it clears the live tiles' filters too.
        pressed: tile === 'all' ? tileIsLit(state, 'all') && !anyLiveTileFilter(liveTileFilters) : tileIsLit(state, tile),
        onPress: () => setQuery((q) => (tile === 'all' ? withoutLiveTiles({ ...q, state: '', page: 1 }) : { ...q, state: stateForTile(q.state, tile), page: 1 })),
      })),
    [families, state, setQuery, liveShown, liveTileFilters],
  )
  // The live numbers count listings ON THE CHANNEL (the hint says it); a press toggles the live filter.
  const liveStats = families?.liveStats ?? null
  const liveNumbers = useMemo<NumberChip[]>(
    () =>
      liveStats
        ? ROW_LIVE_TILES.map((tile) => ({
          id: `live-${tile}`,
          label: liveTileLabel(tile),
          value: liveTileCount(liveStats, tile),
          hint: `${liveTileLabel(tile)}: ${LIVE_TILE_HINT}`,
          tone: liveTileTone(tile),
          pressed: liveTileIsLit(liveTileFilters, tile),
          onPress: () => setQuery((q) => withLiveTile(q, tile)),
        }))
        : [],
    [liveStats, liveTileFilters, setQuery],
  )
  // One row, as on Products (2026-10-26): All · Blocked · Warnings · Live · Errors; every other state is a filter.
  const numbers = useMemo(() => [...readinessNumbers, ...liveNumbers], [readinessNumbers, liveNumbers])

  // ── Translate ─────────────────────────────────────────────────
  const [translateOpen, setTranslateOpen] = useState(false)
  const translate = query ? translateScope(query) : null
  const noTranslate = !usePermission('ai.run'), noPublish = !usePermission('products.publish')
  const translateHeld = noTranslate ? TRANSLATE_PERMISSION_REASON : !translate ? 'Loading…' : !translate.ok ? translate.reason : families && families.total === 0 ? 'No products match these filters.' : null

  // ── The bulk bar (step 6): the destinations in scope, the bar, the row menu ──
  /** The page's destinations. One family's page reads members, which carry keys only: those seen this visit and the ticked rows' chips. */
  const destinationsShown = useMemo(() => {
    if (!query?.parent) return families?.destinations ?? []
    const seen = new Map(knownRef.current)
    for (const row of ticked.rows) for (const chip of row.chips) if (!seen.has(chip.destinationKey)) seen.set(chip.destinationKey, lookupRef.current(chip.destinationKey))
    return [...seen.values()]
  }, [query?.parent, families, ticked.rows])
  const bulkScope = useMemo(
    () => destinationsInScope(destinationsShown, { channel: query?.channel, marketplace: query?.marketplace, accountId: query?.accountId }),
    [destinationsShown, query?.channel, query?.marketplace, query?.accountId],
  )
  // The bar is the Products view's: in the Problems view (step 7) it stands aside and asks nothing (the ticks stay).
  const barSelection = query?.view === 'problems' && !query.parent ? EMPTY_SELECTION : selection
  const bulk = useListingsBulk({
    selection: barSelection, scope: bulkScope, lock, language: query?.language ?? '', clear: clearSelection,
    narrowed: { columnFilters: query ? columnFilterCount(query) : 0, problem: !!query?.problem },
  })
  const copyText = useCallback((text: string, what: string) => {
    const failed = (error: unknown) => toast(`Could not copy the ${what}: ${error instanceof Error ? error.message : String(error)}`, 'danger')
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) { failed(new Error('the browser does not allow it here')); return }
    navigator.clipboard.writeText(text).then(() => toast(`Copied the ${what}: ${text}`, 'success'), failed)
  }, [toast])
  const publishRow = bulk.publish
  rowMenuRef.current = (row, asked) => rowMenuItems(row, menuDestination(row, asked, openDestination(row)), {
    destination: (key) => lookupRef.current(key),
    openListing: (r, key) => cellContext.openListing(r, key, { tab: tabForChip(r.chips.find((c) => c.destinationKey === key)) }),
    edit: (r) => router.push(r.editorHref),
    // One row: the Publish window on that product, starting on the chip's destination.
    publish: (r, key) => publishRow([r.id], 1, key ? publishKeys([lookupRef.current(key)]) : []),
    publishHeld: noPublish ? PUBLISH_PERMISSION_REASON : null,
    copy: copyText,
  })

  // ── Export ▾ (step 4): a plain download of the result in view, with the page's filters and order ──
  const exportItems = useMemo<MenuItemDef[]>(() => {
    if (!query) return []
    const inView = families ? listingsInView(families.stats, query.state) : null
    const held = query.parent ? 'Export the list of families: one family’s own page is not a filter the export reads.' : !families ? 'Loading…' : null
    const ordered = query.sort && isDestinationSort(query.sort) && !destinationReady ? { ...query, sort: '' as const, dir: 'asc' as const } : query
    const workspaceId = WORKSPACES_ENABLED ? browserWorkspaceId() : null
    const item = (id: string, label: string, format: 'csv' | 'xlsx', level: 'listing' | 'family', rows: number | null, note: string): MenuItemDef => {
      const over = rows !== null && rows > READINESS_EXPORT_MAX_ROWS
      const reason = held ?? (over ? `${plural(rows!, 'row')}: at most ${READINESS_EXPORT_MAX_ROWS.toLocaleString('en')} at once. Narrow the filters first.` : null)
      return reason ? { id, label, disabled: true, description: reason } : { id, label, description: note, href: exportHref(backendUrl, ordered, format, level, workspaceId) }
    }
    const listings = inView === null ? 'the listings in view' : `the ${plural(inView, 'listing')} in view`
    return [
      item('csv', `CSV of ${listings}`, 'csv', 'listing', inView, 'One row per listing'),
      item('xlsx', `Excel of ${listings}`, 'xlsx', 'listing', inView, 'One row per listing'),
      { id: 'families', separator: true },
      item('csv-families', 'CSV, one row per family', 'csv', 'family', families?.total ?? null, scope === 'market' ? 'With its price, quantity and status here' : 'Readiness only: values across markets are not added up'),
      item('xlsx-families', 'Excel, one row per family', 'xlsx', 'family', families?.total ?? null, scope === 'market' ? 'With its price, quantity and status here' : 'Readiness only: values across markets are not added up'),
    ]
  }, [query, families, destinationReady, backendUrl, scope])
  // ── Live layer step 7: Products | Problems ────────────────────
  const [problemsPage, setProblemsPage] = useState<ReadinessProblemsPage | null>(null)
  const problemWords = useProblemWords(query)
  const problemsShown = query?.view === 'problems' && !query.parent
  const switchView = useCallback((view: string) => setQuery((q) => withView(q, view as ReadinessView)), [setQuery])
  const showProducts = useCallback((row: ReadinessProblemRow) => setQuery((q) => withProblem(q, row.id)), [setQuery])

  // ── Keys: the page's own, beside the grid's arrows and Space ──
  const searchRef = useRef<HTMLInputElement>(null)
  const refetch = useCallback(() => refreshGrid(REFRESH_ALL), [refreshGrid])
  const shortcuts = useMemo<GridShortcut[]>(() => [
    { key: '/', label: 'Search', run: () => { searchRef.current?.focus(); searchRef.current?.select() } },
    { key: 'r', label: 'Refresh', run: refetch },
    { key: 'Escape', label: 'Clear the ticks', run: clearSelection },
  ], [refetch, clearSelection])
  // Bound once the address is read: before that the page draws its loading frame and there is no host yet.
  useGridShortcuts(hostRef, shortcuts, { fromPage: true, enabled: query !== null })
  usePageKeys(KEY_HINTS)
  // A phone turns: the same rows become cards, or rows again.
  useEffect(() => { if (gridApi && !gridApi.isDestroyed()) gridApi.redrawRows() }, [gridApi, phone])

  const words = scopeWords(lock)
  const rowSize = SHEET_ROW[density]
  const loadingSheet = <LoadingSheet row={phone ? LISTING_CARD_HEIGHT : rowSize.row} header={phone ? 0 : rowSize.header} />
  if (!query) {
    return (
      <SheetPage band={<DetailHeader dense backAsChild={words.crumbs.length > 0} backLabel={words.crumbs.length ? <ScopeCrumbs crumbs={words.crumbs} /> : undefined} title={words.title} />}>
        <GridSheet className={sheetStyles.sheet} density={density} footer={<GridSheetFooter count="Reading…" touch={phone} />}>{loadingSheet}</GridSheet>
      </SheetPage>
    )
  }

  const subtitle = query.parent
    ? members
      ? `${plural(members.variantCount, 'variation')}${family?.sku ? ` of ${family.sku}` : ''} · listing readiness`
      : words.title
    : families
      ? `${lockedKeys(lock).includes('marketplace') ? plural(families.listingCount, 'listing') : `${plural(families.listingCount, 'listing')} on ${plural(marketCount(families.destinations), 'market')}`}${checkedWords(families.checked, now)}`
      : 'Reading the listings…'
  const count = query.parent ? (
    // Rows, as on the top level: the parent's own listing and its variations are all products.
    <span><b>{members ? members.total.toLocaleString('en') : '…'}</b> {members?.total === 1 ? 'product' : 'products'}</span>
  ) : (
    <span>
      <b>{families ? families.total.toLocaleString('en') : '…'}</b> {families?.total === 1 ? 'product' : 'products'}
      {' · '}
      <b>{families ? listingsInView(families.stats, query.state).toLocaleString('en') : '…'}</b> listings
    </span>
  )
  // Live layer step 7: the Problems view counts problems.
  const problemsCount = problemsCountWords(problemsPage)
  const notFound = query.parent ? null : notFoundWords(families?.search)
  const stateChip = query.parent && query.state ? (query.state === 'notChecked' ? NOT_CHECKED_LABEL : tileLabel(query.state)) : null
  // One family's page: the page it came from is one more crumb, the way back to every product.
  const crumbs = query.parent ? [...words.crumbs, { label: words.title, href: lock ? readinessPath(lock) : '/listings' }] : words.crumbs
  const filterCount = activeFilterCount(query)
  const total = query.parent ? members?.total : families?.total
  const showAll = () => { searchDirty.current = false; setSearchDraft(''); setQuery((q) => ({ ...withoutFilters(q), q: '', state: '', live: [], flags: [], selector: null, problem: '', page: 1 })) }

  // Products | Problems | Not listed yet (2026-12-24): the pages of Listings as tabs in the band; one family's own page has none.
  // The first two are two views of this page, so their query stays; the third is `../_missing/MissingClient.tsx`.
  const pageTabs = !query.parent && (
    <ListingsTabs scope={lock} active={query.view === 'problems' ? 'problems' : 'products'} base={lock ? readinessPath(lock) : '/listings'}
      onStay={(id) => { if (id !== 'products' && id !== 'problems') return false; switchView(id); return true }} />
  )
  const viewsMenu = <GridViewsMenu views={gridViews} />
  // A phone: the title and the view switch fill the band, so the other pages and files stand beside Views.
  const phoneMenu = (
    <Menu align="right" label={<MoreHorizontal size={16} aria-hidden />} triggerProps={{ className: 'nds-btn sm icon', 'aria-label': 'Translate, export and more' }} items={[
      { id: 'translate', label: 'Translate filtered products…', disabled: !!translateHeld, description: translateHeld ?? undefined, onSelect: () => setTranslateOpen(true) },
      { id: 'history', label: 'Publish history', onSelect: () => router.push('/listings/publish-status') },
      { id: 'rule', separator: true },
      ...exportItems,
      ...(lock?.channel === 'EBAY' ? [{ id: 'ebay', separator: true }, ...ebayTools(lock)] : []),
    ]} />
  )
  const band = (
    <DetailHeader
      dense
      backAsChild={crumbs.length > 0}
      backLabel={crumbs.length ? <ScopeCrumbs crumbs={crumbs} /> : undefined}
      title={query.parent ? familyName : words.title}
      tabs={pageTabs || undefined}
      meta={phone || pageTabs ? undefined : <span className={styles.bandMeta} title={subtitle}>{subtitle}</span>}
      status={!phone && <LiveNote updatedAt={readAt} live={streamsEnabled()} failed={!!listError} reading={updating} onRefresh={refetch} />}
      actions={phone ? undefined : (
        <>
          <Button size="sm" heldReason={translateHeld} onClick={() => setTranslateOpen(true)}>Translate…</Button>
          <Button asChild size="sm"><Link href="/listings/publish-status"><History size={13} /> Publish history</Link></Button>
          <Menu align="right" label={<><Download size={13} aria-hidden /> Export <ChevronDown size={13} aria-hidden /></>} items={exportItems} triggerProps={{ className: 'nds-btn sm' }} />
          {lock?.channel === 'EBAY' && (
            <Menu align="right" label={<>eBay tools <ChevronDown size={13} aria-hidden /></>} items={ebayTools(lock)} triggerProps={{ className: 'nds-btn sm' }} />
          )}
        </>
      )}
    />
  )

  const searchBox = (
    <GridSearchSlot compact={!phone}>
      <Input
        ref={searchRef}
        type="search"
        size="sm"
        touch={phone}
        leadingIcon={<Search size={13} aria-hidden />}
        // With the live layer the search also finds channel ids, and many SKUs pasted at once.
        placeholder={searchWords(liveShown, lock?.channel).placeholder}
        aria-label={searchWords(liveShown, lock?.channel).label}
        value={searchDraft}
        onChange={(e) => { searchDirty.current = true; setSearchDraft(e.target.value) }}
      />
    </GridSearchSlot>
  )
  const viewTools = (
    <>
      {!phone && <DensityControl value={density} onChange={setDensity} />}
      {!phone && (
        <Button size="sm" onClick={openCustomise} heldReason={problemsShown ? 'Customise sets the Products columns. Switch to Products first.' : gridApi ? null : 'The grid is still loading.'}>
          <SlidersHorizontal size={13} /> Customise
        </Button>
      )}
      {!phone && viewsMenu}
    </>
  )
  const scopeChips = (query.selector || query.parent || query.problem) ? (
    <span role="group" aria-label="This page shows only" className={styles.scope}>
      {query.selector && (
        <TokenChip onRemove={() => setQuery((q) => ({ ...q, selector: null, page: 1 }))} removeLabel={`Show every product, not only ${selectorChipText(query.selector)}`}>
          {selectorChipText(query.selector)}
        </TokenChip>
      )}
      {query.parent && (
        <TokenChip onRemove={() => setQuery((q) => ({ ...q, parent: '', page: 1 }))} removeLabel={`Show every family, not only ${familyName}`}>
          {family?.sku || familyName}
        </TokenChip>
      )}
      {/* Live layer step 7: Show products' problem. */}
      {query.problem && problemWords && (
        <TokenChip onRemove={() => setQuery((q) => ({ ...q, problem: '', page: 1 }))} removeLabel={`Show every product, not only ${problemWords}`}>
          {problemWords}
        </TokenChip>
      )}
      {stateChip && (
        <TokenChip onRemove={() => setQuery((q) => ({ ...q, state: '', page: 1 }))} removeLabel={`Show every state, not only ${stateChip}`}>
          {stateChip}
        </TokenChip>
      )}
    </span>
  ) : undefined

  const notices = (optionsError || languages.error || notFound) ? (
    <>
      {(optionsError || languages.error) && <Banner tone="warning">The filter lists could not load: {optionsError || languages.error}</Banner>}
      {/* Pasted terms that matched nothing ("3 of 40 not found: …"). */}
      {notFound && <Banner tone="warning">{notFound}</Banner>}
    </>
  ) : null

  const emptyState = listError && !listError.kept ? (
    // A failed read is not an empty result and not a slow one.
    <EmptyState icon={<AlertTriangle size={20} />} title="Could not load the listings" description={readFailure(listError.message).page} action={<Button size="sm" onClick={refetch}>Try again</Button>} />
  ) : query.q || filterCount > 0 || query.state || scopeChips || anyLiveTileFilter(liveTileFilters) ? (
    <EmptyState title={query.q ? `Nothing found for “${query.q}”` : 'No products match'} description={query.q ? 'The search reads SKUs, names and the ids on the channels.' : 'Take a filter off to see more.'}
      action={<Button size="sm" onClick={showAll}>Show all products</Button>} />
  ) : <EmptyState title="No listings yet" description="A product appears here as soon as it exists in Products." action={<Button asChild size="sm"><Link href="/products">Open Products</Link></Button>} />

  const shortNote = liveShown ? 'On the channel: what Nexus last sent or read, not a fresh read' : 'Readiness reflects saved information'
  const note = liveShown
    ? 'On the channel is what Nexus last sent to or read from each channel, not a fresh read. Readiness reflects saved information. Publishing runs its own checks before anything is sent.'
    : 'Readiness reflects saved information. Publishing runs its own checks before anything is sent.'
  const footCount = (
    <span className={styles.foot}>
      {listError?.kept ? (
        // The old rows stay; the strip says what failed, since when they are old, and asks again.
        <span className={styles.footError} role="alert">
          <AlertTriangle size={13} aria-hidden /> {phone ? null : `${readFailure(listError.message).strip} `}{phone ? 'Rows' : 'These rows are'} from {listError.before ? 'before your change' : readTime(readAt)}{phone ? '' : '.'}
          {!(phone && isSilence(listError.message)) && <Button size="xs" onClick={refetch}>Try again</Button>}
        </span>
      ) : problemsShown ? <span><b>{problemsCount.shown}</b> {problemsCount.unit}</span> : count}
      {!phone && !listError?.kept && <span className={styles.footNote} title={note}>{shortNote}</span>}
    </span>
  )

  return (
    <SheetPage band={<div className={tabsBand.band}>{band}</div>} notices={notices}>
      <div ref={hostRef} className={styles.host}>
        <GridSheet
          className={sheetStyles.sheet}
          density={density}
          toolbar={(
            <>
              {bulk.actions && !problemsShown ? (
                // Ticked rows: one bar in the same place, with what the action reaches and every action in sight.
                <div className={styles.selecting}><GridToolbar count={bulk.count}>{bulk.actions}</GridToolbar></div>
              ) : (
                <GridToolbar right={viewTools}>
                  {searchBox}
                  {/* One family's page reads its members only; the numbers count the whole result, so they stand aside there. */}
                  {!query.parent && <NumberChips chips={numbers} label="Numbers that filter" />}
                </GridToolbar>
              )}
              <FilterChipRow dimensions={filterDimensions} activeCount={filterCount} onClear={() => setQuery(withoutFilters)} lead={scopeChips} end={phone && <>{viewsMenu}{phoneMenu}</>} />
            </>
          )}
          footer={(
            <GridSheetFooter count={footCount} hints={KEY_HINTS} touch={phone}
              pager={problemsShown ? null : { page: pager.page, pageCount: pager.pageCount, pageSize: query.pageSize, pageSizes: READINESS_PAGE_SIZES, onPage, onPageSize }} />
          )}
        >
          {/* The grid, the DS Thumbnail and the cells follow this one density. */}
          <GridDensityProvider value={density}>
            {/* Live layer step 7: in the Problems view the Products grid stays mounted, off stage. */}
            <div className={problemsShown ? problemsStyles.offstage : `${sheetStyles.body} ${listError?.before ? styles.rowsBefore : ''}`} aria-hidden={problemsShown || undefined}>
              <NexusGrid<ReadinessGridRow>
                className={sheetStyles.cards}
                fill
                getContextMenuItems={getContextMenuItems}
                density={density}
                rows="media"
                // No `rowHeight`: AG resets every row on its change, and says that makes no sense while Markets measures them.
                headerHeight={phone ? 0 : rowSize.header}
                getRowHeight={getRowHeight}
                isFullWidthRow={isFullWidthRow}
                fullWidthCellRenderer={ListingFullWidthRow}
                suppressCellFocus={false}
                pagination
                paginationPageSize={query.pageSize}
                // The footer below is the page-size control; AG's own selector is off.
                paginationPageSizeSelector={false}
                suppressPaginationPanel
                onPaginationChanged={onPaginationChanged}
                onSortChanged={onSortChanged}
                onFilterChanged={onFilterChanged}
                // The server sorts by one column (step 4): a shift-click replaces the sort, it does not add one.
                suppressMultiSort
                rowModelType="serverSide"
                serverSideDatasource={datasource}
                // One AG block is one API page (50 / 100 / 200).
                cacheBlockSize={query.pageSize}
                // Grey rows at the right height while the first block, or a new filter's, is on its way.
                serverSideInitialRowCount={LOADING_ROWS}
                loadingCellRenderer={LoadingRow}
                getRowId={getRowId}
                onGridReady={onGridReady}
                onGridSizeChanged={fitMarkets}
                onFirstDataRendered={fitMarkets}
                onDisplayedColumnsChanged={fitMarkets}
                onColumnResized={onColumnResized}
                onModelUpdated={onModelUpdated}
                treeData
                flatTree
                isServerSideGroup={isServerSideGroup}
                getServerSideGroupKey={getServerSideGroupKey}
                maintainColumnOrder
                autoGroupColumnDef={autoGroupColumnDef}
                columnDefs={columnDefs}
                columnDialog={columnDialog}
                context={cellContext}
                selectionColumnDef={selectionColumnDef}
                rowSelection={rowSelection}
                onSelectionChanged={onSelectionChanged}
                onStoreRefreshed={onStoreRefreshed}
                initialState={initialState}
                suppressOverlays={NO_AG_OVERLAYS}
              />
              {/* The page's own words, and they follow it: what failed, what was searched, how to get back. */}
              {(total === 0 || (listError && !listError.kept)) && !updating && <div className={sheetStyles.empty}>{emptyState}</div>}
            </div>
            {problemsShown && (
              <div className={`${sheetStyles.body} ${styles.problems}`}>
                <ProblemsView query={query} refreshKey={problemsTick} density={density} onLoaded={setProblemsPage} onShowProducts={showProducts} />
              </div>
            )}
          </GridDensityProvider>
        </GridSheet>
      </div>

      {prefsOpen && (
        <PreferencesModal
          open={prefsOpen}
          onClose={() => setPrefsOpen(false)}
          title="Customise columns"
          value={prefs}
          onConfirm={applyPrefs}
          allColumns={columns.specs}
          defaultVisible={columns.defaults.visibleColumns}
          pageSizeChoices={NO_CHOICES}
          sortFieldOptions={NO_SORT_OPTIONS}
          showSticky={false}
        />
      )}

      {target && (
        <ListingDialog
          open
          // A fix saved elsewhere arrives as a live event. Closing returns the focus to the chip or button that opened it.
          onClose={closeWindow}
          productId={target.productId}
          family={target.family}
          destinationKey={target.destinationKey}
          destinations={target.destinations}
          onDestination={(key) => setTarget((t) => (t ? { ...t, destinationKey: key, listingId: null } : t))}
          tab={target.tab}
          onTab={(tab) => setTarget((t) => (t ? { ...t, tab } : t))}
          query={apiFilterParams(query)}
          productName={target.productName}
          listingId={target.listingId}
          nav={nav}
          returnFocusTo={returnFocus}
        />
      )}

      {bulk.dialogs}

      {translate?.ok && (
        <TranslateDialog open={translateOpen} onClose={() => setTranslateOpen(false)} language={query.language} scope={{ kind: 'readiness', query: translate.query }} />
      )}
    </SheetPage>
  )
}

/**
 * The DS ToastProvider for this subtree (the views menu reports through it), as on Products. `lock`: a store page's
 * store and market (`readinessScope.ts`); none on `/listings`.
 */
export function ListingReadinessClient({ lock = null }: { lock?: ReadinessLock | null }) {
  return (
    <ToastProvider>
      <ListingReadinessInner lock={lock} />
    </ToastProvider>
  )
}
