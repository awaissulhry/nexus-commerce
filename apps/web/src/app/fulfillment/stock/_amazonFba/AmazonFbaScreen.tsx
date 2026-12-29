'use client'

/**
 * ISR v2 ST-10 — Stock › Amazon FBA (`/fulfillment/stock/amazon-fba`; boards S09, S09P, S09s). READ ONLY: Amazon manages
 * these numbers; nothing on this page sends a quantity (Owner O8), its one press asks for a fresh read. Sending stock and what
 * to send live in Outbound › FBA and Replenishment; the page links there.
 *
 *   Header   "Amazon FBA" + "Amazon-managed · read only"; right: "Updated 10:42 · live" + Refresh (reads Nexus again)
 *   Tabs     By SKU (the whole board) · Per centre · Aged · Unfulfillable · FBA vs Nexus (`?view=`)
 *   Read     when Amazon was last read, its cadence, "reads only, never sends a quantity", and "Ask Amazon now": one fresh read
 *            (AskAmazon.tsx; held with its reason, at most once in 15 minutes). Off / no account are said in their own words (S09s).
 *   Tiles    Available at Amazon · Reserved by Amazon · On the way to Amazon · Ours, own warehouses (apart, never added)
 *   Markets  one bar per FBA location (market), and the card "Amazon FBA in three places" (links out)
 *   Sheet    Product · one column per market · All FBA · Ours (apart) · What to send; search SKU / ASIN, Market, "Has stock
 *            on the way", "None left at Amazon" and Brand in the address (SK-4a: the read carries the brand); Views · Columns · Export CSV; the
 *            one grid footer
 *   Tabs     Per centre · Aged · Unfulfillable (CentresViews.tsx) and FBA vs Nexus (CompareView.tsx): from the nightly reads of
 *            what Amazon itself writes; a switch that is off is said in one sentence, never a wrong number or a sample
 *   Phone    View select, the read line, one card per market, search, the SKU cards, two links
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Boxes, ClipboardList, Lock, Play, Search, Truck } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Card, EmptyState, MetricStrip, ProgressBar, Tabs, useNarrow, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridDensityName, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Input, Select } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { crossLinkHref } from '../../_area/links'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { outboundHref } from '../../outbound/_lib/outboundRoutes'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { usePublishProductList } from '../_window/productList'
import { FBA_PRODUCT_PAGES, FBA_READS, readFbaProducts } from './fbaApi'
import { FBA_DEFAULT_COLDEF, fbaColumnSpecs, fbaColumns, type FbaGridContext } from './fbaColumns'
import {
  FBA_VIEWS, VIEW_WORDS, availableHint, clearedFba, fbaCsvColumns, fbaFiltersOn, fbaMarkets, fbaRows, fbaTiles,
  fbaBrandOptions, filterFbaRows, lastChange, marketCode, marketShare, marketWords, n, newer, onTheWayByProduct, oursHint, ownWarehouses,
  parseFbaParams, phoneLine, readLead, readLineWords, readState, serializeFbaParams,
  type ApiProduct, type FbaParams, type FbaRow, type FbaSyncStatus, type FbaView, type LocationsAnswer, type ShipmentsAnswer,
} from './fbaModel'
import { AskAmazonButton, useAskAmazon } from './AskAmazon'
import { CentresSection } from './CentresViews'
import { CompareView } from './CompareView'
import { lastReadWords, type CentresAnswer, type CompareAnswer } from './fbaMore'
import s from './amazonFba.module.css'

const PATH = stockHref('amazonFba')
const SUBTITLE = 'What Amazon holds for us, per market. Read only: Amazon manages these numbers.'
const INVALIDATE: InvalidationType[] = ['inventory.stock_changed', 'stock.adjusted', 'stock.transferred']
const ROW_ID: NonNullable<NexusGridProps<FbaRow>['getRowId']> = (p) => p.data.id
const READ_WORDS = 'The FBA numbers did not answer. Nothing was changed. Check the connection, then try again.'
const FOOT_WORDS = 'Only the FBA read writes these numbers, and it never zeroes a SKU that Amazon’s answer leaves out.'

interface ViewPage extends Partial<Omit<FbaParams, 'page' | 'view'>> { columns?: string[]; density?: GridDensityName }

const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })

export function AmazonFbaScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseFbaParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: FbaParams) => FbaParams) => {
    const next = serializeFbaParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const filtersOn = fbaFiltersOn(state)
  const clearAll = useCallback(() => setState(clearedFba), [setState])

  // ── Reads (GET only) ──
  const { connected } = useListingEvents(canView && streamsEnabled())
  const locations = useAreaLive<LocationsAnswer>({ url: canView ? FBA_READS.locations : null, stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 60_000 })
  const shipments = useAreaLive<ShipmentsAnswer>({ url: canView ? FBA_READS.shipments : null, stream: 'none', intervalMs: 120_000 })
  const centres = useAreaLive<CentresAnswer>({ url: canView ? FBA_READS.centres : null, stream: 'none', intervalMs: 300_000 })
  // The tab's number: every difference, whatever the tab itself filters by.
  const differs = useAreaLive<CompareAnswer>({ url: canView ? `${FBA_READS.compare}?pageSize=25` : null, stream: 'none', intervalMs: 300_000 })
  const sync = useAreaLive<FbaSyncStatus>({ url: canView ? FBA_READS.syncStatus : null, stream: 'none', intervalMs: 60_000 })

  const markets = useMemo(() => fbaMarkets(locations.data?.locations ?? []), [locations.data])
  const own = useMemo(() => ownWarehouses(locations.data?.locations ?? []), [locations.data])
  const fbaIds = markets.map((m) => m.id).join(',')
  const [products, setProducts] = useState<{ list: ApiProduct[]; cut: boolean } | null>(null)
  const [productsFailed, setProductsFailed] = useState(false)
  const [productsReading, setProductsReading] = useState(false)
  useEffect(() => {
    if (!locations.data) return
    const ids = fbaIds ? fbaIds.split(',') : []
    if (!ids.length) { setProducts({ list: [], cut: false }); setProductsFailed(false); return }
    const ctl = new AbortController()
    setProductsReading(true)
    void readFbaProducts(ids, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return
      setProductsReading(false)
      if (r) { setProducts({ list: r.products, cut: r.cut }); setProductsFailed(false) } else setProductsFailed(true)
    })
    return () => ctl.abort()
  }, [locations.data, locations.updatedAt, fbaIds])

  const refreshAll = useCallback(() => {
    locations.refresh(); shipments.refresh(); centres.refresh(); differs.refresh(); sync.refresh()
  }, [locations, shipments, centres, differs, sync])
  const ask = useAskAmazon(canView, refreshAll)

  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t) }, [])

  // ── Rows ──
  const ownIds = useMemo(() => new Set(own.map((l) => l.id)), [own])
  const way = useMemo(() => onTheWayByProduct(shipments.data?.items ?? []), [shipments.data])
  const allRows = useMemo(() => (products ? fbaRows(products.list, markets, ownIds, way) : null), [products, markets, ownIds, way])
  const filtered = useMemo(() => (allRows ? filterFbaRows(allRows, state) : null), [allRows, state])
  const brandOptions = useMemo(() => (allRows ? fbaBrandOptions(allRows) : []), [allRows])
  const offset = filtered && (state.page - 1) * state.pageSize < filtered.length ? (state.page - 1) * state.pageSize : 0
  const rows = useMemo(() => (filtered ? filtered.slice(offset, offset + state.pageSize) : []), [filtered, offset, state.pageSize])
  const total = filtered ? filtered.length : null
  usePublishProductList('Amazon FBA', useMemo(() => rows.map((r) => ({ sku: r.sku, productId: r.id, parentId: null, title: r.title })), [rows]))
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])
  const sendHref = useCallback((sku: string) => outboundHref('fbaShipments', { view: 'skus', sku }), [])

  const tiles = allRows && locations.data && shipments.data ? fbaTiles(markets, own, allRows, way) : null
  const read = readState(sync.data)
  const lastIso = newer(sync.data?.amazonFbaCron.lastReconciliationAt, allRows ? lastChange(allRows) : null)

  // ── The grid ──
  const apiRef = useRef<GridApi<FbaRow> | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const columnsAll = useMemo(() => fbaColumns(markets), [markets])
  const specs = useMemo(() => fbaColumnSpecs(markets), [markets])
  const defaultVisible = useMemo(() => specs.map((c) => c.key), [specs])
  const [hidden, setHidden] = useState<string[]>([])
  const visible = useMemo(() => defaultVisible.filter((k) => !hidden.includes(k)), [defaultVisible, hidden])
  const [density, setDensity] = useState<GridDensityName>('compact')
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const densityRef = useRef(density)
  densityRef.current = density
  const columnDefs = useMemo(() => columnsAll.filter((c) => c.colId === 'product' || c.colId === 'send' || visible.includes(c.colId as string)), [columnsAll, visible])
  const ctxRef = useRef<FbaGridContext>(null as unknown as FbaGridContext)
  ctxRef.current = { productHref, sendHref }
  const context = useMemo(() => ({ ref: ctxRef }), [])

  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-amazon-fba',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => { const { page: _p, view: _v, ...rest } = stateRef.current; return { ...rest, columns: visibleRef.current, density: densityRef.current } },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      const { columns, density: d, ...params } = view
      if (Array.isArray(columns) && columns.length) setHidden(defaultVisible.filter((k) => !columns.includes(k)))
      if (d) setDensity(d)
      setState((q) => parseFbaParams(serializeFbaParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback<NonNullable<NexusGridProps<FbaRow>['onGridReady']>>((e) => {
    apiRef.current = e.api
    binding.current = true
    try { bindState.current(e.api) } finally { binding.current = false }
  }, [])
  const bare = useRef(query === '')
  const landed = useRef(false)
  const { loaded: viewsLoaded, defaultView, apply: applyView } = gridState
  useEffect(() => {
    if (landed.current || !viewsLoaded) return
    landed.current = true
    if (bare.current && defaultView) applyView(defaultView)
  }, [viewsLoaded, defaultView, applyView])
  const canSaveViews = authStatus !== 'authed' || has('products.edit')

  const onRowClicked = useCallback<NonNullable<NexusGridProps<FbaRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, select')) return
    if (e.data) router.push(productHref(e.data.sku), { scroll: false })
  }, [router, productHref])

  // ── Search ──
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, setState])

  // ── Keys ──
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'r', label: 'Refresh', run: () => refreshAll() },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [
    { keyLabel: '/', label: 'Search' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'Enter', label: 'Open the product' }, { keyLabel: 'r', label: 'Refresh' },
  ]

  // ── States ──
  const readFailed = locations.readFailed || (productsFailed && !products)
  const reading = locations.loading || productsReading
  const setView = (v: FbaView) => setState((q) => ({ ...q, view: v, state: null, page: 1 }))
  const dash = '—'

  // ── Parts ──
  const tabCount = (v: FbaView): number | null => (v === 'sku' ? allRows?.length ?? null
    : v === 'recon' ? differs.data?.total ?? null
      : v === 'aged' ? (centres.data?.agedAt ? centres.data.aged.length : null)
        : centres.data?.day ? (v === 'centres' ? centres.data.centres.length : centres.data.cannotSell.length) : null)
  const tabs = <Tabs ariaLabel="Amazon FBA views" size="lg" tabs={FBA_VIEWS.map((v) => ({ id: v, label: VIEW_WORDS[v], count: tabCount(v) }))} active={state.view} onChange={(id) => setView(id as FbaView)} />

  const hasLevels = (allRows?.length ?? 0) > 0 || markets.some((m) => m.available + m.reserved > 0)
  const asking = ask.sending || !!ask.read?.running
  const said = readLineWords(read, { hasLevels, phone, lead: lastReadWords(ask.read, { now }) ?? readLead(lastIso, now, clock), lastAt: (() => { const at = newer(lastIso, ask.read?.last && !ask.read.last.problem ? ask.read.last.at : null); return at ? clock(at) : null })() })
  const words = asking ? { head: 'Asking Amazon for its numbers now…', tail: ' It only reads.' } : said
  const readLine = (
    <div className={`${s.readLine} ${read === 'off' || read === 'noAccount' ? s.readLineOff : ''} ${phone ? s.readLinePhone : ''}`} role="status">
      <Lock size={14} aria-hidden className={s.readIcon} />
      <span className={s.readWords}><b>{words.head}</b>{words.tail}{ask.failed && <span className={s.askFailed}> {ask.failed}</span>}</span>
      <span className={s.readEnd}>
        {read === 'noAccount'
          ? <Link href="/channels" className={`${s.textLink} ${phone ? s.touchLink : ''}`}>Open Settings › Channels</Link>
          : <AskAmazonButton ask={ask} mayAsk={authStatus !== 'authed' || has('inventory.adjust')} phone={phone} />}
      </span>
    </div>
  )

  const metrics: Metric[] = [
    { label: <span className={s.tileLabel}>Available at Amazon <Lock size={12} aria-hidden /></span>, value: tiles ? n(tiles.available) : dash, hint: tiles ? availableHint(tiles) : 'not read' },
    { label: 'Reserved by Amazon', value: tiles ? n(tiles.reserved) : dash, hint: 'orders and FC moves' },
    { label: 'On the way to Amazon', value: tiles ? n(tiles.onTheWay) : dash, hint: 'shipped + receiving only (not drafts)' },
    { label: 'Ours, own warehouses', value: tiles ? n(tiles.ours) : dash, hint: tiles ? oursHint(tiles) : undefined },
  ]

  const perMarket = (
    <Card header="Per market" headingLevel={2} className={s.marketsCard}>
      {markets.length === 0
        ? <p className={s.muted}>{locations.data ? 'No Amazon FBA location yet.' : 'Reading…'}</p>
        : (
          <ul className={s.markets}>
            {markets.map((m) => (
              <li key={m.id} className={s.marketRow}>
                <span className={s.marketName}>{m.label}</span>
                <ProgressBar ariaLabel={`${m.label}: ${n(m.available)} available`} value={marketShare(m, markets)} className={s.marketBar} />
                <span className={s.marketWords}>{marketWords(m)}</span>
              </li>
            ))}
          </ul>
        )}
    </Card>
  )

  const places = (
    <Card header="Amazon FBA in three places" headingLevel={2} description="Stock shows what Amazon holds. Sending and what to send live elsewhere; nothing here changes an FBA number." className={s.placesCard}>
      <div className={s.places}>
        <Link href={outboundHref('fbaShipments')} className={s.placeLink}><Truck size={14} aria-hidden /> Send stock to Amazon · Outbound › FBA</Link>
        <Link href={crossLinkHref('replenishFba')} className={s.placeLink}><ClipboardList size={14} aria-hidden /> What to send · Replenishment</Link>
        <Link href={outboundHref('fbaShipments', { view: 'proposals' })} className={s.placeLink}><Play size={14} aria-hidden /> Daily send proposals · Outbound › FBA › Proposals</Link>
      </div>
    </Card>
  )

  // Toolbar + sheet
  const marketOptions = markets.map((m) => ({ value: m.code, label: m.label }))
  const dimensions: FilterDimension[] = [
    { key: 'market', label: 'Market', kind: 'multiselect', options: marketOptions, value: state.market, onChange: (v) => setState((q) => ({ ...q, market: v.map(marketCode), page: 1 })), heldReason: markets.length ? null : 'Reading the markets…' },
    { key: 'brand', label: 'Brand', kind: 'multiselect', options: brandOptions, value: state.brand, onChange: (brand) => setState((q) => ({ ...q, brand, page: 1 })), heldReason: allRows ? null : 'Reading the products…' },
    { key: 'onTheWay', label: 'Has stock on the way', kind: 'toggle', value: state.onTheWay, onChange: (v) => setState((q) => ({ ...q, onTheWay: v, page: 1 })) },
    { key: 'none', label: 'None left at Amazon', kind: 'toggle', value: state.none, onChange: (v) => setState((q) => ({ ...q, none: v, page: 1 })) },
  ]
  const exportRows = () => downloadCsv(csvFileName('stock-amazon-fba', { filtered: filtersOn > 0 }), toCsv(filtered ?? [], fbaCsvColumns(markets)))
  const countWords = total == null ? undefined : <><b>{n(total)}</b> {total === 1 ? 'SKU' : 'SKUs'} at Amazon{filtersOn ? ' match' : ''}</>
  const toolbar = (
    <>
      <GridToolbar
        count={countWords}
        right={(
          <AreaToolbarEnd
            views={gridState}
            viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
            columns={specs}
            defaultVisible={defaultVisible}
            visible={visible}
            onColumns={(next) => { setHidden(defaultVisible.filter((k) => !next.includes(k))); gridState.markDirty() }}
            density={density}
            onDensity={(d) => { setDensity(d); gridState.markDirty() }}
            onExport={exportRows}
            exportHeldReason={filtered && filtered.length ? null : 'No rows to export'}
          />
        )}
      >
        <GridSearchSlot>
          <Input ref={searchRef} type="search" size="sm" aria-label="Search a SKU or ASIN" placeholder="Search a SKU or ASIN" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </GridSearchSlot>
      </GridToolbar>
      <div className={s.filterRow}>
        <FilterBar layout="chips" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />
      </div>
    </>
  )
  const noRows = filtersOn
    ? { title: 'No FBA stock matches', message: state.onTheWay ? 'Nothing at Amazon on the way with these filters.' : 'Clear the filters to see every SKU at Amazon.', action: { label: 'Clear filters', onClick: clearAll } }
    : { title: 'Nothing at Amazon yet', message: markets.length ? 'No product has an FBA stock level. They appear after the first FBA read.' : 'No Amazon FBA location yet. FBA numbers appear after the first read.' }
  let gridBody
  if (readFailed) gridBody = <div className={s.emptyCentre}><ReadError thing="the FBA numbers" error={READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  else if (!filtered) gridBody = <GridLoadingOverlay rows={6} />
  else if (rows.length === 0) gridBody = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else gridBody = (
    <NexusGrid<FbaRow>
      domLayout="autoHeight"
      rows="two-line"
      density={density}
      rowData={rows}
      getRowId={ROW_ID}
      columnDefs={columnDefs}
      defaultColDef={FBA_DEFAULT_COLDEF}
      context={context}
      suppressCellFocus={false}
      onGridReady={onGridReady}
      onRowClicked={onRowClicked}
    />
  )
  const footer = (hints: boolean) => (
    <AreaGridFooter
      offset={offset}
      pageSize={state.pageSize}
      total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={hints ? keyHints : null}
    />
  )

  const part = (which: 'centres' | 'aged' | 'unfulfillable') => (
    <CentresSection part={which} answer={centres.data} hrefOf={productHref}
      error={centres.readFailed ? <ReadError thing="what Amazon writes about our pieces" error={centres.error ?? READ_WORDS} shown={false} onRetry={centres.refresh} reading={centres.loading} /> : undefined} />
  )
  const openProduct = (sku: string) => router.push(productHref(sku), { scroll: false })
  const otherView = state.view === 'recon' ? <CompareView state={state} setState={setState} phone={phone} productHref={productHref} onRowClicked={openProduct} /> : state.view === 'sku' ? null : part(state.view)

  const banners = (
    <>
      {locations.refreshFailed && <RefreshFailedBanner thing="the FBA numbers" error={READ_WORDS} at={locations.updatedAt} onRetry={refreshAll} reading={reading} />}
      {products?.cut && <Banner tone="info" title={`Showing the first ${n(FBA_PRODUCT_PAGES * 200)} products of each FBA location`}>Search a SKU or ASIN to find the others.</Banner>}
    </>
  )

  const title = <span className={s.title}>Amazon FBA <span className={s.lockTag}><Lock size={12} aria-hidden /> Amazon-managed · read only</span></span>
  const actions = phone
    ? <RefreshButton phone reading={reading} onRefresh={refreshAll} />
    : <LiveNote updatedAt={locations.updatedAt} live={connected} failed={locations.refreshFailed} reading={reading} onRefresh={refreshAll} />

  if (!canView) {
    return (
      <StockFrame kind="page" title="Amazon FBA" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState icon={<Lock size={20} aria-hidden />} title="You cannot see stock" description="Ask an admin for the Stock: view permission." /></div>
      </StockFrame>
    )
  }

  if (phone) {
    const fields = {
      line: { role: 'subtitle' as const, draw: (r: FbaRow) => <span className={s.cardLine}>{phoneLine(r, markets)}</span> },
    }
    return (
      <StockFrame kind="sheet" title="Amazon FBA" actions={actions}>
        <div ref={hostRef} className={s.phonePage}>
          {banners}
          <label className={s.phoneView}>
            <span className={s.phoneViewLabel}>View</span>
            <Select touch value={state.view} onChange={(e) => setView(e.target.value as FbaView)} aria-label="View">
              {FBA_VIEWS.map((v) => {
                const c = tabCount(v)
                return <option key={v} value={v}>{VIEW_WORDS[v]}{c != null ? ` · ${n(c)}` : ''}</option>
              })}
            </Select>
          </label>
          {readLine}
          {state.view === 'sku' && (
            <>
              {markets.length > 0 && (
                <Card padded className={s.phoneMarkets}>
                  <ul className={s.markets}>
                    {markets.map((m) => (
                      <li key={m.id} className={s.phoneMarket}>
                        <span className={s.phoneMarketHead}><b>{m.label}</b><span><b className={s.phoneMarketNum}>{n(m.available)}</b> <span className={s.muted}>· {n(m.reserved)} reserved</span></span></span>
                        <ProgressBar ariaLabel={`${m.label}: ${n(m.available)} available`} value={marketShare(m, markets)} height={4} />
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <GridCardList<FbaRow>
                touch
                label="Amazon FBA"
                rows={readFailed ? [] : filtered ? rows : null}
                rowId={(r) => r.id}
                columns={[{ colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' }, { colId: 'line', headerName: 'Per market' }]}
                fields={fields}
                hrefOf={(r) => productHref(r.sku)}
                linkAs={Link}
                count={(
                  <span className={s.phoneMeta}>
                    <span>{countWords}</span>
                    <LiveNote updatedAt={locations.updatedAt} live={connected} failed={locations.refreshFailed} reading={reading} onRefresh={refreshAll} phone />
                  </span>
                )}
                search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search a SKU or ASIN" placeholder="SKU or ASIN" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
                tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
                state={readFailed ? gridBody : filtered && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
              {filtered && footer(false)}
              <Link href={outboundHref('fbaShipments')} className={s.phoneLink}><Truck size={16} aria-hidden /> Send stock · Outbound › FBA</Link>
              <Link href={crossLinkHref('replenishFba')} className={s.phoneLink}><ClipboardList size={16} aria-hidden /> What to send · Replenishment</Link>
            </>
          )}
          {otherView}
          {state.view === 'sku' && <p className={s.footNote}><Boxes size={13} aria-hidden /> Read only. {FOOT_WORDS}</p>}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title={title} subtitle={SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          {tabs}
          {readLine}
        </div>
        {state.view === 'sku' && (
          <>
            <div className={s.band}>
              <div className={s.bandMain}>
                <MetricStrip metrics={metrics} />
                {perMarket}
              </div>
              {places}
            </div>
            <div className={s.sheet}>
              <GridCard toolbar={toolbar} footer={footer(true)}>{gridBody}</GridCard>
            </div>
          </>
        )}
        <div className={s.sections}>
          {otherView}
          {state.view === 'sku' && <p className={s.footNote}>{FOOT_WORDS}</p>}
        </div>
      </div>
    </StockFrame>
  )
}
