'use client'

/**
 * ISR v2 ST-5 — Stock › Movements (`/fulfillment/stock/movements`; boards S04Movements, S04MovementsPhone, S14States), the
 * ledger's first screen: every change to stock, newest first.
 *
 *   Header   "Movements", "Every change to stock, newest first"; right: "Updated 10:42 · live" + Refresh
 *   Card     "In and out · 14 days": units in and out of our own warehouses per day, for the filters without the days; a press on a day shows it
 *   Sheet    Product (→ the product window; chevron = the other lines of its document, read when opened) · When · Where · bin · Change · After · Reason (sub-reason, Italian fiscal
 *            named) · By · Reference · Lot · Note; an Amazon FBA read grey with a lock. Search, Reason, Location, Product
 *            (`?sku=`), Document (`?document=`), Date and By chips, all in the address; "As of a date…" (S04b) · Views · Columns · Export CSV (the
 *            server's file of every matching row, up to 50,000); the one grid footer (pages by cursor, total from the read)
 *   Phone    the card list, the same filters in a sheet, the footer pages (no Select: the ledger has no bulk action)
 *
 * `?asOf=` turns the page into "Stock as of a date" (AsOfView, S04b). Reads stay fresh by the listing stream's stock
 * events, a 30 s poll and a read on focus.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Search } from 'lucide-react'
import { useSearchParams } from 'next/navigation'
import { DayBars } from '@/design-system/charts/day-bars'
import { EmptyState, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridLoadingOverlay, GridNoRowsOverlay, GridSearchSlot, NexusGrid, useGridShortcuts, useGridState,
  type ColDef, type GridDensityName, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { streamsEnabled } from '@/lib/sync/dev-stream-gate'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { usePageRouter } from '../../_area/pageRouter'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref } from '../../_area/window/windowParam'
import { needsPermission } from '../../_lib/heldWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { childRowId } from '../../_ui/table/childRows'
import { useChildRows } from '../../_ui/table/useChildRows'
import { useLazyChildren } from '../../_ui/table/useLazyChildren'
import { StockFrame } from '../_shell/StockShell'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { stockHref } from '../_lib/stockRoutes'
import { LiveNote, RefreshButton } from '../_overview/OverviewHeader'
import { usePublishProductList } from '../_window/productList'
import { AsOfView } from './AsOfView'
import { MOVEMENT_COLUMNS, MOVEMENT_COLUMN_SPECS, MOVEMENT_DEFAULT_COLDEF, MOVEMENT_DEFAULT_VISIBLE, type MovementsGridContext } from './movementsColumns'
import {
  LINES_MAX, REASON_GROUPS, byOptions, byParam, clearedMovements, cursorStep, dayWords, daysBefore, daysQuery, documentLines, exportQuery, inOutDays,
  linesQuery, movementFiltersOn, movementRow, movementsQuery, otherLinesWords, parseMovementsParams, rangeWords, serializeMovementsParams, todayIn,
  type DaysAnswer, type MovementRow, type MovementsAnswer, type MovementsParams, type PeopleAnswer,
} from './movementsModel'
import s from './movements.module.css'

const PATH = stockHref('movements')
const SUBTITLE = 'Every change to stock, newest first'
const INVALIDATE: InvalidationType[] = ['stock.adjusted', 'stock.transferred', 'inventory.stock_changed', 'inbound.received']
const ROW_ID = (r: MovementRow) => r.id
const HAS_LINES = (r: MovementRow) => r.others > 0
const NEVER = () => false
const LINES_WORDS = (r: MovementRow) => (r.others < LINES_MAX ? otherLinesWords(r.others) : `first ${LINES_MAX - 1} of ${otherLinesWords(r.others)}`)
const LINES_OF = (r: MovementRow) => (r.reference && r.reference !== '—' ? r.reference : r.title)
const READ_WORDS = 'The movements read did not answer. Check the connection, then try again.'
const IN_OUT = [{ id: 'in', label: 'In', tone: 'good' }, { id: 'out', label: 'Out', tone: 'neutral' }] as const
const PRODUCT_HELD = 'Open Movements from a product (its window or the Overview row menu), or search by SKU.'

export interface StockLocationLite { id: string; code: string; name: string; type: string; isActive?: boolean }
interface LocationsAnswer { locations: StockLocationLite[] }
interface ViewPage extends Partial<Omit<MovementsParams, 'page' | 'asOf' | 'fba' | 'gaps'>> { columns?: string[]; density?: GridDensityName }

const CARD_COLUMNS: ColDef<MovementRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.title ?? '' },
  { colId: 'change', headerName: 'Change' },
  { colId: 'where', headerName: 'When · where' },
  { colId: 'reason', headerName: 'Reason' },
]

export function MovementsScreen() {
  const router = usePageRouter()
  const search = useSearchParams()
  const phone = useNarrow()
  const { toast } = useToast()
  const { status: authStatus, has } = useAuth()
  const canView = authStatus !== 'authed' || has('inventory.view')

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseMovementsParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((update: (q: MovementsParams) => MovementsParams) => {
    const next = serializeMovementsParams(update(stateRef.current), queryRef.current)
    if (next === queryRef.current) return
    router.replace(next ? `${PATH}?${next}` : PATH, { scroll: false })
  }, [router])
  const filtersOn = movementFiltersOn(state)
  const clearAll = useCallback(() => setState(clearedMovements), [setState])

  const { connected } = useListingEvents(canView && streamsEnabled())
  const locations = usePolledList<LocationsAnswer>({ url: canView ? '/api/stock/locations' : null, intervalMs: 120_000 })
  const allLocations = useMemo(() => locations.data?.locations ?? [], [locations.data])
  const locationId = state.location ? allLocations.find((l) => l.code === state.location)?.id ?? null : null
  // A location filter waits for the locations read (its id); an unknown code reads nothing rather than everything.
  const locationParam = state.location ? (locationId ?? '__none__') : null
  // A picked person waits for the names in the same way: the server asks for the names as they are stored.
  const people = usePolledList<PeopleAnswer>({ url: canView && !state.asOf ? '/api/stock/movements/people' : null, intervalMs: 300_000 })
  const byList = useMemo(() => byOptions(people.data, state.by), [people.data, state.by])
  const actorParam = useMemo(() => byParam(byList, state.by), [byList, state.by])
  const locationReady = (!state.location || locations.data != null) && (!state.by.length || people.data != null)

  // ── Paging by cursor: the cursor after N rows, learnt as pages are read ──
  const ledger = !state.asOf
  const offset = (state.page - 1) * state.pageSize
  const signature = movementsQuery({ ...state, page: 1 }, locationParam, state.pageSize, null, actorParam)
  const known = useRef<{ sig: string; map: Map<number, string | null> }>({ sig: '', map: new Map([[0, null]]) })
  if (known.current.sig !== signature) known.current = { sig: signature, map: new Map([[0, null]]) }
  const [, setTick] = useState(0)
  const step = cursorStep(known.current.map, offset)
  const [walkFailed, setWalkFailed] = useState(false)
  useEffect(() => {
    if (!ledger || !canView || !locationReady || step.ready) return
    const ctl = new AbortController()
    const sig = signature
    void (async () => {
      try {
        const res = await fetch(`${getBackendUrl()}/api/stock/movements?${movementsQuery(stateRef.current, locationParam, step.step, step.cursor, actorParam)}`, { cache: 'no-store', signal: ctl.signal })
        if (!res.ok) { setWalkFailed(true); return }
        const body = (await res.json()) as MovementsAnswer
        if (known.current.sig !== sig) return
        if (!body.nextCursor) { setState((q) => ({ ...q, page: 1 })); return }
        known.current.map.set(step.from + step.step, body.nextCursor)
        setWalkFailed(false)
        setTick((t) => t + 1)
      } catch { if (!ctl.signal.aborted) setWalkFailed(true) }
    })()
    return () => ctl.abort()
  }, [ledger, canView, locationReady, step.ready, step.ready ? 0 : step.from, step.ready ? 0 : step.step, signature, locationParam, actorParam, setState]) // eslint-disable-line react-hooks/exhaustive-deps

  const main = useAreaLive<MovementsAnswer>({
    url: ledger && canView && locationReady && step.ready ? `/api/stock/movements?${movementsQuery(state, locationParam, state.pageSize, step.cursor, actorParam)}` : null,
    stream: 'none', invalidationTypes: INVALIDATE,
  })
  // The total comes with the first page; another page asks for it with a one-row read.
  const count = useAreaLive<MovementsAnswer>({
    url: ledger && canView && locationReady && offset > 0 ? `/api/stock/movements?${movementsQuery(state, locationParam, 1, null, actorParam)}` : null,
    stream: 'none', invalidationTypes: INVALIDATE,
  })
  const perDay = useAreaLive<DaysAnswer>({
    url: ledger && canView && locationReady && !phone ? `/api/stock/movements/days?${daysQuery(state, locationParam, actorParam)}` : null,
    stream: 'none', invalidationTypes: INVALIDATE, intervalMs: 120_000,
  })
  useEffect(() => {
    const next = main.data?.nextCursor
    // The newest answer wins: right after a filter changed, the rows of the old one still stand here.
    if (next) known.current.map.set(offset + state.pageSize, next)
  }, [main.data, offset, state.pageSize])
  const total = offset === 0 ? main.data?.total ?? null : count.data?.total ?? null
  const reading = main.loading || (!step.ready && !walkFailed)
  const refreshAll = useCallback(() => { setWalkFailed(false); main.refresh(); count.refresh(); perDay.refresh(); locations.refetch(); people.refetch() }, [main, count, perDay, locations, people])

  const rows = useMemo(() => (main.data?.movements ?? []).map((m) => movementRow(m)), [main.data])
  usePublishProductList('Movements', useMemo(() => rows.filter((r) => r.sku !== '—').map((r) => ({ sku: r.sku, productId: r.productId, parentId: null, title: r.title })), [rows]))
  const productHref = useCallback((sku: string) => windowHref(PRODUCT_WINDOW, query ? `${PATH}?${query}` : PATH, sku), [query])

  // ── The other lines of a row's document: read when it opens, read again with the page ──
  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const lines = useLazyChildren<MovementRow>(async (id) => {
    const parent = rowsRef.current.find((r) => r.id === id)
    if (!parent?.document) return []
    const res = await fetch(`${getBackendUrl()}/api/stock/movements?${linesQuery(parent.document)}`, { cache: 'no-store' })
    if (!res.ok) return null
    return documentLines(parent, ((await res.json()) as MovementsAnswer).movements, childRowId)
  }, 'The lines did not load.')
  const { childrenOf: readLines, failed: linesFailed, load: loadLines } = lines
  const tree = useChildRows<MovementRow>({
    rows, rowId: ROW_ID,
    // With one document shown, its lines are the rows already.
    hasChildren: state.document ? NEVER : HAS_LINES,
    childrenOf: useCallback((r: MovementRow) => readLines(r.id), [readLines]),
    failed: useCallback((r: MovementRow) => linesFailed(r.id), [linesFailed]),
    load: (r) => void loadLines(r.id), refreshKey: main.updatedAt, linesWords: LINES_WORDS, nameOf: LINES_OF,
  })
  const documentHref = useCallback((document: string) => `${PATH}?${serializeMovementsParams({ ...clearedMovements(stateRef.current), document })}`, [])

  // ── The grid ──
  const hostRef = useRef<HTMLDivElement | null>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const [visible, setVisible] = useState<string[]>(MOVEMENT_DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const densityRef = useRef(density)
  densityRef.current = density
  const columnDefs = useMemo(() => MOVEMENT_COLUMNS.filter((c) => c.colId === 'product' || visible.includes(c.colId as string)), [visible])
  const ctxRef = useRef<MovementsGridContext>(null as unknown as MovementsGridContext)
  ctxRef.current = { productHref, documentHref: state.document ? null : documentHref, tree: tree.control }
  const context = useMemo(() => ({ ref: ctxRef }), [])
  const getRowClass = useCallback<NonNullable<NexusGridProps<MovementRow>['getRowClass']>>((p) => [tree.gridProps.getRowClass?.(p) as string | undefined, p.data?.fba ? s.fbaRow : undefined].filter((c): c is string => !!c), [tree.gridProps.getRowClass])

  // Views: the filters, the columns and the density (the address stays the state; a default view lands on a bare address).
  const binding = useRef(false)
  const gridState = useGridState<ViewPage>({
    surface: 'stock-movements',
    baseUrl: getBackendUrl(),
    autoRestore: false,
    getPageState: () => {
      const { page: _p, asOf: _a, fba: _f, gaps: _g, ...view } = stateRef.current
      return { ...view, columns: visibleRef.current, density: densityRef.current }
    },
    applyPageState: (view) => {
      if (binding.current || !view || typeof view !== 'object') return
      const { columns, density: d, ...params } = view
      if (Array.isArray(columns) && columns.length) setVisible(columns.filter((c) => MOVEMENT_DEFAULT_VISIBLE.includes(c)))
      if (d) setDensity(d)
      setState((q) => parseMovementsParams(serializeMovementsParams({ ...q, ...params, page: 1 })))
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const onGridReady = useCallback<NonNullable<NexusGridProps<MovementRow>['onGridReady']>>((e) => {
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

  const onRowClicked = useCallback<NonNullable<NexusGridProps<MovementRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, select')) return
    if (e.data && e.data.sku !== '—') router.push(productHref(e.data.sku), { scroll: false })
  }, [router, productHref])

  // ── Search (typed, then the address after a pause) ──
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
    { keyLabel: '/', label: 'Search' },
    { keyLabel: '↑ ↓', label: 'Move' },
    { keyLabel: 'Enter', label: 'Open the product' },
    { keyLabel: 'r', label: 'Refresh' },
  ]

  // ── Export: every matching row, from the server (one file, at most 50,000 rows) ──
  const [exporting, setExporting] = useState(false)
  const exportAll = useCallback(async () => {
    setExporting(true)
    try {
      const res = await fetch(`${getBackendUrl()}/api/stock/movements/export.csv?${exportQuery(stateRef.current, locationParam, actorParam)}`, { cache: 'no-store' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        toast(body?.error ?? `The export did not run (Nexus answered ${res.status}).`, 'danger')
        return
      }
      const blob = await res.blob()
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'stock-movements.csv'
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      toast('The export did not answer. Check the connection, then try again.', 'danger')
    } finally {
      setExporting(false)
    }
  }, [locationParam, actorParam, toast])

  // ── Toolbar ──
  const today = todayIn(Date.now())
  const dimensions: FilterDimension[] = [
    {
      key: 'reason', label: 'Reason', kind: 'multiselect',
      options: REASON_GROUPS.map((g) => ({ value: g.id, label: g.label })),
      value: state.reason, onChange: (reason) => setState((q) => ({ ...q, reason: REASON_GROUPS.map((g) => g.id).filter((id) => reason.includes(id)), page: 1 })),
    },
    {
      key: 'location', label: 'Location', kind: 'listbox',
      options: [{ value: '', label: 'All locations' }, ...allLocations.map((l) => ({ value: l.code, label: l.type === 'AMAZON_FBA' ? `${l.code} (Amazon FBA, read only)` : l.code }))],
      value: state.location, onChange: (location) => setState((q) => ({ ...q, location, page: 1 })),
    },
    {
      key: 'product', label: 'Product', kind: 'multiselect',
      options: state.sku ? [{ value: state.sku, label: state.sku }] : [],
      value: state.sku ? [state.sku] : [], onChange: (v) => setState((q) => ({ ...q, sku: v[0] ?? '', page: 1 })),
      heldReason: state.sku ? null : PRODUCT_HELD,
    },
    ...(state.document ? [{
      key: 'document', label: 'Document', kind: 'multiselect' as const,
      options: [{ value: state.document, label: rows[0]?.reference && rows[0].reference !== '—' ? rows[0].reference : 'One document' }],
      value: [state.document], onChange: (v: string[]) => setState((q) => ({ ...q, document: v[0] ?? '', page: 1 })),
    }] : []),
    {
      key: 'date', label: 'Date', kind: 'dateRange', from: state.from, to: state.to,
      onChange: (from, to) => setState((q) => ({ ...q, from, to, page: 1 })),
    },
    {
      key: 'by', label: 'By', kind: 'multiselect', options: byList.map((o) => ({ value: o.value, label: o.label })), value: state.by, onChange: (by) => setState((q) => ({ ...q, by, page: 1 })),
      heldReason: byList.length ? null : people.error ? 'The names could not be read. Press Refresh.' : people.data ? 'No movement has a name yet.' : 'Reading who made movements…',
    },
  ]
  const searchBox = (
    <GridSearchSlot>
      <Input
        ref={searchRef}
        type="search"
        size="sm"
        aria-label="Search SKU or product name"
        placeholder="Search SKU or product"
        leadingIcon={<Search size={13} aria-hidden />}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
    </GridSearchSlot>
  )
  const filtered = filtersOn > 0
  const countWords = total == null ? undefined : <><b>{total.toLocaleString('en-GB')}</b> {total === 1 ? 'movement' : 'movements'}{filtered ? ' match' : ''}</>
  const openAsOf = () => setState((q) => ({ ...q, asOf: daysBefore(today, 1), page: 1 }))
  const toolbar = (
    <>
      <GridToolbar
        count={countWords}
        right={(
          <>
            <Button size="sm" onClick={openAsOf}><CalendarDays size={13} aria-hidden /> As of a date…</Button>
            <AreaToolbarEnd
              views={gridState}
              viewsHeldReason={authStatus === 'loading' ? 'Checking your access…' : canSaveViews ? null : needsPermission('Edit products', 'save views')}
              columns={MOVEMENT_COLUMN_SPECS}
              defaultVisible={MOVEMENT_DEFAULT_VISIBLE}
              visible={visible}
              onColumns={(next) => { setVisible(next); gridState.markDirty() }}
              density={density}
              onDensity={(d) => { setDensity(d); gridState.markDirty() }}
              onExport={() => void exportAll()}
              exportHeldReason={exporting ? 'Exporting…' : total === 0 ? 'No rows to export' : null}
            />
          </>
        )}
      >
        {searchBox}
      </GridToolbar>
      <div className={s.filterRow}>
        <FilterBar layout="chips" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />
      </div>
    </>
  )
  const pager = (hints: boolean) => (
    <AreaGridFooter
      offset={offset}
      pageSize={state.pageSize}
      total={total}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(size) => setState((q) => ({ ...q, pageSize: size, page: 1 }))}
      hints={hints ? keyHints : null}
    />
  )

  const inOut = inOutDays(perDay.data?.days ?? [])

  // ── States (S14) ──
  const range = rangeWords(state.from, state.to)
  const noRows = state.from || state.to
    ? { title: `No movements ${range}`, message: 'Nothing changed in these dates for these filters.', action: { label: 'Last 90 days', onClick: () => setState((q) => ({ ...q, from: daysBefore(today, 90), to: today, page: 1 })) } }
    : filtered
      ? { title: 'No movements match', message: 'Clear the filters to see every movement.', action: { label: 'Clear filters', onClick: clearAll } }
      : { title: 'No movements yet', message: 'Every change to stock shows here: receipts, orders, counts, transfers and write-offs.' }
  const readFailed = main.readFailed || (walkFailed && !main.data)
  let body
  if (readFailed) {
    body = <div className={s.emptyCentre}><ReadError thing="the movements" error={READ_WORDS} shown={false} onRetry={refreshAll} reading={reading} /></div>
  } else if (!main.data) {
    body = <GridLoadingOverlay rows={6} />
  } else if (rows.length === 0) {
    body = <div className={s.emptyCentre}><GridNoRowsOverlay {...noRows} /></div>
  } else {
    body = (
      <NexusGrid<MovementRow>
        fill
        rows="two-line"
        density={density}
        {...tree.gridProps}
        columnDefs={columnDefs}
        defaultColDef={MOVEMENT_DEFAULT_COLDEF}
        context={context}
        getRowClass={getRowClass}
        suppressCellFocus={false}
        onGridReady={onGridReady}
        onRowClicked={onRowClicked}
      />
    )
  }

  // ── Header ──
  const actions = phone
    ? <RefreshButton phone reading={reading} onRefresh={refreshAll} />
    : <LiveNote updatedAt={main.updatedAt} live={connected} failed={main.refreshFailed} reading={reading} onRefresh={refreshAll} />

  if (!canView) {
    return (
      <StockFrame kind="page" title="Movements" subtitle={phone ? undefined : SUBTITLE}>
        <div className={s.emptyCentre}><EmptyState title="You cannot see the stock" description={needsPermission('See stock', 'see the stock movements')} /></div>
      </StockFrame>
    )
  }

  if (state.asOf) {
    return <AsOfView state={state} setState={setState} locations={allLocations} connected={connected} productHref={productHref} />
  }

  if (phone) {
    const phoneFields = {
      change: { role: 'aside' as const, draw: (r: MovementRow) => <b className={r.fba ? s.muted : r.change > 0 ? s.in : r.change < 0 ? s.out : s.muted}>{r.changeWords}</b> },
      where: { role: 'subtitle' as const, draw: (r: MovementRow) => <span className={s.cardSub}>{r.when} · <span className={s.whole}>{r.sku}</span> · {r.where}</span> },
      reason: {
        role: 'subtitle' as const,
        draw: (r: MovementRow) => <span className={s.cardLine}>{[r.reason, r.sub, r.by, r.after == null ? null : `after\u00a0${r.after.toLocaleString('en-GB')}`].filter(Boolean).join(' · ')}</span>,
      },
    }
    return (
      <StockFrame kind="sheet" title="Movements" actions={actions}>
        <div ref={hostRef} className={s.page}>
          <div className={s.above}>
            {main.refreshFailed && <RefreshFailedBanner thing="the movements" error={READ_WORDS} at={main.updatedAt} onRetry={refreshAll} reading={reading} />}
            <GridCardList<MovementRow>
              touch
              label="Movements"
              rows={readFailed ? [] : main.data ? tree.list : null}
              rowId={ROW_ID}
              tree={tree.cardTree}
              photo={(r) => ({ src: r.image })}
              columns={CARD_COLUMNS}
              fields={phoneFields}
              hrefOf={(r) => (r.sku === '—' ? null : productHref(r.sku))}
              linkAs={Link}
              count={(
                <span className={s.phoneMeta}>
                  <span>{countWords}{range ? ` · ${range}` : ''}</span>
                  <LiveNote updatedAt={main.updatedAt} live={connected} failed={main.refreshFailed} reading={reading} onRefresh={refreshAll} phone />
                </span>
              )}
              search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search SKU or product name" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={draft} onChange={(e) => setDraft(e.target.value)} />}
              tools={<FilterBar layout="inline" dimensions={dimensions} onClear={clearAll} activeCount={filtersOn} />}
              state={readFailed ? body : main.data && rows.length === 0 ? <GridNoRowsOverlay {...noRows} /> : null}
            />
            {main.data && pager(false)}
          </div>
        </div>
      </StockFrame>
    )
  }

  return (
    <StockFrame kind="sheet" title="Movements" subtitle={SUBTITLE} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {main.refreshFailed && <RefreshFailedBanner thing="the movements" error={READ_WORDS} at={main.updatedAt} onRetry={refreshAll} reading={reading} />}
          <section className={s.card} aria-label="In and out · 14 days">
            <span className={s.cardTitle}>In and out · 14 days</span>
            <span className={s.cardNote}>{perDay.data ? `${inOut.in.toLocaleString('en-GB')} units in · ${inOut.out.toLocaleString('en-GB')} out` : perDay.readFailed ? 'The days could not be read. Press Refresh.' : 'Reading…'}</span>
            <span className={s.grow} />
            <span className={s.cardNote}>Own warehouses. A transfer is out at one and in at the other. FBA reads are shown apart in the list.</span>
            {inOut.in + inOut.out > 0 && (
              <DayBars className={s.cardChart} label={`Units in and out per day, ${inOut.in} in and ${inOut.out} out in 14 days`} days={inOut.bars} keys={IN_OUT} height={44}
                start={dayWords(inOut.bars[0]!.id)} end="Today" active={state.from && state.from === state.to ? state.from : null}
                onPick={(d) => setState((q) => ({ ...q, from: d ?? '', to: d ?? '', page: 1 }))} />
            )}
          </section>
        </div>
        <div className={s.sheet}>
          <GridCard dock toolbar={toolbar} footer={pager(true)}>{body}</GridCard>
        </div>
      </div>
    </StockFrame>
  )
}
