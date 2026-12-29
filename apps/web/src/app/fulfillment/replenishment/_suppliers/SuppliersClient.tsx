'use client'

/**
 * Replenishment › Suppliers: who do I buy from, and what do I order from them now?
 *
 *   To order        for each supplier what is missing, and one button
 *   All suppliers   the list; a row opens the supplier (`?id=<id>&tab=`)
 *   Made in house   what we make ourselves, and its work orders
 *   New products    ideas that are no product yet (`?project=<id>&tab=`)
 *   Do today        follow-ups that are due, with Done and Undo, over the first two views
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check, Hammer, Mail, Plus, RotateCw, Search, ShoppingCart, Upload } from 'lucide-react'
import { Banner, EmptyState, Tabs, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  csvFileName, downloadCsv, GridCard, GridDensityProvider, GridLoadingOverlay, GridSearchSlot, GridSelectionActions, NexusGrid, SelectionLabel, gridSelection, useGridState,
  type GridApi, type GridDensityName, type GridReadyEvent, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { useAreaLive } from '../../_area/live/useAreaLive'
import { windowHref as areaWindowHref } from '../../_area/window/windowParam'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { SUPPLIERS_API, request, wordsOf } from '../_buying/api'
import { daysFromToday, plural, relativeDay } from '../_buying/buyingWords'
import type { Plan, SupplierBoard, SupplierRow } from '../_buying/types'
import { NO_CREATE, useOrderActions } from '../_buying/useOrderActions'
import { SKU_WINDOW } from '../_lib/replParams'
import { poHref, PO_PAGE } from '../_orders/ordersParams'
import { ReplFrame } from '../_shell/ReplShell'
import type { SuggestionsAnswer } from '../_suggestions/suggestionsModel'
import { levelOf } from '../_suggestions/supplyModel'
import { useSuggestionsSupply } from '../_suggestions/supplyParts'
import { InHouseView, NewWorkOrderModal } from '../_supplier/InHouseView'
import { makePlacesFrom, workOrdersFrom } from '../_supplier/inHouseModel'
import { fillShort, supplierGroups, suppliersFrom, topUps, withTopUp } from '../_supplier/supplierModel'
import { ImportPrices } from './ImportPrices'
import { NewProducts } from './NewProducts'
import { NewSupplier } from './NewSupplier'
import { ProjectWindow } from './ProjectWindow'
import { SupplierWindow } from './SupplierWindow'
import { CARD_COLUMNS, COLUMN_SPECS, DEFAULT_COLUMNS, Follow, lateWords, mailHeld, orderHeld, pickSuppliers, supplierColumns, suppliersCsv, SupplierState, type SupplierVerbs } from './supplierColumns'
import { EMPTY, parseSuppliers, PROJECT_TABS, START, SUPPLIER_SORTS, SUPPLIER_TABS, SUPPLIERS_PAGE, supplierWindowOf, suppliersQuery, withSupplier, type ProjectTab, type SuppliersState, type SuppliersView, type SupplierTab } from './suppliersParams'
import { ToOrder } from './ToOrder'
import type { Urgent } from './toOrderModel'
import { sideBySide } from '../_buying/buyingWords'
import s from '../_buying/buying.module.css'

const REPL = '/api/fulfillment/replenishment'
const HINTS = [{ keyLabel: '↑ ↓', label: 'move' }, { keyLabel: 'Enter', label: 'open the supplier' }, { keyLabel: 'Space', label: 'tick' }, { keyLabel: '/', label: 'search' }]
const SELECTION = gridSelection({ checkboxes: true } as never) as NexusGridProps<SupplierRow>['rowSelection']
const ROW_ID = (r: { data: SupplierRow }) => r.data.id
const NO_RUN = 'You need the right to run Replenishment. Ask an owner of this business.'
const NO_MANAGE = 'You need the right to manage suppliers. Ask an owner of this business.'
const PO_EVENTS = ['po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received'] as const

export function SuppliersClient() {
  return <ToastProvider><Suppliers /></ToastProvider>
}

function Suppliers() {
  const router = useRouter()
  const { toast } = useToast()
  const narrow = useNarrow()
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const mayPlan = authed && has('replenishment.view') && has('po.view')
  const mayOrder = authed && has('po.create') ? null : NO_CREATE
  const mayManage = authed && has('suppliers.manage') ? null : NO_MANAGE
  const query = useSearchParams()?.toString() ?? ''
  // A person who may see suppliers, but not what to order, starts with the list.
  const state = useMemo(() => { const x = parseSuppliers(query); return authed && !mayPlan && (x.view === 'order' || x.view === 'made') ? { ...x, view: 'all' as const } : x }, [query, authed, mayPlan])
  const refs = useRef({ query, state }); refs.current = { query, state }
  const go = useCallback((next: string) => router.replace(`${SUPPLIERS_PAGE}?${next}`, { scroll: false }), [router])
  const setState = useCallback((next: Partial<SuppliersState>) => go(suppliersQuery({ ...refs.current.state, ...next }, refs.current.query)), [go])
  const win = useMemo(() => supplierWindowOf(query), [query])
  const view = state.view

  // ── reads
  const board = useAreaLive<SupplierBoard>({ url: authed ? `${SUPPLIERS_API}/board` : null, stream: 'po', invalidationTypes: [...PO_EVENTS], intervalMs: 60_000 })
  const plan = usePolledList<Plan>({ url: mayPlan && view === 'order' ? '/api/fulfillment/purchase-orders/plan' : null, intervalMs: 120_000, invalidationTypes: [...PO_EVENTS, 'replenishment.suggestion_changed'] })
  const list = usePolledList<SuggestionsAnswer>({ url: mayPlan && (view === 'order' || view === 'made') ? `${REPL}?window=30` : null, intervalMs: 60_000, invalidationTypes: ['replenishment.suggestion_changed', ...PO_EVENTS] })
  const orders = usePolledList<unknown>({ url: mayPlan && view === 'made' ? '/api/fulfillment/work-orders?status=ALL' : null, intervalMs: 60_000 })
  const infos = usePolledList<unknown>({ url: mayPlan && view === 'order' ? SUPPLIERS_API : null, intervalMs: 300_000 })
  const listed = useMemo(() => (list.data && Array.isArray(list.data.suggestions) ? list.data.suggestions : []), [list.data])
  const suggested = useSuggestionsSupply(listed, { everyRow: false, enabled: mayPlan, stamp: list.lastFetchedAt })
  const urgent = useMemo(() => new Map<string, Urgent>(suggested.map((r) => [r.productId, { productId: r.productId, level: levelOf(r), orderByInDays: r.orderByInDays ?? null, orderByDate: r.orderByDate ?? null }])), [suggested])
  const woRows = useMemo(() => workOrdersFrom(orders.data), [orders.data])
  const woPlaces = useMemo(() => makePlacesFrom(orders.data), [orders.data])
  // Container: how full it gets with what is suggested, and what would fill it (at most 90 days of stock).
  const groups = useMemo(() => (list.data ? supplierGroups({ rows: suggested, suppliers: suppliersFrom(infos.data), fills: list.data.containerFill ?? [], qty: {} }) : []), [list.data, suggested, infos.data])
  const fills = useMemo(() => new Map(groups.flatMap((g) => {
    if (!g.supplierId || !g.fill) return []
    const more = topUps(g).reduce((n, x) => n + x.add, 0)
    return [[g.supplierId, { words: fillShort(g.fill), topUp: more > 0 ? `Fill the container · +${more}` : null }] as const]
  })), [groups])
  const refresh = useCallback(() => { board.refresh(); plan.refetch(); list.refetch(); orders.refetch() }, [board, plan, list, orders])

  // ── presses
  const actions = useOrderActions({ onChanged: refresh, onOpen: (id, tab) => router.push(id ? poHref(id, tab) : `${PO_PAGE}?view=all`) })
  const { openOrder } = actions
  const order = useCallback((ids: string[]) => openOrder(ids.length === 1 ? { ask: { supplierIds: ids }, source: 'SUPPLIER' } : { ask: { supplierIds: ids }, source: 'SUPPLIER' }), [openOrder])
  const topUp = (id: string) => { const g = groups.find((x) => x.supplierId === id); if (g) openOrder({ ask: { supplierIds: [id], quantities: withTopUp(g, topUps(g)) }, source: 'SUPPLIER' }) }
  const open = useCallback((id: string, tab?: SupplierTab) => go(withSupplier(refs.current.query, { id, tab: tab === 'products' ? null : tab })), [go])
  const [adding, setAdding] = useState<'supplier' | 'prices' | 'idea' | 'work' | null>(null)
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  const due = (board.data?.doToday ?? []).filter((f) => !done.has(f.id))
  const finish = async (f: SupplierBoard['doToday'][number]) => {
    const set = (on: boolean) => setDone((x) => { const n = new Set(x); if (on) n.add(f.id); else n.delete(f.id); return n })
    const write = (next: 'DONE' | 'OPEN') => request('PATCH', `${SUPPLIERS_API}/${f.supplierId}/followups/${f.id}`, { status: next })
    set(true)
    try {
      await write('DONE')
      toast(<span className={s.row}>{f.supplier}: done. <Button size="sm" onClick={() => { set(false); void write('OPEN').then(refresh).catch((e) => toast(wordsOf(e), 'danger')) }}>Undo</Button></span>, 'success', { duration: 8000 })
    } catch (e) { set(false); toast(wordsOf(e), 'danger') }
    refresh()
  }

  // ── the list
  const all = board.data?.rows ?? null
  const rows = useMemo(() => pickSuppliers(all ?? [], state), [all, state])
  const [ticked, setTicked] = useState<string[]>([])
  const picked = rows.filter((r) => ticked.includes(r.id))
  const apiRef = useRef<GridApi<SupplierRow> | null>(null)
  const clearTicks = () => { setTicked([]); apiRef.current?.deselectAll() }
  // The options of the grid keep their identity: a new one at each render makes it work out its columns again.
  const onTicked = useCallback((e: { api: GridApi<SupplierRow> }) => setTicked(e.api.getSelectedRows().map((r) => r.id)), [])
  const onKey = useCallback((e: { event?: Event | null; data?: SupplierRow }) => { if ((e.event as KeyboardEvent | null)?.key === 'Enter' && e.data && !(e.event?.target as HTMLElement).closest('button, a, input')) open(e.data.id) }, [open])
  const onRow = useCallback((e: { event?: Event | null; data?: SupplierRow }) => { const at = e.event?.target as HTMLElement | undefined; if (e.data && !at?.closest('button, a, input, .ag-selection-checkbox')) open(e.data.id) }, [open])
  const [q, setQ] = useState(state.q)
  useEffect(() => { setQ(state.q) }, [state.q])
  useEffect(() => { if (q === refs.current.state.q) return; const t = setTimeout(() => setState({ q }), 250); return () => clearTimeout(t) }, [q, setState])
  const countries = useMemo(() => [...new Map((all ?? []).flatMap((r) => (r.countryCode ? [[r.countryCode, r.country ?? r.countryCode] as const] : [])))].sort((a, b) => a[1].localeCompare(b[1])), [all])
  const dimensions: FilterDimension[] = [
    { key: 'country', label: 'Country', kind: 'multiselect', allLabel: 'All countries', options: countries.map(([value, label]) => ({ value, label })), value: state.country, onChange: (v) => setState({ country: v.length === countries.length ? [] : v }) },
    { key: 'state', label: 'State', kind: 'listbox', placeholder: 'All', options: [{ value: '', label: 'All states' }, { value: 'active', label: 'Active' }, { value: 'new', label: 'New' }, { value: 'paused', label: 'Paused' }], value: state.state, onChange: (v) => setState({ state: v as SuppliersState['state'] }) },
  ]
  const active = state.country.length + (state.state ? 1 : 0) + (state.q ? 1 : 0)
  const clear = () => { setQ(''); setState({ q: '', country: [], state: '' }) }
  const bound = useRef(false); const landing = useRef(query); const restoring = useRef<'no' | 'first' | 'again'>('no')
  const gridState = useGridState<SuppliersState>({
    surface: 'suppliers-v2', baseUrl: getBackendUrl(), getPageState: () => refs.current.state,
    applyPageState: (kept) => { if (restoring.current === 'again' || (restoring.current === 'first' && landing.current)) return; setState({ ...START, ...kept, view: 'all' }) },
    persistKeys: ['columnVisibility', 'columnOrder', 'columnSizing'],
  })
  const [shown, setShown] = useState<string[]>(DEFAULT_COLUMNS)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const verbs = useRef<SupplierVerbs>(null as never)
  verbs.current = { open, order, mayOrder }
  const columns = useMemo(() => supplierColumns(verbs), [])
  const onGridReady = (e: GridReadyEvent<SupplierRow>) => {
    apiRef.current = e.api
    restoring.current = bound.current ? 'again' : 'first'; bound.current = true
    try { gridState.bind(e.api) } finally { restoring.current = 'no' }
    setShown((e.api.getAllDisplayedColumns() ?? []).map((c) => c.getColId()).filter((id) => DEFAULT_COLUMNS.includes(id)))
  }
  const onColumns = (next: string[]) => { setShown(next); apiRef.current?.applyColumnState({ state: [...next, ...DEFAULT_COLUMNS.filter((k) => !next.includes(k))].map((colId) => ({ colId, hide: !next.includes(colId) })), applyOrder: true }) }
  const mail = (list: SupplierRow[]) => { const to = list.flatMap((r) => (r.email ? [r.email] : [])); window.location.href = `mailto:?bcc=${encodeURIComponent(to.join(','))}` }
  const bulk = (
    <>
      <Button size="sm" variant="primary" touch={narrow} heldReason={mayOrder ?? (picked.some((r) => r.state !== 'paused') ? null : 'These suppliers are paused')} onClick={() => order(picked.filter((r) => r.state !== 'paused').map((r) => r.id))}><ShoppingCart size={13} aria-hidden /> <SelectionLabel>Order · {picked.length}</SelectionLabel></Button>
      <Button size="sm" touch={narrow} heldReason={picked.some((r) => r.email) ? null : 'None of them has an e-mail address'} title="Opens your mail program: nobody sees the others" onClick={() => mail(picked)}><Mail size={13} aria-hidden /> <SelectionLabel>Message {picked.length}</SelectionLabel></Button>
    </>
  )
  const failed = board.readFailed && !board.data
  const reading = <div className={s.reading} role="status">Reading…</div>

  const allView = failed ? <div className={s.stateBox}><ReadError thing="the suppliers" error={board.error} shown={false} onRetry={refresh} reading={board.loading} /></div> : narrow ? (
    <GridCardList<SupplierRow>
      touch label="Suppliers" rows={all ? rows : null} rowId={(r) => r.id} columns={CARD_COLUMNS} hrefOf={(r) => `${SUPPLIERS_PAGE}?${withSupplier(query, { id: r.id })}`} linkAs={Link as never} count={all ? plural(rows.length, 'supplier') : 'Reading…'}
      search={<Input touch fieldClassName={s.searchBox} type="search" leadingIcon={<Search size={14} />} aria-label="Search suppliers" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
      tools={<FilterBar layout="inline" dimensions={dimensions} onClear={active ? clear : undefined} activeCount={active} defaultOpen={false} />}
      selection={{ selected: ticked, onChange: setTicked, actions: <div className={s.phoneBulk}>{bulk}</div> }} cardMeta={(r) => <SupplierState state={r.state} />}
      fields={{
        name: { role: 'title', draw: (r: SupplierRow) => <b>{r.name}</b> },
        who: { role: 'field', draw: (r: SupplierRow) => <span>{[r.contact ?? 'Not known', r.country].filter(Boolean).join(' · ')}</span> },
        lead: { role: 'field', draw: (r: SupplierRow) => <span>{plural(r.days, 'day')} · {lateWords(r)}</span> },
        spend: { role: 'field', draw: (r: SupplierRow) => <span>{sideBySide(r.spend.byCurrency, 'whole')} in 12 months</span> },
        follow: { role: 'field', draw: (r: SupplierRow) => <Follow f={r.followUp} /> },
        do: { role: 'footer', draw: (r: SupplierRow) => <span className={s.cardButtons}><Button touch heldReason={mailHeld(r)} onClick={() => open(r.id, 'messages')}>Message</Button><Button touch variant="primary" heldReason={orderHeld(r, mayOrder)} onClick={() => order([r.id])}>Order</Button></span> },
      } as never}
      state={all && !rows.length ? <EmptyState title={active ? 'No supplier fits' : EMPTY.all[0]} description={active ? 'Clear the filters to see all suppliers.' : EMPTY.all[1]} /> : undefined}
    />
  ) : (
    <GridCard dock
      toolbar={(
        <GridToolbar count={picked.length ? `${picked.length} ticked` : all ? plural(rows.length, 'supplier') : 'Reading…'}
          right={picked.length ? undefined : <AreaToolbarEnd views={gridState} columns={COLUMN_SPECS} defaultVisible={DEFAULT_COLUMNS} visible={shown} onColumns={onColumns} density={density} onDensity={setDensity} onExport={() => downloadCsv(csvFileName('suppliers', { filtered: active > 0 }), suppliersCsv(rows))} exportHeldReason={rows.length ? null : 'No supplier to export'} />}>
          {picked.length ? <GridSelectionActions>{bulk}<Button size="sm" variant="link" onClick={clearTicks}>Clear</Button></GridSelectionActions> : (
            <>
              <GridSearchSlot compact><Input size="sm" type="search" leadingIcon={<Search size={13} />} aria-label="Search suppliers" placeholder="Supplier or person" value={q} onChange={(e) => setQ(e.target.value)} /></GridSearchSlot>
              <FilterBar layout="chips" dimensions={dimensions} activeCount={active} onClear={active ? clear : undefined} sort={{ value: state.sort, onChange: (v: string) => setState({ sort: v as SuppliersState['sort'] }), options: [...SUPPLIER_SORTS] as never }} />
            </>
          )}
        </GridToolbar>
      )}
      footer={<AreaGridFooter offset={0} pageSize={200} total={all ? rows.length : null} onPage={() => undefined} onPageSize={() => undefined} hints={HINTS} />}
    >
      {all && !rows.length ? <div className={s.stateBox}><EmptyState title={active ? 'No supplier fits' : EMPTY.all[0]} description={active ? 'Clear the filters to see all suppliers.' : EMPTY.all[1]} action={active ? <Button onClick={clear}>Clear filters</Button> : undefined} /></div> : (
        <GridDensityProvider value={density}>
          <NexusGrid<SupplierRow> fill rows="two-line" rowData={rows} getRowId={ROW_ID} columnDefs={columns} rowSelection={SELECTION} initialState={gridState.initialState} suppressCellFocus={false} loading={!all} loadingOverlayComponent={GridLoadingOverlay} onGridReady={onGridReady}
            onSelectionChanged={onTicked}
            onCellKeyDown={onKey}
            onRowClicked={onRow} />
        </GridDensityProvider>
      )}
    </GridCard>
  )

  const toOrderIds = plan.data?.blocks.map((b) => b.supplier.id) ?? []
  const count = toOrderIds.length
  const counts = board.data?.counts
  const VIEWS: Array<{ id: SuppliersView; label: string; count: number | null }> = [
    { id: 'order', label: 'To order', count: plan.data ? count : counts?.toOrder ?? null }, { id: 'all', label: 'All suppliers', count: counts?.all ?? null }, { id: 'made', label: 'Made in house', count: counts?.made ?? null }, { id: 'new', label: 'New products', count: counts?.newProducts ?? null },
  ]
  const tab = win.tab
  const orderButton = <Button variant="primary" touch={narrow} heldReason={mayOrder ?? (count ? null : plan.data ? 'Nothing to order' : 'Reading what to order')} onClick={() => order(toOrderIds)}><ShoppingCart size={14} aria-hidden /> Order · {plural(count, 'supplier')}</Button>
  return (
    <ReplFrame
      kind="sheet" title="Suppliers"
      actions={(
        <>
          {narrow && view === 'order' && orderButton}
          {!narrow && <LiveNote updatedAt={board.updatedAt} live={board.live} failed={board.refreshFailed} reading={board.loading} pollSeconds={60} />}
          {/* On a phone the list reads itself again; without this button the three words fit in one line. */}
          {!(narrow && view === 'all') && <Button aria-label="Refresh" touch={narrow} heldReason={board.loading ? 'Reading…' : null} onClick={refresh}><RotateCw size={14} aria-hidden /></Button>}
          {view === 'new' ? <Button variant="primary" touch={narrow} heldReason={mayManage} onClick={() => setAdding('idea')}><Plus size={14} aria-hidden /> New product idea</Button>
            : view === 'made' ? <Button variant="primary" touch={narrow} heldReason={authed && has('replenishment.run') ? (suggested.some((r) => r.isManufactured) ? null : 'No product is marked as made by us') : NO_RUN} onClick={() => setAdding('work')}><Hammer size={14} aria-hidden /> New work order</Button> : (
              <>
                <Button className={s.importFirst} touch={narrow} heldReason={mayManage} onClick={() => setAdding('prices')}><Upload size={14} aria-hidden /> Import</Button>
                <Button variant={view === 'order' ? 'secondary' : 'primary'} touch={narrow} heldReason={mayManage} onClick={() => setAdding('supplier')}><Plus size={14} aria-hidden /> New supplier</Button>
                {!narrow && view === 'order' ? orderButton : null}
              </>
            )}
        </>
      )}
    >
      <div className={narrow ? `${s.page} ${s.phonePage}` : s.page}>
        <div className={s.above}>
          <Tabs ariaLabel="Views of the suppliers" overflow="scroll" touch={narrow} active={view} onChange={(id) => { clearTicks(); setState({ view: id as SuppliersView }) }} tabs={mayPlan || !authed ? VIEWS : VIEWS.filter((v) => v.id !== 'order' && v.id !== 'made')} />
          {board.refreshFailed && <RefreshFailedBanner thing="the suppliers" error={board.error} at={board.updatedAt} onRetry={refresh} reading={board.loading} />}
          {(view === 'all' || view === 'order') && due.length > 0 && (
            <section className={s.bar} aria-label="Follow-ups that are due">
              <h2>Do today</h2>
              {due.slice(0, 6).map((f) => (
                <span key={f.id} className={s.follow}>
                  <span className={s.stack}><span className={s.whole}><b className={daysFromToday(f.dueDate) < 0 ? s.bad : s.warn}>{relativeDay(f.dueDate)}</b> · <Button variant="link" inline className={s.tap} onClick={() => open(f.supplierId, 'follow')}>{f.supplier}</Button></span><span className={s.sub} title={f.words}>{f.words}</span></span>
                  <Button size="sm" touch={narrow} heldReason={mayManage} aria-label={`Done: ${f.words}, ${f.supplier}`} onClick={() => void finish(f)}><Check size={13} aria-hidden /> Done</Button>
                </span>
              ))}
              {due.length > 6 && <span className={s.sub}>and {due.length - 6} more</span>}
            </section>
          )}
        </div>
        {view === 'order' && (plan.error && !plan.data ? <div className={s.stateBox}><ReadError thing="what to order" error={plan.error} shown={false} onRetry={plan.refetch} reading={plan.loading} /></div> : !plan.data ? reading
          : <ToOrder plan={plan.data} urgent={urgent} late={new Map((all ?? []).map((r) => [r.id, r.lateByDays]))} fills={fills} narrow={narrow} held={mayOrder} onOrder={(id) => order([id])} onTopUp={topUp} onOpen={open} />)}
        {view === 'all' && allView}
        {view === 'made' && (list.error && !list.data ? <div className={s.stateBox}><ReadError thing="what to make" error={list.error} shown={false} onRetry={list.refetch} reading={list.loading} /></div> : !list.data ? reading
          : <div className={s.above}><InHouseView rows={suggested} orders={woRows} places={woPlaces} ordersFailed={orders.error} windowHref={(sku) => areaWindowHref(SKU_WINDOW, `${SUPPLIERS_PAGE}?${refs.current.query}`, sku, undefined, null)} heldReason={authed && has('replenishment.run') ? null : NO_RUN} onChanged={refresh} /></div>)}
        {view === 'new' && <NewProducts narrow={narrow} adding={adding === 'idea'} onAdded={() => setAdding(null)} held={mayManage} onOpen={(id, t) => go(withSupplier(query, { project: id, tab: t === 'overview' ? null : t }))} />}
        {authed && !has('suppliers.view') && !plan.error && !list.error && !(view === 'all' && failed) && <Banner tone="warning" title="You cannot see suppliers">Ask an owner of this business for the right to see them.</Banner>}
      </div>
      {win.id && <SupplierWindow key={win.id} id={win.id} row={all?.find((r) => r.id === win.id) ?? null} ids={rows.some((r) => r.id === win.id) ? rows.map((r) => r.id) : [win.id]} tab={SUPPLIER_TABS.includes(tab as SupplierTab) ? (tab as SupplierTab) : 'products'} narrow={narrow} held={mayManage} mayOrder={mayOrder} onTab={(t) => go(withSupplier(query, { id: win.id, tab: t === 'products' ? null : t }))} onGo={(id) => go(withSupplier(query, { id, tab }))} onClose={() => go(withSupplier(query, {}))} onOrder={(id) => order([id])} onPo={(id) => router.push(poHref(id))} onChanged={refresh} />}
      {win.project && <ProjectWindow id={win.project} tab={PROJECT_TABS.includes(tab as ProjectTab) ? (tab as ProjectTab) : 'overview'} narrow={narrow} held={mayManage} onTab={(t) => go(withSupplier(query, { project: win.project, tab: t === 'overview' ? null : t }))} onClose={() => go(withSupplier(query, {}))} onChanged={refresh} onPo={(id) => router.push(poHref(id))} />}
      {adding === 'supplier' && <NewSupplier onClose={() => setAdding(null)} onDone={(id) => { setAdding(null); refresh(); open(id, 'details') }} />}
      {adding === 'prices' && <ImportPrices onClose={() => setAdding(null)} onDone={refresh} />}
      {adding === 'work' && <NewWorkOrderModal rows={suggested} heldReason={authed && has('replenishment.run') ? null : NO_RUN} onClose={() => setAdding(null)} onChanged={refresh} />}
      {actions.windows}
    </ReplFrame>
  )
}
