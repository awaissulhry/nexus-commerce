'use client'

/**
 * ISR v2 ST-13 — Stock › Stock sync (`/fulfillment/stock/sync-control`; boards S13, S13a, S13P, S13s). A sheet page in
 * the Stock frame:
 *
 *   Header   "Stock sync", the board's subtitle; right: Excel round trip, "Updated 10:42 · live", Refresh
 *   Tabs     Overview · Routes & policies (n) · Push health (n) · Drift (n) · History — `?tab=`
 *   Overview held banners (one per held policy, Release…), the channel cards, the Numbers fold (the 8 old tiles), the
 *            action result, the eBay-zero refusal, then the grid: Products | Listings (`?view=`), search, Channel / Market
 *            / Mode chips, More filters (Lane, Family), Drift only, Clear, Columns, Export CSV; the bulk bar while rows
 *            are ticked; the footer with 25 · 50 · 100 · 200 · 500 rows
 *   Routes   ST-14 (board S16): how the number is chosen, channel policies, location routes, Sells from per market,
 *            Shopify mirror, shared pool (SyncRoutes)
 *   History  ST-14 (board S18): the audit, server paged (SyncHistory)
 *   Excel    ST-14 (board S18b): `?excel=1`, the round trip on the preview id (SyncExcel)
 *   Push health ST-15 (board S19): the control tower's push status per SKU and channel, alerts, Retry failed (SyncPush)
 *   Drift    ST-15 (board S19b): channel reports (Apply held, O8), pool drift, your upload vs pool (SyncDrift)
 *
 * Every rule of the old page holds (ST-1 §2.1–2.4): Amazon EU 409 → one confirm, resent with expandEuAligned; eBay zero
 * refused in a banner; FBA and Inactive rows cannot be ticked; ticks survive paging; switching view clears them; a
 * product action covers only the rows the filters show (scope sent, the confirm says it); a PARTIAL keeps the ticks; the
 * end-time dialog (No end / At a date and time); a read every 30 s, on focus and on listing events, a stale answer dropped.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, FileSpreadsheet, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Disclosure, EmptyState, Menu, MetricStrip, Tabs, useNarrow, type Metric } from '@/design-system/components'
import { DataGrid } from '@/design-system/grid/datagrid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridDensityToggle, GridSheetFooter, csvFileName, downloadCsv, toCsv, type ColDef, type GridDensityName, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill, SegmentedControl } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { usePageRouter } from '../../_area/pageRouter'
import { needsPermission } from '../../_lib/heldWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { useChildRows } from '../../_ui/table/useChildRows'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { StockFrame } from '../_shell/StockShell'
import { stockHref } from '../_lib/stockRoutes'
import { Tip } from '../sync-control/SyncTip'
import { END_TIME_ACTIONS } from '../sync-control/SyncActionDialog'
import {
  ACTION_HELP, BULK_ACTIONS, CONTROL_HELP, DENSITY_SIZE, MODE_LABEL, QUANTITY_CHANNELS, actionLabel, marketFilterOptions,
  type Mode,
} from '../sync-control/sync-control-shared'
import { BufferField, BulkBar, ProblemBanner, useSyncRun, type PreparedAction } from './SyncActions'
import { ChannelTable, HeldBanners, NumbersFold } from './SyncChannels'
import { SyncExcel } from './SyncExcel'
import { SyncHistory } from './SyncHistory'
import { SyncRoutes } from './SyncRoutes'
import { SyncPush } from './SyncPush'
import { SyncDrift } from './SyncDrift'
import { usePolicyDialog } from './SyncRulesDialogs'
import { listingsInScope, type PolicyAsk } from './syncRulesModel'
import type { AuditFacets, AuditPage } from './syncHistoryModel'
import {
  LISTING_COLUMNS, LISTING_COLUMN_KEYS, ModeBar, ModePill, modeNote, PRODUCT_COLUMN_KEYS, productColumns, productRowHref, productRowName, productRowTickable, productRows, type ProductRow,
} from './syncColumns'
import {
  OLD_PAGES, STOCK_NAV_COUNTS_URL, SYNC_OVERVIEW_URL, auditFacetsUrl, auditUrl, productsUrl, readAllRows,
} from './syncApi'
import {
  ROW_NOT_TICKABLE, actionTargets, channelCards, channelWord, driftCount, familyOptions, filterListingRows,
  heldBanners, inStockWords, listingConfirmWords, listingName, listingRowKey, listingTickWords, marketCode, modeWords, numbersTiles,
  productConfirmWords, productTickWords, readProductTicks, rowTickable, sortListingRows, syncTotal, tickedAmazonRows, tickedIds, tickedListings,
  type ChannelCard, type HeldBanner, type ProductsPage, type Row, type SyncOverview,
} from './syncModel'
import {
  DEFAULT_SYNC_PAGE_SIZE, DEFAULT_SYNC_PARAMS, SYNC_LANES, SYNC_PAGE_SIZES, SYNC_TABS, clearedSyncFilters, hasProductScope, parseSyncParams, productScope,
  serializeSyncParams, serverFilterQuery, syncFiltersOn, type SyncLane, type SyncParams, type SyncTab, type SyncView,
} from './syncParams'
import s from './sync.module.css'

const PATH = stockHref('syncControl')
const TITLE = 'Stock sync'
const SUBTITLE = 'What each channel shows for every listing, where the number comes from, and the switches that stop it. It never stops selling.'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'listing.updated', 'product.updated', 'product.created', 'listing.created', 'product.deleted', 'listing.deleted']
const LANE_HELD = 'Lane narrows what you see, not what a product action covers: switch to Listings to act on one lane.'
const TAB_WORDS: Record<SyncTab, string> = { overview: 'Overview', routes: 'Routes & policies', push: 'Push health', drift: 'Drift', history: 'History' }
const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Clear the ticks' }]
const MODES = Object.keys(MODE_LABEL) as Mode[]
const LANE_WORDS: Record<SyncLane, string> = { LISTING: 'Listing', SHARED: 'Shared' }
const LISTING_KEY = listingRowKey
const PRODUCT_KEY = (r: ProductRow) => r.key
const HAS_VARIANTS = (r: ProductRow) => r.kids.length > 0
const VARIANTS_OF = (r: ProductRow) => r.kids
const VARIANT_WORDS = (r: ProductRow) => `${r.kids.length} ${r.kids.length === 1 ? 'variant' : 'variants'}`
const FBA_ONLY = 'Amazon-managed (FBA) — no non-FBA listings to act on'

/** Every row of the business, read 500 at a time: every 30 s, on focus, on listing events; a stale answer is dropped. */
function useAllRows(enabled: boolean) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const seq = useRef(0)
  const abort = useRef<AbortController | null>(null)
  const read = useCallback(async () => {
    if (!enabled) return
    const mine = ++seq.current
    abort.current?.abort()
    const ctl = new AbortController()
    abort.current = ctl
    setLoading(true)
    try {
      const out = await readAllRows(ctl.signal)
      if (mine !== seq.current) return
      setRows(out.rows)
      setError(null)
      setUpdatedAt(Date.now())
    } catch (e) {
      if (mine !== seq.current || ctl.signal.aborted) return
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [enabled])
  const debounce = useRef<number | null>(null)
  const soon = useCallback(() => {
    if (debounce.current) window.clearTimeout(debounce.current)
    debounce.current = window.setTimeout(() => { debounce.current = null; void read() }, 200)
  }, [read])
  useInvalidationChannel(INVALIDATE, soon)
  useEffect(() => {
    void read()
    const t = window.setInterval(() => { if (!document.hidden) void read() }, 30_000)
    const onVis = () => { if (!document.hidden) soon() }
    document.addEventListener('visibilitychange', onVis)
    window.addEventListener('focus', onVis)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', onVis)
      window.removeEventListener('focus', onVis)
      if (debounce.current) window.clearTimeout(debounce.current)
      abort.current?.abort()
    }
  }, [read, soon])
  return { rows, error, loading, updatedAt, refresh: read }
}

export function SyncScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading'
    ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'change stock sync')
  const noWrite = authStatus === 'authed' && !has('inventory.adjust')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseSyncParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: SyncParams) => SyncParams, push = false) => {
    const next = serializeSyncParams(update(stateRef.current))
    if (next === queryRef.current) return
    const href = next ? `${PATH}?${next}` : PATH
    if (push) router.push(href, { scroll: false })
    else router.replace(href, { scroll: false })
  }, [router])
  const tabHref = useCallback((tab: SyncTab) => {
    const next = serializeSyncParams({ ...stateRef.current, tab, excel: false, master: '', page: 1, pageSize: DEFAULT_SYNC_PAGE_SIZE })
    return next ? `${PATH}?${next}` : PATH
  }, [])
  const historyHref = useCallback((scope: SyncParams['scope']) => `${PATH}?${serializeSyncParams({ ...DEFAULT_SYNC_PARAMS, tab: 'history', scope })}`, [])

  // The search box: typed now, in the address 250 ms later (back to page 1).
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 250)
    return () => window.clearTimeout(t)
  }, [draft, setState])

  // ── Reads ──
  const { connected } = useListingEvents()
  const overview = usePolledList<SyncOverview>({ url: canView ? SYNC_OVERVIEW_URL : null, invalidationTypes: INVALIDATE })
  const nav = usePolledList<{ pushFailures?: number | null }>({ url: canView ? STOCK_NAV_COUNTS_URL : null, intervalMs: 60_000 })
  const all = useAllRows(canView)
  const filterQuery = useMemo(() => serverFilterQuery(state), [state])
  const productsOn = canView && state.tab === 'overview' && state.view === 'products' && !state.excel
  const products = usePolledList<ProductsPage>({
    url: productsOn ? productsUrl(filterQuery, state.page, state.pageSize) : null,
    invalidationTypes: INVALIDATE,
  })
  const audit = usePolledList<AuditPage>({
    url: canView && state.tab === 'history' && !state.excel ? auditUrl(state, state.page, state.pageSize) : null,
    intervalMs: 30_000,
    invalidationTypes: INVALIDATE,
  })
  const auditFacets = usePolledList<AuditFacets>({
    url: canView && state.tab === 'history' && !state.excel ? auditFacetsUrl(state) : null,
    intervalMs: 60_000,
    invalidationTypes: INVALIDATE,
  })
  const reading = overview.loading || all.loading || products.loading || audit.loading
  const [refreshTick, setRefreshTick] = useState(0)
  const refreshAll = useCallback(() => { overview.refetch(); nav.refetch(); void all.refresh(); products.refetch(); audit.refetch(); auditFacets.refetch(); setRefreshTick((n) => n + 1) }, [overview, nav, all, products, audit, auditFacets])
  const updatedAt = Math.max(overview.lastFetchedAt ?? 0, all.updatedAt ?? 0) || null
  const refreshFailed = (!!overview.error && !!overview.data) || (!!all.error && !!all.rows) || (!!products.error && !!products.data)

  // ── Derived ──
  const allRows = useMemo(() => all.rows ?? [], [all.rows])
  const policies = overview.data?.policies ?? []
  const policyRows = overview.data?.policyRows ?? policies.filter((p) => p.pushesPaused || p.newListingDefaultMode !== 'FOLLOW')
  const cards = useMemo(() => channelCards(allRows, policyRows), [allRows, policyRows])
  const banners = useMemo(() => heldBanners(policyRows, allRows, overview.data?.audit ?? []), [policyRows, allRows, overview.data])
  const tiles = useMemo(() => numbersTiles(overview.data?.summary), [overview.data])
  const drift = useMemo(() => (all.rows ? driftCount(all.rows) : null), [all.rows])
  const tabCounts: Record<SyncTab, number | null> = {
    overview: null,
    routes: overview.data?.summary.policies ?? null,
    push: nav.data?.pushFailures ?? null,
    drift,
    history: null,
  }

  // Listings view: every row, filtered and paged here (the server cannot filter Lane).
  const listingRows = useMemo(() => sortListingRows(filterListingRows(allRows, state)), [allRows, state])
  const listingPage = useMemo(() => listingRows.slice((state.page - 1) * state.pageSize, state.page * state.pageSize), [listingRows, state.page, state.pageSize])
  // Products view: the server's page, narrowed by Family and Lane here (the old Family filter was the page's too).
  const productList = useMemo(() => {
    const list = products.data?.products ?? []
    return list.filter((p) => (!state.family || p.family?.code === state.family) &&
      (!state.lanes.length || p.children.some((c) => state.lanes.includes(c.lane))))
  }, [products.data, state.family, state.lanes])
  const productTotal = state.family || state.lanes.length ? productList.length : products.data?.total ?? null
  const families = useMemo(() => familyOptions(products.data?.products ?? []), [products.data])
  const pRows = useMemo(() => productRows(productList), [productList])
  const tree = useChildRows<ProductRow>({ rows: pRows, rowId: PRODUCT_KEY, hasChildren: HAS_VARIANTS, childrenOf: VARIANTS_OF, linesWords: VARIANT_WORDS, nameOf: productRowName })
  const pColumns = useMemo(() => productColumns(tree.control), [tree.control])

  // ── Ticks ──
  const [listingSel, setListingSel] = useState<Map<string, Row>>(new Map())
  const [productSel, setProductSel] = useState<Set<string>>(new Set())
  const listingKeys = useMemo(() => new Set(listingSel.keys()), [listingSel])
  // A ticked product covers its variants: a variant ticked under it counts, and is sent, once.
  const productTicks = useMemo(() => readProductTicks(productSel), [productSel])
  const clearTicks = useCallback(() => { setListingSel(new Map()); setProductSel(new Set()) }, [])
  // Switching view clears the ticks; in Products, a search or a family change clears them (they narrow the list, not the
  // action's scope, so a hidden tick could still be acted on).
  const lastView = useRef(state.view)
  useEffect(() => { if (lastView.current !== state.view) { lastView.current = state.view; clearTicks() } }, [state.view, clearTicks])
  const lastNarrow = useRef(`${state.q}|${state.family}`)
  useEffect(() => {
    const now = `${state.q}|${state.family}`
    if (lastNarrow.current !== now) { lastNarrow.current = now; setProductSel(new Set()) }
  }, [state.q, state.family])
  const onListingTicks = useCallback((next: Set<string>) => {
    setListingSel((prev) => {
      const map = new Map<string, Row>()
      for (const k of next) {
        const row = prev.get(k) ?? listingPage.find((r) => LISTING_KEY(r) === k)
        if (row) map.set(k, row)
      }
      return map
    })
  }, [listingPage])
  // "14 of their 40 listings": the unfiltered count of the ticked products, read only while a scope narrows them.
  const scoped = hasProductScope(state)
  const fullRead = usePolledList<ProductsPage>({
    url: productsOn && scoped && productSel.size > 0 ? productsUrl(serverFilterQuery({ ...state, channels: [], markets: [], modes: [], drift: false }), 1, 500) : null,
    intervalMs: 0,
  })
  const tickedShown = tickedListings(productTicks, products.data?.products ?? [])
  const tickedAll = !scoped ? tickedShown : fullRead.data
    ? tickedListings(productTicks, fullRead.data.products)
    : null
  const tickCount = state.view === 'products' ? productTicks.products.length + productTicks.variants.length : listingSel.size

  // ── Actions (SyncActions: the confirm, the end-time and EU dialogs, the answer) ──
  const prepare = useCallback((action: string, opts: { buffer?: number }): PreparedAction | string => {
    const f = stateRef.current
    if (f.view === 'products') {
      if (productSel.size === 0) return 'Select one or more products or variants first.'
      const masterIds = tickedIds(productTicks, products.data?.products ?? [])
      return { ...productConfirmWords(action, productTicks.products.length, f, productTicks.variants.length, tickedAmazonRows(productTicks, products.data?.products ?? [])), body: { action, masterIds, buffer: opts.buffer, scope: productScope(f) } }
    }
    const t = actionTargets([...listingSel.values()], action)
    if (t.listingCount + t.sharedCount === 0) return `No eligible rows for ${actionLabel(action)}.`
    return {
      ...listingConfirmWords(action, t),
      allowQuantity: action === 'PIN' && t.listingCount === 0 && t.sharedCount > 0,
      body: { action, buffer: opts.buffer, listings: t.listings, memberships: t.memberships },
    }
  }, [productSel, productTicks, products.data, listingSel])
  const { run, busy, notice, setNotice, problem, setProblem, lastRun, dialogs: actionDialogs } = useSyncRun({ prepare, clearTicks, refresh: refreshAll, source: 'stock-sync', rows: allRows })
  const { save: savePolicy, dialog: policyDialog, busy: policyBusy } = usePolicyDialog({ notify: setNotice, onSaved: refreshAll })
  const policyAsk = useCallback((channel: string, marketplace: string, channelConnectionId: string | null | undefined, patch: PolicyAsk['patch']): PolicyAsk => ({
    channel, marketplace, channelConnectionId: channelConnectionId ?? null, patch,
    listings: all.rows ? listingsInScope(all.rows, channel, marketplace, channelConnectionId) : null,
  }), [all.rows])

  const laneHeld = state.view === 'products' && state.lanes.length > 0 ? LANE_HELD : null
  const actionHeld = writeHeld ?? laneHeld ?? (busy ? 'Working…' : null)
  const switchHeld = writeHeld ?? (busy || policyBusy ? 'Working…' : null)
  const releaseBanner = useCallback((b: HeldBanner) => savePolicy(policyAsk(b.policy.channel, b.policy.marketplace, b.policy.channelConnectionId, { pushesPaused: false })), [savePolicy, policyAsk])
  const holdChannel = useCallback((c: ChannelCard) => savePolicy(policyAsk(c.channel, '*', null, { pushesPaused: true })), [savePolicy, policyAsk])
  const releaseChannel = useCallback((c: ChannelCard) => savePolicy(policyAsk(c.channel, '*', null, { pushesPaused: false })), [savePolicy, policyAsk])

  // ── Keys: / search · r refresh · Esc clear the ticks ──
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === '/' && !typing && (stateRef.current.tab === 'overview' || stateRef.current.tab === 'history')) { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'r' && !typing) { e.preventDefault(); refreshAll() }
      else if (e.key === 'Escape' && !typing && tickCount > 0) clearTicks()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [refreshAll, clearTicks, tickCount])
  usePageKeys(!phone && state.tab === 'overview' && !state.excel ? KEY_HINTS : null)

  // ── Columns + density (one dialog, Addendum 1) ──
  const [colsOpen, setColsOpen] = useState(false)
  const [density, setDensity] = useState<GridDensityName>('cozy')
  const [draftDensity, setDraftDensity] = useState<GridDensityName>('cozy')
  const [shownListing, setShownListing] = useState<string[]>(LISTING_COLUMN_KEYS)
  const [shownProduct, setShownProduct] = useState<string[]>(PRODUCT_COLUMN_KEYS)
  const listingCols = useMemo(() => shownListing.map((k) => LISTING_COLUMNS.find((c) => c.key === k)!).filter(Boolean), [shownListing])
  const productCols = useMemo(() => shownProduct.map((k) => pColumns.find((c) => c.key === k)!).filter(Boolean), [shownProduct, pColumns])

  const exportCsv = useCallback(() => {
    const filtered = syncFiltersOn(stateRef.current) > 0
    if (stateRef.current.view === 'listings') {
      downloadCsv(csvFileName('stock-sync-listings', { filtered }), toCsv(listingRows, [
        { header: 'SKU', value: (r) => r.sku }, { header: 'Item id', value: (r) => r.itemId ?? '' },
        { header: 'Channel', value: (r) => channelWord(r.channel) }, { header: 'Market', value: (r) => marketCode(r.marketplace) },
        { header: 'Lane', value: (r) => LANE_WORDS[r.lane] }, { header: 'Mode', value: (r) => MODE_LABEL[r.mode] },
        { header: 'Intended', value: (r) => (r.mode === 'FBA' ? '' : r.intendedQty) }, { header: 'Live', value: (r) => (r.mode === 'FBA' ? '' : r.liveQty) },
        { header: 'Buffer', value: (r) => (r.mode === 'FBA' ? '' : r.buffer) }, { header: 'Routed from', value: (r) => (r.mode === 'FBA' ? 'Amazon-managed' : r.routedLocations.join(', ')) },
      ]))
    } else {
      downloadCsv(csvFileName('stock-sync-products', { filtered }), toCsv(productList, [
        { header: 'Product', value: (p) => p.name }, { header: 'SKU', value: (p) => p.sku }, { header: 'Family', value: (p) => p.family?.label ?? '' },
        { header: 'Variants', value: (p) => p.variantCount }, { header: 'Listings', value: (p) => p.listingCount }, { header: 'Channels', value: (p) => p.rollup.channels.length },
        { header: 'Sync rollup', value: (p) => modeWords(p.rollup.modeCounts) }, { header: 'In stock', value: (p) => inStockWords(p) },
        { header: 'Drift', value: (p) => p.rollup.driftCount }, { header: 'Buffer (max)', value: (p) => p.rollup.maxBuffer },
      ]))
    }
  }, [listingRows, productList])

  // ── Filters (chips; Lane and Family under More in Products, Lane a chip in Listings) ──
  const set = useCallback((patch: Partial<SyncParams>) => setState((q) => ({ ...q, ...patch, page: 1 })), [setState])
  const channelDim: FilterDimension = {
    key: 'channel', label: 'Channel', kind: 'multiselect', value: state.channels,
    onChange: (v) => set({ channels: v }), options: [...QUANTITY_CHANNELS],
  }
  const marketDim: FilterDimension = {
    key: 'market', label: 'Market', kind: 'multiselect', value: state.markets,
    onChange: (v) => set({ markets: v }), options: marketFilterOptions(overview.data?.markets ?? [], state.markets),
  }
  const modeDim: FilterDimension = {
    key: 'mode', label: 'Mode', kind: 'multiselect', value: state.modes,
    onChange: (v) => set({ modes: v }), options: MODES.map((m) => ({ value: m, label: MODE_LABEL[m] })),
  }
  const laneDim: FilterDimension = {
    key: 'lane', label: 'Lane', kind: 'multiselect', value: state.lanes,
    onChange: (v) => set({ lanes: v.filter((x): x is SyncLane => (SYNC_LANES as readonly string[]).includes(x)) }),
    options: SYNC_LANES.map((l) => ({ value: l, label: LANE_WORDS[l] })),
  }
  const familyDim: FilterDimension = {
    key: 'family', label: 'Family', kind: 'select', value: state.family,
    onChange: (v) => set({ family: v }), options: [{ value: '', label: 'All families' }, ...families],
  }
  const driftDim: FilterDimension = {
    key: 'drift', label: 'Drift only', kind: 'toggle', value: state.drift,
    onChange: (v) => set({ drift: v }),
  }
  const dims = state.view === 'listings' ? [channelDim, marketDim, modeDim, laneDim, driftDim] : [channelDim, marketDim, modeDim, driftDim]
  const more = state.view === 'products' ? { dimensions: [laneDim, familyDim] } : undefined
  const filtersOn = syncFiltersOn(state)
  const clearAll = useCallback(() => { setDraft(''); setState(clearedSyncFilters) }, [setState])

  // ── Pieces ──
  const viewToggle = (
    <Tip help={CONTROL_HELP.viewToggle}>
      <SegmentedControl ariaLabel="View" size="sm" options={[{ value: 'products', label: 'Products' }, { value: 'listings', label: 'Listings' }]}
        value={state.view} onChange={(v) => setState((q) => ({ ...q, view: v as SyncView, page: 1 }))} />
    </Tip>
  )
  const searchBox = (
    <Tip help={state.view === 'products' ? CONTROL_HELP.searchProducts : CONTROL_HELP.searchRows}>
      <Input ref={searchRef} type="search" size="sm" touch={phone} className={phone ? s.phoneSearch : s.search} aria-label="Search"
        placeholder={state.view === 'products' ? 'Search product or SKU' : 'Search SKU'}
        leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
    </Tip>
  )
  const toolbarEnd = (
    <>
      <Button size="sm" onClick={() => { setDraftDensity(density); setColsOpen(true) }}>Columns</Button>
      <Button size="sm" onClick={exportCsv} heldReason={(state.view === 'listings' ? listingRows.length : productList.length) === 0 ? 'No rows to export' : null}>Export CSV</Button>
    </>
  )
  const bufferField = <BufferField run={run} actionHeld={actionHeld} phone={phone} />
  const tickLine = state.view === 'products'
    ? productTickWords(productTicks.products.length, tickedShown, tickedAll, productTicks.variants.length)
    : listingTickWords(listingSel.size)
  const bulkBar = <BulkBar tickLine={tickLine} tickCount={tickCount} run={run} actionHeld={actionHeld} onClear={clearTicks} />
  const problemBanner = (
    <ProblemBanner problem={problem} onDismiss={() => setProblem(null)} run={run} lastRun={lastRun} tickCount={tickCount}
      actionHeld={actionHeld} reading={reading} onReload={refreshAll} />
  )
  const noticeBanner = notice && (
    <Banner tone="info" title={notice} onDismiss={() => setNotice(null)}
      action={<Link href={tabHref('history')} className="nds-cell-title-link">See it in History</Link>} />
  )
  const permissionBanner = noWrite && (
    <Banner tone="neutral" title="You can see stock sync but not change it">
      Ask an owner of this business for the “Adjust stock” permission. Every switch is shown, held.
    </Banner>
  )

  // ── Grid states ──
  const gridError = state.view === 'products' ? products.error : all.error
  const gridData = state.view === 'products' ? products.data : all.rows
  const gridRead = <ReadError thing="the stock sync rows" error={gridError} shown={!!gridData} at={state.view === 'products' ? products.lastFetchedAt : all.updatedAt} onRetry={refreshAll} reading={reading} />
  const nothingYet = (overview.data?.summary.rows ?? 1) === 0
  const emptyState = gridError && !gridData ? gridRead
    : !gridData ? <span className={s.muted}>Reading…</span>
    : nothingYet ? <EmptyState title="No listing to control yet" description="A product shows up here once it has a listing on Amazon, eBay, Shopify or Etsy."
        action={<Button asChild size="sm"><Link href={OLD_PAGES.listings}>Open Listings</Link></Button>} />
    : <EmptyState title="No row matches these filters" description="Clear the filters to see every row."
        action={<Button size="sm" onClick={clearAll}>Clear filters</Button>} />

  const total = state.view === 'products' ? productTotal : all.rows ? listingRows.length : null
  const offset = (state.page - 1) * state.pageSize
  const noun = state.view === 'products' ? 'products' : 'rows'
  const footer = (
    <GridSheetFooter
      count={total == null ? 'Reading…' : `${rangeWords(offset, state.pageSize, total)} ${noun}${state.view === 'listings' && !phone ? ' · FBA and Inactive rows cannot be ticked: hover the box for why' : ''}`}
      hints={phone ? null : KEY_HINTS}
      touch={phone}
      pager={{
        page: state.page,
        pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)),
        pageSize: state.pageSize,
        pageSizes: SYNC_PAGE_SIZES,
        onPage: (page) => setState((q) => ({ ...q, page })),
        onPageSize: (size) => setState((q) => ({ ...q, pageSize: size, page: 1 })),
      }}
    />
  )
  const gridSize = DENSITY_SIZE[density]
  const grid = state.view === 'products' ? (
    <DataGrid<ProductRow> size={gridSize} headerMenus={false} columns={productCols} rows={gridError && !gridData ? [] : pRows} rowKey={PRODUCT_KEY}
      expanded={tree.open} getSubRows={VARIANTS_OF} subRowSelectable
      selectable selected={productSel} onSelectedChange={setProductSel} rowSelectable={productRowTickable}
      selectAllHint={CONTROL_HELP.selectAll} rowSelectableHint={FBA_ONLY}
      emptyState={emptyState} />
  ) : (
    <DataGrid<Row> size={gridSize} headerMenus={false} columns={listingCols} rows={gridError && !gridData ? [] : listingPage} rowKey={LISTING_KEY}
      selectable selected={listingKeys} onSelectedChange={onListingTicks} rowSelectable={rowTickable}
      selectAllHint={CONTROL_HELP.selectAll} rowSelectableHint={ROW_NOT_TICKABLE} emptyState={emptyState} />
  )
  const colsDialog = (
    <PreferencesModal open={colsOpen} onClose={() => setColsOpen(false)} title="Columns"
      allColumns={(state.view === 'products' ? pColumns : LISTING_COLUMNS).map((c) => ({ key: c.key, label: c.prefsLabel ?? c.key }))}
      defaultVisible={state.view === 'products' ? PRODUCT_COLUMN_KEYS : LISTING_COLUMN_KEYS}
      value={{ ...PREFERENCES_DEFAULTS, visibleColumns: state.view === 'products' ? shownProduct : shownListing }}
      pageSizeChoices={[]} sortFieldOptions={[]}
      workspaceSlot={<fieldset className="nds-prefs-set"><legend>Density</legend><GridDensityToggle value={draftDensity} onChange={setDraftDensity} /></fieldset>}
      onConfirm={(next) => {
        const keep = next.visibleColumns.includes(state.view === 'products' ? 'product' : 'sku') ? next.visibleColumns : [state.view === 'products' ? 'product' : 'sku', ...next.visibleColumns]
        if (state.view === 'products') setShownProduct(keep)
        else setShownListing(keep)
        setDensity(draftDensity)
      }} />
  )

  // ── Header ──
  const liveNote = <LiveNote updatedAt={updatedAt} live={connected} failed={refreshFailed} reading={reading} onRefresh={refreshAll} phone={phone} />
  const actions = (
    <span className={s.headerEnd}>
      {!phone && <Button size="sm" onClick={() => setState((q) => ({ ...q, excel: true }), true)}><FileSpreadsheet size={14} aria-hidden /> Excel round trip</Button>}
      {phone ? <RefreshButton phone reading={reading} onRefresh={refreshAll} /> : liveNote}
    </span>
  )
  const tabs = (
    <Tabs ariaLabel="Stock sync" size="lg" touch={phone} overflow={phone ? 'scroll' : undefined}
      tabs={SYNC_TABS.map((t) => ({ id: t, label: TAB_WORDS[t], count: tabCounts[t] ?? undefined }))}
      active={state.tab} onChange={(id) => setState((q) => ({ ...q, tab: id as SyncTab, page: 1, pageSize: DEFAULT_SYNC_PAGE_SIZE }), true)} />
  )

  if (!canView) {
    return (
      <StockFrame kind="page" title={TITLE} subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see stock sync')} /></div>
      </StockFrame>
    )
  }

  const refreshBanner = refreshFailed && (
    <ReadError thing="the stock sync" error={overview.error ?? all.error ?? products.error} shown at={updatedAt} onRetry={refreshAll} reading={reading} />
  )
  const overviewTop = (
    <>
      <HeldBanners banners={banners} policiesHref={tabHref('routes')} onRelease={releaseBanner} heldReason={switchHeld} phone={phone} />
      {!phone && <ChannelTable cards={cards} pushes={overview.data?.pushes} pushHref={tabHref('push')} policiesHref={tabHref('routes')} onHold={holdChannel} onRelease={releaseChannel}
        heldReason={switchHeld} reading={!all.rows} />}
      {!phone && <NumbersFold tiles={tiles} routesHref={tabHref('routes')} />}
    </>
  )
  const otherTab = state.tab === 'routes' ? (
    <SyncRoutes overview={overview.data} rows={all.rows} notify={setNotice} onChanged={refreshAll} heldReason={switchHeld} savePolicy={savePolicy}
      policyHistoryHref={historyHref('POLICY')} />
  ) : state.tab === 'push' ? (
    <SyncPush state={state} setState={setState} rows={all.rows} heldReason={writeHeld} refreshTick={refreshTick} phone={phone} />
  ) : state.tab === 'drift' ? (
    <SyncDrift state={state} setState={setState} overview={overview.data} listingDrift={drift} heldReason={writeHeld} refreshTick={refreshTick} phone={phone}
      showDriftRows={() => setState((q) => ({ ...q, tab: 'overview', drift: true, page: 1, pageSize: DEFAULT_SYNC_PAGE_SIZE }), true)} />
  ) : state.tab === 'history' ? (
    <SyncHistory read={audit} facets={auditFacets} state={state} phone={phone} searchRef={searchRef}
      set={(patch) => setState((q) => ({ ...q, ...patch, page: 1 }))}
      setPage={(page) => setState((q) => ({ ...q, page }))}
      setPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))} />
  ) : null

  // ── Excel round trip (S18b): its own view of this page, `?excel=1` ──
  if (state.excel) {
    const back = serializeSyncParams({ ...state, excel: false, master: '' })
    const backHref = state.master ? OLD_PAGES.product(state.master) : back ? `${PATH}?${back}` : PATH
    return (
      <StockFrame kind="page" title="Excel round trip" crumb="Excel round trip"
        subtitle={phone ? undefined : 'Export what you see, change it in Excel, see every change before it is written, then apply exactly that.'}
        actions={<span className={s.headerEnd}>
          <Button asChild size="sm" variant="ghost"><Link href={backHref}><ChevronLeft size={14} aria-hidden /> {state.master ? 'Back to the product' : 'Back to Stock sync'}</Link></Button>
          {phone ? <RefreshButton phone reading={reading} onRefresh={refreshAll} /> : liveNote}
        </span>}>
        <div className={s.page}>
          <div className={s.above}>
            {permissionBanner}
            {noticeBanner}
            <SyncExcel state={state} rows={all.rows} notify={setNotice} onApplied={refreshAll} historyHref={tabHref('history')} heldReason={writeHeld} />
          </div>
        </div>
      </StockFrame>
    )
  }

  // ── Phone (S13P) ──
  if (phone) {
    const cardCols: ColDef<ProductRow>[] = [{ colId: 'name', headerName: 'Product', valueGetter: (p) => (p.data ? productRowName(p.data) : '') }, { colId: 'drift', headerName: 'Drift' }, { colId: 'sku', headerName: 'SKU' }, { colId: 'modes', headerName: 'Modes' }, { colId: 'qty', headerName: 'Intended → live' }, { colId: 'open', headerName: '' }]
    const listingCardCols: ColDef<Row>[] = [{ colId: 'sku', headerName: 'Product', valueGetter: (p) => (p.data ? listingName(p.data) : '') }, { colId: 'mode', headerName: 'Mode' }, { colId: 'modeNote', headerName: 'About the mode' }, { colId: 'where', headerName: 'Where' }, { colId: 'qty', headerName: 'Intended → live' }]
    const moreItems = BULK_ACTIONS.filter(([a]) => a !== 'FOLLOW' && a !== 'PAUSE').map(([a, label]) => ({
      id: a, label: END_TIME_ACTIONS.has(a) ? `${label}…` : label, onSelect: () => void run(a), title: ACTION_HELP[a],
      ...(actionHeld ? { disabled: true, description: actionHeld } : {}),
    }))
    const phoneActions = (
      <span className={s.phoneTools}>
        <Tip help={ACTION_HELP.FOLLOW}><Button touch heldReason={actionHeld} onClick={() => void run('FOLLOW')}>Set Follow</Button></Tip>
        <Tip help={ACTION_HELP.PAUSE}><Button touch heldReason={actionHeld} onClick={() => void run('PAUSE')}>Hold…</Button></Tip>
        <Menu touch label={`More (${moreItems.length})`} items={moreItems} align="right" />
        {bufferField}
      </span>
    )
    const count = (
      <span className={s.phoneMeta}>
        <span>{total == null ? '' : `${total} ${noun}`}</span>
        {liveNote}
      </span>
    )
    const tools = (
      <span className={s.phoneTools}>
        <FilterBar layout="chips" dimensions={dims} more={more} onClear={clearAll} activeCount={filtersOn} />
        {viewToggle}
      </span>
    )
    const phoneState = gridError && !gridData ? gridRead : gridData && (state.view === 'products' ? productList.length === 0 : listingPage.length === 0) ? emptyState : null
    return (
      <StockFrame kind="page" title={TITLE} actions={actions}>
        <div className={s.page}>
          <div className={s.above}>
            {tabs}
            {permissionBanner}
            {refreshBanner}
            {state.tab === 'overview' ? <>
              {overviewTop}
              {noticeBanner}
              {problemBanner}
              <div className={s.phoneStack}>
                {searchBox}
                {state.view === 'products' ? (
                  <GridCardList<ProductRow>
                    touch label="Products" rows={gridData ? tree.list : null} rowId={PRODUCT_KEY} tree={tree.cardTree} photo={(r) => ({ src: r.v?.imageUrl ?? r.m.imageUrl })} columns={cardCols} linkAs={Link}
                    count={count} tools={tools} state={phoneState}
                    isRowSelectable={(r) => (productRowTickable(r) ? null : FBA_ONLY)}
                    selection={{ selected: [...productSel], onChange: (ids) => setProductSel(new Set(ids)), actions: <>{<span className={s.bulkLine}>{tickLine}</span>}{phoneActions}</> }}
                    fields={{
                      name: { role: 'title', draw: (r) => <span className={s.cardName}><Link href={productRowHref(r)} className="nds-cell-title-link">{productRowName(r)}</Link></span> },
                      drift: { role: 'aside', draw: (r) => { const n = (r.v ?? r.m).rollup.driftCount; return n > 0 ? <span className={s.drift}>drift {n}</span> : <span className={s.inStep}>in step</span> } },
                      sku: { role: 'subtitle', draw: (r) => <span className={s.mono}>{(r.v ?? r.m).sku}</span> },
                      modes: { role: 'subtitle', draw: (r) => <ModeBar byMode={(r.v ?? r.m).rollup.modeCounts} /> },
                      qty: { role: 'field', label: 'Intended → live', draw: (r) => `${syncTotal(r.v ?? r.m, 'intendedTotal') ?? '—'} → ${syncTotal(r.v ?? r.m, 'liveTotal') ?? '—'}` },
                      open: { role: 'footer', hideWhileSelecting: true, draw: (r) => (r.v ? null : <Button asChild touch block><Link href={OLD_PAGES.product(r.m.masterId)}>Sync page</Link></Button>) },
                    }}
                  />
                ) : (
                  <GridCardList<Row>
                    touch label="Listings" rows={gridData ? listingPage : null} rowId={LISTING_KEY} photo={(r) => ({ src: r.imageUrl ?? null })} columns={listingCardCols} linkAs={Link}
                    count={count} tools={tools} state={phoneState}
                    isRowSelectable={(r) => (rowTickable(r) ? null : ROW_NOT_TICKABLE)}
                    selection={{
                      selected: [...listingSel.keys()],
                      onChange: (ids) => onListingTicks(new Set(ids)),
                      actions: <><span className={s.bulkLine}>{tickLine}</span>{phoneActions}</>,
                    }}
                    fields={{
                      sku: { role: 'title', draw: (r) => listingName(r) },
                      mode: { role: 'aside', draw: (r) => <ModePill mode={r.mode} /> },
                      modeNote: { role: 'subtitle', draw: modeNote },
                      where: { role: 'subtitle', draw: (r) => <><span className={s.mono}>{r.sku}{r.itemId ? ` #${r.itemId}` : ''}</span> · {channelWord(r.channel)} {marketCode(r.marketplace)} · {LANE_WORDS[r.lane]}</> },
                      qty: { role: 'field', label: 'Intended → live', draw: (r) => (r.mode === 'FBA' ? '— · Amazon-managed' : `${r.intendedQty ?? '—'} → ${r.liveQty ?? '—'}`) },
                    }}
                  />
                )}
                {gridData && footer}
                <p className={s.muted}>{state.view === 'products' ? 'Every bulk action asks once, with its true scope.' : 'FBA and Inactive rows cannot be ticked.'}</p>
              </div>
              <Disclosure summary={`Channels and numbers · ${cards.length} channels${banners.length ? ` · ${banners.length} held` : ''}${tabCounts.push ? ` · ${tabCounts.push} push failures` : ''}`}>
                <div className={s.phoneCards}>
                  {cards.map((c) => (
                    <div key={c.channel} className={s.phoneCard}>
                      <b>{c.label}</b>
                      <span>{c.held ? <Pill tone="warning" dot>Stock sync held</Pill> : <Pill tone="info" dot>Sending</Pill>}</span>
                      <ModeBar byMode={c.byMode} />
                      <span className={s.sub}>{c.markets.map((m) => m.code).join(' · ')} · {c.accounts} {c.accounts === 1 ? 'account' : 'accounts'} · New listings: {c.newListings}</span>
                      {c.note && <span className={s.sub}>{c.note}</span>}
                      <span className={s.links}><Link href={tabHref('push')} className="nds-cell-title-link">Push health</Link><Link href={tabHref('routes')} className="nds-cell-title-link">Policies</Link></span>
                    </div>
                  ))}
                  <div className={s.phoneTiles}>
                    <MetricStrip metrics={tiles.map<Metric>((t) => ({ label: t.label, value: t.value?.toLocaleString('en-GB') ?? '…', title: t.help }))} />
                  </div>
                </div>
              </Disclosure>
            </> : <>{noticeBanner}{otherTab}</>}
          </div>
          {actionDialogs}{policyDialog}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="page" title={TITLE} subtitle={SUBTITLE} actions={actions}>
      <div className={s.page}>
        <div className={s.above}>
          {tabs}
          {permissionBanner}
          {refreshBanner}
          {state.tab === 'overview' ? <>
            {overviewTop}
            {noticeBanner}
            {problemBanner}
          </> : <>{noticeBanner}{otherTab}</>}
        </div>
        {state.tab === 'overview' && (
          <div className={s.sheet}>
            <div className="nds-gridcard">
              <GridToolbar count={null} right={toolbarEnd}>
                <span className={s.toolRow}>
                  {viewToggle}
                  {searchBox}
                  <FilterBar layout="chips" dimensions={dims} more={more} onClear={clearAll} activeCount={filtersOn} />
                </span>
              </GridToolbar>
              {bulkBar}
              {grid}
              {footer}
            </div>
          </div>
        )}
        <div className={s.below}>
          {state.tab === 'overview' && <p className={s.muted}>“Your upload vs pool” is on <Link href={tabHref('drift')} className="nds-cell-title-link">Drift</Link>; “Latest changes” is on <Link href={tabHref('history')} className="nds-cell-title-link">History</Link>.</p>}
        </div>
        {colsDialog}
        {actionDialogs}
        {policyDialog}
      </div>
    </StockFrame>
  )
}
