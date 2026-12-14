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
 *   Routes   the old Location routing, Channel policies and "Your upload vs pool" cards until ST-14 (board S16)
 *   Push health · Drift · History   open their current pages until ST-14 / ST-15 rebuild them
 *
 * Every rule of the old page holds (ST-1 §2.1–2.4): Amazon EU 409 → one confirm, resent with expandEuAligned; eBay zero
 * refused in a banner; FBA and Inactive rows cannot be ticked; ticks survive paging; switching view clears them; a
 * product action covers only the rows the filters show (scope sent, the confirm says it); a PARTIAL keeps the ticks; the
 * end-time dialog (No end / At a date and time); a read every 30 s, on focus and on listing events, a stale answer dropped.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { FileSpreadsheet, Search, Send } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Disclosure, EmptyState, Menu, MetricStrip, Tabs, useNarrow, type Metric } from '@/design-system/components'
import { DataGrid } from '@/design-system/grid/datagrid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridDensityToggle, GridSheetFooter, csvFileName, downloadCsv, toCsv, type ColDef, type GridDensityName, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill, SegmentedControl } from '@/design-system/primitives'
import { useConfirm } from '@/components/ui/ConfirmProvider'
import { useAuth } from '@/lib/auth/AuthProvider'
import { emitInvalidation, useInvalidationChannel, type InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { comingLater, needsPermission } from '../../_lib/heldWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ConflictBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { StockFrame } from '../_shell/StockShell'
import { stockHref } from '../_lib/stockRoutes'
import { Tip, TipText } from '../sync-control/SyncTip'
import { END_TIME_ACTIONS, useSyncActionDialog, type SyncActionAnswer } from '../sync-control/SyncActionDialog'
import {
  ACTION_HELP, BULK_ACTIONS, CONTROL_HELP, DENSITY_SIZE, MODE_LABEL, QUANTITY_CHANNELS, actionLabel, marketFilterOptions,
  type Mode,
} from '../sync-control/sync-control-shared'
import { ExcelRoundTrip, useEuConfirm } from './SyncDialogs'
import { ChannelTable, HeldBanners, NumbersFold } from './SyncChannels'
import { SyncRulesCards, usePolicySave } from './SyncRulesCards'
import {
  LISTING_COLUMNS, LISTING_COLUMN_KEYS, ModeBar, ModeCell, PRODUCT_COLUMN_KEYS, productColumns, productRows, type ProductRow,
} from './syncColumns'
import {
  OLD_PAGES, STOCK_NAV_COUNTS_URL, SYNC_OVERVIEW_URL, exportQueryOf, postSyncAction, productsUrl, readAllRows,
} from './syncApi'
import {
  ROW_NOT_TICKABLE, actionTargets, channelCards, channelWord, driftCount, expandMasterIds, familyOptions, filterListingRows,
  heldBanners, inStockWords, listingConfirmWords, listingRowKey, listingTickWords, marketCode, modeWords, numbersTiles,
  productConfirmWords, productTickWords, productTickable, readAnswer, rowTickable, sortListingRows,
  type ActionAnswer, type ChannelCard, type HeldBanner, type ProductMaster, type ProductsPage, type Row, type SyncOverview,
} from './syncModel'
import {
  SYNC_LANES, SYNC_PAGE_SIZES, SYNC_TABS, clearedSyncFilters, hasProductScope, parseSyncParams, productScope,
  serializeSyncParams, serverFilterQuery, syncFiltersOn, type SyncLane, type SyncParams, type SyncTab, type SyncView,
} from './syncParams'
import s from './sync.module.css'

const PATH = stockHref('syncControl')
const TITLE = 'Stock sync'
const SUBTITLE = 'What each channel shows for every listing, where the number comes from, and the switches that stop it. It never stops selling.'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'listing.updated', 'product.updated', 'product.created', 'listing.created', 'product.deleted', 'listing.deleted']
const PUSH_LATER = comingLater('there is no stock push per listing yet; Push now lives in the product studio Matrix')
const LANE_HELD = 'Lane narrows what you see, not what a product action covers: switch to Listings to act on one lane.'
const TAB_WORDS: Record<SyncTab, string> = { overview: 'Overview', routes: 'Routes & policies', push: 'Push health', drift: 'Drift', history: 'History' }
const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Clear the ticks' }]
const MODES = Object.keys(MODE_LABEL) as Mode[]
const LANE_WORDS: Record<SyncLane, string> = { LISTING: 'Listing', SHARED: 'Shared' }
const LISTING_KEY = listingRowKey
const PRODUCT_KEY = (r: ProductRow) => r.key

/** The page's problem banner after an action (S13s), one at a time. */
type Problem = Exclude<ActionAnswer, { kind: 'ok' | 'euExpand' }>

interface LastRun { action: string; buffer?: number; extra: Partial<SyncActionAnswer> }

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
  const router = useRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const confirm = useConfirm()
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
    const next = serializeSyncParams({ ...stateRef.current, tab })
    return next ? `${PATH}?${next}` : PATH
  }, [])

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
  const productsOn = canView && state.tab === 'overview' && state.view === 'products'
  const products = usePolledList<ProductsPage>({
    url: productsOn ? productsUrl(filterQuery, state.page, state.pageSize) : null,
    invalidationTypes: INVALIDATE,
  })
  const reading = overview.loading || all.loading || products.loading
  const refreshAll = useCallback(() => { overview.refetch(); nav.refetch(); void all.refresh(); products.refetch() }, [overview, nav, all, products])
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
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const toggle = useCallback((id: string) => setExpanded((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next }), [])
  const pRows = useMemo(() => productRows(productList, expanded), [productList, expanded])
  const pColumns = useMemo(() => productColumns(expanded, toggle), [expanded, toggle])

  // ── Ticks ──
  const [listingSel, setListingSel] = useState<Map<string, Row>>(new Map())
  const [productSel, setProductSel] = useState<Set<string>>(new Set())
  const listingKeys = useMemo(() => new Set(listingSel.keys()), [listingSel])
  const productKeys = useMemo(() => new Set([...productSel].map((id) => `m:${id}`)), [productSel])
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
  const onProductTicks = useCallback((next: Set<string>) => {
    setProductSel(new Set([...next].filter((k) => k.startsWith('m:')).map((k) => k.slice(2))))
  }, [])
  const tickedProducts = useMemo(() => (products.data?.products ?? []).filter((p) => productSel.has(p.masterId)), [products.data, productSel])
  // "14 of their 40 listings": the unfiltered count of the ticked products, read only while a scope narrows them.
  const scoped = hasProductScope(state)
  const fullRead = usePolledList<ProductsPage>({
    url: productsOn && scoped && productSel.size > 0 ? productsUrl(serverFilterQuery({ ...state, channels: [], markets: [], modes: [], drift: false }), 1, 500) : null,
    intervalMs: 0,
  })
  const tickedShown = tickedProducts.reduce((n, p) => n + p.listingCount, 0)
  const tickedAll = !scoped ? tickedShown : fullRead.data
    ? fullRead.data.products.filter((p) => productSel.has(p.masterId)).reduce((n, p) => n + p.listingCount, 0)
    : null
  const tickCount = state.view === 'products' ? productSel.size : listingSel.size

  // ── Actions ──
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [lastRun, setLastRun] = useState<LastRun | null>(null)
  const [bufferVal, setBufferVal] = useState('')
  const [excelOpen, setExcelOpen] = useState(false)
  const { dialog: endDialog, ask: askEnd } = useSyncActionDialog()
  const { dialog: euDialog, ask: askEu } = useEuConfirm()
  const setPolicyBusy = useCallback((b: boolean) => setBusy(b ? 'policy' : null), [])
  const savePolicy = usePolicySave({ notify: setNotice, onSaved: refreshAll, setBusy: setPolicyBusy })

  const run = useCallback(async (action: string, opts: { buffer?: number } = {}, again?: LastRun) => {
    const view: SyncView = stateRef.current.view
    const f = stateRef.current
    let body: Record<string, unknown>
    let title: string
    let description: string
    let allowQuantity = false
    if (view === 'products') {
      if (productSel.size === 0) { setNotice('Select one or more products first.'); return }
      const masterIds = expandMasterIds([...productSel], products.data?.products ?? [])
      ;({ title, description } = productConfirmWords(action, productSel.size, f))
      body = { action, masterIds, buffer: opts.buffer, scope: productScope(f) }
    } else {
      const t = actionTargets([...listingSel.values()], action)
      if (t.listingCount + t.sharedCount === 0) { setNotice(`No eligible rows for ${actionLabel(action)}.`); return }
      ;({ title, description } = listingConfirmWords(action, t))
      allowQuantity = action === 'PIN' && t.listingCount === 0 && t.sharedCount > 0
      body = { action, buffer: opts.buffer, listings: t.listings, memberships: t.memberships }
    }
    let extra: Partial<SyncActionAnswer> = again?.extra ?? {}
    if (!again) {
      if (END_TIME_ACTIONS.has(action)) {
        const answer = await askEnd({ action, title, description, allowQuantity })
        if (!answer) return
        extra = answer
      } else if (!(await confirm({ title, description, confirmLabel: 'Apply' }))) return
    }
    setBusy(action)
    setNotice(null)
    setProblem(null)
    try {
      let res = await postSyncAction({ ...body, ...extra })
      let answer = readAnswer(action, res.status, res.body)
      if (answer.kind === 'euExpand') {
        const ok = await askEu({ action, sentence: answer.sentence, preview: answer.preview, addedRows: answer.addedRows })
        if (!ok) return
        res = await postSyncAction({ ...body, ...extra, expandEuAligned: true })
        answer = readAnswer(action, res.status, res.body)
      }
      setLastRun({ action, buffer: opts.buffer, extra })
      if (answer.kind === 'ok') {
        setNotice(answer.notice)
        clearTicks()
      } else if (answer.kind === 'euExpand') {
        setProblem({ kind: 'failed', sentence: answer.sentence })
      } else {
        // PARTIAL and every refusal keep the ticks: the re-run is one click.
        setProblem(answer)
      }
      if (answer.kind === 'ok' || answer.kind === 'partial') {
        emitInvalidation({ type: 'listing.updated', meta: { source: 'stock-sync', action } })
        refreshAll()
      }
    } catch (e) {
      setProblem({ kind: 'failed', sentence: `${actionLabel(action)} failed: ${e instanceof Error ? e.message : String(e)}` })
    } finally {
      setBusy(null)
    }
  }, [productSel, products.data, listingSel, askEnd, askEu, confirm, clearTicks, refreshAll])

  const laneHeld = state.view === 'products' && state.lanes.length > 0 ? LANE_HELD : null
  const actionHeld = writeHeld ?? laneHeld ?? (busy ? 'Working…' : null)
  const releaseBanner = useCallback((b: HeldBanner) => void savePolicy(b.policy.channel, b.policy.marketplace, { pushesPaused: false }, b.policy.channelConnectionId), [savePolicy])
  const holdChannel = useCallback((c: ChannelCard) => void savePolicy(c.channel, '*', { pushesPaused: true }), [savePolicy])
  const releaseChannel = useCallback((c: ChannelCard) => void savePolicy(c.channel, '*', { pushesPaused: false }), [savePolicy])

  // ── Keys: / search · r refresh · Esc clear the ticks ──
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'r' && !typing) { e.preventDefault(); refreshAll() }
      else if (e.key === 'Escape' && !typing && tickCount > 0) clearTicks()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [refreshAll, clearTicks, tickCount])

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
    key: 'channel', label: <TipText help={CONTROL_HELP.filterChannel}>Channel</TipText>, kind: 'multiselect', value: state.channels,
    onChange: (v) => set({ channels: v }), options: [...QUANTITY_CHANNELS],
  }
  const marketDim: FilterDimension = {
    key: 'market', label: <TipText help={CONTROL_HELP.filterMarket}>Market</TipText>, kind: 'multiselect', value: state.markets,
    onChange: (v) => set({ markets: v }), options: marketFilterOptions(overview.data?.markets ?? [], state.markets),
  }
  const modeDim: FilterDimension = {
    key: 'mode', label: <TipText help={CONTROL_HELP.filterMode}>Mode</TipText>, kind: 'multiselect', value: state.modes,
    onChange: (v) => set({ modes: v }), options: MODES.map((m) => ({ value: m, label: MODE_LABEL[m] })),
  }
  const laneDim: FilterDimension = {
    key: 'lane', label: <TipText help={CONTROL_HELP.filterLane}>Lane</TipText>, kind: 'multiselect', value: state.lanes,
    onChange: (v) => set({ lanes: v.filter((x): x is SyncLane => (SYNC_LANES as readonly string[]).includes(x)) }),
    options: SYNC_LANES.map((l) => ({ value: l, label: LANE_WORDS[l] })),
  }
  const familyDim: FilterDimension = {
    key: 'family', label: <TipText help={CONTROL_HELP.filterFamily}>Family</TipText>, kind: 'select', value: state.family,
    onChange: (v) => set({ family: v }), options: [{ value: '', label: 'All families' }, ...families],
  }
  const driftDim: FilterDimension = {
    key: 'drift', label: <TipText help={CONTROL_HELP.driftOnly}>Drift only</TipText>, kind: 'toggle', value: state.drift,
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
      <Input ref={searchRef} type="search" size="sm" touch={phone} className={phone ? undefined : s.search} aria-label="Search"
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
  const bulkButtons = BULK_ACTIONS.map(([a, label]) => (
    <Tip key={a} help={ACTION_HELP[a]}>
      <Button size="sm" touch={phone} heldReason={actionHeld} onClick={() => void run(a)}>{END_TIME_ACTIONS.has(a) ? `${label}…` : label}</Button>
    </Tip>
  ))
  const bufferField = (
    <span className={s.bufferField}>
      <TipText help={ACTION_HELP.BUFFER}>Buffer</TipText>
      <Tip help={CONTROL_HELP.bufferInput}>
        <Input size="sm" touch={phone} className={s.bufferInput} inputMode="numeric" aria-label="Buffer" placeholder="0" value={bufferVal}
          onChange={(e) => setBufferVal(e.target.value.replace(/[^0-9]/g, ''))} />
      </Tip>
      <Tip help={CONTROL_HELP.bufferApply}>
        <Button size="sm" touch={phone} heldReason={actionHeld ?? (bufferVal === '' ? 'Type a number first' : null)} onClick={() => void run('BUFFER', { buffer: Number(bufferVal) })}>Apply</Button>
      </Tip>
    </span>
  )
  const pushNow = <Button size="sm" variant="ghost" touch={phone} heldReason={PUSH_LATER}><Send size={13} aria-hidden /> Push now</Button>
  const tickLine = state.view === 'products'
    ? productTickWords(productSel.size, tickedShown, tickedAll)
    : listingTickWords(listingSel.size)
  const bulkBar = tickCount > 0 && (
    <div className={s.bulk} role="region" aria-label="Bulk actions">
      <span className={s.bulkLine}>{tickLine}</span>
      <div className={s.bulkButtons}>
        {bulkButtons}
        {bufferField}
        {pushNow}
        <Tip help={CONTROL_HELP.clearSelection}><Button size="sm" variant="link" onClick={clearTicks}>Clear</Button></Tip>
      </div>
    </div>
  )

  const problemBanner = problem && (() => {
    const dismiss = () => setProblem(null)
    switch (problem.kind) {
      case 'ebayZero':
        return <Banner tone="danger" title="Not changed — eBay would end these listings" onDismiss={dismiss}
          action={<Button size="sm" heldReason={actionHeld} onClick={() => void run('PAUSE')}>Hold stock sync instead…</Button>}>{problem.sentence}</Banner>
      case 'partial':
        return <Banner tone="warning" title={problem.sentence} onDismiss={dismiss}
          action={lastRun && <Button size="sm" variant="primary" heldReason={actionHeld} onClick={() => void run(lastRun.action, { buffer: lastRun.buffer }, lastRun)}>{`Run again on the same ${tickCount}`}</Button>}>
          Re-run the same action to continue (committed rows are no-ops).
        </Banner>
      case 'allInactive':
        return <Banner tone="warning" title="Every ticked listing is Inactive" onDismiss={dismiss}
          action={<Link href={OLD_PAGES.productSheet} className="nds-cell-title-link">Open the product sheet</Link>}>{problem.sentence}</Banner>
      case 'offerMoved':
        return <Banner tone="info" title="Close / reopen offer moved" onDismiss={dismiss}>{problem.sentence}</Banner>
      case 'tooMany':
        return <Banner tone="warning" title="Too many rows for one run" onDismiss={dismiss}>
          One run takes at most 2 000 listings (3 000 for a product bulk). Narrow the filters, or run it in parts. ({problem.sentence})
        </Banner>
      case 'conflict':
        return <ConflictBanner sentence={problem.sentence} onReload={() => { setProblem(null); refreshAll() }} reading={reading} />
      default:
        return <Banner tone="danger" title={problem.sentence} onDismiss={dismiss} />
    }
  })()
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
      count={total == null ? 'Reading…' : `${rangeWords(offset, state.pageSize, total)} ${noun}${state.view === 'listings' ? ' · FBA and Inactive rows cannot be ticked: hover the box for why' : ''}`}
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
    <DataGrid<ProductRow> size={gridSize} columns={productCols} rows={gridError && !gridData ? [] : pRows} rowKey={PRODUCT_KEY}
      selectable selected={productKeys} onSelectedChange={onProductTicks}
      rowSelectable={(r) => r.kind === 'master' && productTickable(r.m)}
      selectAllHint={CONTROL_HELP.selectAll} rowSelectableHint="Amazon-managed (FBA) — no non-FBA listings to act on"
      emptyState={emptyState} />
  ) : (
    <DataGrid<Row> size={gridSize} columns={listingCols} rows={gridError && !gridData ? [] : listingPage} rowKey={LISTING_KEY}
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
      {!phone && <Button size="sm" onClick={() => setExcelOpen((v) => !v)} aria-expanded={excelOpen}><FileSpreadsheet size={14} aria-hidden /> Excel round trip</Button>}
      {phone ? <RefreshButton phone reading={reading} onRefresh={refreshAll} /> : liveNote}
    </span>
  )
  const tabs = (
    <Tabs ariaLabel="Stock sync" size="lg" touch={phone} overflow={phone ? 'scroll' : undefined}
      tabs={SYNC_TABS.map((t) => ({ id: t, label: TAB_WORDS[t], count: tabCounts[t] ?? undefined }))}
      active={state.tab} onChange={(id) => setState((q) => ({ ...q, tab: id as SyncTab }), true)} />
  )
  const excelCard = excelOpen && (
    <ExcelRoundTrip onClose={() => setExcelOpen(false)} exportQuery={exportQueryOf(filterQuery)}
      notify={setNotice} onApplied={() => { setExcelOpen(false); refreshAll() }} />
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
      <HeldBanners banners={banners} policiesHref={tabHref('routes')} onRelease={releaseBanner} heldReason={writeHeld ?? (busy ? 'Working…' : null)} phone={phone} />
      {!phone && <ChannelTable cards={cards} pushHref={tabHref('push')} policiesHref={tabHref('routes')} onHold={holdChannel} onRelease={releaseChannel}
        heldReason={writeHeld ?? (busy ? 'Working…' : null)} reading={!all.rows} />}
      {!phone && <NumbersFold tiles={tiles} routesHref={tabHref('routes')} />}
    </>
  )
  const otherTab = state.tab === 'routes' ? (
    <SyncRulesCards overview={overview.data} notify={setNotice} onChanged={refreshAll} heldReason={writeHeld} />
  ) : state.tab === 'push' ? (
    <section className={s.linkCard} aria-label="Push health">
      <h2>Push health</h2>
      <p>Failed and stuck stock pushes, the dead-letter queue and Retry failed are on the control tower for now. This tab gets them next (ST-15).</p>
      <p className={s.muted}>{tabCounts.push != null ? `${tabCounts.push} stock ${tabCounts.push === 1 ? 'push' : 'pushes'} failed.` : ''}</p>
      <span><Button asChild size="sm" variant="primary"><Link href={OLD_PAGES.pushHealth}>Open the control tower</Link></Button></span>
    </section>
  ) : state.tab === 'drift' ? (
    <section className={s.linkCard} aria-label="Drift">
      <h2>Drift</h2>
      <p>{drift != null ? `${drift} ${drift === 1 ? 'row shows' : 'rows show'} a live number that differs from the intended one.` : 'Reading…'} Channel drift and pool drift are on their pages for now. This tab gets them next (ST-15).</p>
      <span className={s.headerEnd}>
        <Button asChild size="sm" variant="primary"><Link href={OLD_PAGES.channelDrift}>Open channel drift</Link></Button>
        <Button asChild size="sm"><Link href={OLD_PAGES.poolDrift}>Open pool drift</Link></Button>
        <Button size="sm" variant="link" onClick={() => setState((q) => ({ ...q, tab: 'overview', drift: true, page: 1 }), true)}>Show drift only in the grid</Button>
      </span>
    </section>
  ) : state.tab === 'history' ? (
    <section className={s.linkCard} aria-label="History">
      <h2>History</h2>
      <p>Every stock sync change: who, what, before → after. The full history is on its page for now. This tab gets it next (ST-14).</p>
      <span><Button asChild size="sm" variant="primary"><Link href={OLD_PAGES.history}>Open the full history</Link></Button></span>
    </section>
  ) : null

  // ── Phone (S13P) ──
  if (phone) {
    const cardCols: ColDef<ProductMaster>[] = [{ colId: 'name', headerName: 'Product' }, { colId: 'drift', headerName: 'Drift' }, { colId: 'sku', headerName: 'SKU' }, { colId: 'modes', headerName: 'Modes' }, { colId: 'qty', headerName: 'Intended → live' }, { colId: 'open', headerName: '' }]
    const listingCardCols: ColDef<Row>[] = [{ colId: 'sku', headerName: 'SKU' }, { colId: 'mode', headerName: 'Mode' }, { colId: 'where', headerName: 'Where' }, { colId: 'qty', headerName: 'Intended → live' }]
    const moreItems = BULK_ACTIONS.filter(([a]) => a !== 'FOLLOW' && a !== 'PAUSE').map(([a, label]) => ({
      id: a, label: END_TIME_ACTIONS.has(a) ? `${label}…` : label, onSelect: () => void run(a),
      ...(actionHeld ? { disabled: true, description: actionHeld } : {}),
    }))
    const phoneActions = (
      <span className={s.phoneTools}>
        <Button touch heldReason={actionHeld} onClick={() => void run('FOLLOW')}>Set Follow</Button>
        <Button touch heldReason={actionHeld} onClick={() => void run('PAUSE')}>Hold…</Button>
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
      <StockFrame kind="sheet" title={TITLE} actions={actions}>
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
                  <GridCardList<ProductMaster>
                    touch label="Products" rows={gridData ? productList : null} rowId={(p) => p.masterId} columns={cardCols} linkAs={Link}
                    count={count} tools={tools} state={phoneState}
                    isRowSelectable={(p) => (productTickable(p) ? null : 'Amazon-managed (FBA) — no non-FBA listings to act on')}
                    selection={{ selected: [...productSel], onChange: (ids) => setProductSel(new Set(ids)), actions: <>{<span className={s.bulkLine}>{tickLine}</span>}{phoneActions}</> }}
                    fields={{
                      name: { role: 'title', draw: (p) => <Link href={OLD_PAGES.productEditor(p.masterId)} className="nds-cell-title-link">{p.name}</Link> },
                      drift: { role: 'aside', draw: (p) => (p.rollup.driftCount > 0 ? <span className={s.drift}>drift {p.rollup.driftCount}</span> : <span className={s.inStep}>in step</span>) },
                      sku: { role: 'subtitle', draw: (p) => <span className={s.mono}>{p.sku}{p.variantCount > 1 ? ` +${p.variantCount - 1}` : ''}</span> },
                      modes: { role: 'field', label: '', draw: (p) => <ModeBar byMode={p.rollup.modeCounts} /> },
                      qty: { role: 'field', label: 'Intended → live', draw: (p) => (p.childrenOmitted ? '—' : `${p.children.reduce((n, c) => n + (c.mode === 'FBA' ? 0 : c.intendedQty ?? 0), 0)} → ${p.children.reduce((n, c) => n + (c.mode === 'FBA' ? 0 : c.liveQty ?? 0), 0)}`) },
                      open: { role: 'footer', hideWhileSelecting: true, draw: (p) => <Button asChild touch block><Link href={OLD_PAGES.product(p.masterId)}>Sync page</Link></Button> },
                    }}
                  />
                ) : (
                  <GridCardList<Row>
                    touch label="Listings" rows={gridData ? listingPage : null} rowId={LISTING_KEY} columns={listingCardCols} linkAs={Link}
                    count={count} tools={tools} state={phoneState}
                    isRowSelectable={(r) => (rowTickable(r) ? null : ROW_NOT_TICKABLE)}
                    selection={{
                      selected: [...listingSel.keys()],
                      onChange: (ids) => onListingTicks(new Set(ids)),
                      actions: <><span className={s.bulkLine}>{tickLine}</span>{phoneActions}</>,
                    }}
                    fields={{
                      sku: { role: 'title', draw: (r) => <span className={s.mono}>{r.sku}{r.itemId ? ` #${r.itemId}` : ''}</span> },
                      mode: { role: 'aside', draw: (r) => <ModeCell row={r} /> },
                      where: { role: 'subtitle', draw: (r) => `${channelWord(r.channel)} ${marketCode(r.marketplace)} · ${LANE_WORDS[r.lane]}` },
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
                    <MetricStrip metrics={tiles.map<Metric>((t) => ({ label: t.label, value: t.value ?? '…', title: t.help }))} />
                  </div>
                </div>
              </Disclosure>
            </> : <>{noticeBanner}{otherTab}</>}
          </div>
          {endDialog}{euDialog}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title={TITLE} subtitle={SUBTITLE} actions={actions}>
      <div className={s.page}>
        <div className={s.above}>
          {tabs}
          {excelCard}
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
          {state.tab === 'overview' && <p className={s.muted}>“Your upload vs pool” is on <Link href={tabHref('routes')} className="nds-cell-title-link">Routes &amp; policies</Link> until Drift is rebuilt; “Latest changes” is on <Link href={tabHref('history')} className="nds-cell-title-link">History</Link>.</p>}
        </div>
        {colsDialog}
        {endDialog}
        {euDialog}
      </div>
    </StockFrame>
  )
}
