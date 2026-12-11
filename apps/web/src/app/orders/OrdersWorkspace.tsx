'use client'

/**
 * Orders › All orders (`/orders`; Outbound v2 U17, boards O33OrdersList and O33OrdersListPhone). Every order from Amazon,
 * eBay, Shopify and Etsy. Shipping moved to Outbound: shipments, labels and tracking are no longer made here; each row
 * has an "Open in Outbound" button (the Outbound page of the order's stage, `outboundLinks.orderOutboundHref`).
 *
 *   Band             crumbs Orders › All orders, "Orders", its sub; Ship queue in Outbound · Trash (desktop only)
 *   Above the card   the banner ("Shipping moved to Outbound", then each bulk step's answer), the fulfilment control
 *                    (All channels · Seller fulfilled (FBM) · Fulfilled by Amazon (FBA)), the status tabs with the server's
 *                    counts, the filter bar (Channel · Ordered from · to) with a removable chip for every other filter the
 *                    address holds (a buyer's e-mail, markets, two or more channels, …); Clear takes them all out
 *   Card (GridCard)  the count, the search, Views (the DS saved views), Export CSV and the lens (Grid · Customer ·
 *                    Financials · Returns), or the ticked rows' Issue invoices · Request reviews · Move to Trash… and
 *                    Clear; one API page (at most 200: the bulk steps take 200); Order, Buyer, Status and Total sort on
 *                    the server; the pager with the ONE key hint
 *   Phone (< 720 px) the DS card list (`OrderCards`): short fulfilment words, no header actions, no ticks, "Show n more"
 *   Trash            `?showDeleted=true` (the address Outbound's "Opens Trash in Nexus" uses; the old `?deleted=true` too):
 *                    the orders in Trash, Restore and Delete permanently
 *
 * Kept from the old list until the Owner decides (lead ruling Q5 + Q6, 2026-12-11), placed so the board's layout holds:
 *   band (desktop)   LivePulse · PushHealthChip · LiveSyncBadge · FreshnessIndicator before the header buttons
 *   toolbar ⋯ More   row density · auto-refresh (off / 5 / 15 min) · Refresh now · Columns… · Show the snapshot
 *                    (GlobalSnapshot above the tabs) · Review rules
 *   toolbar Lists ▾  the old Customers, Financials and Returns lists (`?list=`), next to the board's column sets
 *   bulk bar         Mark shipped… (BulkActionBar)
 *   landing          a bare address opens on Unshipped, as the old list did (the All tab writes `status=ALL`)
 *
 * Everything the list shows is in the address (the saved view too: `?view=<id>`), so a link or a reload lands on the
 * same list.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronDown, Download, ListTodo, MoreHorizontal, Search, ShoppingCart, Trash2, X } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
// The address WITH its /w/<business> prefix, for the area menu's native links (as the Outbound and Bulk operations frames).
import { usePathname as useAddressPathname } from 'next/navigation'
import { Banner, EmptyState, Menu, Tabs, useNarrow, type MenuItemDef } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridLoadingOverlay, GridSearchSlot, GridSheetFooter, GridViewsMenu, useGridShortcuts, useGridState,
  type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { AreaFrame, FilterBar, GridToolbar, PageHeader, type FilterDimension } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { Button, FilterChip, Input, SegmentedControl } from '@/design-system/primitives'
import { GlobalSnapshot } from '@/components/dashboard/GlobalSnapshot'
import { LivePulse } from '@/components/dashboard/LivePulse'
import { PushHealthChip } from '@/components/dashboard/PushHealthChip'
import FreshnessIndicator from '@/components/filters/FreshnessIndicator'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { needsPermission } from '../fulfillment/outbound/_lib/heldWords'
import { BulkActionBar, type BulkHeld } from './_components/BulkActionBar'
import { ColumnsModal } from './_components/ColumnsModal'
import { LiveSyncBadge } from './_components/LiveSyncBadge'
import { CustomerLens } from './_lenses/CustomerLens'
import { FinancialsLens } from './_lenses/FinancialsLens'
import { ReturnsLens } from './_lenses/ReturnsLens'
import { OrderCards } from './_components/OrderCards'
import { ORDERS_TRASH_HREF, OrdersSubheader } from './_components/OrdersSubheader'
import { GridLens, type GridSort } from './_lenses/GridLens'
import {
  AUTO_REFRESH, CHANNEL_OPTIONS, DENSITIES, FULFILMENT_OPTIONS, KEY_HINTS, LENSES, OLD_LISTS, ORDER_TABS, PAGE_SIZES, PHONE_FIRST, PHONE_STEP, REVIEWS_HELD,
  SHIPPING_MOVED, SORT_BY_COLUMN, addressFilters, clearedQuery, columnOfSort, countWords, filtersOnCount, fulfilmentOf,
  autoRefreshOf, densityOf, landsOnUnshipped, lensOf, oldListOf, orderRowView, pageSizeOf, showMoreWords, tabCount, tabOf,
  type AutoRefreshMin, type ListDensity, type Notice, type OrderListRow, type OrderRowView, type OrderStats, type OrderTabId,
} from './_lib/ordersListOutbound'
import s from './orders.module.css'

const SEARCH_DEBOUNCE_MS = 250
const POLL_MS = 30_000
/** What the list sends to GET /api/orders, as the address holds it (old links' filters too: a customer's e-mail, …). */
const LIST_KEYS = [
  'search', 'channel', 'marketplace', 'status', 'fulfillment', 'reviewStatus', 'hasReturn', 'hasRefund', 'reviewEligible',
  'customerEmail', 'noInvoice', 'orderType', 'dateRange', 'dateFrom', 'dateTo', 'sortBy', 'sortDir',
] as const
/** The tab counts move with the scope, never with the tab itself. */
const SCOPE_KEYS = ['channel', 'marketplace', 'fulfillment', 'dateRange', 'dateFrom', 'dateTo'] as const
/** What a saved view holds: the list's filters, the lens and the page size (never the page, Trash or the view itself). */
const VIEW_KEYS = [...LIST_KEYS, 'lens', 'pageSize'] as const
type ViewPage = Partial<Record<(typeof VIEW_KEYS)[number], string>>
/** The saved views remember the columns' widths, order, visibility and pins; the sort is the address's. */
const PERSIST_KEYS = ['columnSizing', 'columnOrder', 'columnVisibility', 'columnPinning'] as const
const SEARCH_WORDS = {
  desk: { placeholder: 'Search order, buyer or SKU', label: 'Search order number, buyer, SKU or title' },
  // The phone bar is the ruled one (R7 / R9, as Outbound's Ship queue and Shipments): "Search or scan", full size, 44 px.
  phone: { placeholder: 'Search or scan', label: 'Search order number, buyer, SKU or title' },
}

/** A view the old Orders page saved: its `filters` are the address's keys, not the DS grid payload. */
interface LegacyView { id: string; filters?: Record<string, unknown> | null }
interface ListAnswer { orders: OrderListRow[]; total: number; totalPages: number }

function pick(params: URLSearchParams, keys: readonly string[]): URLSearchParams {
  const out = new URLSearchParams()
  for (const k of keys) {
    const v = params.get(k)
    if (v && !(k === 'status' && v === 'ALL')) out.set(k, v)
  }
  return out
}

export default function OrdersWorkspace() {
  const router = useRouter()
  const pathname = usePathname()
  const address = useAddressPathname() ?? '/orders'
  const searchParams = useSearchParams()
  const query = searchParams?.toString() ?? ''
  const params = useMemo(() => new URLSearchParams(query), [query])
  const { status: authStatus, has } = useAuth()

  // ── The address is the state ──
  const lens = lensOf(params.get('lens'))
  const oldList = oldListOf(params.get('list'))
  const page = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1)
  const pageSize = pageSizeOf(params.get('pageSize'))
  const search = params.get('search') ?? ''
  const tab = tabOf(params.get('status'), params.get('noInvoice') === 'true')
  const scope = fulfilmentOf(params.get('fulfillment'))
  // Two or more channels (an old link) are a chip; the Channel field holds one.
  const channels = (params.get('channel') ?? '').split(',').filter(Boolean)
  const channel = channels.length === 1 ? channels[0] : ''
  const dateFrom = params.get('dateFrom') ?? ''
  const dateTo = params.get('dateTo') ?? ''
  const showDeleted = params.get('showDeleted') === 'true' || params.get('deleted') === 'true'

  const updateUrl = useCallback((patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(query)
    for (const [k, v] of Object.entries(patch)) {
      if (v == null || v === '') next.delete(k)
      else next.set(k, v)
    }
    const qs = next.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [query, pathname, router])

  // The old list's first landing (OX.16): a bare address opens on Unshipped. Once per visit, so it never fights a click.
  const landed = useRef(false)
  useEffect(() => {
    if (landed.current) return
    landed.current = true
    if (landsOnUnshipped(new URLSearchParams(query))) updateUrl({ status: 'PROCESSING,ON_HOLD', page: undefined })
  }, [query, updateUrl])

  // ── Kept from the old list (Q6): density and auto-refresh, remembered on this browser as before ──
  const [density, setDensity] = useState<ListDensity>('compact')
  const [autoRefresh, setAutoRefresh] = useState<AutoRefreshMin>(0)
  const [snapshot, setSnapshot] = useState(false)
  useEffect(() => {
    try {
      setDensity(densityOf(window.localStorage.getItem('orders.density')))
      setAutoRefresh(autoRefreshOf(window.localStorage.getItem('orders.autoRefreshMin')))
      setSnapshot(window.localStorage.getItem('orders.snapshot') === 'true')
    } catch { /* private mode: the defaults */ }
  }, [])
  const remember = (key: string, value: string) => { try { window.localStorage.setItem(key, value) } catch { /* not kept */ } }
  const [columnsOpen, setColumnsOpen] = useState(false)

  // ── Phone ──
  const narrow = useNarrow()
  const phone = useCardList()
  const [phoneLimit, setPhoneLimit] = useState(PHONE_FIRST)
  // A phone reads as many rows as it shows (in steps of the desktop page), from the first page.
  const readSize = phone ? Math.min(500, Math.max(50, Math.ceil(phoneLimit / 50) * 50)) : pageSize
  const readPage = phone ? 1 : page

  // ── The reads: the list and the tab counts ──
  const filterQuery = useMemo(() => {
    const qs = pick(params, LIST_KEYS)
    if (showDeleted) qs.set('deleted', 'true')
    return qs.toString()
  }, [params, showDeleted])
  // The same list, any length: a phone growing its read keeps the cards it has meanwhile.
  const baseQuery = `${filterQuery}&page=${readPage}`
  const listQuery = `${baseQuery}&pageSize=${readSize}`
  const statsQuery = useMemo(() => pick(params, SCOPE_KEYS).toString(), [params])

  const [list, setList] = useState<{ key: string; base: string; answer: ListAnswer | null; error: string | null } | null>(null)
  const [stats, setStats] = useState<OrderStats | null>(null)
  const [lastReadAt, setLastReadAt] = useState<number | null>(null)
  const [reading, setReading] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const key = listQuery
    const base = baseQuery
    setReading(true)
    try {
      const [res, st] = await Promise.all([
        fetch(`${getBackendUrl()}/api/orders?${key}`, { cache: 'no-store', signal: controller.signal }),
        fetch(`${getBackendUrl()}/api/orders/stats${statsQuery ? `?${statsQuery}` : ''}`, { cache: 'no-store', signal: controller.signal }),
      ])
      const body = await res.json().catch(() => null)
      const counts = st.ok ? await st.json().catch(() => null) : null
      // Checked after BOTH reads: a newer read that started meanwhile owns the page.
      if (controller.signal.aborted) return
      setStats(counts)
      setReading(false)
      if (res.ok && body) setLastReadAt(Date.now())
      setList((prev) => (res.ok && body
        ? { key, base, answer: { orders: body.orders ?? [], total: body.total ?? 0, totalPages: body.totalPages ?? 1 }, error: null }
        : { key, base, answer: prev?.key === key ? prev.answer : null, error: body?.error ?? `Nexus answered ${res.status}.` }))
    } catch (e) {
      if (controller.signal.aborted) return
      setReading(false)
      const error = e instanceof Error ? e.message : 'The list did not answer.'
      setList((prev) => ({ key, base, answer: prev?.key === key ? prev.answer : null, error }))
    }
  }, [listQuery, baseQuery, statsQuery])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])
  // Live: a new or changed order reads the list again (the order bus), and every 30 s while the page is in view.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void load() }
    const timer = window.setInterval(again, POLL_MS)
    document.addEventListener('visibilitychange', again)
    const es = new EventSource(`${getBackendUrl()}/api/orders/events`)
    const types = ['order.created', 'order.updated', 'order.cancelled', 'return.created'] as const
    for (const t of types) es.addEventListener(t, again)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', again)
      for (const t of types) es.removeEventListener(t, again)
      es.close()
    }
  }, [load])
  // The old list's auto-refresh (5 or 15 min), on top of the live feed and the 30 s read.
  useEffect(() => {
    if (!autoRefresh) return
    const timer = window.setInterval(() => void load(), autoRefresh * 60_000)
    return () => window.clearInterval(timer)
  }, [autoRefresh, load])

  const current = list && (list.key === listQuery || (phone && list.base === baseQuery)) ? list : null
  // Another tab, filter or search starts the phone list short again.
  useEffect(() => { setPhoneLimit(PHONE_FIRST) }, [filterQuery])
  const answer = current?.answer ?? null
  const failed = !!current?.error && !answer
  const rows = useMemo<OrderRowView[]>(() => (answer?.orders ?? []).map(orderRowView), [answer])
  const total = answer?.total ?? 0
  const pageCount = Math.max(1, answer?.totalPages ?? 1)

  // ── Saved views (the DS Views menu; the view on screen is `?view=<id>`) ──
  const paramsRef = useRef(params)
  paramsRef.current = params
  const showDeletedRef = useRef(showDeleted)
  showDeletedRef.current = showDeleted
  const viewIdRef = useRef<string | null>(null)
  // True only while the grid hands itself over: the remembered layout comes back, the address keeps its filters.
  const restoringRef = useRef(false)
  const applyPage = useCallback((page: Record<string, unknown> | null | undefined, id: string | null) => {
    const next = new URLSearchParams()
    if (showDeletedRef.current) next.set('showDeleted', 'true')
    for (const k of VIEW_KEYS) {
      const v = page?.[k]
      if (v == null || v === '') continue
      next.set(k, Array.isArray(v) ? v.join(',') : String(v))
    }
    if (id) next.set('view', id)
    const qs = next.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [pathname, router])
  const gridState = useGridState<ViewPage>({
    surface: 'orders',
    baseUrl: getBackendUrl(),
    getPageState: () => {
      const page: ViewPage = {}
      for (const k of VIEW_KEYS) { const v = paramsRef.current.get(k); if (v) page[k] = v }
      return page
    },
    applyPageState: (page) => { if (!restoringRef.current) applyPage(page, viewIdRef.current) },
    persistKeys: PERSIST_KEYS,
  })
  // The views the old page saved hold the address's keys, not the DS payload: read them too, so they still apply.
  const [legacy, setLegacy] = useState<ReadonlyMap<string, LegacyView['filters']>>(new Map())
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/saved-views?surface=orders`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d && Array.isArray(d.items)) setLegacy(new Map((d.items as LegacyView[]).map((v) => [v.id, v.filters ?? null]))) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  const views = useMemo(() => ({
    ...gridState,
    apply: (view: Parameters<typeof gridState.apply>[0]) => {
      viewIdRef.current = view.id
      if (view.payload) gridState.apply(view)
      else applyPage(legacy.get(view.id), view.id)
      gridState.markActive(view.id)
    },
  }), [gridState, legacy, applyPage])
  const viewParam = params.get('view') ?? ''
  const { loaded: viewsLoaded, activeId, markActive } = gridState
  useEffect(() => {
    if (!viewsLoaded) return
    viewIdRef.current = viewParam || null
    if ((activeId ?? '') !== viewParam) markActive(viewParam || null)
  }, [viewsLoaded, viewParam, activeId, markActive])

  // ── Search (debounced into the address) ──
  const [searchDraft, setSearchDraft] = useState(search)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => { setSearchDraft(search) }, [search])
  useEffect(() => {
    if (searchDraft.trim() === search) return
    const t = window.setTimeout(() => updateUrl({ search: searchDraft.trim() || undefined, page: undefined }), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(t)
  }, [searchDraft, search, updateUrl])

  // ── Grid and ticks ──
  const apiRef = useRef<GridApi<OrderRowView> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback((e: GridReadyEvent<OrderRowView>) => {
    apiRef.current = e.api
    restoringRef.current = true
    try { bindState.current(e.api) } finally { restoringRef.current = false }
  }, [])
  // The server sorts (sortBy / sortDir; newest first when the address names none); the grid draws the arrow.
  const sortBy = params.get('sortBy') || 'purchaseDate'
  const sortDir: GridSort['dir'] = params.get('sortDir') === 'asc' ? 'asc' : 'desc'
  const sortCol = columnOfSort(sortBy)
  const sort = useMemo<GridSort | null>(() => (sortCol ? { col: sortCol, dir: sortDir } : null), [sortCol, sortDir])
  const onSort = useCallback((next: GridSort) => {
    const by = SORT_BY_COLUMN[next.col]
    if (!by) return
    updateUrl({ sortBy: by === 'purchaseDate' ? undefined : by, sortDir: next.dir === 'desc' ? undefined : next.dir, page: undefined })
  }, [updateUrl])
  const [ticked, setTicked] = useState<string[]>([])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<OrderRowView>['onSelectionChanged']>>((e) => {
    setTicked(e.api.getSelectedRows().map((r) => r.id))
  }, [])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked([]) }, [liveApi])
  // Another tab, filter, lens or page is another list: nothing stays ticked from the old one.
  useEffect(() => { clearTicks() }, [listQuery, lens, clearTicks])

  // ── Banner ──
  const [notice, setNotice] = useState<Notice | null>(SHIPPING_MOVED)
  const onBulkDone = useCallback((n: Notice) => { setNotice(n); clearTicks(); void load() }, [clearTicks, load])
  const canEdit = authStatus !== 'authed' || has('orders.edit')
  const canReview = canEdit || has('reviews.manage')
  const held: BulkHeld = {
    edit: canEdit ? null : needsPermission('Edit orders', 'change orders'),
    reviews: canReview ? null : REVIEWS_HELD,
  }

  // ── Tabs, fulfilment, filters ──
  const setTab = useCallback((id: string) => {
    const def = ORDER_TABS.find((t) => t.id === id)
    if (!def) return
    updateUrl({ status: def.status, noInvoice: def.noInvoice ? 'true' : undefined, page: undefined })
  }, [updateUrl])
  // The counts are of the live orders: in Trash they would be wrong, so no count is shown there.
  const tabs = useMemo(
    () => ORDER_TABS.map((t) => ({ id: t.id, label: t.label, count: tabCount(showDeleted ? null : stats, t.id) ?? null })),
    [stats, showDeleted],
  )
  const fulfilmentOptions = useMemo(
    () => FULFILMENT_OPTIONS.map((o) => ({ value: o.value, label: phone ? o.short : o.label })),
    [phone],
  )
  const dimensions = useMemo<FilterDimension[]>(() => [
    {
      key: 'channel', label: 'Channel', kind: 'select', options: [...CHANNEL_OPTIONS], value: channel, placeholder: 'All channels',
      onChange: (next) => updateUrl({ channel: next || undefined, page: undefined }),
    },
    { key: 'from', label: 'Ordered from', kind: 'date', value: dateFrom, max: dateTo || undefined, onChange: (next) => updateUrl({ dateFrom: next || undefined, dateRange: undefined, page: undefined }) },
    { key: 'to', label: 'to', kind: 'date', value: dateTo, min: dateFrom || undefined, onChange: (next) => updateUrl({ dateTo: next || undefined, dateRange: undefined, page: undefined }) },
  ], [channel, dateFrom, dateTo, updateUrl])
  const chips = useMemo(() => addressFilters(params), [params])
  const filtersOn = filtersOnCount(params)
  const clearFilters = useCallback(() => {
    setSearchDraft('')
    const qs = clearedQuery(params)
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [params, pathname, router])
  const chipRow = chips.length > 0 ? (
    <>
      {chips.map((c) => (
        <FilterChip
          key={c.key}
          pressed
          aria-label={`Remove the filter ${c.label}`}
          badge={<X size={12} aria-hidden />}
          onClick={() => updateUrl({ [c.key]: undefined, page: undefined })}
        >
          {c.label}
        </FilterChip>
      ))}
    </>
  ) : undefined

  // ── Keys (the ONE info icon by the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const focusedRow = useCallback((): OrderRowView | null => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'order')
  }, [liveApi])
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    {
      key: 'x', label: 'Tick the row',
      run: () => { const r = focusedRow(); const node = r ? liveApi()?.getRowNode(r.id) : null; if (node?.selectable) node.setSelected(!node.isSelected()) },
    },
    { key: 'Enter', label: 'Open the order', run: () => { const r = focusedRow(); if (r) router.push(`/orders/${r.id}`) } },
    { key: 'o', label: 'Open in Outbound', run: () => { const r = focusedRow(); if (r?.outboundHref) router.push(r.outboundHref) } },
    ...ORDER_TABS.map((t) => ({ key: t.key, label: t.label, run: () => setTab(t.id) })),
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !phone, fromPage: true })

  // ── The frame ──
  const root = useRef<HTMLDivElement>(null)
  const trashHref = ORDERS_TRASH_HREF
  // The menus' native links keep the business prefix (copied or opened in a new tab).
  const workspaceId = workspaceFromPath(address)
  const crumb = showDeleted ? 'Trash' : 'All orders'
  // The old list's live chips (push health, Amazon sync, last read), before the header buttons.
  const live = (
    <span className={s.live}>
      <LivePulse />
      <PushHealthChip />
      <LiveSyncBadge />
      <FreshnessIndicator lastFetchedAt={lastReadAt} onRefresh={() => void load()} loading={reading} error={failed} />
    </span>
  )
  const actions = phone ? undefined : showDeleted ? (
    <>
      {live}
      <Button size="sm" asChild><Link href="/orders"><ArrowLeft size={13} aria-hidden /> Back to orders</Link></Button>
    </>
  ) : (
    <>
      {live}
      <Button size="sm" asChild><Link href="/fulfillment/outbound"><ListTodo size={13} aria-hidden /> Ship queue in Outbound</Link></Button>
      <Button size="sm" asChild><Link href={trashHref} title="Opens the orders in Trash"><Trash2 size={13} aria-hidden /> Trash</Link></Button>
    </>
  )
  // ── The card ──
  const words = phone ? SEARCH_WORDS.phone : SEARCH_WORDS.desk
  const searchBox = (
    <Input
      ref={searchRef}
      size={phone ? 'md' : 'sm'}
      touch={phone}
      type="search"
      aria-label={words.label}
      placeholder={words.placeholder}
      leadingIcon={<Search size={phone ? 15 : 13} aria-hidden />}
      value={searchDraft}
      onChange={(e) => setSearchDraft(e.target.value)}
    />
  )
  const filterBar = <FilterBar layout="inline" dimensions={dimensions} presets={chipRow} onClear={clearFilters} activeCount={filtersOn} />
  const lensControl = (
    <SegmentedControl
      ariaLabel="Columns"
      size="sm"
      options={LENSES.map((l) => ({ value: l.value, label: l.label }))}
      value={lens}
      onChange={(v) => updateUrl({ lens: v === 'grid' ? undefined : v })}
    />
  )
  // The server's own CSV of this list (every page, the same filters and sort): GET /api/orders/export.csv.
  const exportHref = `${getBackendUrl()}/api/orders/export.csv${filterQuery ? `?${filterQuery}` : ''}`
  const exportButton = answer && total > 0 ? (
    <Button size="sm" asChild><a href={exportHref} download><Download size={13} aria-hidden /> Export CSV</a></Button>
  ) : (
    <Button size="sm" heldReason={answer ? 'No orders to export' : 'Reading the orders…'}><Download size={13} aria-hidden /> Export CSV</Button>
  )
  // The old list's own Customers, Financials and Returns lists, next to the board's column sets.
  const listItems: MenuItemDef[] = [
    { id: 'grid', label: 'Orders grid', checked: !oldList, onSelect: () => updateUrl({ list: undefined }) },
    ...OLD_LISTS.map((l) => ({ id: l.value, label: l.label, checked: oldList === l.value, onSelect: () => updateUrl({ list: l.value, page: undefined }) })),
  ]
  const listsMenu = (
    <Menu
      label={<>{oldList ? OLD_LISTS.find((l) => l.value === oldList)?.label : 'Lists'} <ChevronDown size={13} aria-hidden /></>}
      items={listItems}
      align="right"
      triggerProps={{ className: 'nds-btn sm', 'aria-label': 'Open another list' }}
    />
  )
  // ⋯ More: what the old toolbar held that the board has no room for.
  const moreItems: MenuItemDef[] = [
    { id: 'h-rows', heading: true, label: 'Rows' },
    ...DENSITIES.map((d) => ({ id: `density-${d.value}`, label: d.label, checked: density === d.value, onSelect: () => { setDensity(d.value); remember('orders.density', d.value) } })),
    { id: 'h-refresh', heading: true, label: 'Auto-refresh' },
    ...AUTO_REFRESH.map((m) => ({
      id: `refresh-${m}`, label: m ? `Every ${m} minutes` : 'Off (live feed only)', checked: autoRefresh === m,
      onSelect: () => { setAutoRefresh(m); remember('orders.autoRefreshMin', String(m)) },
    })),
    { id: 'refresh-now', label: 'Refresh now', onSelect: () => void load() },
    { id: 'sep-1', separator: true },
    oldList || phone
      ? { id: 'columns', label: 'Columns…', disabled: true, description: 'Only on the orders grid' }
      : { id: 'columns', label: 'Columns…', onSelect: () => setColumnsOpen(true) },
    { id: 'snapshot', label: 'Show the snapshot', checked: snapshot, onSelect: () => { setSnapshot(!snapshot); remember('orders.snapshot', String(!snapshot)) } },
    { id: 'sep-2', separator: true },
    { id: 'review-rules', label: 'Review rules', href: workspaceHref(workspaceId, '/marketing/reviews/requests/rules') },
  ]
  const moreMenu = (
    <Menu label={<MoreHorizontal size={14} aria-hidden />} items={moreItems} align="right" triggerProps={{ className: 'nds-btn sm', 'aria-label': 'More for the orders list' }} />
  )
  // A phone has room for ONE ⋯: the lists and the More items together, every target 44 px (DS `touch`). In the band it
  // sits on the right, so its menu opens leftwards; on an old list's bar it sits on the left and opens rightwards (end-
  // aligned there it ran 8 px off the left edge and wrapped every item).
  const phoneMenu = (align: 'left' | 'right') => (
    <Menu
      touch
      label={<MoreHorizontal size={16} aria-hidden />}
      items={[{ id: 'h-lists', heading: true, label: 'Lists' }, ...listItems, { id: 'sep-lists', separator: true }, ...moreItems]}
      align={align}
      triggerProps={{ className: 'nds-btn', 'aria-label': 'More for the orders list' }}
    />
  )
  // Phone: the ONE ⋯ sits in the band beside the title (board O33p: search + Filters alone on the card's bar).
  const subheader = (
    <OrdersSubheader root={root} active={showDeleted ? 'trash' : 'all'} header={(
      <PageHeader
        eyebrow={<Breadcrumbs items={[{ label: 'Orders', href: '/orders' }, { label: crumb, href: showDeleted ? trashHref : '/orders', current: true }]} LinkComponent={Link} />}
        title="Orders"
        subtitle={phone ? 'Every order, every channel' : 'Every order from Amazon, eBay, Shopify and Etsy'}
        actions={phone ? (oldList ? undefined : phoneMenu('right')) : actions}
      />
    )} />
  )

  const toolbarRight = ticked.length > 0
    ? <Button size="sm" variant="quiet" onClick={clearTicks}>Clear</Button>
    : <><GridViewsMenu views={views} />{exportButton}{lensControl}{listsMenu}{moreMenu}</>
  const failedCard = (
    <EmptyState
      icon={<ShoppingCart size={20} aria-hidden />}
      title="Could not read the orders"
      description={current?.error ?? 'Try again in a moment.'}
      action={<Button size="sm" onClick={() => void load()}>Try again</Button>}
    />
  )
  const emptyCard = (
    <EmptyState
      icon={<ShoppingCart size={20} aria-hidden />}
      title={showDeleted ? 'Trash is empty' : 'No orders here'}
      description={showDeleted ? 'Orders moved to Trash show here.' : 'Try another tab or clear the search.'}
    />
  )
  const count = ticked.length ? <>Selected <b>{ticked.length}</b></> : answer ? countWords(total) : undefined
  const phoneRows = answer ? rows.slice(0, phoneLimit) : null
  const moreWords = phone && answer ? showMoreWords(Math.min(phoneLimit, rows.length), total) : null

  return (
    <AreaFrame ref={root} kind="sheet" subheader={subheader} phoneTouch>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {notice && (
            <Banner
              tone={notice.tone}
              title={notice.title}
              onDismiss={() => setNotice(null)}
              action={notice.shipQueue ? <Button size="sm" asChild><Link href="/fulfillment/outbound">Go to the ship queue</Link></Button> : undefined}
            >
              <span className={s.wrap}>{notice.description}</span>
            </Banner>
          )}
          {current?.error && answer && (
            <Banner tone="danger" title="The orders could not be read again" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
              <span className={s.wrap}>{current.error} The rows below are from the last read.</span>
            </Banner>
          )}
          <div>
            <SegmentedControl
              ariaLabel="Fulfilment"
              size="sm"
              options={fulfilmentOptions}
              value={scope}
              onChange={(v) => updateUrl({ fulfillment: v === 'ALL' ? undefined : v, page: undefined })}
            />
          </div>
          {snapshot && <GlobalSnapshot />}
          <Tabs ariaLabel="Order status" tabs={tabs} active={tab satisfies OrderTabId} onChange={setTab} overflow="scroll" />
          {!phone && filterBar}
        </div>

        <div className={phone || oldList ? s.card : s.sheet}>
          {oldList ? (
            <>
              <div className={s.listBar}>
                <Button size={phone ? 'md' : 'sm'} onClick={() => updateUrl({ list: undefined })}><ArrowLeft size={13} aria-hidden /> Orders grid</Button>
                {phone ? phoneMenu('left') : <>{listsMenu}{moreMenu}</>}
              </div>
              {oldList === 'customers' && <CustomerLens />}
              {oldList === 'financials' && <FinancialsLens orders={(answer?.orders ?? []) as unknown as Parameters<typeof FinancialsLens>[0]['orders']} />}
              {oldList === 'returns' && <ReturnsLens />}
            </>
          ) : phone ? (
            <OrderCards
              rows={failed ? [] : phoneRows}
              count={answer ? countWords(total) : undefined}
              search={searchBox}
              tools={filterBar}
              state={failed ? failedCard : answer && rows.length === 0 ? emptyCard : null}
              more={moreWords ? { label: moreWords, onMore: () => setPhoneLimit((n) => n + PHONE_STEP) } : null}
            />
          ) : (
            <GridCard
              dock
              toolbar={(
                <GridToolbar
                  count={count}
                  right={toolbarRight}
                >
                  {ticked.length > 0
                    ? <BulkActionBar selectedIds={ticked} showDeleted={showDeleted} held={held} onDone={onBulkDone} />
                    : <GridSearchSlot>{searchBox}</GridSearchSlot>}
                </GridToolbar>
              )}
              // The DS's one sheet footer (Outbound v2 round 2, L2): count · pages + rows per page (more than one page) · `?`.
              footer={(
                <GridSheetFooter
                  count={answer ? countWords(total) : null}
                  hints={narrow ? null : KEY_HINTS}
                  touch={narrow}
                  pager={{
                    page, pageCount, pageSize, pageSizes: PAGE_SIZES,
                    onPage: (p) => updateUrl({ page: p === 1 ? undefined : String(p) }),
                    onPageSize: (n) => updateUrl({ pageSize: n === 50 ? undefined : String(n), page: undefined }),
                  }}
                />
              )}
            >
              {failed ? failedCard : !answer ? (
                <GridLoadingOverlay rows={8} />
              ) : rows.length === 0 ? emptyCard : (
                <GridLens
                  lens={lens}
                  rows={rows}
                  sort={sort}
                  onSort={onSort}
                  initialState={gridState.initialState}
                  density={density}
                  onGridReady={onGridReady}
                  onSelectionChanged={onSelectionChanged}
                />
              )}
            </GridCard>
          )}
        </div>
      </div>
      <ColumnsModal open={columnsOpen} onClose={() => setColumnsOpen(false)} api={liveApi} />
    </AreaFrame>
  )
}
