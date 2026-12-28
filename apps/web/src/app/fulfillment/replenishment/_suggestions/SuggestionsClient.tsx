'use client'

/**
 * ISR v2 RE-2 — Replenishment › Suggestions (boards R01 desktop, R02 states, R03 bulk, R16 phone).
 *
 *   Header        "Suggestions" · LiveNote (updated, refresh) · Send to FBA · By supplier
 *   Banners       read failed (ReadError, never "Nothing to reorder") · refresh failed · 409 conflict · event deadline
 *   Tiles         Order-by passed · Stockout in 7 d · Value to order · Working capital · Forecast error · Lost sales;
 *                 a number no read gives is "—"
 *   Supply bar    the DS SupplyLadderBar (FBA v3 X09): Out · Critical · Low · OK · Over, a press filters; presets (Over
 *                 cover and New SKUs say their rule in the line of the bar, whole behind its "i"), Basis chip, shared stock. The statuses are put on the rows
 *                 (`useSuggestionsSupply`): one level everywhere
 *   Grid          family rows (SUM), Why?, one button "Order · n" / "Raise PO" (both open the ONE Order window) or Work order, "…" menu;
 *                 toolbar = count · search · chips (Supply status · Channel·market · Supplier · More · Sort) · Clear |
 *                 Views · Columns · Export CSV; footer = the shared area footer with the keys
 *   Bulk          Order (one order for each supplier, the same window) · Dismiss with a reason
 *   Phone         the DS card list, "Select" → ticks → the bottom bulk bar
 *
 * Every filter, sort, view and page sits in the address (replParams + suggestionsModel). The pure logic lives in
 * `suggestionsModel.ts`, `bulkModel.ts` and `draftPress.ts` (tested in Node); this file wires it to React and the DS.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Inbox, RefreshCw, Search, ShoppingCart, Truck, Undo2, Users, XCircle } from 'lucide-react'
import { SUPPLY_LEVELS, type SupplyLevel } from '@nexus/shared/supply-status'
import { Banner, DetailPopover, Disclosure, EmptyState, MetricStrip, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSelectionActions, NexusGrid, SelectionLabel,
  csvFileName, downloadCsv, useGridShortcuts, useGridState,
  type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, InfoTip, Input } from '@/design-system/primitives'
import type { GridDensityName } from '@/design-system/tokens/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, forgetCommandKeys, sendCommand } from '@/lib/command-key'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { usePoEvents } from '@/lib/sync/use-po-events'
import { emitInvalidation, type InvalidationType } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { withLock } from '../../../_shared/hidden/Hidden'
import { windowHref as areaWindowHref } from '../../_area/window/windowParam'
import { keyHintWords } from '../../_lib/keyHintWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { childRowSelection, useChildRows } from '../../_ui/table/useChildRows'
import { restoredWords, waitsForOrder, type RestoreAnswer } from '../_lib/dismissed'
import { SKU_WINDOW } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { useOpenFamilies } from '../_lib/useOpenFamilies'
import { useScopedHref } from '../_lib/useScopedHref'
import { useTreeTicks } from '../_lib/useTreeTicks'
import { ReplFrame } from '../_shell/ReplShell'
import { BasisChip } from './BasisChip'
import { useOrderWindow } from '../_buying/OrderDialog'
import { NO_CREATE } from '../_buying/useOrderActions'
import { PO_PAGE, poHref as purchaseOrderHref } from '../_orders/ordersParams'
import { SUPPLIERS_PAGE } from '../_suppliers/suppliersParams'
import { BulkDraftModal } from './BulkDraftModal'
import { DismissModal } from './DismissModal'
import { dismissReason, dismissedWords } from './bulkModel'
import { draftIntent, rowDraftWords, type RowDraftAnswer } from './draftPress'
import { COLUMN_SPECS, DEFAULT_VISIBLE, REF_COLUMNS, suggestionColumns, type RowVerbs } from './suggestionColumns'
import { SuggestionCards } from './SuggestionCards'
import {
  MORE, PRESETS, SORT_CHOICES, apiQuery, buildPage, channelMarketOptions, channelMarketValue, clearFilters,
  eventBanner, filterRows, filterRowsExceptLevel, focusTarget, groupSorted, sortRows, fromChannelMarket, hasFilters, orderStepOf, presetCounts,
  readFailedWords, readState, sortsOf, suggestionsAddress, suggestionsCsv, suggestionsQuery, tickNode, tiles,
  viewStateOf, viewUnderAddress, whyNotHere,
  PRESET_RULES, PRESET_SHORT, holdsTooMuch, withLevel, withLevels, withPreset,
  type DisplayRow, type Family, type KpisAnswer, type MoreKey, type NewSkusAnswer, type Preset, type StockoutSummary, type SuggestionRow,
  type SuggestionsAnswer, type SuggestionsState, type UpcomingEvent, type ViewState,
} from './suggestionsModel'
import { LEVEL_WORDS, ladderCounts } from './supplyModel'
import { SuggestionsLadder, useSuggestionsSupply } from './supplyParts'
import { usePublishSkuList } from '../_window/skuList'
import s from './suggestions.module.css'

const API = '/api/fulfillment/replenishment'
const RUN_HELD = 'You need the "Run replenishment" permission to draft or dismiss.'
const INVALIDATES: InvalidationType[] = [
  'stock.adjusted', 'stock.transferred', 'product.updated', 'product.created', 'pim.changed',
  'inbound.created', 'inbound.updated', 'inbound.received', 'inbound.cancelled',
  'po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received', 'replenishment.suggestion_changed',
]
const PRESET_WORDS: Record<Preset, string> = { 'order-now': 'Order now', 'out-of-stock': 'Out of stock', 'no-supplier': 'No supplier', 'over-cover': 'Over cover', 'new-skus': 'New SKUs' }
const NOTHING_TO_ORDER = 'More than enough stock: nothing to order'
const MORE_WORDS: Record<MoreKey, string> = {
  buy: 'Bought from a supplier', make: 'Made in-house', forecast: 'From the forecast', trailing: 'From past sales (no forecast)', all: 'Also SKUs that need nothing',
}
const rowIdOf = (d: DisplayRow) => d.id
/** "4 suppliers": how many orders a press makes. */
const suppliersOf = (rows: readonly SuggestionRow[]) => { const n = new Set(rows.flatMap(r => (r.preferredSupplierId && !r.isManufactured ? [r.preferredSupplierId] : []))).size; return `${n} ${n === 1 ? 'supplier' : 'suppliers'}` }
const dismissedIds = (rows: readonly SuggestionRow[]) => rows.filter(r => r.dismissed).map(r => r.recommendationId).filter((x): x is string => !!x)
const isFamily = (d: DisplayRow) => d.kind === 'family'
const sizesOf = (d: DisplayRow) => (d.kind === 'family' ? d.sizes : null)
const SELECTION = childRowSelection<DisplayRow>({ selectAll: 'currentPage' }) as NexusGridProps<DisplayRow>['rowSelection']

/** The window's keys stay in the address while the page's own state changes. */
function withWindowKeys(next: string, current: string): string {
  const keep = new URLSearchParams(current)
  const out = new URLSearchParams(next)
  for (const k of ['sku', 'tab']) { const v = keep.get(k); if (v) out.set(k, v) }
  return out.toString()
}

export function SuggestionsClient() {
  return (
    <ToastProvider>
      <SuggestionsPage />
    </ToastProvider>
  )
}

function SuggestionsPage() {
  const router = useRouter()
  const params = useSearchParams()
  const query = params?.toString() ?? ''
  const queryRef = useRef(query)
  queryRef.current = query
  const state = useMemo(() => suggestionsAddress(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((fn: (q: SuggestionsState) => SuggestionsState) => {
    const next = suggestionsQuery(fn(stateRef.current))
    const qs = withWindowKeys(next, queryRef.current)
    router.replace(qs ? `${REPL_ROOT}?${qs}` : REPL_ROOT, { scroll: false })
  }, [router])

  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const canRun = authed && has('replenishment.run')
  const narrow = useNarrow()
  const { toast } = useToast()

  // ── Reads: the list (30 s poll + the PO and inbound streams), the tiles, the events, the facets ──
  const po = usePoEvents()
  const inbound = useInboundEvents()
  const list = usePolledList<SuggestionsAnswer>({ url: authed && canView ? `${API}?${apiQuery(state)}` : null, intervalMs: 30_000, invalidationTypes: INVALIDATES })
  const kpis = usePolledList<KpisAnswer>({ url: authed && canView ? `${API}/command-center/kpis` : null, intervalMs: 60_000, invalidationTypes: INVALIDATES })
  const lost = usePolledList<StockoutSummary>({ url: authed && canView ? `${API}/stockouts/summary?windowDays=30` : null, intervalMs: 300_000 })
  const events = usePolledList<{ events: UpcomingEvent[] }>({ url: authed && canView ? `${API}/upcoming-events` : null, intervalMs: 300_000 })
  const fresh = usePolledList<NewSkusAnswer>({ url: authed && canView ? `${API}/new-skus` : null, intervalMs: 600_000, invalidationTypes: ['product.created'] })
  const facets = usePolledList<{ marketplaces: string[] }>({ url: authed && canView ? '/api/fulfillment/facets' : null, intervalMs: 600_000 })
  const salesQ = new URLSearchParams({ preset: String(state.salesDays) })
  if (state.channel) salesQ.set('channel', state.channel)
  if (state.marketplace) salesQ.set('marketplace', state.marketplace)
  const sales = usePolledList<{ items: Record<string, { units: number }> }>({ url: authed && canView && state.salesDays !== 30 ? `${API}/sales-by-sku?${salesQ}` : null, intervalMs: 300_000 })

  const answer = list.data && Array.isArray(list.data.suggestions) ? list.data : null
  const listed = useMemo(() => answer?.suggestions ?? [], [answer])
  // X09: the supply status of each row, read again with every list read.
  // Too much stock needs no order, so its status is read only when these SKUs are asked for.
  const everyRow = state.more.includes('all') || state.preset === 'over-cover'
  const judged = useSuggestionsSupply(listed, { everyRow, enabled: authed && canView, stamp: list.lastFetchedAt })
  const newOnes = fresh.data && Array.isArray(fresh.data.products) ? fresh.data : null
  const all = useMemo(() => {
    if (!newOnes?.products.length) return judged
    const day = new Map(newOnes.products.map(p => [p.productId, p.firstSoldOn]))
    return judged.map(r => (day.has(r.productId) ? { ...r, isNew: { firstSoldOn: day.get(r.productId) ?? null } } : r))
  }, [judged, newOnes])
  const eventList = useMemo(() => events.data?.events ?? [], [events.data])
  const filtered = useMemo(() => filterRows(all, state, eventList), [all, state, eventList])
  const beforeLevel = useMemo(() => filterRowsExceptLevel(all, state, eventList), [all, state, eventList])
  const sorts = sortsOf(state)
  // The ?sku= window steps through the whole filtered list in the order shown ("Suggestions · 2 of 41", ▲▼).
  const skuList = useMemo(
    () => ({ name: 'Suggestions', rows: groupSorted(sortRows(filtered, sorts)).flat().map(r => ({ sku: r.sku, productId: r.productId, row: r })) }),
    [filtered, sorts.join('|')], // eslint-disable-line react-hooks/exhaustive-deps
  )
  usePublishSkuList(skuList)
  const view = useMemo(() => buildPage(filtered, sorts, state.page, state.pageSize, all), [filtered, sorts.join('|'), state.page, state.pageSize, all]) // eslint-disable-line react-hooks/exhaustive-deps
  const families = useOpenFamilies(view.rows)
  const tree = useChildRows<DisplayRow>({
    rows: view.rows,
    rowId: rowIdOf,
    hasChildren: isFamily,
    childrenOf: sizesOf,
    ...families,
    linesWords: d => (d.kind === 'family' ? `${d.sizes.length} ${d.sizes.length === 1 ? 'size' : 'sizes'}` : ''),
    nameOf: d => (d.kind === 'family' ? d.family.name : d.row.name),
  })
  const shown = tree.data
  const filters = hasFilters(state)
  const read = readState({ answer, failed: !!list.error, shown: view.rows.length, filtered: filters })
  const refresh = useCallback(() => { list.refetch(); kpis.refetch() }, [list, kpis])

  // ── Window, ticks, writes ──
  const hrefFor = useCallback((sku: string, tab?: string) => areaWindowHref(SKU_WINDOW, `${REPL_ROOT}?${queryRef.current}`, sku, undefined, tab ?? null), [])
  const open = useCallback((sku: string, tab?: string) => router.replace(hrefFor(sku, tab), { scroll: false }), [router, hrefFor])
  // The ticks are SKUs; a family's box stands for its sizes on the list.
  const ticks = useTreeTicks<DisplayRow>(useMemo(() => shown.map(tickNode), [shown]), useMemo(() => new Set(filtered.map(r => r.productId)), [filtered]))
  const selected = useMemo(() => all.filter(r => ticks.ticked.has(r.productId)), [all, ticks.ticked])
  const apiRef = useRef<GridApi<DisplayRow> | null>(null)
  const clearTicks = ticks.clear
  const listKey = `${query.replace(/(^|&)(sku|tab)=[^&]*/g, '')}`
  useEffect(() => { clearTicks() }, [listKey, narrow, clearTicks])

  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const busyRef = useRef(new Set<string>())
  const [conflict, setConflict] = useState<string | null>(null)
  const [bulkRows, setBulkRows] = useState<SuggestionRow[] | null>(null)
  const [dismissRows, setDismissRows] = useState<SuggestionRow[] | null>(null)
  const heldReason = !canRun ? RUN_HELD : authed && !has('po.create') ? NO_CREATE : null

  const listRef = useRef<() => void>(() => undefined)
  const order = useOrderWindow({ onDone: useCallback(() => listRef.current(), []), onOpenOrder: id => router.push(id ? purchaseOrderHref(id) : `${PO_PAGE}?view=all`) })
  const { open: openOrder } = order

  /** Several products: one order for each supplier. What we make ourselves goes to the work orders. */
  const orderMany = useCallback((asked: readonly SuggestionRow[]) => {
    const rows = asked.filter(r => !holdsTooMuch(r))
    if (asked.length && !rows.length) { toast(`${NOTHING_TO_ORDER}.`, 'info'); return }
    const buy = rows.filter(r => ['draft', 'raise'].includes(orderStepOf(r).kind))
    const make = rows.filter(r => r.isManufactured)
    const nobody = rows.filter(r => orderStepOf(r).kind === 'supplier').length
    if (buy.length) {
      // A draft that holds a part already: only the rest is new.
      const quantities = Object.fromEntries(buy.map(r => { const step = orderStepOf(r); return [r.productId, step.kind === 'raise' ? step.raise.to - step.raise.from : step.kind === 'draft' ? step.ask : r.reorderQuantity] }))
      openOrder({ ask: { productIds: buy.map(r => r.productId), quantities }, source: 'SUGGESTIONS' })
    }
    if (make.length && !buy.length) setBulkRows([...make])
    else if (make.length) toast(<span className={s.mutedLine}>{make.length} {make.length === 1 ? 'product is' : 'products are'} made by us. <Button size="xs" onClick={() => setBulkRows([...make])}>Plan work orders</Button></span>, 'info', { duration: 12_000 })
    if (!buy.length && !make.length) toast(nobody ? `${nobody} ${nobody === 1 ? 'product has' : 'products have'} no supplier. Set it in the product's window first.` : 'These products wait in a draft already.', 'info')
    else if (nobody) toast(`${nobody} ${nobody === 1 ? 'product has' : 'products have'} no supplier: left out.`, 'warning', { duration: 8000 })
  }, [openOrder, toast])

  const draftOne = useCallback(async (r: SuggestionRow) => {
    if (!canRun || busyRef.current.has(r.productId)) return // one press, one draft: a second press while it runs sends nothing
    // The P key reaches every row: it does what the row's own button does, and never drafts a PO that nobody gets.
    if (holdsTooMuch(r)) { toast(`${r.sku}: ${NOTHING_TO_ORDER.toLowerCase()}.`, 'info'); return }
    const step = orderStepOf(r)
    if (step.kind === 'open') { toast(`${r.sku} is already in ${step.draft.poNumber}. Nothing new was made.`, 'info'); return }
    if (step.kind === 'supplier') { open(r.sku, 'supplier'); return }
    // What we buy goes through the ONE Order window: the person sees every size, the price and the day before anything is made.
    if (step.kind === 'raise') { openOrder({ ask: { orderIds: [step.raise.poId], quantities: { [r.productId]: step.raise.to } }, source: 'SUGGESTIONS' }); return }
    if (step.kind === 'draft') { openOrder({ ask: { productIds: [r.productId], quantities: { [r.productId]: step.ask } }, source: 'SUGGESTIONS' }); return }
    busyRef.current.add(r.productId)
    setBusy(new Set(busyRef.current))
    const qty = step.ask
    let out
    try {
      const res = await sendCommand<RowDraftAnswer>(commandKeyFor(draftIntent(r.productId, qty, 'wo')), `${getBackendUrl()}${API}/${encodeURIComponent(r.productId)}/draft-po`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quantity: qty, supplierId: r.preferredSupplierId ?? undefined, recommendationId: r.recommendationId ?? undefined }),
      })
      out = res.conflict ? { kind: 'conflict' as const, sentence: commandConflictMessage(res.conflict, 'draft') } : rowDraftWords(r.sku, qty, res.response.status, res.body)
    } catch {
      out = rowDraftWords(r.sku, qty, null, null)
    } finally {
      busyRef.current.delete(r.productId)
      setBusy(new Set(busyRef.current))
    }
    if (out.kind === 'made') { toast(out.text, 'success'); list.refetch() }
    else if (out.kind === 'conflict') setConflict(out.sentence)
    else toast(out.text, 'danger')
  }, [canRun, toast, list, open, openOrder])

  // Undo, and Bring back in the Dismissed list: one request, one key.
  const bringBack = useCallback(async (ids: string[]) => {
    if (!ids.length) return
    try {
      const res = await sendCommand<RestoreAnswer>(
        commandKeyFor(`repl-restore:${ids.join(',')}`),
        `${getBackendUrl()}${API}/recommendations/restore`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recommendationIds: ids }) },
      )
      if (res.conflict) { setConflict(commandConflictMessage(res.conflict, 'bring back')); return }
      if (!res.response.ok) { toast(res.body?.error ?? `Nexus answered ${res.response.status}. Nothing was brought back.`, 'danger'); return }
      const b = res.body ?? {}
      if (b.restored || b.alreadyOpen) forgetCommandKeys(`repl-dismiss:${ids.join(',')}`)
      toast(restoredWords(b), b.failed?.length ? 'danger' : 'success')
      clearTicks()
      emitInvalidation({ type: 'replenishment.suggestion_changed', meta: { subtype: 'restored' } })
      list.refetch()
    } catch {
      toast('Not sure if they are back: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    }
  }, [toast, list, clearTicks])

  const doDismiss = useCallback(async (rows: SuggestionRow[], choice: string, words: string) => {
    const ids = rows.map(r => r.recommendationId).filter((x): x is string => !!x)
    const reason = dismissReason(choice, words)
    setDismissRows(null)
    if (!ids.length) return
    try {
      const single = ids.length === 1
      const res = await sendCommand<{ status?: string; succeeded?: number; alreadyTerminal?: number; failed?: unknown[]; error?: string }>(
        commandKeyFor(`repl-dismiss:${ids.join(',')}`),
        `${getBackendUrl()}${API}/recommendations/${single ? `${encodeURIComponent(ids[0])}/dismiss` : 'bulk-dismiss'}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(single ? { reason: reason ?? undefined } : { recommendationIds: ids, reason: reason ?? undefined }) },
      )
      if (res.conflict) { setConflict(commandConflictMessage(res.conflict, 'dismiss')); return }
      if (res.response.status === 409) { setConflict(res.body?.error ?? 'Someone changed these suggestions first. Nothing was dismissed.'); return }
      if (!res.response.ok) { toast(res.body?.error ?? `Nexus answered ${res.response.status}. Nothing was dismissed.`, 'danger'); return }
      const b = res.body ?? {}
      if (single && b.status !== 'DISMISSED') { setConflict('This suggestion changed first. Nothing was dismissed.'); return }
      const done = single ? 1 : b.succeeded ?? 0
      toast(
        <span className={s.mutedLine}>{dismissedWords(done, b.alreadyTerminal ?? 0, b.failed?.length ?? 0, choice)} <Button size="xs" variant="secondary" onClick={() => void bringBack(ids)}>Undo</Button></span>,
        'success', { duration: 8000 },
      )
      forgetCommandKeys(`repl-restore:${ids.join(',')}`)
      clearTicks()
      emitInvalidation({ type: 'replenishment.suggestion_changed', meta: { subtype: 'dismissed' } })
      list.refetch()
    } catch {
      toast('Not sure if they were dismissed: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    }
  }, [toast, list, clearTicks])

  const draftFamily = useCallback((f: Family) => orderMany(all.filter(r => f.childIds.includes(r.productId) && waitsForOrder(r))), [all, orderMany])
  listRef.current = () => { clearTicks(); list.refetch() }
  /** Everything we buy that waits for an order ("Order all"). */
  const waiting = useMemo(() => all.filter(r => waitsForOrder(r) && !r.isManufactured && !!r.preferredSupplierId && orderStepOf(r).kind !== 'open'), [all])
  const bringBackFamily = useCallback((f: Family) => void bringBack(dismissedIds(all.filter(r => f.childIds.includes(r.productId)))), [all, bringBack])
  const salesMap = useMemo(() => {
    if (state.salesDays === 30 || !sales.data?.items) return null
    return Object.fromEntries(Object.entries(sales.data.items).map(([k, v]) => [k, v.units]))
  }, [state.salesDays, sales.data])

  const scoped = useScopedHref()
  const verbs: RowVerbs = useMemo(() => ({
    draft: r => void draftOne(r), draftFamily, dismiss: r => setDismissRows([r]), bringBack: rows => void bringBack(dismissedIds(rows)), bringBackFamily, tree: tree.control, windowHref: hrefFor, scoped, open, busy, heldReason,
    salesDays: state.salesDays, sales: salesMap,
  }), [draftOne, draftFamily, bringBack, bringBackFamily, tree.control, hrefFor, scoped, open, busy, heldReason, state.salesDays, salesMap])
  const verbsRef = useRef<RowVerbs>(verbs)
  verbsRef.current = verbs
  const columnDefs = useMemo(() => suggestionColumns(verbsRef), [])
  useEffect(() => { apiRef.current?.refreshCells({ columns: REF_COLUMNS, force: true }) }, [verbs])

  // ── Saved views (the server's default view is applied on load; a link's own filters win) ──
  const landing = useRef(query)
  const appliedOnce = useRef(false)
  const gridState = useGridState<ViewState>({
    surface: 'replenishment-suggestions',
    baseUrl: getBackendUrl(),
    getPageState: () => viewStateOf(stateRef.current),
    applyPageState: (v) => {
      const first = !appliedOnce.current
      appliedOnce.current = true
      const next = viewUnderAddress(v, first ? landing.current : '', stateRef.current)
      setState(() => next)
    },
    persistKeys: ['columnVisibility', 'columnOrder', 'columnSizing'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [visible, setVisible] = useState<string[]>(DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const readVisible = (api: GridApi<DisplayRow>) => setVisible((api.getAllGridColumns() ?? []).filter(c => c.isVisible()).map(c => c.getColId()))
  const bindTicks = ticks.bind
  const onGridReady = useCallback((e: GridReadyEvent<DisplayRow>) => {
    apiRef.current = e.api
    bindState.current(e.api)
    readVisible(e.api)
    bindTicks(e.api)
  }, [bindTicks])
  const onColumns = useCallback((next: string[]) => {
    setVisible(next)
    const api = apiRef.current
    if (!api) return
    const ids = COLUMN_SPECS.map(c => c.key as string)
    api.applyColumnState({ state: [...next, ...ids.filter(id => !next.includes(id))].map(colId => ({ colId, hide: !next.includes(colId) })), applyOrder: true })
  }, [])

  const toggleRow = tree.toggle
  const onRowClicked = useCallback<NonNullable<NexusGridProps<DisplayRow>['onRowClicked']>>(e => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, [role="dialog"], .ag-selection-checkbox')) return
    if (e.data?.kind === 'sku') open(e.data.row.sku)
    else if (e.data?.kind === 'family') toggleRow(e.data)
  }, [open, toggleRow])

  // ── Search (typed words reach the address after a pause) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => { setSearchDraft(state.q) }, [state.q])
  useEffect(() => {
    if (searchDraft === stateRef.current.q) return
    const t = setTimeout(() => setState(q => ({ ...q, q: searchDraft, page: 1 })), 250)
    return () => clearTimeout(t)
  }, [searchDraft, setState])

  // ── Keys (one "?" in the footer lists them) ──
  const hostRef = useRef<HTMLDivElement | null>(null)
  const focused = useCallback((): DisplayRow | null => focusTarget(shown, apiRef.current?.getFocusedCell()?.rowIndex ?? null), [shown])
  const moveFocus = useCallback((by: number) => {
    const api = apiRef.current
    if (!api) return
    const cell = api.getFocusedCell()
    const count = api.getDisplayedRowCount()
    if (!count) return
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'product')
  }, [])
  const toggleLevel = useCallback((level: SupplyLevel | null) => setState(q => withLevel(q, level)), [setState])
  const windowOpen = new URLSearchParams(query).has('sku')
  const dismissedList = state.filter === 'DISMISSED'
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const d = focused(); if (d) ticks.toggle(d.id) } },
    { key: 'Enter', label: 'Open the SKU', run: () => { const d = focused(); if (d?.kind === 'sku') open(d.row.sku); else if (d) toggleRow(d) } },
    { key: 'p', label: 'Order the row', run: () => { const d = focused(); if (d?.kind === 'sku') void draftOne(d.row); else if (d) draftFamily(d.family) }, disabled: dismissedList ? 'Bring the suggestion back first' : heldReason ?? false },
    { key: 'd', label: 'Dismiss…', run: () => { const d = focused(); if (d?.kind === 'sku' && d.row.recommendationId) setDismissRows([d.row]) }, disabled: dismissedList ? 'Already dismissed' : heldReason ?? false },
    ...SUPPLY_LEVELS.map((l, i) => ({ key: String(i + 1), label: `${LEVEL_WORDS[l]} only`, run: () => toggleLevel(l) })),
    { key: '0', label: 'Every supply status', run: () => toggleLevel(null) },
    { key: 'r', label: 'Refresh', run: refresh },
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !narrow && !windowOpen && !bulkRows && !dismissRows, fromPage: true })
  const keyHints = useMemo(() => keyHintWords(hints, ['1', '2', '3', '4', '5']), [hints])

  // ── Above the grid ──
  const tileList = tiles({ rows: answer ? filtered : null, kpis: kpis.data, stockouts: lost.data })
  const tileFilter: Record<string, SuggestionsState['filter']> = { orderByPassed: 'ORDER_BY_PASSED', stockout7: 'COVER_UNDER_7' }
  const metrics = tileList.map(t => {
    const f = tileFilter[t.id]
    if (f) return { label: t.label, value: withLock(t.value), hint: t.hint, active: state.filter === f, onClick: () => setState(q => ({ ...q, filter: q.filter === f ? null : f, page: 1 })) }
    if (t.id === 'lost') return { label: t.label, value: withLock(t.value), hint: t.hint, href: '/fulfillment/stock/insights' }
    return { label: t.label, value: withLock(t.value), hint: t.hint }
  })
  const ladder = ladderCounts(beforeLevel)
  const presets = presetCounts(all, state, eventList, { over: everyRow && all.every(r => r.supplyNote !== 'Reading…'), isNew: !!newOnes })
  const rule = state.preset === 'over-cover' ? PRESET_RULES['over-cover'] : state.preset === 'new-skus' ? PRESET_RULES['new-skus'](newOnes?.days ?? 30, state.more.includes('all')) : null
  const ruleLine = rule && (
    <p className={s.presetRule}>
      {rule}
      {state.preset === 'over-cover' && <> <Link href={`${REPL_ROOT}/insights`} className="nds-cell-title-link">Insights › Slow movers</Link></>}
      {state.preset === 'new-skus' && fresh.error && !newOnes && <> The new SKUs could not be read ({readFailedWords(fresh.error)}).</>}
    </p>
  )
  const levelOn = (l: SupplyLevel) => state.supply.includes(l) || (l === 'OVER' && state.preset === 'over-cover')
  const newNotRead = state.preset === 'new-skus' && !!fresh.error && !newOnes
  // The short rule stands in the line of the bar and the whole one behind its "i", so nothing below moves when a preset is pressed.
  const waitWords = rule === null ? 'to decide' : (
    <>{newNotRead ? 'to decide: the new SKUs could not be read' : state.preset === 'over-cover' ? PRESET_SHORT['over-cover'] : PRESET_SHORT['new-skus'](newOnes?.days ?? 30)} <span className={s.ruleTip}><InfoTip tip={rule} /></span></>
  )
  const banner = eventBanner(eventList)
  const shared = answer?.sharedStock && answer.sharedStock.products > 0 ? answer.sharedStock : null

  // ── Filters ──
  const supplierOptions = useMemo(() => {
    const seen = new Map<string, string>()
    for (const r of all) seen.set(r.preferredSupplierId ?? 'none', r.isManufactured && !r.preferredSupplierId ? 'Our workshop' : r.supplierName ?? (r.preferredSupplierId ? 'Unnamed supplier' : 'No supplier'))
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }))
  }, [all])
  const dimensions: FilterDimension[] = [
    {
      key: 'supply', label: 'Supply status', kind: 'multiselect', allLabel: 'Every supply status', value: SUPPLY_LEVELS.filter(levelOn),
      options: SUPPLY_LEVELS.map(l => ({ value: l, label: LEVEL_WORDS[l], count: answer && (l !== 'OVER' || everyRow) ? ladder.levels[l] : undefined })),
      onChange: next => setState(q => withLevels(q, next)),
    },
    {
      key: 'channel', label: 'Channel · market', kind: 'select', value: channelMarketValue(state),
      options: channelMarketOptions(facets.data?.marketplaces ?? []),
      onChange: next => setState(q => ({ ...q, ...fromChannelMarket(next), page: 1 })),
    },
    { key: 'supplier', label: 'Supplier', kind: 'multiselect', allLabel: 'Every supplier', searchable: true, value: state.supplier, options: supplierOptions, onChange: next => setState(q => ({ ...q, supplier: [...next], page: 1 })) },
    { key: 'more', label: 'More', kind: 'multiselect', value: state.more, options: MORE.map(m => ({ value: m, label: MORE_WORDS[m] })), onChange: next => setState(q => ({ ...q, more: MORE.filter(m => next.includes(m)), page: 1 })) },
  ]
  // On a phone the presets are a filter of the sheet: their buttons stand beside the bar on a computer only.
  const phoneDimensions: FilterDimension[] = [
    { key: 'preset', label: 'Preset', kind: 'select', value: state.preset ?? '', options: [{ value: '', label: 'None' }, ...PRESETS.map(p => ({ value: p, label: PRESET_WORDS[p], ...(answer && presets[p] != null ? { count: presets[p]! } : {}) }))], onChange: next => setState(q => withPreset({ ...q, preset: null }, PRESETS.find(p => p === next) ?? null)) },
    ...dimensions,
  ]
  const sortValue = sorts.join(',')
  const sortChip = {
    options: SORT_CHOICES.some(c => c.value === sortValue) ? [...SORT_CHOICES] : [...SORT_CHOICES, { value: sortValue, label: `Custom: ${sortValue}`, short: 'Custom' }],
    value: sortValue,
    onChange: (next: string) => setState(q => ({ ...q, sorts: next.split(','), page: 1 })),
  }
  const activeCount = state.supply.length + state.supplier.length + state.more.filter(m => m !== 'all').length + (state.channel || state.marketplace ? 1 : 0) + (state.q ? 1 : 0) + (state.preset ? 1 : 0) + (state.filter ? 1 : 0) + (state.event ? 1 : 0)
  const clearAll = useCallback(() => { setSearchDraft(''); setState(clearFilters) }, [setState])

  const exportCsv = useCallback(() => {
    const rows = selected.length ? selected : filtered
    if (!rows.length) return
    downloadCsv(csvFileName('replenishment-suggestions', { filtered: selected.length > 0 || filters }), suggestionsCsv(rows))
    toast(`${rows.length} ${rows.length === 1 ? 'SKU' : 'SKUs'} exported.`, 'success')
  }, [selected, filtered, filters, toast])

  // ── States (R02) ──
  const readFailed = <ReadError thing="the suggestions" error={readFailedWords(list.error)} shown={false} onRetry={refresh} reading={list.loading} />
  const emptyState = read === 'empty' ? (
    <EmptyState icon={<Inbox size={20} aria-hidden />} title="Nothing to reorder" description="Every SKU has enough stock and stock on the way for its lead time. Nexus checks again with every sale and every delivery." />
  ) : read === 'filtered-empty' && dismissedList ? (
    <EmptyState title="Nothing is dismissed" description="A suggestion that somebody dismisses stays here for 14 days, or until it turns more urgent." action={<Button size="sm" onClick={clearAll}>Show what to decide</Button>} />
  ) : read === 'filtered-empty' && state.preset === 'over-cover' && activeCount === 1 ? (
    <EmptyState title="No SKU has too much stock" description={PRESET_RULES['over-cover']} action={<Button size="sm" onClick={clearAll}>Show what to decide</Button>} />
  ) : read === 'filtered-empty' ? (
    <EmptyState title="No suggestion matches" description="Clear a filter or the search to see more." action={<Button size="sm" onClick={clearAll}>Clear filters</Button>} />
  ) : null
  const noRowsParams = useMemo(() => ({ title: 'No suggestion matches', message: 'Clear a filter or the search to see more.', action: { label: 'Clear filters', onClick: clearAll } }), [clearAll])

  const banners = (
    <>
      {answer && list.error && <RefreshFailedBanner thing="the suggestions" error={readFailedWords(list.error)} at={list.lastFetchedAt} onRetry={refresh} reading={list.loading} />}
      {dismissedList && (
        <Banner tone="info" title="Dismissed suggestions" action={<Button size="sm" onClick={clearAll}>Show what to decide</Button>}>
          Each one comes back by itself after 14 days, or sooner if it turns more urgent. Bring back puts it in To decide now.
        </Banner>
      )}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={list.loading} />}
      {banner && !dismissedList && (
        <Banner
          tone="warning"
          title={narrow ? banner.short : banner.text}
          action={(
            <>
              <Button size="sm" onClick={() => setState(q => ({ ...q, event: q.event === banner.show.id ? '' : banner.show.id, page: 1 }))} active={state.event === banner.show.id} aria-pressed={state.event === banner.show.id}>
                {narrow ? 'Show' : `Show the ${banner.show.needPoCount} SKUs`}
              </Button>
              {!narrow && <Button size="sm" asChild><Link href="/fulfillment/replenishment/plan?tab=events">Events</Link></Button>}
            </>
          )}
        />
      )}
    </>
  )

  const liveNote = <LiveNote updatedAt={list.lastFetchedAt} live={po.connected || inbound.connected} failed={!!list.error} reading={list.loading} onRefresh={narrow ? undefined : refresh} pollSeconds={30} />
  // R16: on a phone the title keeps its own line and Refresh + Send to FBA sit under it as two icon buttons (no `icon`
  // class on purpose: the DS header keeps icon-only actions beside the title, which cut it to "Sugge…").
  const headActions = narrow ? (
    <>
      <Button size="sm" touch aria-label="Refresh" title="Refresh" onClick={refresh} heldReason={list.loading ? 'Reading…' : null}><RefreshCw size={16} aria-hidden /></Button>
      <Button size="sm" touch asChild><Link href="/fulfillment/outbound/fba?view=skus" aria-label="Send to FBA" title="Send to FBA"><Truck size={16} aria-hidden /></Link></Button>
    </>
  ) : (
    <span className={s.headActions}>
      {liveNote}
      <Button size="sm" asChild><Link href="/fulfillment/outbound/fba?view=skus"><Truck size={13} aria-hidden /> Send to FBA</Link></Button>
      <Button size="sm" asChild><Link href={SUPPLIERS_PAGE}><Users size={13} aria-hidden /> Suppliers</Link></Button>
      <Button size="sm" variant="primary" heldReason={heldReason ?? (waiting.length ? null : answer ? 'Nothing to order' : 'Reading…')} onClick={() => orderMany(waiting)}><ShoppingCart size={13} aria-hidden /> Order all{waiting.length > 0 && ` · ${suppliersOf(waiting)}`}</Button>
    </span>
  )

  const dialogs = (
    <>
      {order.window}
      {bulkRows && (
        <BulkDraftModal
          rows={bulkRows}
          fills={answer?.containerFill ?? []}
          heldReason={heldReason}
          windowHref={hrefFor}
          onClose={() => setBulkRows(null)}
          onDone={() => { clearTicks(); list.refetch() }}
          onConflict={sentence => { setBulkRows(null); setConflict(sentence) }}
        />
      )}
      {dismissRows && <DismissModal rows={dismissRows} heldReason={heldReason} onClose={() => setDismissRows(null)} onDismiss={(c, w) => void doDismiss(dismissRows, c, w)} />}
    </>
  )

  if (authed && !canView) {
    return (
      <ReplFrame kind="sheet" title="Suggestions" subtitle="What to buy or make next, how much, and by when">
        <div className={s.above}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const tickedDismissable = selected.filter(r => r.recommendationId)
  const bulkHeld = heldReason ?? (busy.size ? 'Working…' : null)
  const orderHeld = bulkHeld ?? (selected.length && selected.every(holdsTooMuch) ? NOTHING_TO_ORDER : null)

  // ── Phone (≤ 760 px, board R16) ──
  if (narrow) {
    const phoneBulk = (
      <>
        {dismissedList
          ? <Button variant="primary" touch heldReason={bulkHeld} onClick={() => void bringBack(dismissedIds(selected))}><Undo2 size={15} aria-hidden /> Bring back · {selected.length}</Button>
          : <>
            <Button variant="primary" touch heldReason={orderHeld} onClick={() => orderMany(selected)}><ShoppingCart size={15} aria-hidden /> Order · {suppliersOf(selected)}</Button>
            <Button touch heldReason={bulkHeld ?? (tickedDismissable.length ? null : 'No ticked suggestion is stored yet')} onClick={() => setDismissRows(tickedDismissable)}>Dismiss</Button>
          </>}
        <Button variant="link" onClick={clearTicks}>Clear</Button>
      </>
    )
    const sortWords = SORT_CHOICES.find(c => c.value === sortValue)?.label ?? 'Custom sort'
    const valueTile = tileList.find(t => t.id === 'value')
    const passedTile = tileList.find(t => t.id === 'orderByPassed')
    // R16: "Numbers · €148,920 to order · 9 order-by passed", folded; the six tiles inside.
    const numbers = (
      <Disclosure summary={`Numbers · ${valueTile?.value ?? '—'} to order · ${passedTile?.value ?? '—'} order-by passed`}>
        <MetricStrip metrics={metrics} linkAs={Link} size="sm" />
      </Disclosure>
    )
    return (
      <ReplFrame kind="sheet" title="Suggestions" actions={headActions}>
        <div ref={hostRef} className={s.phone}>
          {banners}
          {!dismissedList && <div className={s.chipsScroll} role="group" aria-label="Supply status">
            {SUPPLY_LEVELS.map(l => (
              <Button key={l} touch size="sm" active={levelOn(l)} aria-pressed={levelOn(l)} onClick={() => toggleLevel(l)}>
                <span className={s.tierDot} data-level={l} aria-hidden /> {LEVEL_WORDS[l]}{answer && (l !== 'OVER' || everyRow) ? ` ${ladder.levels[l]}` : ''}
              </Button>
            ))}
          </div>}
          {!dismissedList && ruleLine}
          <SuggestionCards
            rows={read === 'failed' ? [] : answer ? tree.list : null}
            tree={tree.cardTree}
            verbs={verbs}
            count={answer && dismissedList ? `${view.total} dismissed` : answer ? <span className={s.phoneHead}>{numbers}<span>{ladder.atRisk} out or critical · {sortWords}</span></span> : undefined}
            meta={liveNote}
            search={<Input ref={searchRef} type="search" touch fieldClassName={s.phoneSearch} aria-label="Search SKU, title or supplier" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={searchDraft} onChange={e => setSearchDraft(e.target.value)} />}
            tools={<FilterBar layout="chips" dimensions={phoneDimensions} sort={sortChip} onClear={activeCount ? clearAll : undefined} activeCount={activeCount} />}
            state={read === 'failed' ? readFailed : emptyState}
            selected={ticks.rowIds}
            selectedCount={selected.length}
            onSelect={ticks.setRows}
            actions={phoneBulk}
          />
          {answer && view.total > state.pageSize && (
            <AreaGridFooter offset={view.offset} pageSize={state.pageSize} total={view.total} onPage={o => setState(q => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))} onPageSize={n => setState(q => ({ ...q, pageSize: n, page: 1 }))} />
          )}
        </div>
        {dialogs}
      </ReplFrame>
    )
  }

  // ── Desktop (board R01) ──
  const count = selected.length
    ? `${selected.length} ${selected.length === 1 ? 'SKU' : 'SKUs'} ticked`
    : read === 'failed' ? 'Not read' : answer ? `${view.total} ${dismissedList ? 'dismissed' : state.preset === 'over-cover' ? 'over cover' : 'to decide'}` : 'Reading…'
  const bulkActions = selected.length === 0 ? null : (
    <GridSelectionActions>
      {dismissedList ? (
        <Button size="sm" variant="primary" heldReason={bulkHeld} onClick={() => void bringBack(dismissedIds(selected))}>
          <Undo2 size={13} aria-hidden /> <SelectionLabel>Bring back · {selected.length}</SelectionLabel>
        </Button>
      ) : (
        <>
          <Button size="sm" variant="primary" heldReason={orderHeld} onClick={() => orderMany(selected)}>
            <ShoppingCart size={13} aria-hidden /> <SelectionLabel>Order · {suppliersOf(selected)}</SelectionLabel>
          </Button>
          <Button size="sm" heldReason={bulkHeld ?? (tickedDismissable.length ? null : 'No ticked suggestion is stored yet')} onClick={() => setDismissRows(tickedDismissable)}>
            <XCircle size={13} aria-hidden /> <SelectionLabel>Dismiss</SelectionLabel>
          </Button>
        </>
      )}
      <Button size="sm" variant="link" onClick={clearTicks}>Clear</Button>
    </GridSelectionActions>
  )

  return (
    <ReplFrame kind="sheet" title="Suggestions" subtitle="What to buy or make next, how much, and by when" actions={headActions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          {/* The numbers, the ladder and the presets speak of what waits for a decision: not of the Dismissed list. */}
          {!dismissedList && <MetricStrip metrics={metrics} linkAs={Link} size="sm" />}
          {!dismissedList && <div className={s.tierRow}>
            <SuggestionsLadder rows={answer ? beforeLevel : null} selected={SUPPLY_LEVELS.filter(levelOn)} onSelect={toggleLevel} failed={read === 'failed'} words={waitWords} />
            <div className={s.presetSide}>
              <div className={s.presets}>
                <span className={s.presetsLabel}>Presets</span>
                {PRESETS.map(p => (
                  <Button key={p} size="sm" active={state.preset === p} aria-pressed={state.preset === p} onClick={() => setState(q => withPreset(q, p))}>
                    {PRESET_WORDS[p]}{answer && presets[p] != null ? ` · ${presets[p]}` : ''}
                  </Button>
                ))}
              </div>
              <div className={s.basisLine}>
                <BasisChip state={state} onChange={b => setState(q => ({ ...q, ...b, page: 1 }))} />
                {shared && <span>{shared.products} SKUs restocked by {shared.lenders.join(', ') || 'another business'} (shared stock) are not listed here.</span>}
                <WhyNotHerePopover rows={all} shared={shared?.products ?? 0} />
                {state.preset === 'over-cover' && <Link href={`${REPL_ROOT}/insights`} className="nds-cell-title-link">Insights › Slow movers</Link>}
              </div>
            </div>
          </div>}
        </div>

        <GridCard
          dock
          toolbar={(
            <GridToolbar
              count={count}
              right={(
                <AreaToolbarEnd
                  views={gridState}
                  columns={COLUMN_SPECS.map(c => ({ ...c }))}
                  defaultVisible={DEFAULT_VISIBLE}
                  visible={visible}
                  onColumns={onColumns}
                  density={density}
                  onDensity={setDensity}
                  onExport={exportCsv}
                  exportHeldReason={filtered.length === 0 ? 'No rows to export' : null}
                />
              )}
            >
              {bulkActions ?? (
                <>
                  <span className={s.search}>
                    <Input ref={searchRef} size="sm" type="search" fieldClassName={s.searchField} aria-label="Search SKU, title or supplier" placeholder="SKU or title" leadingIcon={<Search size={13} aria-hidden />} value={searchDraft} onChange={e => setSearchDraft(e.target.value)} />
                  </span>
                  <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={activeCount ? clearAll : undefined} activeCount={activeCount} />
                </>
              )}
            </GridToolbar>
          )}
          footer={read === 'failed' ? undefined : (
            <AreaGridFooter
              offset={view.offset}
              pageSize={state.pageSize}
              total={answer ? view.total : null}
              onPage={o => setState(q => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
              onPageSize={n => setState(q => ({ ...q, pageSize: n, page: 1 }))}
              hints={keyHints}
            />
          )}
        >
          {read === 'failed' ? readFailed : read === 'empty' ? emptyState : (
            <GridDensityProvider value={density}>
              <NexusGrid<DisplayRow>
                fill
                rows="two-line"
                {...tree.gridProps}
                columnDefs={columnDefs}
                rowSelection={SELECTION}
                initialState={gridState.initialState}
                loading={!answer}
                loadingOverlayComponent={GridLoadingOverlay}
                noRowsOverlayComponent={GridNoRowsOverlay}
                noRowsOverlayComponentParams={noRowsParams}
                suppressCellFocus={false}
                onGridReady={onGridReady}
                {...ticks.gridProps}
                onRowClicked={onRowClicked}
              />
            </GridDensityProvider>
          )}
        </GridCard>
      </div>
      {dialogs}
    </ReplFrame>
  )
}

/** "Why isn't my SKU here?" (R02): the answer from the same read as the grid. */
function WhyNotHerePopover({ rows, shared }: { rows: readonly SuggestionRow[]; shared: number }) {
  const [sku, setSku] = useState('')
  const answer = sku.trim() ? whyNotHere(rows, sku, shared) : null
  return (
    <DetailPopover trigger="Why isn't my SKU here?" triggerLabel="Why isn't my SKU here?" label="Why isn't my SKU here?" triggerClassName="nds-btn sm link" hoverDelay={0}>
      <div className={s.popBody}>
        <span className={s.popTitle}>Why isn&apos;t my SKU here?</span>
        <Input size="sm" aria-label="SKU" placeholder="Type a SKU" value={sku} onChange={e => setSku(e.target.value)} />
        {answer && (
          <>
            {answer.lines.length > 0 && (
              <dl className={s.why}>
                {answer.lines.map(l => [
                  <dt key={`${l.words}-t`} className={l.strong ? s.whyStrong : undefined}>{l.words}</dt>,
                  <dd key={`${l.words}-d`} className={l.strong ? s.whyStrong : undefined}>{l.value}</dd>,
                ])}
              </dl>
            )}
            <p className={s.whyNote}>{answer.verdict}</p>
          </>
        )}
      </div>
    </DetailPopover>
  )
}
