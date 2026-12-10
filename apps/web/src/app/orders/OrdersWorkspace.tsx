'use client'

/**
 * Orders › All orders (`/orders`; Outbound v2 U17, boards O33OrdersList and O33OrdersListPhone). Every order from Amazon,
 * eBay, Shopify and Etsy. Shipping moved to Outbound: shipments, labels and tracking are no longer made here; each row
 * has an "Open in Outbound" button (`/fulfillment/outbound?order=<id>`).
 *
 *   Band             crumbs Orders › All orders, "Orders", its sub; Ship queue in Outbound · Trash (desktop only)
 *   Above the card   the banner ("Shipping moved to Outbound", then each bulk step's answer), the fulfilment control
 *                    (All channels · Seller fulfilled (FBM) · Fulfilled by Amazon (FBA)), the status tabs with the server's
 *                    counts, the filter bar (Channel · Ordered from · to · Saved view)
 *   Card (GridCard)  the count, the search and the lens (Grid · Customer · Financials · Returns), or the ticked rows'
 *                    Issue invoices · Request reviews · Move to Trash… and Clear; one API page; the pager with the ONE key hint
 *   Phone (< 720 px) the DS card list (`OrderCards`): short fulfilment words, no header actions, no ticks, "Show n more"
 *   Trash            `?showDeleted=true` (the address Outbound's "Opens Trash in Nexus" uses; the old `?deleted=true` too):
 *                    the orders in Trash, Restore and Delete permanently
 *
 * Everything the list shows is in the address, so a link or a reload lands on the same list.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ListTodo, Search, ShoppingCart, Trash2 } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
// The address WITH its /w/<business> prefix, for the area menu's native links (as the Outbound and Bulk operations frames).
import { usePathname as useAddressPathname } from 'next/navigation'
import { Banner, EmptyState, Tabs, useNarrow } from '@/design-system/components'
import { useCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridKeyHint, GridLoadingOverlay, GridPager, GridSearchSlot, useGridShortcuts,
  type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { AreaFrame, FilterBar, GridToolbar, PageHeader, WorkspaceSubheader, type FilterDimension } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { Button, Input, SegmentedControl } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { usePathname, useRouter } from '@/lib/workspaces/navigation'
import { useAreaChrome, useAreaNavigate } from '@/lib/workspaces/useAreaChrome'
import { workspaceFromPath, workspaceHref } from '@/lib/workspaces/paths'
import { needsPermission } from '../fulfillment/outbound/_lib/heldWords'
import { BulkActionBar, type BulkHeld } from './_components/BulkActionBar'
import { OrderCards } from './_components/OrderCards'
import { GridLens } from './_lenses/GridLens'
import {
  CHANNEL_OPTIONS, FULFILMENT_OPTIONS, KEY_HINTS, LENSES, ORDER_TABS, PHONE_FIRST, PHONE_STEP, SHIPPING_MOVED,
  countWords, fulfilmentOf, lensOf, orderRowView, showMoreWords, tabCount, tabOf,
  type Notice, type OrderListRow, type OrderRowView, type OrderStats, type OrderTabId,
} from './_lib/ordersListOutbound'
import s from './orders.module.css'

const PAGE_SIZES = [25, 50, 100, 200] as const
const SEARCH_DEBOUNCE_MS = 250
const POLL_MS = 30_000
/** What the list sends to GET /api/orders, as the address holds it (old links' filters too: a customer's e-mail, …). */
const LIST_KEYS = [
  'search', 'channel', 'marketplace', 'status', 'fulfillment', 'reviewStatus', 'hasReturn', 'hasRefund', 'reviewEligible',
  'customerEmail', 'noInvoice', 'orderType', 'dateRange', 'dateFrom', 'dateTo', 'sortBy', 'sortDir',
] as const
/** The tab counts move with the scope, never with the tab itself. */
const SCOPE_KEYS = ['channel', 'marketplace', 'fulfillment', 'dateRange', 'dateFrom', 'dateTo'] as const
const SEARCH_WORDS = {
  desk: { placeholder: 'Search order, buyer or SKU', label: 'Search order number, buyer, SKU or title' },
  phone: { placeholder: 'Order, buyer or SKU', label: 'Search order, buyer or SKU' },
}

interface SavedView { id: string; name: string; filters?: Record<string, unknown> | null }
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
  const page = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1)
  const pageSize = Math.min(500, parseInt(params.get('pageSize') ?? '50', 10) || 50)
  const search = params.get('search') ?? ''
  const tab = tabOf(params.get('status'), params.get('noInvoice') === 'true')
  const scope = fulfilmentOf(params.get('fulfillment'))
  const channel = (params.get('channel') ?? '').split(',').filter(Boolean)[0] ?? ''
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

  // ── Phone ──
  const narrow = useNarrow()
  const phone = useCardList()
  const [phoneLimit, setPhoneLimit] = useState(PHONE_FIRST)
  // A phone reads as many rows as it shows (in steps of the desktop page), from the first page.
  const readSize = phone ? Math.min(500, Math.max(50, Math.ceil(phoneLimit / 50) * 50)) : pageSize
  const readPage = phone ? 1 : page

  // ── The reads: the list and the tab counts ──
  const listQuery = useMemo(() => {
    const qs = pick(params, LIST_KEYS)
    qs.set('page', String(readPage))
    qs.set('pageSize', String(readSize))
    if (showDeleted) qs.set('deleted', 'true')
    return qs.toString()
  }, [params, readPage, readSize, showDeleted])
  const statsQuery = useMemo(() => pick(params, SCOPE_KEYS).toString(), [params])

  const [list, setList] = useState<{ key: string; answer: ListAnswer | null; error: string | null } | null>(null)
  const [stats, setStats] = useState<OrderStats | null>(null)
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const key = listQuery
    try {
      const [res, st] = await Promise.all([
        fetch(`${getBackendUrl()}/api/orders?${key}`, { cache: 'no-store', signal: controller.signal }),
        fetch(`${getBackendUrl()}/api/orders/stats${statsQuery ? `?${statsQuery}` : ''}`, { cache: 'no-store', signal: controller.signal }),
      ])
      const body = await res.json().catch(() => null)
      if (controller.signal.aborted) return
      if (st.ok) setStats(await st.json().catch(() => null))
      setList((prev) => (res.ok && body
        ? { key, answer: { orders: body.orders ?? [], total: body.total ?? 0, totalPages: body.totalPages ?? 1 }, error: null }
        : { key, answer: prev?.key === key ? prev.answer : null, error: body?.error ?? `Nexus answered ${res.status}.` }))
    } catch (e) {
      if (controller.signal.aborted) return
      const error = e instanceof Error ? e.message : 'The list did not answer.'
      setList((prev) => ({ key, answer: prev?.key === key ? prev.answer : null, error }))
    }
  }, [listQuery, statsQuery])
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

  const current = list && list.key === listQuery ? list : null
  const answer = current?.answer ?? null
  const failed = !!current?.error && !answer
  const rows = useMemo<OrderRowView[]>(() => (answer?.orders ?? []).map(orderRowView), [answer])
  const total = answer?.total ?? 0
  const pageCount = Math.max(1, answer?.totalPages ?? 1)

  // ── Saved views (the filter bar's "Saved view") ──
  const [views, setViews] = useState<SavedView[]>([])
  const [viewId, setViewId] = useState('')
  useEffect(() => {
    let live = true
    fetch(`${getBackendUrl()}/api/saved-views?surface=orders`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live && d) setViews(Array.isArray(d.items) ? d.items : []) })
      .catch(() => {})
    return () => { live = false }
  }, [])
  const applyView = useCallback((id: string) => {
    setViewId(id)
    const view = views.find((v) => v.id === id)
    const next = new URLSearchParams()
    if (showDeleted) next.set('showDeleted', 'true')
    for (const [k, v] of Object.entries(view?.filters ?? {})) {
      if (v == null || v === '') continue
      next.set(k, Array.isArray(v) ? v.join(',') : String(v))
    }
    const qs = next.toString()
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false })
  }, [views, showDeleted, pathname, router])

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
  const onGridReady = useCallback((e: GridReadyEvent<OrderRowView>) => { apiRef.current = e.api }, [])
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
    reviews: canReview ? null : needsPermission('Edit orders', 'request reviews'),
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
      key: 'channel', label: 'Channel', kind: 'select', options: [...CHANNEL_OPTIONS], value: channel, placeholder: 'Every channel',
      onChange: (next) => updateUrl({ channel: next || undefined, page: undefined }),
    },
    { key: 'from', label: 'Ordered from', kind: 'date', value: dateFrom, max: dateTo || undefined, onChange: (next) => updateUrl({ dateFrom: next || undefined, dateRange: undefined, page: undefined }) },
    { key: 'to', label: 'to', kind: 'date', value: dateTo, min: dateFrom || undefined, onChange: (next) => updateUrl({ dateTo: next || undefined, dateRange: undefined, page: undefined }) },
    {
      key: 'view', label: 'Saved view', kind: 'select', options: views.map((v) => ({ value: v.id, label: v.name })), value: viewId, placeholder: 'None',
      onChange: applyView,
    },
  ], [channel, dateFrom, dateTo, views, viewId, applyView, updateUrl])
  const filtersOn = (channel ? 1 : 0) + (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + (search ? 1 : 0) + (viewId ? 1 : 0)
  const clearFilters = useCallback(() => {
    setSearchDraft('')
    setViewId('')
    updateUrl({ search: undefined, channel: undefined, dateFrom: undefined, dateTo: undefined, dateRange: undefined, page: undefined })
  }, [updateUrl])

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
  useGridShortcuts(hostRef, shortcuts, { enabled: !phone })

  // ── The frame ──
  const root = useRef<HTMLDivElement>(null)
  const chrome = useAreaChrome(root)
  const navigate = useAreaNavigate()
  const trashHref = '/orders?showDeleted=true'
  // The menu's native links keep the business prefix (copied or opened in a new tab).
  const workspaceId = workspaceFromPath(address)
  const groups = [{
    id: 'orders', label: 'Orders', items: [
      { id: 'all', label: 'All orders', href: workspaceHref(workspaceId, '/orders'), active: !showDeleted, icon: <ShoppingCart size={16} aria-hidden /> },
      { id: 'trash', label: 'Trash', href: workspaceHref(workspaceId, trashHref), active: showDeleted, icon: <Trash2 size={16} aria-hidden /> },
    ],
  }]
  const crumb = showDeleted ? 'Trash' : 'All orders'
  const actions = phone ? undefined : showDeleted ? (
    <Button size="sm" asChild><Link href="/orders"><ArrowLeft size={13} aria-hidden /> Back to orders</Link></Button>
  ) : (
    <>
      <Button size="sm" asChild><Link href="/fulfillment/outbound"><ListTodo size={13} aria-hidden /> Ship queue in Outbound</Link></Button>
      <Button size="sm" asChild><Link href={trashHref} title="Opens the orders in Trash"><Trash2 size={13} aria-hidden /> Trash</Link></Button>
    </>
  )
  const subheader = (
    <WorkspaceSubheader
      chrome={chrome}
      navigationLabel="Orders navigation"
      title="Orders"
      subtitle="All channels"
      groups={groups}
      onNavigate={navigate}
      header={(
        <PageHeader
          eyebrow={<Breadcrumbs items={[{ label: 'Orders', href: '/orders' }, { label: crumb, href: showDeleted ? trashHref : '/orders', current: true }]} LinkComponent={Link} />}
          title="Orders"
          subtitle={phone ? 'Every order, every channel' : 'Every order from Amazon, eBay, Shopify and Etsy'}
          actions={actions}
        />
      )}
    />
  )

  // ── The card ──
  const words = phone ? SEARCH_WORDS.phone : SEARCH_WORDS.desk
  const searchBox = (
    <Input
      ref={searchRef}
      size="sm"
      type="search"
      aria-label={words.label}
      placeholder={words.placeholder}
      leadingIcon={<Search size={13} aria-hidden />}
      value={searchDraft}
      onChange={(e) => setSearchDraft(e.target.value)}
    />
  )
  const filterBar = <FilterBar layout="inline" dimensions={dimensions} onClear={clearFilters} activeCount={filtersOn} />
  const lensControl = (
    <SegmentedControl
      ariaLabel="Columns"
      size="sm"
      options={LENSES.map((l) => ({ value: l.value, label: l.label }))}
      value={lens}
      onChange={(v) => updateUrl({ lens: v === 'grid' ? undefined : v })}
    />
  )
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
    <AreaFrame ref={root} kind="sheet" subheader={subheader}>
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
          <Tabs ariaLabel="Order status" tabs={tabs} active={tab satisfies OrderTabId} onChange={setTab} overflow="scroll" />
          {!phone && filterBar}
        </div>

        <div className={s.card}>
          {phone ? (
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
              toolbar={(
                <GridToolbar
                  count={count}
                  right={ticked.length > 0 ? <Button size="sm" variant="quiet" onClick={clearTicks}>Clear</Button> : lensControl}
                >
                  {ticked.length > 0
                    ? <BulkActionBar selectedIds={ticked} showDeleted={showDeleted} held={held} onDone={onBulkDone} />
                    : <GridSearchSlot>{searchBox}</GridSearchSlot>}
                </GridToolbar>
              )}
              footer={(
                <GridPager
                  page={page}
                  pageCount={pageCount}
                  pageSize={pageSize}
                  pageSizes={PAGE_SIZES}
                  onPage={(p) => updateUrl({ page: p === 1 ? undefined : String(p) })}
                  onPageSize={(n) => updateUrl({ pageSize: n === 50 ? undefined : String(n), page: undefined })}
                  left={narrow ? undefined : <GridKeyHint placement="pager" hints={KEY_HINTS} />}
                  count={answer ? countWords(total) : undefined}
                />
              )}
            >
              {failed ? failedCard : !answer ? (
                <GridLoadingOverlay rows={8} />
              ) : rows.length === 0 ? emptyCard : (
                <GridLens lens={lens} rows={rows} onGridReady={onGridReady} onSelectionChanged={onSelectionChanged} />
              )}
            </GridCard>
          )}
        </div>
      </div>
    </AreaFrame>
  )
}
