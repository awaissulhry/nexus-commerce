'use client'

/**
 * ISR v2 ST-10 — Stock › Amazon FBA (`/fulfillment/stock/amazon-fba`; boards S09, S09P, S09s). READ ONLY: Amazon manages
 * these numbers; nothing on this page sends a quantity, and it holds no write at all (Owner O8). Sending stock and what
 * to send live in Outbound › FBA and Replenishment; the page links there.
 *
 *   Header   "Amazon FBA" + "Amazon-managed · read only"; right: "Updated 10:42 · live" + Refresh (reads Nexus again)
 *   Tabs     By SKU (the whole board) · Per centre · Aged · Unfulfillable · FBA vs Nexus (`?view=`)
 *   Read     the 15-min FBA read: the last change it read, its cadence, "reads only, never sends a quantity". "Read again
 *            now" (ask Amazon at once) is a write route (POST /stock/sync): held "Coming later" here (no write on this
 *            page). Off / no account / not read are said in their own words (S09s).
 *   Tiles    Available at Amazon · Reserved by Amazon · On the way to Amazon · Ours, own warehouses (apart, never added)
 *   Markets  one bar per FBA location (market), and the card "Amazon FBA in three places" (links out)
 *   Sheet    Product · one column per market · All FBA · Ours (apart) · What to send; search SKU / ASIN, Market, "Has stock
 *            on the way", "None left at Amazon" and Brand in the address (SK-4a: the read carries the brand); Views · Columns · Export CSV; the
 *            one grid footer
 *   Pan-EU   per centre, aged, unfulfillable read GET /stock/fba-pan-eu; the reader is a stub today, so they say "Not
 *            connected yet" and show nothing rather than a wrong number (no sample numbers). FBA vs Nexus: Coming later.
 *   Phone    View select, the read line, one card per market, search, the SKU cards, the not-connected note, two links
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Boxes, ClipboardList, Lock, Play, RefreshCw, Search, Truck } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, Card, EmptyState, MetricStrip, ProgressBar, Tabs, useNarrow, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type GridApi, type GridDensityName, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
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
import { comingLater, needsPermission } from '../../_lib/heldWords'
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
  FBA_VIEWS, VIEW_WORDS, availableHint, centreWords, clearedFba, fbaCsvColumns, fbaFiltersOn, fbaMarkets, fbaRows, fbaTiles,
  fbaBrandOptions, filterFbaRows, lastChange, marketCode, marketShare, marketWords, n, newer, onTheWayByProduct, oursHint, ownWarehouses,
  panEuConnected, parseFbaParams, phoneLine, plural, readLead, readLineWords, readState, serializeFbaParams,
  type ApiProduct, type FbaParams, type FbaRow, type FbaSyncStatus, type FbaView, type LocationsAnswer, type PanEuAnswer,
  type PanEuRow, type ShipmentsAnswer,
} from './fbaModel'
import s from './amazonFba.module.css'

const PATH = stockHref('amazonFba')
const SUBTITLE = 'What Amazon holds for us, per market. Read only: Amazon manages these numbers.'
const INVALIDATE: InvalidationType[] = ['inventory.stock_changed', 'stock.adjusted', 'stock.transferred']
const ROW_ID: NonNullable<NexusGridProps<FbaRow>['getRowId']> = (p) => p.data.id
const READ_WORDS = 'The FBA numbers did not answer. Nothing was changed. Check the connection, then try again.'
const READ_AGAIN_HELD = comingLater('asking Amazon for a fresh read is a write, and this page sends nothing; the 15-min read runs by itself')
const NOT_WIRED = 'Nexus does not read this Amazon report yet, so this list stays empty. Nexus shows nothing rather than a wrong number. When Nexus reads it, this view fills by itself.'
const RECON_WORDS = 'Which SKUs Amazon counts differently from what we sent and received. Coming later: Nexus does not read Amazon’s ledger yet.'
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
  const panEu = useAreaLive<PanEuAnswer>({ url: canView ? FBA_READS.panEu : null, stream: 'none', intervalMs: 300_000 })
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
    locations.refresh(); shipments.refresh(); panEu.refresh(); sync.refresh()
  }, [locations, shipments, panEu, sync])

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
  const pan = panEuConnected(sync.data, panEu.data)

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
  const setView = (v: FbaView) => setState((q) => ({ ...q, view: v }))
  const dash = '—'

  // ── Parts ──
  const tabCount = (v: FbaView): number | null => (v === 'sku' ? (allRows ? allRows.length : null)
    : v === 'recon' || !pan || !panEu.data ? null
    : v === 'centres' ? panEu.data.perFc.length : v === 'aged' ? panEu.data.aged.length : panEu.data.unfulfillable.length)
  const tabs = (
    <Tabs ariaLabel="Amazon FBA views" size="lg" tabs={FBA_VIEWS.map((v) => ({
      id: v, label: VIEW_WORDS[v], count: tabCount(v),
      badge: v === 'recon' ? 'Coming later' : v !== 'sku' && !pan ? 'Not connected yet' : undefined,
    }))} active={state.view} onChange={(id) => setView(id as FbaView)} />
  )

  const hasLevels = (allRows?.length ?? 0) > 0 || markets.some((m) => m.available + m.reserved > 0)
  const words = readLineWords(read, { hasLevels, phone, lead: readLead(lastIso, now, clock), lastAt: lastIso ? clock(lastIso) : null })
  const readLine = (
    <div className={`${s.readLine} ${read === 'off' || read === 'noAccount' ? s.readLineOff : ''} ${phone ? s.readLinePhone : ''}`} role="status">
      <Lock size={14} aria-hidden className={s.readIcon} />
      <span className={s.readWords}><b>{words.head}</b>{words.tail}</span>
      {(read === 'noAccount' || !phone) && (
        <span className={s.readEnd}>
          {read === 'noAccount' && <Link href="/channels" className={`${s.textLink} ${phone ? s.touchLink : ''}`}>Open Settings › Channels</Link>}
          {!phone && <Button size="sm" heldReason={READ_AGAIN_HELD}><RefreshCw size={13} aria-hidden /> Read again now</Button>}
        </span>
      )}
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

  // Pan-EU sections
  const notConnected = <Tag tone="warning">Not connected yet</Tag>
  const panRead = panEu.readFailed
    ? <ReadError thing="the Pan-EU numbers" error={READ_WORDS} shown={false} onRetry={() => panEu.refresh()} reading={panEu.loading} />
    : null
  const panRowLine = (r: PanEuRow) => (
    <li key={r.id} className={s.panRow}>
      <Link href={productHref(r.sku)} className="nds-cell-title-link" scroll={false}>{r.productName ?? r.sku}</Link>
      <span className={s.muted}>{r.sku} · Amazon {marketCode(r.marketplaceId)} · {r.fulfillmentCenterId}</span>
      <b className={s.panQty}>{n(r.quantity)}{r.ageDays != null ? ` · ${r.ageDays} d` : ''}</b>
    </li>
  )
  const centres = (
    <section className={s.section} aria-labelledby="fba-centres">
      <h2 id="fba-centres" className={s.sectionHead}>Per fulfilment centre {!pan && notConnected}</h2>
      {panRead ?? (!pan
        ? <Banner tone="warning" title="Per-centre stock (sellable, inbound, reserved, unfulfillable, researching) needs Amazon’s Pan-EU report reader">{NOT_WIRED}</Banner>
        : panEu.data && panEu.data.perFc.length
          ? (
            <div className={s.centres}>
              {panEu.data.perFc.map((c) => (
                <Card key={`${c.marketplaceId}|${c.fulfillmentCenterId}`} padded className={s.centre}>
                  <b>{c.fulfillmentCenterId}</b>
                  <span className={s.muted}>Amazon {marketCode(c.marketplaceId)} · {plural(c.skuCount, 'SKU')}</span>
                  <span className={s.centreWords}>{centreWords(c)}</span>
                </Card>
              ))}
            </div>
          )
          : <p className={s.muted}>No per-centre stock read.</p>)}
    </section>
  )
  const aged = (
    <section className={s.section} aria-labelledby="fba-aged">
      <h2 id="fba-aged" className={s.sectionHead}>Aged stock (181–365 d, over 365 d) {!pan && notConnected}</h2>
      {panRead ?? (!pan
        ? <Banner tone="warning" title="Aged stock needs Amazon’s Pan-EU report reader">{NOT_WIRED}</Banner>
        : panEu.data && panEu.data.aged.length
          ? <ul className={s.panList}>{panEu.data.aged.map(panRowLine)}</ul>
          : <p className={s.muted}>Nothing at Amazon older than 180 days.</p>)}
    </section>
  )
  const unfulfillable = (
    <section className={s.section} aria-labelledby="fba-unfulfillable">
      <h2 id="fba-unfulfillable" className={s.sectionHead}>Unfulfillable {!pan && notConnected}</h2>
      {panRead ?? (pan && panEu.data && panEu.data.unfulfillable.length
        ? <ul className={s.panList}>{panEu.data.unfulfillable.map(panRowLine)}</ul>
        : (
          <EmptyState
            icon={<Ban size={20} aria-hidden />}
            title={pan ? 'Nothing unfulfillable' : 'Nothing to show yet'}
            description={pan ? 'No damaged or customer-damaged units at Amazon.' : 'Damaged and customer-damaged units at Amazon come from the same Pan-EU reader. Removals are made in Outbound › Removals.'}
            action={<Link href={outboundHref('removals')} className={s.textLink}>Outbound › Removals</Link>}
          />
        ))}
    </section>
  )
  const recon = (
    <section className={s.section} aria-labelledby="fba-recon">
      <h2 id="fba-recon" className={s.sectionHead}>FBA vs Nexus <Tag tone="neutral">Coming later</Tag></h2>
      <p className={s.muted}>{RECON_WORDS}</p>
    </section>
  )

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
                return <option key={v} value={v}>{VIEW_WORDS[v]}{c != null ? ` · ${n(c)}` : v === 'recon' ? ' · Coming later' : v !== 'sku' && !pan ? ' · not connected' : ''}</option>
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
                search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search a SKU or ASIN" placeholder="Search a SKU or ASIN" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
                tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
                state={readFailed ? gridBody : filtered && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
              {filtered && footer(false)}
              {!pan && (
                <Banner tone="warning" title="Per centre, aged and unfulfillable: not connected yet">
                  They need Amazon’s Pan-EU report, which Nexus does not read yet. Nothing is shown rather than a wrong number.
                </Banner>
              )}
              <Link href={outboundHref('fbaShipments')} className={s.phoneLink}><Truck size={16} aria-hidden /> Send stock · Outbound › FBA</Link>
              <Link href={crossLinkHref('replenishFba')} className={s.phoneLink}><ClipboardList size={16} aria-hidden /> What to send · Replenishment</Link>
            </>
          )}
          {state.view === 'centres' && centres}
          {state.view === 'aged' && aged}
          {state.view === 'unfulfillable' && unfulfillable}
          {state.view === 'recon' && recon}
          <p className={s.footNote}><Boxes size={13} aria-hidden /> Read only. {FOOT_WORDS}</p>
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
          {(state.view === 'sku' || state.view === 'centres') && centres}
          {(state.view === 'sku' || state.view === 'aged') && aged}
          {(state.view === 'sku' || state.view === 'unfulfillable') && unfulfillable}
          {(state.view === 'sku' || state.view === 'recon') && recon}
          <p className={s.footNote}>{FOOT_WORDS}</p>
        </div>
      </div>
    </StockFrame>
  )
}
