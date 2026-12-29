'use client'

/**
 * ISR v2 ST-11 — Stock › Valuation (`/fulfillment/stock/valuation`; boards S10Valuation, S10bValuationHistory,
 * S10ValuationPhone, S10sValuationStates). Replaces the money half of the old Analytics page (KPIs, sales by channel,
 * per-product turnover, year-end "rimanenze finali"); EOQ / reorder points and ABC live in Replenishment (linked).
 *
 *   Header   "Updated 10:42 · live" + Refresh · Year-end files (opens the Year-end view)
 *   Tabs     Value now · Turnover (the S10 page) · As of a date · Cost layers · Year-end (the S10b "History" page);
 *            `?view=` picks the tab and scrolls to its section; on a phone a View select (S10P).
 *   Value    tiles (value at cost own warehouses, turnover 365 d, days on hand, COGS 365 d, Amazon FBA apart — never
 *            added), the sheet (search, Warehouse, Brand; Views · Columns · Export CSV; the one grid footer;
 *            biggest value first), By warehouse, By brand (of the picked warehouse; a bar picks the brand); "N products have no cost yet" (they are listed, never silently €0)
 *   Turnover period 7–365 d (`?days=`), per product (fastest first, sort by any column), sales by channel
 *   History  HistorySections.tsx (as of a date, cost layers + Recompute WAC, year-end + Download all year-end files)
 *
 * Every read and write address is in valuationApi.ts. Money words: fulfillment/_lib/money (moneyWords).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Lock, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { BarList } from '@/design-system/charts/bar-list'
import { Banner, EmptyState, MetricStrip, Tabs, useNarrow, type Metric } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, csvFileName, downloadCsv, toCsv, useGridShortcuts, useGridState,
  type ColDef, type GridApi, type GridDensityName, type GridShortcut,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Select } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import Link from '@/lib/workspaces/Link'
import { stayAt } from '../../../_shared/stay-at/stayAt'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { centsWords, moneyWords } from '../../_lib/money'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { replHref } from '../../replenishment/_lib/replRoutes'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref, stockRoute } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { usePublishProductList } from '../_window/productList'
import { HistorySections } from './HistorySections'
import { KPIS_URL, LEVELS_URL, readMoreLevels, turnoverUrl, yearEndUrl } from './valuationApi'
import {
  DEFAULT_COLDEF, ROW_ID, SORTABLE_COLDEF, TURNOVER_COLUMNS, VALUE_COLUMNS, columnSpecs, type ValuationGridContext,
} from './valuationColumns'
import {
  PAGE_SIZES, TURNOVER_DAYS, VALUATION_VIEWS, VIEW_WORDS, byWarehouse, channelTotals, dohWords, markedWords, parseValuationParams, ratioWords,
  serializeValuationParams, turnoverRows, brandMatches, brandOptions, byBrand, unitsWords, valueMatches, valueRows, valueTotals, viewGroup, warehouseCodes, worthWords, yearEnd,
  type ApiStockLevel, type StockLevelsAnswer, type TurnoverAnswer, type ValuationParams, type ValuationView, type ValueRow,
} from './valuationModel'
import s from './valuation.module.css'

const PATH = stockHref('valuation')
const SUBTITLE = 'What our own stock is worth at cost, and how fast it turns.'
const INVALIDATE: InvalidationType[] = ['inbound.received', 'stock.adjusted', 'stock.transferred']
const VALUE_CSV: Array<{ header: string; value: (r: ValueRow) => string | number }> = [
  { header: 'SKU', value: (r) => r.sku }, { header: 'Product', value: (r) => r.title }, { header: 'Brand', value: (r) => r.brand ?? '' }, { header: 'On hand (own)', value: (r) => r.onHand },
  { header: 'Unit cost (EUR)', value: (r) => (r.cost == null ? '' : r.cost) }, { header: 'Value (EUR)', value: (r) => (r.value == null ? '' : r.value) },
  { header: 'Share %', value: (r) => (r.share == null ? '' : r.share) }, { header: 'Deleted or parent', value: (r) => r.mark ?? '' },
]

interface SheetView { columns?: string[]; density?: GridDensityName }
const VALUE_SPECS = columnSpecs(VALUE_COLUMNS)
const VALUE_ALL = VALUE_SPECS.map((c) => c.key)

/** Category colours for the panels' bars (the name and the amount are always written beside them). */
const CAT_TONES = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'cat-6'] as const
const catTone = (i: number) => CAT_TONES[i % CAT_TONES.length]

const timeWords = (ms: number | null) => (ms ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '')

/** Own levels: the live read of page 1, then the other pages after each answer. */
function useOwnLevels(canView: boolean) {
  const first = useAreaLive<StockLevelsAnswer>({ url: canView ? LEVELS_URL : null, stream: 'none', invalidationTypes: INVALIDATE })
  const [more, setMore] = useState<{ for: StockLevelsAnswer; items: ApiStockLevel[] } | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const data = first.data
  useEffect(() => {
    if (!data || data.totalPages <= 1) return
    const ctl = new AbortController()
    readMoreLevels(data.totalPages, ctl.signal)
      .then((items) => { setMore({ for: data, items }); setMoreError(null) })
      .catch((e: unknown) => { if (!ctl.signal.aborted) setMoreError(e instanceof Error ? e.message : 'The stock read did not answer.') })
    return () => ctl.abort()
  }, [data])
  const levels = !data ? null : data.totalPages <= 1 ? data.items : more?.for === data ? [...data.items, ...more.items] : more ? [...more.for.items, ...more.items] : null
  return { ...first, levels, readFailed: first.readFailed || (!!moreError && !levels), cut: !!data && data.totalPages > 50 }
}

export function ValuationScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')
  const canCosts = authStatus !== 'authed' || has('financials.costs.view')
  const writeHeld = authStatus === 'loading' ? 'Checking your access…'
    : authStatus !== 'authed' || has('inventory.adjust') ? null : needsPermission('Adjust stock', 'recompute costs or save a year-end snapshot')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseValuationParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: ValuationParams) => ValuationParams) => {
    const next = serializeValuationParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const view = state.view
  const group = viewGroup(view)
  const currentYear = new Date().getFullYear()

  // ── Reads ──
  const { connected } = useInboundEvents()
  const own = useOwnLevels(canView && canCosts)
  const kpis = useAreaLive<{ fbaOnHand: number }>({ url: canView ? KPIS_URL : null, stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 120_000 })
  const t365 = useAreaLive<TurnoverAnswer>({ url: canView && canCosts ? turnoverUrl(365) : null, stream: 'none', intervalMs: 300_000 })
  const tDays = useAreaLive<TurnoverAnswer>({ url: canView && canCosts && group === 'value' && state.days !== 365 ? turnoverUrl(state.days) : null, stream: 'none', intervalMs: 300_000 })
  const turnover = state.days === 365 ? t365 : tDays
  const lastYear = useAreaLive<unknown>({ url: canView && canCosts && phone && view === 'now' ? yearEndUrl(currentYear - 1) : null, stream: 'none', intervalMs: 0 })
  const refreshAll = useCallback(() => { own.refresh(); kpis.refresh(); t365.refresh(); tDays.refresh() }, [own, kpis, t365, tDays])
  const reading = own.loading || t365.loading

  // ── Value now ──
  const levels = own.levels
  const allRows = useMemo(() => (levels ? valueRows(levels) : null), [levels])
  const totals = useMemo(() => (allRows ? valueTotals(allRows) : null), [allRows])
  const whRows = useMemo(() => (levels ? valueRows(levels, state.wh) : null), [levels, state.wh])
  const shown = useMemo(() => whRows?.filter((r) => valueMatches(r, state.q) && brandMatches(r, state.brand) && (!state.noCost || r.value == null)) ?? null, [whRows, state.q, state.brand, state.noCost])
  const brands = useMemo(() => (whRows ? byBrand(whRows) : []), [whRows])
  const brandChoices = useMemo(() => (allRows ? brandOptions(allRows) : []), [allRows])
  const warehouses = useMemo(() => (levels ? byWarehouse(levels) : []), [levels])
  const codes = useMemo(() => (levels ? warehouseCodes(levels) : []), [levels])
  const asked = (state.page - 1) * state.pageSize
  const offset = shown && asked < shown.length ? asked : 0
  const pageRows = useMemo(() => (shown ?? []).slice(offset, offset + state.pageSize), [shown, offset, state.pageSize])
  usePublishProductList('Valuation', useMemo(() => pageRows.map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.title })), [pageRows]))
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, queryRef.current ? `${PATH}?${queryRef.current}` : PATH, sku), [])
  const layersHref = useCallback((sku: string) => `${PATH}?${serializeValuationParams({ ...stateRef.current, view: 'layers', sku, lpage: 1 }, queryRef.current)}`, [])
  const ctxRef = useRef<ValuationGridContext>({ productHref, layersHref })
  ctxRef.current = { productHref, layersHref }
  const context = useMemo(() => ({ ref: ctxRef }), [])

  // ── The value sheet: Views · Columns · density ──
  const [visible, setVisible] = useState<string[]>(VALUE_ALL)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const sheetRef = useRef({ visible, density })
  sheetRef.current = { visible, density }
  const gridState = useGridState<SheetView>({
    surface: 'stock-valuation', baseUrl: getBackendUrl(), autoRestore: false,
    getPageState: () => ({ columns: sheetRef.current.visible, density: sheetRef.current.density }),
    applyPageState: (v) => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v.columns) && v.columns.length) setVisible(v.columns.filter((c) => VALUE_ALL.includes(c)))
      if (v.density) setDensity(v.density)
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const valueCols = useMemo<ColDef<ValueRow>[]>(() => VALUE_COLUMNS.filter((c) => c.lockVisible || visible.includes(c.colId as string)), [visible])
  const bind = useRef(gridState.bind)
  bind.current = gridState.bind
  const onValueGrid = useCallback((e: { api: GridApi<ValueRow> }) => { bind.current(e.api) }, [])

  // ── Search (typed, then written to the address) ──
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === stateRef.current.q) return
    const t = window.setTimeout(() => setState((q) => ({ ...q, q: draft.trim(), page: 1 })), 300)
    return () => window.clearTimeout(t)
  }, [draft, setState])

  // ── Tabs scroll to their section ──
  const scrolledTo = useRef<ValuationView | null>(null)
  useEffect(() => {
    if (scrolledTo.current === view) return
    const wasFirst = scrolledTo.current === null
    if (wasFirst && (view === 'now' || view === 'as-of')) { scrolledTo.current = view; return }
    // The lists above the part load after the jump: it stays at the part until they stand.
    let leave = () => {}
    const jump = window.setTimeout(() => {
      scrolledTo.current = view
      const el = document.getElementById(`valuation-${view}`)
      if (el) leave = stayAt(el, { smooth: !wasFirst })
    }, 60)
    return () => { window.clearTimeout(jump); leave() }
  }, [view])
  const pickView = useCallback((v: ValuationView) => setState((q) => ({ ...q, view: v })), [setState])

  // ── Keys ──
  const hostRef = useRef<HTMLDivElement | null>(null)
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: (e) => { e.preventDefault(); searchRef.current?.focus() } },
    { key: 'r', label: 'Refresh', run: () => refreshAll() },
  ]
  useGridShortcuts(hostRef, shortcuts, { fromPage: true })
  const keyHints = [{ keyLabel: '/', label: 'Search' }, { keyLabel: '↑ ↓', label: 'Move' }, { keyLabel: 'r', label: 'Refresh' }]

  // ── Tiles ──
  const o365 = t365.data?.overall ?? null
  const dash = (failed: boolean) => (failed ? '—' : '…')
  const metrics: Metric[] = [
    {
      label: 'Value at cost · own warehouses',
      value: totals ? moneyWords(totals.value) : dash(own.readFailed),
      hint: totals ? `${unitsWords(totals.units)} · unit cost · today ${timeWords(own.updatedAt)}${totals.noCost ? ` · ${unitsWords(totals.noCostUnits)} without a cost` : ''}${markedWords(totals)}` : own.readFailed ? 'not read' : undefined,
    },
    { label: 'Turnover · 365 d', value: o365 ? ratioWords(o365.allTurnoverRatio) : dash(t365.readFailed), hint: o365 ? 'all channels’ COGS ÷ own + Amazon FBA stock at cost' : t365.readFailed ? 'not read' : undefined },
    { label: 'Days on hand', value: o365 ? dohWords(o365.allDaysOfInventory) : dash(t365.readFailed), hint: o365 ? 'own + Amazon FBA, at the last 365 days’ pace' : t365.readFailed ? 'not read' : undefined },
    { label: 'COGS · 365 d', value: o365 ? centsWords(o365.cogsCents, 'EUR', { decimals: 'whole' }) : dash(t365.readFailed), hint: o365 ? 'cost of units sold, all channels' : t365.readFailed ? 'not read' : undefined },
    {
      label: <span className={s.lockLabel}><Lock size={12} aria-hidden /> Amazon FBA · apart</span>,
      value: kpis.data ? unitsWords(kpis.data.fbaOnHand) : dash(kpis.readFailed),
      hint: 'at Amazon · not in the value at cost · counted in turnover',
    },
  ]

  // ── Toolbar ──
  const dims: FilterDimension[] = [
    { key: 'wh', label: 'Warehouse', kind: 'listbox', options: codes.map((c) => ({ value: c, label: c })), value: state.wh, onChange: (v) => setState((q) => ({ ...q, wh: v, page: 1 })) },
    {
      key: 'brand', label: 'Brand', kind: 'multiselect', options: brandChoices, value: state.brand,
      onChange: (brand) => setState((q) => ({ ...q, brand, page: 1 })), heldReason: levels ? null : 'Reading the stock…',
    },
  ]
  const filtersOn = [state.wh, state.q, state.noCost, state.brand.length > 0].filter(Boolean).length
  const clearAll = () => { setDraft(''); setState((q) => ({ ...q, wh: '', q: '', brand: [], noCost: false, page: 1 })) }
  const exportRows = () => { if (shown?.length) downloadCsv(csvFileName('stock-valuation', { filtered: filtersOn > 0 }), toCsv(shown, VALUE_CSV)) }
  const countWords = shown ? <><b>{shown.length.toLocaleString('en-GB')}</b> SKUs{filtersOn ? ' match' : ''}{state.wh ? ` at ${state.wh}` : ''}</> : undefined
  const toolbar = (
    <>
      <GridToolbar
        count={countWords}
        right={(
          <AreaToolbarEnd
            views={gridState as never}
            viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : authStatus !== 'authed' || has('products.edit') ? null : needsPermission('Edit products', 'save views')}
            columns={VALUE_SPECS} defaultVisible={VALUE_ALL} visible={visible}
            onColumns={(next) => { setVisible(next); gridState.markDirty() }}
            density={density} onDensity={(d) => { setDensity(d); gridState.markDirty() }}
            onExport={exportRows} exportHeldReason={shown?.length ? null : 'No rows to export'}
          />
        )}
      >
        <GridSearchSlot compact>
          <Input ref={searchRef} type="search" size="sm" aria-label="Search a SKU or name" placeholder="Search a SKU" leadingIcon={<Search size={13} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />
        </GridSearchSlot>
      </GridToolbar>
      <div className={s.filterRow}><FilterBar layout="chips" dimensions={dims} onClear={clearAll} activeCount={filtersOn} /><span className={s.order}>Biggest value first</span></div>
    </>
  )
  const footer = (
    <AreaGridFooter offset={offset} pageSize={state.pageSize} total={shown ? shown.length : null}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: (PAGE_SIZES as readonly number[]).includes(size) ? size : q.pageSize, page: 1 }))}
      hints={phone ? null : keyHints} />
  )
  const noRows = filtersOn
    ? { title: 'No products match', message: 'Clear the filters to see every product.', action: { label: 'Clear filters', onClick: clearAll } }
    : { title: 'No own stock to value', message: 'Receive stock in Inbound, or import an opening count.' }
  let body
  if (own.readFailed) body = <div className={s.emptyCentre}><ReadError thing="the valuation" error={own.error ?? 'The server did not answer. Nothing was changed.'} shown={false} onRetry={refreshAll} reading={reading} /></div>
  else if (!shown) body = <GridLoadingOverlay rows={6} />
  else if (shown.length === 0) body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  else body = <NexusGrid<ValueRow> domLayout="autoHeight" rows="two-line" density={density} rowData={pageRows} getRowId={ROW_ID} columnDefs={valueCols} defaultColDef={DEFAULT_COLDEF} context={context} suppressCellFocus={false} onGridReady={onValueGrid} />

  const noCostBanner = totals && totals.noCost > 0 && (
    <Banner tone="warning" title={`${totals.noCost} ${totals.noCost === 1 ? 'product has' : 'products have'} no cost yet`}
      action={<Button size="sm" touch={phone} onClick={() => setState((q) => ({ ...q, view: 'now', noCost: !q.noCost, page: 1 }))}>{state.noCost ? 'Show all' : `Show the ${totals.noCost}`}</Button>}>
      Their {unitsWords(totals.noCostUnits)} are counted and listed with “—”, so the total is not silently low. Add the cost in the product sheet.
    </Banner>
  )
  const whItems = warehouses.map((w, i) => ({ id: w.code, tone: catTone(i), label: w.code, value: w.value, valueText: worthWords(w), sub: `${w.name ? `${w.name} · ` : ''}${unitsWords(w.units)}${w.noCost ? ` · ${unitsWords(w.noCost)} without a cost` : ''}` }))
  const whPanel = (
    <section className={s.card} aria-labelledby="valuation-by-wh">
      <h2 id="valuation-by-wh" className={s.cardTitle}>By warehouse</h2>
      {levels ? <BarList label="Value at cost by own warehouse" format={(v) => moneyWords(v)} items={whItems} onPick={(code) => setState((q) => ({ ...q, view: 'now', wh: q.wh === code ? '' : code, page: 1 }))} active={state.wh || null} /> : <p className={s.muted}>{own.readFailed ? 'Not read.' : 'Reading…'}</p>}
      <p className={s.note}>Own warehouses only. Amazon FBA and the Shopify mirror are Amazon’s and Shopify’s numbers: shown apart, never added.</p>
    </section>
  )
  const brandPanel = (
    <section className={s.card} aria-labelledby="valuation-by-brand">
      <h2 id="valuation-by-brand" className={s.cardTitle}>By brand{state.wh ? ` · ${state.wh}` : ''}</h2>
      {levels
        ? brands.length
          ? <BarList label="Value by brand" format={(v) => moneyWords(v)} onPick={(key) => setState((q) => ({ ...q, view: 'now', brand: q.brand.length === 1 && q.brand[0] === key ? [] : [key], page: 1 }))} active={state.brand.length === 1 ? state.brand[0] : null}
              items={brands.map((b, i) => ({ id: b.key, tone: catTone(i), label: b.label, value: b.value, valueText: worthWords(b), sub: `${unitsWords(b.units)} · ${b.products} SKUs${b.noCost ? ` · ${unitsWords(b.noCost)} without a cost` : ''}` }))} />
          : <p className={s.muted}>No own stock{state.wh ? ` at ${state.wh}` : ''}.</p>
        : <p className={s.muted}>{own.readFailed ? 'Not read.' : 'Reading…'}</p>}
      <p className={s.note}>A product with no brand of its own takes its parent’s; “No brand” when neither has one. Pick a bar to filter the sheet.</p>
    </section>
  )

  // ── Turnover ──
  const tRows = useMemo(() => (turnover.data ? turnoverRows(turnover.data.byProduct) : null), [turnover.data])
  const channels = useMemo(() => (turnover.data ? channelTotals(turnover.data.byChannel) : null), [turnover.data])
  const insightsLive = stockRoute('insights')?.live ?? false
  const turnoverSection = (
    <section id="valuation-turnover" className={s.section} aria-labelledby="valuation-turnover-h">
      <div className={s.sectionHead}>
        <h2 id="valuation-turnover-h" className={s.sectionTitle}>Turnover</h2>
        <SegmentedControl ariaLabel="Turnover window" size="sm" value={String(state.days)} onChange={(v) => setState((q) => ({ ...q, days: Number(v), view: 'turnover' }))}
          options={TURNOVER_DAYS.map((d) => ({ value: String(d), label: `${d} d` }))} />
        {!phone && <span className={s.sub}>base: own warehouses + Amazon FBA at cost today · COGS = units sold on every channel × unit cost</span>}
      </div>
      <div className={s.twoCol}>
        <section className={s.card} aria-label="Turnover per product">
          <div className={s.cardHead}>
            <span><b>Per product</b> <span className={s.sub}>fastest first · sort by any column</span></span>
            {insightsLive && <Link href={`${stockHref('insights')}?view=slow-movers`} className={s.rowLink}>Slow movers</Link>}
          </div>
          {turnover.readFailed
            ? <ReadError thing="the turnover" error={turnover.error ?? 'The server did not answer.'} shown={false} onRetry={turnover.refresh} reading={turnover.loading} />
            : !tRows ? <GridLoadingOverlay rows={4} />
              : tRows.length === 0 ? <GridNoRowsOverlay title="Nothing sold or in stock" message={`No product sold in the last ${state.days} days or holds own stock.`} />
                : phone
                  ? <ul className={s.plainList}>{tRows.slice(0, 12).map((r) => (
                      <li key={r.id}><Link href={productHref(r.sku)} scroll={false} className="nds-cell-title-link">{r.title}</Link><span className={s.sub}>{r.sku}</span><span className={s.listNums}><b>{ratioWords(r.ratio)}</b> · {dohWords(r.doh)}</span></li>
                    ))}</ul>
                  : <div className={s.turnGrid}><NexusGrid fill rows="two-line" density="compact" rowData={tRows} getRowId={ROW_ID} columnDefs={TURNOVER_COLUMNS} defaultColDef={SORTABLE_COLDEF} context={context} suppressCellFocus={false} /></div>}
        </section>
        <section className={s.card} aria-labelledby="valuation-channels">
          <h2 id="valuation-channels" className={s.cardTitle}>Sales by channel</h2>
          {channels
            ? <BarList label={`Sales by channel, ${state.days} days`} format={(v) => moneyWords(v, 'EUR', { decimals: 'whole' })}
                items={channels.map((c, i) => ({ id: c.id, tone: catTone(i), label: c.label, sub: `${unitsWords(c.units)} · ${c.orders.toLocaleString('en-GB')} ${c.orders === 1 ? 'order' : 'orders'}`, value: c.revenueCents / 100, valueText: moneyWords(c.revenueCents / 100, 'EUR', { decimals: 'whole' }) }))} />
            : <p className={s.muted}>{turnover.readFailed ? 'Not read.' : 'Reading…'}</p>}
          <p className={s.note}>
            EOQ and reorder points moved to <Link className={s.link} href={replHref('rules')}>Replenishment › Rules</Link>; ABC classes to <Link className={s.link} href={replHref('suggestions')}>Replenishment › Suggestions</Link>.
          </p>
        </section>
      </div>
    </section>
  )

  // ── Header, tabs ──
  const live = <LiveNote updatedAt={own.updatedAt} live={connected} failed={own.refreshFailed} reading={reading} onRefresh={refreshAll} />
  const actions = (
    <span className={s.headerEnd}>
      {live}
      <Button size="sm" onClick={() => pickView('year-end')}><CalendarDays size={14} aria-hidden /> Year-end files</Button>
    </span>
  )
  const tabs = (
    <Tabs ariaLabel="Valuation views" size="lg" tabs={VALUATION_VIEWS.map((v) => ({ id: v, label: VIEW_WORDS[v] }))} active={view} onChange={(id) => pickView(id as ValuationView)} />
  )
  const banners = (
    <>
      {own.refreshFailed && <RefreshFailedBanner thing="the valuation" error={own.error ?? 'The server did not answer.'} at={own.updatedAt} onRetry={refreshAll} reading={reading} />}
      {own.cut && <Banner tone="info" title="Showing the first 10,000 stock levels">The rest are not in these numbers. Pick a warehouse to narrow the read.</Banner>}
    </>
  )
  const history = <HistorySections state={state} setState={setState} phone={phone} writeHeld={writeHeld} productHref={productHref} context={context} levels={levels} currentYear={currentYear} keyHints={keyHints} />

  if (!canView) {
    return (
      <StockFrame kind="page" title="Valuation" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see stock values" description={needsPermission('See stock', 'see stock values')} /></div>
      </StockFrame>
    )
  }

  // Everything here is what the stock cost. Without the right the server hides each cost, and "no cost yet" or €0 would be untrue.
  if (!canCosts) {
    return (
      <StockFrame kind="page" title="Valuation" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}>
          <EmptyState icon={<Lock size={20} aria-hidden />} title="Costs are hidden" description={`${needsPermission('Costs view', 'see what the stock is worth')} How many pieces lie where is in Stock and in Movements.`} />
        </div>
      </StockFrame>
    )
  }

  if (phone) {
    const ly = yearEnd(lastYear.data)
    const lyShown = ly && ly.source === 'snapshot' ? ly : null
    return (
      <StockFrame kind="page" title="Valuation" actions={<RefreshButton phone reading={reading} onRefresh={refreshAll} />}>
        <div ref={hostRef} className={s.page}>
          <div className={s.above}>
            <label className={s.viewPick}>
              <span className={s.label}>View</span>
              <Select touch value={view} onChange={(e) => pickView(e.target.value as ValuationView)} aria-label="View">
                {VALUATION_VIEWS.map((v) => <option key={v} value={v}>{VIEW_WORDS[v]}</option>)}
              </Select>
            </label>
            {banners}
            {view === 'now' && <>
              <div className={s.phoneMeta}><span>Own warehouses · at cost</span><LiveNote updatedAt={own.updatedAt} live={connected} failed={own.refreshFailed} reading={reading} onRefresh={refreshAll} phone /></div>
              <div className={s.phoneTiles}><MetricStrip metrics={[
                { label: 'Value at cost', value: totals ? moneyWords(totals.value, 'EUR', { decimals: 'whole' }) : dash(own.readFailed), hint: totals ? `${unitsWords(totals.units)} · own warehouses${markedWords(totals)}` : undefined },
                { label: 'Turnover · 365 d', value: o365 ? ratioWords(o365.allTurnoverRatio) : dash(t365.readFailed), hint: o365 ? `own + Amazon FBA · ${dohWords(o365.allDaysOfInventory)} on hand` : undefined },
              ]} /></div>
              {own.readFailed && <ReadError thing="the valuation" error={own.error ?? 'The server did not answer.'} shown={false} onRetry={refreshAll} reading={reading} />}
              {noCostBanner}
              {whPanel}
              <section className={s.card} aria-labelledby="valuation-biggest">
                <h2 id="valuation-biggest" className={s.cardTitle}>Biggest value</h2>
                {allRows && allRows.length === 0 && <p className={s.muted}>No own stock to value.</p>}
                <ul className={s.plainList}>{(allRows ?? []).slice(0, 3).map((r) => (
                  <li key={r.id}><Link href={productHref(r.sku)} scroll={false} className="nds-cell-title-link">{r.title}</Link><span className={s.sub}>{r.sku}{r.mark && ` · ${r.mark}`}</span><span className={s.listNums}><b>{r.value == null ? '—' : moneyWords(r.value, 'EUR', { decimals: 'whole' })}</b></span></li>
                ))}</ul>
              </section>
              <section className={s.card} aria-labelledby="valuation-ye-phone">
                <h2 id="valuation-ye-phone" className={s.cardTitle}>Year-end {currentYear - 1}</h2>
                {lyShown
                  ? <dl className={s.facts}><dt>Value at cost</dt><dd><b>{centsWords(lyShown.valueCents)}</b></dd><dt>Method</dt><dd>{[lyShown.methods.join(', ') || '—', lyShown.vat, lyShown.currencies.join(', ')].join(' · ')}</dd></dl>
                  : <p className={s.muted}>{lastYear.data ? `No snapshot for ${currentYear - 1}.` : lastYear.readFailed ? 'Not read.' : 'Reading…'}</p>}
              </section>
            </>}
            {view === 'turnover' && turnoverSection}
            {group === 'history' && history}
            <p className={s.note}>Read only on a phone.</p>
          </div>
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="page" title="Valuation" subtitle={SUBTITLE} actions={actions} crumb={group === 'history' ? 'History' : undefined}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {tabs}
          {banners}
        </div>
        {group === 'value' ? (
          <div className={s.below}>
            <section id="valuation-now" className={s.section} aria-label="Value now">
              <MetricStrip metrics={metrics} />
              {noCostBanner}
              <div className={s.twoCol}>
                <GridCard toolbar={toolbar} footer={footer}>{body}</GridCard>
                <div className={s.side}>{whPanel}{brandPanel}</div>
              </div>
            </section>
            {turnoverSection}
            <p className={s.note}>“Value at cost” = own units × the product’s unit cost now. The year-end value (rimanenze finali) is a saved snapshot of the cost layers: named apart.</p>
          </div>
        ) : (
          <div className={s.below}>{history}</div>
        )}
      </div>
    </StockFrame>
  )
}
