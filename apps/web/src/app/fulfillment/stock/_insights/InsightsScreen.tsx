'use client'

/**
 * ISR v2 ST-12 — Stock › Insights (`/fulfillment/stock/insights`; boards S15, S15b, S15P, S15s). What ran out, what does
 * not move, what was written off. Replaces the old Stockouts page and the "Dead & slow stock" part of Analytics.
 *
 *   Header      "Insights" + the line; right: "Updated 10:42 · live" + Refresh, and "Run the sweep now" (Stockouts)
 *   Tabs        Stockouts · Slow movers · Write-offs (`?view=`)
 *   Stockouts   Window 7–365 d · "Last sweep 06:00 · every night"; 5 tiles counted from the rows the filters keep; new
 *               stockouts per week (stacked by warehouse); where the margin went (by warehouse or by brand);
 *               the sheet (search a SKU, Status · Warehouse · Found by in the address, Columns · Export CSV, one footer)
 *   Slow movers 4 tiles (Marked for write-off: the marks people left; a press lists them); own units by
 *               days since the last movement; the sheet with "Suggest a markdown…", "Write off…" (also for the
 *               ticked rows: Overview's Adjust as a write-off, D3 A) and ⋯ (Mark for write-off); then the Write-offs
 *               section
 *   Write-offs  window chips; pieces by fiscal reason with their value; Value written off: at the cost that was kept when
 *               the pieces left, and for how many pieces it is today's cost, or none
 *   Phone       View + Window selects, two tiles, cards, Run the sweep now; Select + Write off… on Slow movers
 * Writes: the sweep, markdown and mark (notes), and the write-off (POST /stock/adjust-locations, own shelves only).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Lock, Play, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { BarList } from '@/design-system/charts/bar-list'
import { DayBars } from '@/design-system/charts/day-bars'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Card, EmptyState, MetricStrip, Tabs, useNarrow, useToast, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, GridSelectionActions, NexusGrid, csvFileName, downloadCsv, gridSelection, toCsv, useGridShortcuts, useGridState,
  type ColDef, type CsvColumn, type GridApi, type GridDensityName, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { getBackendUrl } from '@/lib/backend-url'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Select, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { Hidden } from '../../../_shared/hidden/Hidden'
import { isHidden } from '../../../_shared/hidden/hiddenMoney'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { centsWords, NO_MONEY } from '../../_lib/money'
import { replHref } from '../../replenishment/_lib/replRoutes'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { useStockBulk } from '../_overview/StockBulk'
import { usePublishProductList } from '../_window/productList'
import { INSIGHTS_READS, runSweep } from './insightsApi'
import { INSIGHTS_DEFAULT_COLDEF, SLOW_COLUMNS, STOCKOUT_COLUMNS, specsOf, type InsightsGridContext } from './insightsColumns'
import { MarkDialog, MarkdownDialog } from './InsightsDialogs'
import {
  FOUND_BY, GROUP_WORDS, IDLE_DAYS, INSIGHTS_VIEWS, MARGIN_SPLITS, READ_LIMIT, SLOW_GROUPS, VIEW_WORDS, WINDOWS, ageBuckets, cleared, dayWords,
  filterSlow, filterStockouts, filtersOn, foundWords, knownHint, lastMoveWords, marginBy, markWords, n, parseInsightsParams, plural,
  serializeInsightsParams, slowRows, slowTiles, toggleMarked, stockoutBrands, stockoutLine, stockoutRows, stockoutTiles, stockoutWarehouses, stockoutWeeks, tiedUpWords, windowFrom,
  withoutCostWords, writeOffBars, writeOffFacts, writeOffNote, writeOffTargets, writeOffWhy, type InsightsParams, type InsightsView, type KpisAnswer, type MarginSplit, type SlowAnswer, type SlowRow,
  type StockoutRow, type StockoutStatus, type StockoutsAnswer, type WriteOffMark, type WriteOffsAnswer,
} from './insightsModel'
import s from './insights.module.css'

const PATH = stockHref('insights')
const SUBTITLE = 'What ran out, what does not move, what was written off.'
const READ_WORDS = 'The server did not answer. Nothing was changed.'
const OUT_ID: NonNullable<NexusGridProps<StockoutRow>['getRowId']> = (p) => p.data.id
const SLOW_ID: NonNullable<NexusGridProps<SlowRow>['getRowId']> = (p) => p.data.id
// The rule sits in the selection itself: the grid does not read its own `isRowSelectable` beside one.
const SLOW_SELECTION = gridSelection<SlowRow>({ selectAll: 'filtered', isRowSelectable: (node) => !!node.data && !writeOffWhy(node.data) }) as NexusGridProps<SlowRow>['rowSelection']
/** The card stands beside the chart of the weeks: more bars would make both longer. */
const MOST_BARS = 4
const NO_SIZES = () => undefined
const READ_NONE = async () => {}
const NOTHING = () => {}
const WAREHOUSE_TONES = ['cat-1', 'cat-3', 'cat-2', 'cat-4', 'cat-5', 'cat-6']
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const whole = (cents: number | null) => (cents == null ? NO_MONEY : centsWords(cents, 'EUR', { decimals: 'whole' }))

type Pending = { kind: 'markdown' | 'mark'; row: SlowRow } | null

const eur = (cents: number | null) => (cents == null ? '' : (cents / 100).toFixed(2))
const OUT_CSV: CsvColumn<StockoutRow>[] = [
  { header: 'SKU', value: (r) => r.sku }, { header: 'Brand', value: (r) => r.brand ?? '' }, { header: 'Warehouse', value: (r) => r.warehouse }, { header: 'Out from', value: (r) => r.startedAt },
  { header: 'Back on', value: (r) => r.endedAt ?? '' }, { header: 'Days out', value: (r) => Math.round(r.days * 10) / 10 },
  { header: 'Sold before (units/day)', value: (r) => r.pace }, { header: 'Lost units', value: (r) => r.lostUnits ?? '' },
  { header: 'Lost sales (EUR)', value: (r) => eur(r.lostSales) }, { header: 'Lost margin (EUR)', value: (r) => eur(r.lostMargin) },
  { header: 'Found by', value: (r) => foundWords(r.foundBy) }, { header: 'Status', value: (r) => (r.open ? 'Open' : 'Closed') }, { header: 'Note', value: (r) => r.note },
]
const SLOW_CSV: CsvColumn<SlowRow>[] = [
  { header: 'SKU', value: (r) => r.sku }, { header: 'Product', value: (r) => r.title }, { header: 'ABC', value: (r) => r.abc ?? '' },
  { header: 'Days since last movement', value: (r) => r.days ?? 'never' }, { header: 'Group', value: (r) => GROUP_WORDS[r.group] },
  { header: 'Own units', value: (r) => r.units }, { header: 'Capital at cost (EUR)', value: (r) => eur(r.capital) },
  { header: 'Marked for write-off', value: (r) => r.mark?.at ?? '' }, { header: 'Marked by', value: (r) => r.mark?.by ?? '' }, { header: 'Why marked', value: (r) => r.mark?.reason ?? '' },
]

interface ViewPage extends Partial<Omit<InsightsParams, 'page' | 'view'>> { hiddenOut?: string[]; hiddenSlow?: string[]; density?: GridDensityName }

export function InsightsScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has, user } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const canAdjust = authStatus !== 'authed' || has('inventory.adjust')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…' : canAdjust ? null : needsPermission('Stock: adjust', 'suggest a markdown, mark or write off stock')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseInsightsParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: InsightsParams) => InsightsParams) => {
    const next = serializeInsightsParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const on = filtersOn(state)
  const clearAll = useCallback(() => setState(cleared), [setState])
  const setView = (v: InsightsView) => setState((q) => ({ ...q, view: v, page: 1 }))

  // ── Reads (GET) ──
  const wantOut = canView && state.view === 'stockouts'
  const wantSlow = canView && state.view === 'slow-movers'
  const outs = useAreaLive<StockoutsAnswer>({ url: wantOut ? INSIGHTS_READS.stockouts(state.window) : null, stream: 'none', invalidationTypes: ['inventory.stock_changed'], intervalMs: 60_000 })
  const sweep = useAreaLive<StockoutStatus>({ url: wantOut ? INSIGHTS_READS.sweepStatus : null, stream: 'none', intervalMs: 120_000 })
  const slow = useAreaLive<SlowAnswer>({ url: wantSlow ? INSIGHTS_READS.slowMovers : null, stream: 'none', invalidationTypes: ['inventory.stock_changed'], intervalMs: 60_000 })
  const kpis = useAreaLive<KpisAnswer>({ url: wantSlow ? INSIGHTS_READS.kpis : null, stream: 'none', intervalMs: 300_000 })
  const marks = useAreaLive<{ marks: WriteOffMark[] }>({ url: wantSlow ? INSIGHTS_READS.marks : null, stream: 'none', invalidationTypes: ['inventory.stock_changed'], intervalMs: 120_000 })
  const showWriteOffs = canView && state.view !== 'stockouts'
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t) }, [])
  const woFrom = windowFrom(state.woWindow, now)
  const written = useAreaLive<WriteOffsAnswer>({ url: showWriteOffs && !phone ? INSIGHTS_READS.writeOffs(woFrom) : null, stream: 'none', invalidationTypes: ['inventory.stock_changed'] })

  const main = state.view === 'stockouts' ? outs : slow
  const refreshAll = useCallback(() => {
    if (stateRef.current.view === 'stockouts') { outs.refresh(); sweep.refresh() } else { slow.refresh(); kpis.refresh(); marks.refresh(); written.refresh() }
  }, [outs, sweep, slow, kpis, marks, written])

  // ── Rows ──
  const outAll = useMemo(() => (outs.data ? stockoutRows(outs.data.items ?? [], now) : null), [outs.data, now])
  const outRows = useMemo(() => (outAll ? filterStockouts(outAll, state) : null), [outAll, state])
  const slowAll = useMemo(() => (slow.data ? slowRows(slow.data.rows ?? [], marks.data?.marks) : null), [slow.data, marks.data])
  const slowList = useMemo(() => (slowAll ? filterSlow(slowAll, state) : null), [slowAll, state])
  const shown: readonly (StockoutRow | SlowRow)[] | null = state.view === 'stockouts' ? outRows : state.view === 'slow-movers' ? slowList : null
  const total = shown ? shown.length : null
  const offset = shown && (state.page - 1) * state.pageSize < shown.length ? (state.page - 1) * state.pageSize : 0
  const outPage = useMemo(() => (outRows ? outRows.slice(offset, offset + state.pageSize) : []), [outRows, offset, state.pageSize])
  const slowPage = useMemo(() => (slowList ? slowList.slice(offset, offset + state.pageSize) : []), [slowList, offset, state.pageSize])
  usePublishProductList('Insights', useMemo(() => (state.view === 'stockouts'
    ? outPage.map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.sku }))
    : slowPage.map((r) => ({ sku: r.sku, productId: r.id, parentId: null, title: r.title }))), [state.view, outPage, slowPage]))
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, queryRef.current ? `${PATH}?${queryRef.current}` : PATH, sku), [])

  const outTiles = outRows ? stockoutTiles(outRows) : null
  const warehouses = useMemo(() => (outAll ? stockoutWarehouses(outAll) : []), [outAll])
  const brands = useMemo(() => (outAll ? stockoutBrands(outAll) : []), [outAll])
  const sTiles = slowList ? slowTiles(slowList, kpis.data?.totalStockValue ?? null) : null
  const ages = useMemo(() => (slowAll ? ageBuckets(slowAll, slow.data?.totals?.allUnits) : null), [slowAll, slow.data])
  // The sums of another window never stand under this one.
  const wo = written.data?.from === woFrom ? written.data : null
  const woFailed = !wo && written.error !== null

  // ── Writes ──
  const [pending, setPending] = useState<Pending>(null)
  const [sweeping, setSweeping] = useState<string | null>(null)
  const sweepNow = useCallback(async () => {
    if (sweeping) return
    setSweeping(clock(new Date().toISOString()))
    const a = await runSweep()
    setSweeping(null)
    if (a.ok) {
      const b = a.body ?? {}
      toast(`Sweep done · ${n(Number(b.opened ?? 0))} opened, ${n(Number(b.closed ?? 0))} closed`, 'success')
      outs.refresh(); sweep.refresh()
    } else toast(a.error ?? 'The sweep did not run.', 'danger')
  }, [sweeping, toast, outs, sweep])

  // ── Write off (D3 A): Overview's Adjust on the own shelves of one row or of the ticked rows ──
  const slowApi = useRef<GridApi<SlowRow> | null>(null)
  const [ticked, setTicked] = useState<string[]>([])
  const [asked, setAsked] = useState<string[]>([])
  const onTicked = useCallback<NonNullable<NexusGridProps<SlowRow>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const clearTicks = useCallback(() => { if (slowApi.current && !slowApi.current.isDestroyed()) slowApi.current.deselectAll(); setTicked([]) }, [])
  const tickedRows = useMemo(() => slowPage.filter((r) => ticked.includes(r.id) && !writeOffWhy(r)), [slowPage, ticked])
  const writeOff = useMemo(() => {
    const rows = (slowAll ?? []).filter((r) => asked.includes(r.id))
    return { targets: writeOffTargets(rows), facts: writeOffFacts(rows) }
  }, [slowAll, asked])
  const bulk = useStockBulk({ ticked: [], sizesOf: NO_SIZES, readSizes: READ_NONE, locations: [], held: writeHeld, phone, productHref, onExport: NOTHING, onWritten: refreshAll, onClear: clearTicks, writeOff })
  const { openAdjust } = bulk
  const askWriteOff = (rows: readonly SlowRow[]) => { setAsked(rows.map((r) => r.id)); openAdjust() }
  const writeOffTicked = (
    <Button size={phone ? undefined : 'sm'} touch={phone} variant="primary" heldReason={writeHeld ?? (tickedRows.length ? null : 'Tick products first.')} onClick={() => askWriteOff(tickedRows)}>Write off…</Button>
  )

  // ── Grids ──
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const ctxRef = useRef<InsightsGridContext>(null as unknown as InsightsGridContext)
  ctxRef.current = {
    productHref, writeHeld,
    onMarkdown: (row) => setPending({ kind: 'markdown', row }),
    onMark: (row) => setPending({ kind: 'mark', row }),
    onWriteOff: (row) => askWriteOff([row]),
  }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const [hiddenOut, setHiddenOut] = useState<string[]>([])
  const [hiddenSlow, setHiddenSlow] = useState<string[]>([])
  const outSpecs = useMemo(() => specsOf(STOCKOUT_COLUMNS as ColDef[]), [])
  const slowSpecs = useMemo(() => specsOf(SLOW_COLUMNS as ColDef[]), [])
  const outCols = useMemo(() => STOCKOUT_COLUMNS.filter((c) => !hiddenOut.includes(c.colId as string)), [hiddenOut])
  const slowCols = useMemo(() => SLOW_COLUMNS.filter((c) => !hiddenSlow.includes(c.colId as string)), [hiddenSlow])
  const [density, setDensity] = useState<GridDensityName>('compact')
  const hiddenRef = useRef({ hiddenOut, hiddenSlow, density })
  hiddenRef.current = { hiddenOut, hiddenSlow, density }

  // Saved views (the filters, columns and density of both sheets; the default view applies to a bare visit)
  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-insights',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => { const { page: _p, view: _v, ...rest } = stateRef.current; return { ...rest, ...hiddenRef.current } },
    applyPageState: (v) => {
      if (binding.current || !v || typeof v !== 'object') return
      const { hiddenOut: ho, hiddenSlow: hs, density: d, ...params } = v
      if (Array.isArray(ho)) setHiddenOut(ho)
      if (Array.isArray(hs)) setHiddenSlow(hs)
      if (d) setDensity(d)
      setState((q) => parseInsightsParams(serializeInsightsParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback((e: { api: GridApi<StockoutRow> | GridApi<SlowRow> }) => {
    binding.current = true
    try { bindState.current(e.api as GridApi<unknown>) } finally { binding.current = false }
  }, [])
  const onSlowReady = useCallback((e: { api: GridApi<SlowRow> }) => { slowApi.current = e.api; onGridReady(e) }, [onGridReady])
  const bare = useRef(query === '')
  const landed = useRef(false)
  const { loaded: viewsLoaded, defaultView, apply: applyView } = gridState
  useEffect(() => {
    if (landed.current || !viewsLoaded) return
    landed.current = true
    if (bare.current && defaultView) applyView(defaultView)
  }, [viewsLoaded, defaultView, applyView])
  const canSaveViews = authStatus !== 'authed' || has('products.edit')
  const onOutClick = useCallback<NonNullable<NexusGridProps<StockoutRow>['onRowClicked']>>((e) => {
    const t = (e.event?.target ?? null) as HTMLElement | null
    if (t?.closest?.('a, button, input, select')) return
    if (e.data) router.push(productHref(e.data.sku), { scroll: false })
  }, [router, productHref])
  const onSlowClick = useCallback<NonNullable<NexusGridProps<SlowRow>['onRowClicked']>>((e) => {
    const t = (e.event?.target ?? null) as HTMLElement | null
    if (t?.closest?.('a, button, input, select, .ag-selection-checkbox, [role="menu"]')) return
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
    { key: 'Escape', label: 'Clear the ticks', run: () => clearTicks() },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [{ keyLabel: '/', label: 'Search' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'Enter', label: 'Open the product' }, { keyLabel: 'r', label: 'Refresh' }]

  // ── Parts ──
  const dash = '—'
  const lastSweep = sweep.data?.cron?.lastRunAt ? `Last sweep ${dayWords(sweep.data.cron.lastRunAt)} ${clock(sweep.data.cron.lastRunAt)}` : 'No sweep run yet'
  const sweepLine = `${lastSweep} · ${sweep.data?.cron?.scheduled === false ? 'the nightly sweep is off' : 'it runs every night'}`
  const sweepButton = (touch: boolean) => (
    <Button touch={touch} heldReason={writeHeld ?? (sweeping ? `The sweep is running (started ${sweeping}). Pressing again starts nothing new.` : null)} onClick={() => void sweepNow()}>
      <Play size={14} aria-hidden /> Run the sweep now
    </Button>
  )
  const windowChips = (value: number, onChange: (v: number) => void, label: string) => (
    <SegmentedControl size="sm" ariaLabel={label} value={String(value)} onChange={(v) => onChange(Number(v))} options={WINDOWS.map((w) => ({ value: String(w), label: `${w} d` }))} />
  )
  const tabCount = (v: InsightsView): number | null => (v === 'stockouts' ? outRows?.length ?? null : v === 'slow-movers' ? slowList?.length ?? null : null)
  const tabs = (
    <Tabs ariaLabel="Insights views" size="lg" active={state.view} onChange={(id) => setView(id as InsightsView)}
      tabs={INSIGHTS_VIEWS.map((v) => ({ id: v, label: VIEW_WORDS[v], count: state.view === v ? tabCount(v) : null }))} />
  )

  const readError = (thing: string, retry: () => void, reading: boolean) => (
    <div className={s.emptyCentre}><ReadError thing={thing} error={READ_WORDS} shown={false} onRetry={retry} reading={reading} /></div>
  )

  // Stockouts
  const outMetrics: Metric[] = [
    { label: 'Stockouts', value: outTiles ? n(outTiles.count) : dash, hint: outTiles ? `in the window · ${n(outTiles.open)} still out now` : 'not read' },
    { label: 'Days out of stock', value: outTiles ? n(outTiles.days) : dash, hint: 'summed over products' },
    { label: 'Lost units', value: outTiles ? n(outTiles.lostUnits) : dash, hint: outTiles?.unestimated ? `pace × days out · ${n(outTiles.unestimated)} not swept` : 'sold-before pace × days out' },
    { label: 'Lost sales', value: outTiles ? whole(outTiles.lostSales.cents) : dash, hint: outTiles ? knownHint(outTiles.lostSales, 'at the list price', 'no selling price') : undefined },
    { label: 'Lost margin', value: outTiles ? whole(outTiles.lostMargin.cents) : dash, hint: outTiles ? knownHint(outTiles.lostMargin, 'sales − cost · estimate', 'no price or cost') : undefined, accent: 'var(--nds-danger)' },
  ]
  const weeks = outRows ? stockoutWeeks(outRows, state.window, now) : null
  const keys = warehouses.map((w, i) => ({ id: w.id, label: w.label, tone: WAREHOUSE_TONES[i % WAREHOUSE_TONES.length], hatch: i % 2 === 1 }))
  const weekChart = weeks && (
    <Card header={weeks.step === 'day' ? 'New stockouts per day' : 'New stockouts per week'} headingLevel={2} className={s.chartCard}>
      {outRows && outRows.length
        ? (
          <DayBars
            label={`New stockouts per ${weeks.step}, ${plural(outRows.length, 'stockout')}`}
            days={weeks.buckets.map((b) => ({ id: b.id, value: b.value, parts: b.parts, label: `${weeks.step === 'week' ? 'Week of ' : ''}${dayWords(b.start)}: ${plural(b.value, 'stockout')}` }))}
            keys={keys}
            start={dayWords(weeks.buckets[0]!.start)}
            end={dayWords(weeks.buckets[weeks.buckets.length - 1]!.start)}
            height={64}
          />
        )
        : <p className={s.muted}>No stockout started in the window.</p>}
    </Card>
  )
  // Both lists stand in one place, the other one unseen: the page keeps its height when a person switches.
  const marginCard = (
    <Card
      header="Where the margin went" headingLevel={2} className={s.chartCard}
      headerAction={<SegmentedControl size="sm" ariaLabel="Lost margin by" value={state.by} onChange={(v) => setState((q) => ({ ...q, by: v as MarginSplit }))} options={[{ value: 'warehouse', label: 'Warehouse' }, { value: 'brand', label: 'Brand' }]} />}
    >
      <div className={s.both}>
        {MARGIN_SPLITS.map((by) => {
          const margin = marginBy(outRows ?? [], by)
          const more = margin.length - MOST_BARS
          return (
            <div key={by} className={by === state.by ? undefined : s.unseen} aria-hidden={by !== state.by || undefined}>
              <BarList
                label={`Lost margin by ${by}`}
                format={(v) => whole(v)}
                items={margin.slice(0, MOST_BARS).map((m, i) => ({ id: m.id || `none-${i}`, label: m.label, value: m.cents, valueText: m.cents == null ? 'not known' : undefined, sub: plural(m.stockouts, 'stockout'), tone: (WAREHOUSE_TONES[i % WAREHOUSE_TONES.length]) as 'cat-1' }))}
              />
              {more > 0 && <p className={s.held}>And {plural(more, by)} with less.</p>}
            </div>
          )
        })}
      </div>
    </Card>
  )
  const outDims: FilterDimension[] = [
    { key: 'status', label: 'Status', kind: 'multiselect', options: [{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }], value: state.status, onChange: (v) => setState((q) => ({ ...q, status: v, page: 1 })) },
    { key: 'location', label: 'Warehouse', kind: 'multiselect', options: warehouses.map((w) => ({ value: w.id, label: w.label })), value: state.location, onChange: (v) => setState((q) => ({ ...q, location: v, page: 1 })), heldReason: warehouses.length ? null : 'No stockout in the window' },
    { key: 'brand', label: 'Brand', kind: 'multiselect', options: brands, value: state.brand, onChange: (v) => setState((q) => ({ ...q, brand: v, page: 1 })), heldReason: brands.length ? null : 'No stockout in the window' },
    { key: 'found', label: 'Found by', kind: 'multiselect', options: FOUND_BY.map((f) => ({ value: f, label: foundWords(f) })), value: state.found, onChange: (v) => setState((q) => ({ ...q, found: v, page: 1 })) },
  ]

  // Slow movers
  const markedCount = slowAll && marks.data ? slowAll.filter((r) => r.mark).length : null
  const slowMetrics: Metric[] = [
    { label: 'Dormant · no movement in 180 d', value: sTiles ? n(sTiles.dormant) : dash, hint: sTiles ? tiedUpWords(sTiles.dormantCapital, whole) : 'not read', accent: 'var(--nds-danger)' },
    { label: 'Slow · no movement in 90 d', value: sTiles ? n(sTiles.slow) : dash, hint: sTiles ? tiedUpWords(sTiles.slowCapital, whole) : 'not read', accent: 'var(--nds-warning)' },
    { label: 'Capital tied up', value: sTiles ? (sTiles.capital.hidden ? <Hidden /> : whole(sTiles.capital.cents)) : dash, hint: sTiles ? (sTiles.share != null && sTiles.stockValueCents != null ? `at cost · ${sTiles.share.toLocaleString('en-GB')} % of stock value (${whole(sTiles.stockValueCents)})${withoutCostWords(sTiles.capital)}` : knownHint(sTiles.capital, 'at cost', 'no unit cost')) : undefined },
    {
      label: 'Marked for write-off', value: markedCount == null ? dash : n(markedCount), active: state.marked, onClick: () => setState(toggleMarked),
      hint: marks.readFailed ? 'not read' : markedCount ? 'a note of a person: no stock is booked yet' : 'mark one with ⋯ in its row',
    },
  ]
  const ageCard = ages && (
    <Card padded className={s.ageCard}>
      <StageBar
        variant="share"
        label="Own units by days since the last movement"
        title={<span>Own units by days since the last movement <b>{n(ages.over30)}</b> of {n(ages.total)} units not moved in 30 d</span>}
        noun="units"
        segments={ages.parts.map((p, i) => ({ id: p.id, label: p.label, value: p.units, sub: `${p.share} %`, tone: (['seq-1', 'seq-2', 'seq-3', 'seq-5'][i]) as 'seq-1' }))}
      />
    </Card>
  )
  const slowDims: FilterDimension[] = [
    { key: 'group', label: 'Group', kind: 'multiselect', options: SLOW_GROUPS.map((g) => ({ value: g, label: GROUP_WORDS[g] })), value: state.group, onChange: (v) => setState((q) => ({ ...q, group: v, page: 1 })) },
    { key: 'idle', label: 'No movement in', kind: 'select', options: IDLE_DAYS.map((d) => ({ value: String(d), label: `${d} d` })), value: String(state.idle), onChange: (v) => setState((q) => ({ ...q, idle: Number(v) || 90, page: 1 })) },
    { key: 'marked', label: 'Marked for write-off', kind: 'toggle', value: state.marked, onChange: (v) => setState((q) => ({ ...q, marked: v, page: 1 })) },
  ]

  // Toolbar, grid, footer
  const isOut = state.view === 'stockouts'
  const exportRows = () => {
    if (isOut) downloadCsv(csvFileName('stock-stockouts', { filtered: on > 0 }), toCsv(outRows ?? [], OUT_CSV))
    else downloadCsv(csvFileName('stock-slow-movers', { filtered: on > 0 }), toCsv(slowList ?? [], SLOW_CSV))
  }
  const specs = isOut ? outSpecs : slowSpecs
  const hidden = isOut ? hiddenOut : hiddenSlow
  const toolbar = !isOut && tickedRows.length > 0 ? (
    <GridToolbar count={<><b>{n(tickedRows.length)}</b> ticked</>} right={<Button size="sm" variant="quiet" onClick={clearTicks}>Clear</Button>}>
      <GridSelectionActions>{writeOffTicked}</GridSelectionActions>
    </GridToolbar>
  ) : (
    <>
      <GridToolbar
        count={total == null ? undefined : <><b>{n(total)}</b> {isOut ? (total === 1 ? 'stockout' : 'stockouts') : (total === 1 ? 'product' : 'products')}{on ? ' match' : ''}</>}
        right={(
          <AreaToolbarEnd
            views={gridState}
            viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
            density={density}
            onDensity={(d) => { setDensity(d); gridState.markDirty() }}
            columns={specs}
            defaultVisible={specs.map((c) => c.key)}
            visible={specs.map((c) => c.key).filter((k) => !hidden.includes(k))}
            onColumns={(next) => { (isOut ? setHiddenOut : setHiddenSlow)(specs.map((c) => c.key).filter((k) => !next.includes(k))); gridState.markDirty() }}
            onExport={exportRows}
            exportHeldReason={shown && shown.length ? null : 'No rows to export'}
          />
        )}
      >
        <GridSearchSlot>
          <Input ref={searchRef} type="search" size="sm" aria-label={isOut ? 'Search a SKU' : 'Search a SKU or a name'} placeholder={isOut ? 'Search a SKU' : 'Search a SKU or a name'} leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </GridSearchSlot>
      </GridToolbar>
      <div className={s.filterRow}><FilterBar layout="chips" dimensions={isOut ? outDims : slowDims} onClear={clearAll} activeCount={on} /></div>
    </>
  )
  const noRows = on
    ? { title: isOut ? 'No stockout matches' : 'No slow mover matches', message: 'Clear the filters to see them all.', action: { label: 'Clear filters', onClick: clearAll } }
    : isOut
      ? { title: `No stockouts in ${state.window} days`, message: `Nothing ran out${warehouses.length ? '' : ' at an own warehouse'}.${state.window < 365 ? ' Try 365 d.' : ''}`, ...(state.window < 365 ? { action: { label: 'Show 365 d', onClick: () => setState((q) => ({ ...q, window: 365, page: 1 })) } } : {}) }
      : { title: 'Nothing sits still', message: `Every product with own stock moved in the last ${state.idle} days.` }
  let gridBody
  if (main.readFailed) gridBody = readError(isOut ? 'the stockouts' : 'the slow movers', refreshAll, main.loading)
  else if (!shown) gridBody = <GridLoadingOverlay rows={5} />
  else if (shown.length === 0) gridBody = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else if (isOut) gridBody = <NexusGrid<StockoutRow> key="out" domLayout="autoHeight" rows="two-line" density={density} rowData={outPage} getRowId={OUT_ID} columnDefs={outCols} defaultColDef={INSIGHTS_DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onGridReady} onRowClicked={onOutClick} />
  else gridBody = <NexusGrid<SlowRow> key="slow" domLayout="autoHeight" rows="two-line" density={density} rowData={slowPage} getRowId={SLOW_ID} columnDefs={slowCols} defaultColDef={INSIGHTS_DEFAULT_COLDEF} context={context} rowSelection={SLOW_SELECTION} onSelectionChanged={onTicked} suppressCellFocus={false} onGridReady={onSlowReady} onRowClicked={onSlowClick} />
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
  const cut = (isOut ? outs.data?.items?.length : slow.data?.rows?.length) === READ_LIMIT
  const banners = (
    <>
      {main.refreshFailed && <RefreshFailedBanner thing={isOut ? 'the stockouts' : 'the slow movers'} error={READ_WORDS} at={main.updatedAt} onRetry={refreshAll} reading={main.loading} />}
      {sweeping && <Banner tone="info" title={`The sweep is running (started ${sweeping})`}>Pressing again starts nothing new. The list refreshes when it ends.</Banner>}
      {cut && <Banner tone="info" title={isOut ? `Showing the newest ${n(READ_LIMIT)} stockouts of the window` : `Showing the ${n(READ_LIMIT)} products with the most capital`}>{isOut ? 'The tiles count these. Pick a shorter window to see every one.' : 'Products past them are not listed here.'}</Banner>}
    </>
  )

  // Write-offs section
  const writeOffs = (
    <section className={s.section} aria-labelledby="ins-writeoffs">
      <div className={s.sectionHead}>
        <h2 id="ins-writeoffs" className={s.h2}>Write-offs</h2>
        {windowChips(state.woWindow, (v) => setState((q) => ({ ...q, woWindow: v })), 'Write-offs window')}
        <span className={s.muted}>{wo ? `${plural(wo.units, 'unit')} in ${state.woWindow} d · without what was taken back with Undo` : woFailed ? '' : 'Reading…'}</span>
      </div>
      <div className={s.woBand}>
        <Card padded className={s.chartCard}>
          {woFailed
            ? <ReadError thing="the write-offs" error={READ_WORDS} shown={false} onRetry={written.refresh} reading={written.loading} />
            : (
              <>
                <BarList label={`Units written off by reason, ${state.woWindow} days`} format={(v) => plural(v, 'unit')} items={(wo ? writeOffBars(wo) : []).map((b, i) => ({ id: b.id, label: b.label, value: b.units, sub: b.cents === undefined ? undefined : b.cents === null ? 'cost not known' : centsWords(b.cents), tone: (['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'][i % 6]) as 'cat-1' }))} />
                <p className={s.muted}>Italian fiscal reasons kept on every movement, for the accountant.</p>
              </>
            )}
        </Card>
        <Card header="Value written off" headingLevel={3} className={s.chartCard}>
          <p className={s.bigSum}>{!wo ? dash : !wo.costs ? <Hidden /> : wo.units > 0 && wo.valueCents == null ? 'Not known' : centsWords(wo.valueCents ?? 0)}</p>
          <p className={s.sumNote}>{wo && wo.costs ? writeOffNote(wo) : ''}</p>
          <Link href={stockHref('movements', { reason: 'writeoff', from: windowFrom(state.woWindow, now) })} className={s.textLink}>Open the write-off movements</Link>
        </Card>
      </div>
    </section>
  )

  const dialogs = pending && (
    pending.kind === 'markdown'
      ? <MarkdownDialog row={pending.row} userId={user?.id ?? null} onClose={() => setPending(null)} onDone={(w) => { setPending(null); toast(w, 'success') }} />
      : <MarkDialog row={pending.row} userId={user?.id ?? null} onClose={() => setPending(null)} onDone={(w) => { setPending(null); marks.refresh(); toast(w, 'success') }} />
  )

  const headerActions = phone
    ? <RefreshButton phone reading={main.loading} onRefresh={refreshAll} />
    : (
      <span className={s.headerActions}>
        {state.view === 'write-offs'
          ? <LiveNote updatedAt={wo ? written.updatedAt : null} live={false} failed={written.error !== null} reading={written.loading} onRefresh={refreshAll} />
          : <LiveNote updatedAt={main.updatedAt} live={false} failed={main.refreshFailed} reading={main.loading} onRefresh={refreshAll} />}
        {isOut && sweepButton(false)}
      </span>
    )

  if (!canView) {
    return (
      <StockFrame kind="page" title="Insights" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState icon={<Lock size={20} aria-hidden />} title="You cannot see stock" description="Ask an admin for the Stock: view permission." /></div>
      </StockFrame>
    )
  }

  if (phone) {
    const phoneTiles: Metric[] = isOut
      ? [
        { label: 'Stockouts', value: outTiles ? n(outTiles.count) : dash, hint: outTiles ? `${n(outTiles.open)} still out` : 'not read' },
        { label: 'Lost margin', value: outTiles ? whole(outTiles.lostMargin.cents) : dash, hint: 'an estimate', accent: 'var(--nds-danger)' },
      ]
      : [
        { label: 'Dormant', value: sTiles ? n(sTiles.dormant) : dash, hint: sTiles ? tiedUpWords(sTiles.dormantCapital, whole) : 'not read', accent: 'var(--nds-danger)' },
        { label: 'Slow', value: sTiles ? n(sTiles.slow) : dash, hint: sTiles ? tiedUpWords(sTiles.slowCapital, whole) : 'not read', accent: 'var(--nds-warning)' },
      ]
    const listView = state.view === 'write-offs' ? 'slow-movers' : state.view
    return (
      <StockFrame kind="sheet" title="Insights" actions={headerActions}>
        <div ref={hostRef} className={s.phonePage}>
          <div className={s.phoneSelects}>
            <label className={s.phoneField}>
              <span className={s.phoneLabel}>View</span>
              <Select touch value={listView} onChange={(e) => setView(e.target.value as InsightsView)} aria-label="View">
                <option value="stockouts">Stockouts{state.view === 'stockouts' && outRows ? ` · ${n(outRows.length)}` : ''}</option>
                <option value="slow-movers">Slow movers{state.view !== 'stockouts' && slowList ? ` · ${n(slowList.length)}` : ''}</option>
              </Select>
            </label>
            {isOut
              ? (
                <label className={s.phoneField}>
                  <span className={s.phoneLabel}>Window</span>
                  <Select touch value={String(state.window)} onChange={(e) => setState((q) => ({ ...q, window: Number(e.target.value), page: 1 }))} aria-label="Window">
                    {WINDOWS.map((w) => <option key={w} value={w}>{w} d</option>)}
                  </Select>
                </label>
              )
              : (
                <label className={s.phoneField}>
                  <span className={s.phoneLabel}>No movement in</span>
                  <Select touch value={String(state.idle)} onChange={(e) => setState((q) => ({ ...q, idle: Number(e.target.value), page: 1 }))} aria-label="No movement in">
                    {IDLE_DAYS.map((d) => <option key={d} value={d}>{d} d</option>)}
                  </Select>
                </label>
              )}
          </div>
          {banners}
          <MetricStrip metrics={phoneTiles} />
          {isOut
            ? (
              <GridCardList<StockoutRow>
                touch
                label="Stockouts"
                rows={main.readFailed ? [] : outRows ? outPage : null}
                rowId={(r) => r.id}
                columns={[{ colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.sku ?? '' }, { colId: 'status', headerName: 'Status' }, { colId: 'line', headerName: 'Out' }, { colId: 'margin', headerName: 'Lost margin' }]}
                fields={{
                  status: { role: 'aside', draw: (r: StockoutRow) => (r.open ? <Tag tone="danger">Open</Tag> : <Tag tone="neutral">Closed</Tag>) },
                  line: { role: 'subtitle', draw: (r: StockoutRow) => <span className={s.cardLine}>{stockoutLine(r)}</span> },
                  margin: { role: 'footer', draw: (r: StockoutRow) => <span className={s.cardMoney}><span>Lost margin</span><b>{whole(r.lostMargin)}</b></span> },
                }}
                hrefOf={(r) => productHref(r.sku)}
                linkAs={Link}
                count={(
                  <span className={s.phoneMeta}>
                    <span><b>{n(outPage.length)}</b> of {n(total ?? 0)} · biggest lost margin · {lastSweep.replace('Last sweep', 'sweep')}</span>
                    <LiveNote updatedAt={main.updatedAt} live={false} failed={main.refreshFailed} reading={main.loading} onRefresh={refreshAll} phone />
                  </span>
                )}
                state={main.readFailed ? gridBody : outRows && outRows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
            )
            : (
              <GridCardList<SlowRow>
                touch
                label="Slow movers"
                rows={main.readFailed ? [] : slowList ? slowPage : null}
                rowId={(r) => r.id}
                columns={[{ colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' }, { colId: 'group', headerName: 'Group' }, { colId: 'line', headerName: 'Last move' }, { colId: 'capital', headerName: 'Capital' }]}
                fields={{
                  group: { role: 'aside', draw: (r: SlowRow) => <Tag tone={r.group === 'dormant' ? 'danger' : r.group === 'slow' ? 'warning' : 'neutral'}>{GROUP_WORDS[r.group]}</Tag> },
                  line: { role: 'subtitle', draw: (r: SlowRow) => <span className={s.cardLine}>{r.sku} · {n(r.units)} own · last move {lastMoveWords(r.days)}{r.mark ? ` · ${markWords(r.mark)}` : ''}</span> },
                  capital: { role: 'footer', draw: (r: SlowRow) => <span className={s.cardMoney}><span>Capital at cost</span><b>{isHidden(r.capital) ? <Hidden /> : whole(r.capital)}</b></span> },
                }}
                hrefOf={(r) => productHref(r.sku)}
                linkAs={Link}
                count={(
                  <span className={s.phoneMeta}>
                    <span><b>{n(slowPage.length)}</b> of {n(total ?? 0)}{state.marked ? ' · marked for write-off' : ''} · most capital first</span>
                    {state.marked && <Button touch variant="link" onClick={() => setState(toggleMarked)}>Show all</Button>}
                    <LiveNote updatedAt={main.updatedAt} live={false} failed={main.refreshFailed} reading={main.loading} onRefresh={refreshAll} phone />
                  </span>
                )}
                isRowSelectable={(r) => writeOffWhy(r)?.long ?? null}
                selection={{ selected: ticked, onChange: setTicked, actions: writeOffTicked }}
                state={main.readFailed ? gridBody : slowList && slowList.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
              />
            )}
          {shown && shown.length > 0 && footer(false)}
          {isOut && sweepButton(true)}
          <p className={s.footNote}>Markdowns and marks are made at a desk.</p>
        </div>
        {bulk.dialogs}
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="page" title="Insights" subtitle={SUBTITLE} actions={headerActions}>
      <div ref={hostRef} className={s.page}>
        {banners}
        {tabs}
        {state.view === 'stockouts' && (
          <>
            <div className={s.windowRow}>
              <span className={s.windowLabel}>Window</span>
              {windowChips(state.window, (v) => setState((q) => ({ ...q, window: v, page: 1 })), 'Stockouts window')}
              <span className={s.muted}>{dayWords(Date.parse(windowFrom(state.window, now)))} – {dayWords(now)} · the tiles follow the filters below</span>
              <span className={`${s.muted} ${s.right}`}>{sweepLine}</span>
            </div>
            <MetricStrip metrics={outMetrics} />
            {outRows && <div className={s.band}>{weekChart}{marginCard}</div>}
            <GridCard toolbar={toolbar} footer={footer(true)}>{gridBody}</GridCard>
            <p className={s.footNote}>
              <AlertTriangle size={13} aria-hidden /> A stockout opens when sellable stock at a warehouse reaches 0 and closes when stock comes back. Lost margin is an estimate from the pace before the stockout. Reorder settings live in <Link href={replHref('rules')} className={s.textLink}>Replenishment › Rules</Link>.
            </p>
          </>
        )}
        {state.view === 'slow-movers' && (
          <>
            <MetricStrip metrics={slowMetrics} />
            <div className={s.sectionHead}>
              <h2 className={s.h2}>Slow movers</h2>
              <span className={s.muted}>own warehouses · last stock movement of any kind · Amazon FBA aged stock is on <Link href={stockHref('amazonFba', { view: 'aged' })} className={s.textLink}>Amazon FBA</Link></span>
            </div>
            {ageCard}
            <GridCard toolbar={toolbar} footer={footer(true)}>{gridBody}</GridCard>
            {writeOffs}
            <p className={s.footNote}><Check size={13} aria-hidden /> Suggest a markdown sends a note to your Nexus notifications; it changes no price. Mark for write-off sends a note; it books no stock. Write off takes the units off an own shelf (Undo is in the result); an Amazon FBA quantity is never changed.</p>
          </>
        )}
        {state.view === 'write-offs' && writeOffs}
      </div>
      {dialogs}
      {bulk.dialogs}
    </StockFrame>
  )
}
