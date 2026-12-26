'use client'

/**
 * ISR v2 ST-14 — one product's stock sync (`/fulfillment/stock/sync-control/product/[masterId]`, board S17). Every
 * listing of this product, one place to pin, hold or follow them, with the main page's rules and confirms (SyncActions:
 * the end-time dialog, the Amazon EU confirm, the eBay refusal, PARTIAL keeps the ticks).
 *
 *   Header      the product's name; Back · Open in Matrix · Excel round trip (this product) · "Updated 10:42 · live"
 *   Strip       thumbnail, name → editor (new tab), family, "some FBA (Amazon-managed)", counts, drift, modes
 *   Variants    "Variants × where they sell": intended → live and the mode per SKU and place; a cell picks the Why row;
 *               Excel export (this product)
 *   Families    "N listing families share these child SKUs" — Open this family (new tab, `?family=`)
 *   Why         "Why 7 on Amazon EU · SKU": routed available − buffer = shows (EquationStrip)
 *   Scope       "One family only: everything below counts for the this family's N listing(s) only" · Show all families
 *   Grid        search (SKU or item id), Channel, Market, Mode, Lane, Family, Drift only, Clear (all in the URL); Columns,
 *               Export CSV; the bulk bar; 25 · 50 · 100 · 200 · 500 rows. FBA and Inactive rows cannot be ticked; a tick
 *               the filters hide is dropped (a hidden row is never acted on).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, Download, ExternalLink, FileSpreadsheet, Search, Table2 } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { EquationStrip } from '@/design-system/components/EquationStrip'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { GridCardList } from '@/design-system/grid/card-list'
import { GridDensityToggle, GridSheetFooter, csvFileName, downloadCsv, toCsv, type ColDef, type GridDensityName, type KeyHint } from '@/design-system/grid'
import { FilterBar, GridToolbar, PREFERENCES_DEFAULTS, PreferencesModal, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Pill, Tag } from '@/design-system/primitives'
import { Thumbnail } from '@/design-system/components/Thumbnail'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { usePageKeys } from '@/lib/page-keys'
import { usePageRouter } from '../../_area/pageRouter'
import { needsPermission } from '../../_lib/heldWords'
import { rangeWords } from '../../_ui/AreaGridFooter'
import { ReadError } from '../../_ui/ReadError'
import { RowIdentity } from '../../_ui/table/RowIdentity'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { StockFrame } from '../_shell/StockShell'
import { TipText, Tip } from '../sync-control/SyncTip'
import { ACTION_HELP, CONTROL_HELP, DENSITY_SIZE, MODE_HELP, MODE_LABEL, MODE_TONE, actionLabel, type SyncFamily } from '../sync-control/sync-control-shared'
import { BulkBar, ProblemBanner, useSyncRun, type PreparedAction } from './SyncActions'
import { LISTING_COLUMNS, LISTING_COLUMN_KEYS, ModePill, modeNote } from './syncColumns'
import { OLD_PAGES, downloadWorkbook, productUrl } from './syncApi'
import { ROW_NOT_TICKABLE, actionTargets, channelWord, listingConfirmWords, listingName, listingRowKey, listingTickWords, marketCode, rowTickable, withVariantFaces, type ProductMaster, type Row } from './syncModel'
import {
  DEFAULT_PRODUCT_PARAMS, cellNumbers, familyWhere, filterChildren, parseProductParams, productExportQuery, productFacets, productFiltersOn,
  productLine, productModeWords, scopedFamily, serializeProductParams, sortChildren, variantMatrix, whyNumber,
  type MatrixRow, type ProductParams,
} from './syncProductModel'
import { SYNC_LANES, SYNC_PAGE_SIZES, type SyncLane } from './syncParams'
import { workbookName } from './syncExcelModel'
import s from './sync.module.css'

const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'listing.updated', 'product.updated', 'product.created', 'listing.created', 'product.deleted', 'listing.deleted']
const SUBTITLE = 'Every listing of this product, one place to pin, hold or follow them. Same rules and confirms as the main page.'
const KEY_HINTS: KeyHint[] = [{ keyLabel: '/', label: 'Search' }, { keyLabel: 'r', label: 'Refresh' }, { keyLabel: 'Esc', label: 'Clear the ticks' }]
const LANE_WORDS: Record<SyncLane, string> = { LISTING: 'Listing', SHARED: 'Shared' }
const FAMILY_KEY = (f: SyncFamily) => f.key
const MATRIX_KEY = (r: MatrixRow) => r.sku

export function SyncProduct({ masterId }: { masterId: string }) {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const writeHeld = authStatus === 'loading'
    ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'change stock sync')
  const path = OLD_PAGES.product(masterId)

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseProductParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: ProductParams) => ProductParams) => {
    const next = serializeProductParams(update(stateRef.current))
    if (next === queryRef.current) return
    router.replace(next ? `${path}?${next}` : path, { scroll: false })
  }, [router, path])
  const set = useCallback((patch: Partial<ProductParams>) => setState((q) => ({ ...q, ...patch, page: 1 })), [setState])
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => set({ q: draft.trim() }), 250)
    return () => window.clearTimeout(t)
  }, [draft, set])

  // ── Read (this page is often opened in its own tab: its own listing events bridge) ──
  const { connected } = useListingEvents()
  const family = scopedFamily(state)
  const read = usePolledList<{ products: ProductMaster[] }>({ url: canView ? productUrl(masterId, family) : null, intervalMs: 30_000, invalidationTypes: INVALIDATE })
  const master = read.data?.products?.[0] ?? null
  const all = useMemo(() => sortChildren(withVariantFaces(master)), [master])
  const rows = useMemo(() => filterChildren(all, state), [all, state])
  const pageRows = useMemo(() => rows.slice((state.page - 1) * state.pageSize, state.page * state.pageSize), [rows, state.page, state.pageSize])
  const facets = useMemo(() => productFacets(all), [all])
  const matrix = useMemo(() => variantMatrix(all), [all])

  // ── Ticks: kept across pages; a tick the filters hide is dropped ──
  const [ticked, setTicked] = useState<Map<string, Row>>(new Map())
  const visible = useMemo(() => new Set(rows.map(listingRowKey)), [rows])
  useEffect(() => {
    setTicked((prev) => {
      const next = new Map([...prev].filter(([k]) => visible.has(k)))
      return next.size === prev.size ? prev : next
    })
  }, [visible])
  const tickedKeys = useMemo(() => new Set(ticked.keys()), [ticked])
  const clearTicks = useCallback(() => setTicked(new Map()), [])
  const onTicks = useCallback((next: Set<string>) => {
    setTicked((prev) => {
      const map = new Map<string, Row>()
      for (const k of next) { const r = prev.get(k) ?? rows.find((x) => listingRowKey(x) === k); if (r) map.set(k, r) }
      return map
    })
  }, [rows])

  // ── Actions (the main page's) ──
  const prepare = useCallback((action: string, opts: { buffer?: number }): PreparedAction | string => {
    const t = actionTargets([...ticked.values()], action)
    if (t.listingCount + t.sharedCount === 0) return `No eligible rows for ${actionLabel(action)}.`
    return {
      ...listingConfirmWords(action, t),
      allowQuantity: action === 'PIN' && t.listingCount === 0 && t.sharedCount > 0,
      body: { action, buffer: opts.buffer, listings: t.listings, memberships: t.memberships },
    }
  }, [ticked])
  const { run, busy, notice, setNotice, problem, setProblem, lastRun, dialogs } = useSyncRun({ prepare, clearTicks, refresh: read.refetch, source: 'sync-control-product', rows: all })
  const actionHeld = writeHeld ?? (busy ? 'Working…' : null)
  const help = useCallback((a: string) => (family ? `${ACTION_HELP[a]} Scoped to THIS family only.` : ACTION_HELP[a] ?? ''), [family])

  // ── Why this number: the cell you pick, else the first ticked or the first Follow row ──
  const [whyKey, setWhyKey] = useState<string | null>(null)
  const whyRow = useMemo(() => all.find((r) => listingRowKey(r) === whyKey) ?? [...ticked.values()][0] ?? all.find((r) => r.mode === 'FOLLOW') ?? all[0] ?? null, [all, whyKey, ticked])
  const why = whyRow ? whyNumber(whyRow) : null

  // ── Keys: / search · r refresh · Esc clear the ticks ──
  const searchRef = useRef<HTMLInputElement>(null)
  const tickCount = ticked.size
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === '/' && !typing) { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'r' && !typing) { e.preventDefault(); read.refetch() }
      else if (e.key === 'Escape' && !typing && tickCount > 0) clearTicks()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [read, clearTicks, tickCount])
  usePageKeys(phone ? null : KEY_HINTS)

  // ── Columns + density ──
  const [colsOpen, setColsOpen] = useState(false)
  const [density, setDensity] = useState<GridDensityName>('cozy')
  const [draftDensity, setDraftDensity] = useState<GridDensityName>('cozy')
  const [shown, setShown] = useState<string[]>(LISTING_COLUMN_KEYS)
  const columns = useMemo(() => shown.map((k) => LISTING_COLUMNS.find((c) => c.key === k)!).filter(Boolean), [shown])

  const exportCsv = useCallback(() => {
    downloadCsv(csvFileName(`stock-sync-${master?.sku ?? 'product'}`, { filtered: productFiltersOn(stateRef.current) > 0 }), toCsv(rows, [
      { header: 'SKU', value: (r) => r.sku }, { header: 'Item id', value: (r) => r.itemId ?? '' },
      { header: 'Channel', value: (r) => channelWord(r.channel) }, { header: 'Market', value: (r) => marketCode(r.marketplace) },
      { header: 'Lane', value: (r) => LANE_WORDS[r.lane] }, { header: 'Mode', value: (r) => MODE_LABEL[r.mode] },
      { header: 'Intended', value: (r) => (r.mode === 'FBA' ? '' : r.intendedQty) }, { header: 'Live', value: (r) => (r.mode === 'FBA' ? '' : r.liveQty) },
      { header: 'Buffer', value: (r) => (r.mode === 'FBA' ? '' : r.buffer) }, { header: 'Routed from', value: (r) => (r.mode === 'FBA' ? 'Amazon-managed' : r.routedLocations.join(', ')) },
    ]))
  }, [rows, master])
  const [exporting, setExporting] = useState(false)
  const exportXlsx = useCallback(async () => {
    setExporting(true)
    try { await downloadWorkbook(productExportQuery(masterId, stateRef.current), workbookName(new Date())) } catch (e) { setNotice(`Export failed: ${e instanceof Error ? e.message : String(e)}`) } finally { setExporting(false) }
  }, [masterId, setNotice])

  // ── Filters (all in the URL) ──
  const families = master?.families ?? []
  const dims: FilterDimension[] = [
    { key: 'channel', label: 'Channel', kind: 'multiselect', value: state.channels, onChange: (v) => set({ channels: v }), options: facets.channels.map((c) => ({ value: c, label: channelWord(c) })) },
    { key: 'market', label: 'Market', kind: 'multiselect', value: state.markets, onChange: (v) => set({ markets: v }), options: facets.markets.map((m) => ({ value: m, label: m })) },
    { key: 'mode', label: 'Mode', kind: 'multiselect', value: state.modes, onChange: (v) => set({ modes: v }), options: facets.modes.map((m) => ({ value: m, label: MODE_LABEL[m] })) },
    { key: 'lane', label: 'Lane', kind: 'multiselect', value: state.lanes, onChange: (v) => set({ lanes: v.filter((x): x is SyncLane => (SYNC_LANES as readonly string[]).includes(x)) }), options: SYNC_LANES.map((l) => ({ value: l, label: LANE_WORDS[l] })) },
    ...(families.length > 1 || state.families.length ? [{
      key: 'family', label: 'Family', kind: 'multiselect' as const, value: state.families,
      onChange: (v: string[]) => set({ families: v }), options: families.map((f) => ({ value: f.key, label: `${f.ownerSku ?? channelWord(f.channel)} · ${familyWhere(f)}` })),
    }] : []),
    { key: 'drift', label: 'Drift only', kind: 'toggle', value: state.drift, onChange: (v: boolean) => set({ drift: v }) },
  ]
  const filtersOn = productFiltersOn(state)
  const clearAll = useCallback(() => { setDraft(''); setState(() => ({ ...DEFAULT_PRODUCT_PARAMS, pageSize: stateRef.current.pageSize })) }, [setState])

  // ── Header ──
  const reading = read.loading
  const refreshFailed = !!read.error && !!read.data
  const liveNote = <LiveNote updatedAt={read.lastFetchedAt} live={connected} failed={refreshFailed} reading={reading} onRefresh={read.refetch} phone={phone} />
  const excelHref = `${OLD_PAGES.syncControl}?excel=1&master=${encodeURIComponent(masterId)}`
  const actions = (
    <span className={s.headerEnd}>
      {!phone && <Button asChild size="sm" variant="ghost"><Link href={OLD_PAGES.syncControl} aria-label="Back to Stock sync"><ChevronLeft size={14} aria-hidden /></Link></Button>}
      {!phone && <Button asChild size="sm"><Link href={OLD_PAGES.matrix(masterId)}><Table2 size={14} aria-hidden /> Open in Matrix</Link></Button>}
      {!phone && <Button asChild size="sm"><Link href={excelHref}><FileSpreadsheet size={14} aria-hidden /> Excel round trip</Link></Button>}
      {phone ? <RefreshButton phone reading={reading} onRefresh={read.refetch} /> : liveNote}
    </span>
  )
  const title = master?.name ?? 'Product'

  if (!canView) {
    return (
      <StockFrame kind="page" title="Stock sync" crumb="Product">
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see stock sync')} /></div>
      </StockFrame>
    )
  }
  if (read.data && !master) {
    return (
      <StockFrame kind="page" title="Product" crumb="Product" actions={actions}>
        <div className={s.emptyCentre}>
          <EmptyState title="Product not found or has no synced listings" description="It shows up here once it has a listing on Amazon, eBay, Shopify or Etsy."
            action={<Button asChild size="sm"><Link href={OLD_PAGES.syncControl}>Back to Stock sync</Link></Button>} />
        </div>
      </StockFrame>
    )
  }

  // ── Pieces ──
  const strip = master && (
    <section className={s.productStrip} aria-label="Product">
      <Thumbnail src={master.imageUrl} alt={master.name} hoverPreview={false} />
      <span className={s.twoLine}>
        <span className={s.inlineEdit}>
          <Tip help={CONTROL_HELP.productLink}><Link href={OLD_PAGES.productEditor(master.masterId)} target="_blank" rel="noopener" className={`nds-cell-title-link ${s.productName}`}><b>{master.name}</b></Link></Tip>
          {master.family && <Tag>{`${master.family.label} family`}</Tag>}
          {master.rollup.hasFba && <Tag>some FBA (Amazon-managed)</Tag>}
        </span>
        <span className={s.sub}>
          {productLine(master)}
          {master.rollup.driftCount > 0 && <> · <span className={s.drift}>drift {master.rollup.driftCount}</span></>}
          {' · '}{productModeWords(master)}
        </span>
      </span>
    </section>
  )

  const matrixColumns: Array<Column<MatrixRow>> = [
    {
      key: 'sku', label: 'Variant', width: 280, sticky: true,
      render: (r) => (
        <RowIdentity row={r} image={r.imageUrl} fallbackImage={master?.imageUrl} sku={r.sku}
          title={r.productId ? <Link href={OLD_PAGES.productEditor(r.productId)} target="_blank" rel="noopener" className="nds-cell-title-link" title={r.name}>{r.name}</Link> : r.name} />
      ),
    },
    ...matrix.columns.map<Column<MatrixRow>>((c) => ({
      key: c.key, label: c.label, align: 'center',
      render: (r) => {
        const cell = r.cells[c.key]
        if (!cell) return <span className={s.muted}>not listed</span>
        const k = listingRowKey(cell.row)
        return (
          <span className={s.matrixCell}>
            <Button size="xs" variant={whyRow && listingRowKey(whyRow) === k ? 'secondary' : 'ghost'} onClick={() => setWhyKey(k)}
              aria-pressed={!!whyRow && listingRowKey(whyRow) === k} aria-label={`Why this number: ${r.sku} on ${c.label}`}>
              <span className={s.num}>{cellNumbers(cell)}</span>
            </Button>
            <TipText help={MODE_HELP[cell.mode] ?? ''}><Pill tone={MODE_TONE[cell.mode]}>{MODE_LABEL[cell.mode]}</Pill></TipText>
          </span>
        )
      },
    })),
  ]
  const matrixCard = master && (
    <section className={s.card} aria-label="Variants × where they sell">
      <div className={s.cardHead}>
        <div>
          <h2 className={s.cardTitle}>Variants × where they sell</h2>
          <p className={s.muted}>Intended → live per listing; one look shows held, pinned, FBA and drift. Pick a cell for its why.</p>
        </div>
        <Tip help={CONTROL_HELP.exportXlsx}><Button size="sm" heldReason={exporting ? 'Exporting…' : null} onClick={() => void exportXlsx()}><Download size={13} aria-hidden /> Excel export (this product)</Button></Tip>
      </div>
      <div className={s.matrixScroll}>
        <DataGrid<MatrixRow> headerMenus={false} size="sm" columns={matrixColumns} rows={matrix.rows} rowKey={MATRIX_KEY} emptyState={<span className={s.muted}>No listings.</span>} />
      </div>
    </section>
  )

  const familyColumns: Array<Column<SyncFamily>> = [
    { key: 'family', label: 'Family', width: 110, render: (f) => <span className={s.mono}>{f.ownerSku ?? channelWord(f.channel)}</span> },
    { key: 'where', label: 'Where', render: (f) => <span className={s.small}>{familyWhere(f)}</span> },
    { key: 'listings', label: 'Listings', align: 'right', width: 76, render: (f) => <span className={s.num}>{f.listings}</span> },
    {
      key: 'open', label: '', align: 'right', width: 130, stickyRight: true,
      render: (f) => family === f.key ? <span className={s.small}>open now</span> : (
        <Tip help={`${CONTROL_HELP.openFamilyTab} This one is ${f.channel} · ${f.marketplace}, ${f.skus} SKUs.`}>
          <Link href={`${path}?family=${encodeURIComponent(f.key)}`} target="_blank" rel="noopener" className={`nds-cell-title-link ${s.lockLine}`} aria-label={`Open this family (${familyWhere(f)}) in a new tab`}>Open <ExternalLink size={11} aria-hidden /></Link>
        </Tip>
      ),
    },
  ]
  const familiesCard = master && families.length > 0 && (
    <section className={s.card} aria-label="Listing families">
      <h2 className={s.cardTitle}>{families.length} {families.length === 1 ? 'listing family shares' : 'listing families share'} these child SKUs</h2>
      <DataGrid<SyncFamily> headerMenus={false} size="sm" columns={familyColumns} rows={families} rowKey={FAMILY_KEY} rowClassName={(f) => (family === f.key ? s.editRow : undefined)} />
      <p className={s.cardFoot}>Each family is one parent listing pooling the same child SKUs. Open one to change only its child SKUs — the other copies stay untouched.</p>
    </section>
  )
  const whyCard = why && (
    <section className={s.card} aria-label="Why this number">
      <h2 className={s.cardTitle}>{why.title}</h2>
      {why.terms && why.result
        ? <EquationStrip terms={why.terms} result={why.result} />
        : <p className={s.small}>{why.sentence}</p>}
      <p className={s.muted}>Routed from: {why.routedFrom}. For this product’s own Sells from list: <Link href={OLD_PAGES.matrix(masterId)} className="nds-cell-title-link">set one in the Matrix</Link>.</p>
    </section>
  )
  const scopeBanner = family && (
    <Banner tone="info" title={`One family only: everything below counts for the ${rows.length === 1 ? 'one listing' : `${rows.length} listings`} of this family`}
      action={<Tip help={CONTROL_HELP.backToFamilies}><Link href={path} className="nds-cell-title-link">Show all families</Link></Tip>}>
      {family} · the URL keeps ?family= (shareable). The product’s other families are left alone.
    </Banner>
  )
  const noticeBanner = notice && <Banner tone="info" title={notice} onDismiss={() => setNotice(null)} />
  const problemBanner = (
    <ProblemBanner problem={problem} onDismiss={() => setProblem(null)} run={run} lastRun={lastRun} tickCount={tickCount}
      actionHeld={actionHeld} reading={reading} onReload={read.refetch} />
  )
  const permissionBanner = authStatus === 'authed' && !has('inventory.adjust') && (
    <Banner tone="neutral" title="You can see stock sync but not change it">Ask an owner of this business for the “Adjust stock” permission. Every switch is shown, held.</Banner>
  )
  const refreshBanner = refreshFailed && <ReadError thing="this product’s stock sync" error={read.error} shown at={read.lastFetchedAt} onRetry={read.refetch} reading={reading} />

  const emptyState = read.error && !read.data
    ? <ReadError thing="this product’s stock sync" error={read.error} shown={false} at={read.lastFetchedAt} onRetry={read.refetch} reading={reading} />
    : !read.data ? <span className={s.muted}>Reading…</span>
    : <EmptyState title="No listing matches these filters" description="Clear the filters to see every listing of this product." action={<Button size="sm" onClick={clearAll}>Clear filters</Button>} />

  const searchBox = (
    <Tip help={CONTROL_HELP.searchRows} style={phone ? { display: 'block', width: '100%' } : undefined}>
      <Input ref={searchRef} type="search" size="sm" touch={phone} className={phone ? s.phoneSearch : s.search} aria-label="Search SKU or item id"
        placeholder="Search SKU or item id" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
    </Tip>
  )
  const total = read.data ? rows.length : null
  const footer = (
    <GridSheetFooter
      count={total == null ? 'Reading…' : `${rangeWords((state.page - 1) * state.pageSize, state.pageSize, total)} listings${phone ? '' : ' · Filters are kept in the URL'}`}
      hints={phone ? null : KEY_HINTS}
      touch={phone}
      pager={{
        page: state.page, pageCount: Math.max(1, Math.ceil((total ?? 0) / state.pageSize)), pageSize: state.pageSize, pageSizes: SYNC_PAGE_SIZES,
        onPage: (page) => setState((q) => ({ ...q, page })), onPageSize: (size) => setState((q) => ({ ...q, pageSize: size, page: 1 })),
      }}
    />
  )
  const colsDialog = (
    <PreferencesModal open={colsOpen} onClose={() => setColsOpen(false)} title="Columns"
      allColumns={LISTING_COLUMNS.map((c) => ({ key: c.key, label: c.prefsLabel ?? c.key }))} defaultVisible={LISTING_COLUMN_KEYS}
      value={{ ...PREFERENCES_DEFAULTS, visibleColumns: shown }} pageSizeChoices={[]} sortFieldOptions={[]}
      workspaceSlot={<fieldset className="nds-prefs-set"><legend>Density</legend><GridDensityToggle value={draftDensity} onChange={setDraftDensity} /></fieldset>}
      onConfirm={(next) => { setShown(next.visibleColumns.includes('sku') ? next.visibleColumns : ['sku', ...next.visibleColumns]); setDensity(draftDensity) }} />
  )

  if (phone) {
    const cardCols: ColDef<Row>[] = [{ colId: 'sku', headerName: 'Product', valueGetter: (p) => (p.data ? listingName(p.data) : '') }, { colId: 'mode', headerName: 'Mode' }, { colId: 'modeNote', headerName: 'About the mode' }, { colId: 'where', headerName: 'Where' }, { colId: 'qty', headerName: 'Intended → live' }]
    return (
      <StockFrame kind="page" title={title} crumb={title} actions={actions}>
        <div className={s.page}>
          <div className={s.above}>
            {strip}
            {permissionBanner}{refreshBanner}{scopeBanner}{noticeBanner}{problemBanner}
            {whyCard}
            {searchBox}
            <GridCardList<Row>
              touch label="Listings" rows={read.data ? pageRows : null} rowId={listingRowKey} photo={(r) => ({ src: r.imageUrl ?? master?.imageUrl ?? null })} columns={cardCols} linkAs={Link}
              count={<span className={s.phoneMeta}><span>{total == null ? '' : `${total} listings`}</span>{liveNote}</span>}
              tools={<FilterBar layout="chips" dimensions={dims} onClear={clearAll} activeCount={filtersOn} />}
              state={read.error && !read.data ? emptyState : read.data && pageRows.length === 0 ? emptyState : null}
              isRowSelectable={(r) => (rowTickable(r) ? null : ROW_NOT_TICKABLE)}
              selection={{ selected: [...ticked.keys()], onChange: (ids) => onTicks(new Set(ids)), actions: <BulkBar tickLine={listingTickWords(tickCount)} tickCount={tickCount} run={run} actionHeld={actionHeld} onClear={clearTicks} help={help} /> }}
              fields={{
                sku: { role: 'title', draw: listingName },
                mode: { role: 'aside', draw: (r) => <ModePill mode={r.mode} /> },
                modeNote: { role: 'subtitle', draw: modeNote },
                where: { role: 'subtitle', draw: (r) => <><span className={s.mono}>{r.sku}{r.itemId ? ` #${r.itemId}` : ''}</span> · {channelWord(r.channel)} {marketCode(r.marketplace)} · {LANE_WORDS[r.lane]}</> },
                qty: { role: 'field', label: 'Intended → live', draw: (r) => (r.mode === 'FBA' ? '— · Amazon-managed' : `${r.intendedQty ?? '—'} → ${r.liveQty ?? '—'}`) },
              }}
            />
            {read.data && footer}
            {familiesCard}
          </div>
          {dialogs}
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="page" title={title} crumb={title} subtitle={SUBTITLE} actions={actions}>
      <div className={s.page}>
        <div className={s.above}>
          {strip}
          {permissionBanner}
          {refreshBanner}
          <div className={s.productTop}>
            {matrixCard}
            <div className={s.rulesSide}>
              {familiesCard}
              {whyCard}
            </div>
          </div>
          {scopeBanner}
          {noticeBanner}
          {problemBanner}
        </div>
        <div className={s.sheet}>
          <div className="nds-gridcard">
            <GridToolbar count={total == null ? null : `${total} listings`} right={<>
              <Button size="sm" onClick={() => { setDraftDensity(density); setColsOpen(true) }}>Columns</Button>
              <Button size="sm" onClick={exportCsv} heldReason={rows.length === 0 ? 'No rows to export' : null}>Export CSV</Button>
            </>}>
              <span className={s.toolRow}>
                {searchBox}
                <FilterBar layout="chips" dimensions={dims} onClear={clearAll} activeCount={filtersOn} />
              </span>
            </GridToolbar>
            <BulkBar tickLine={listingTickWords(tickCount)} tickCount={tickCount} run={run} actionHeld={actionHeld} onClear={clearTicks} help={help} />
            <DataGrid<Row> headerMenus={false} size={DENSITY_SIZE[density]} columns={columns} rows={read.error && !read.data ? [] : pageRows} rowKey={listingRowKey}
              selectable selected={tickedKeys} onSelectedChange={onTicks} rowSelectable={rowTickable}
              selectAllHint={CONTROL_HELP.selectAll} rowSelectableHint={ROW_NOT_TICKABLE} emptyState={emptyState} />
            {footer}
          </div>
        </div>
        <div className={s.below} />
        {colsDialog}
        {dialogs}
      </div>
    </StockFrame>
  )
}
