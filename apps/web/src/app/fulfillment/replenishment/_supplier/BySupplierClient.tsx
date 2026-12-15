'use client'

/**
 * ISR v2 RE-4 — Replenishment › By supplier (boards R07 desktop, R07b states, R07P phone, R08 Send to FBA card, R09 Made
 * in house, R10 Draft & send).
 *
 *   Header      "By supplier" · LiveNote (updated, live) · Refresh · Draft POs for N suppliers (one press → R10)
 *   Tabs        Suppliers n · Made in house n (`?view=in-house`)
 *   Top row     Value to order (the DS StageBar, share by supplier; "Set a budget" Coming later) · Send to FBA card (R08)
 *   Grid        one row per supplier that has something to order, by NAME; `?supplier=<id>` opens its lines under it
 *               (quantities, the container top-up capped at 90 days, lines already on an open draft left out, the note,
 *               Draft PO); toolbar = count · search · chips (Urgency · Shipping · MOQ · Auto-PO) · Clear | Views ·
 *               Columns · Export CSV; ticks → Draft POs (n) · Round up to MOQ · Export ticked; the shared area footer
 *   Below       Spend by supplier · Lead times (Recompute)
 *   Phone       the DS card list, "Select" → ticks → the bottom bulk bar; "Draft POs for N suppliers" at the bottom
 *
 * Auto-PO: a supplier's own opt-in (PATCH …/suppliers/:id/auto-po with expectedUpdatedAt; a 409 is the conflict banner).
 * The business's auto-PO switch is never offered: it stays off and is set only on the server (RULINGS O8).
 * Pure logic lives in `supplierModel.ts`, `inHouseModel.ts` and `fbaCardModel.ts` (tested in Node).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Download, Hammer, Inbox, RefreshCw, Search, ShoppingCart } from 'lucide-react'
import { BarList } from '@/design-system/charts/bar-list'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'
import { EmptyState, SummaryTable, Tabs, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, GridSelectionActions, NexusGrid, SelectionLabel,
  csvFileName, downloadCsv, gridSelection, useGridState,
  type GridApi, type GridReadyEvent, type NexusGridProps,
} from '@/design-system/grid'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import type { GridDensityName } from '@/design-system/tokens/grid'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { usePoEvents } from '@/lib/sync/use-po-events'
import type { InvalidationType } from '@/lib/sync/invalidation-channel'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { browserWorkspaceId, workspaceHref } from '@/lib/workspaces/paths'
import { windowHref as areaWindowHref } from '../../_area/window/windowParam'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { SKU_WINDOW, URGENCIES } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { ReplFrame } from '../_shell/ReplShell'
import { URGENCY_WORDS, readFailedWords, type SuggestionsAnswer } from '../_suggestions/suggestionsModel'
import { DraftSendModal } from './DraftSendModal'
import { FbaSendCard } from './FbaSendCard'
import { InHouseView, NewWorkOrderModal } from './InHouseView'
import { toMake, workOrdersFrom } from './inHouseModel'
import { SupplierCards } from './SupplierCards'
import {
  COLUMN_SPECS, DEFAULT_VISIBLE, SUPPLIER_ROW_HEIGHT, SupplierContext, SupplierDetail, detailHeight, supplierColumns,
  type SupplierDisplayRow, type SupplierVerbs,
} from './supplierColumns'
import {
  NO_SUPPLIER, SHIPS, SHIP_WORDS, bySupplierAddress, bySupplierQuery, clearFilters, draftAllLabel, euros, fillAnswerFrom, fillRequest, filterGroups,
  filterWords, hasFilters, leadTimeWords, roundUpToMoq, sendingLines, supplierGroups, suppliersCsv, suppliersFrom, valueShare,
  valueShareWords, type BySupplierState, type FillAnswer, type Scorecard, type SupplierGroup, type SupplierInfo,
} from './supplierModel'
import s from './supplier.module.css'

const API = '/api/fulfillment/replenishment'
const PAGE = `${REPL_ROOT}/by-supplier`
const RUN_HELD = 'You need the "Run replenishment" permission to draft POs or change a supplier.'
const BUDGET_HELD = 'Coming later: Nexus does not keep a buying budget yet.'
const INVALIDATES: InvalidationType[] = [
  'stock.adjusted', 'stock.transferred', 'product.updated', 'product.created', 'pim.changed',
  'inbound.created', 'inbound.updated', 'inbound.received', 'inbound.cancelled',
  'po.created', 'po.updated', 'po.transitioned', 'po.deleted', 'po.received',
]
const SHARE_TONES = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5', 'neutral'] as const
const ROW_ID: NonNullable<NexusGridProps<SupplierDisplayRow>['getRowId']> = p => p.data.id
const SELECTION = gridSelection<SupplierDisplayRow>({
  selectAll: 'currentPage',
  isRowSelectable: n => n.data?.kind === 'supplier' && n.data.key !== NO_SUPPLIER,
}) as NexusGridProps<SupplierDisplayRow>['rowSelection']
const IS_FULL: NonNullable<NexusGridProps<SupplierDisplayRow>['isFullWidthRow']> = p => p.rowNode.data?.kind === 'detail'
const ROW_HEIGHT: NonNullable<NexusGridProps<SupplierDisplayRow>['getRowHeight']> = p => (p.data?.kind === 'detail' ? p.data.height : SUPPLIER_ROW_HEIGHT)

interface SpendAnswer {
  suppliers: Array<{ supplierId: string; supplierName: string; spend90dCents: number; openCommitmentCents: number; openPoCount: number; currencies: string[] }>
}
interface LeadStatus { lastUpdatedAt: string | null; activeSupplierCount: number; suppliersWithSigma: number; minSampleCount: number }

/** The window's keys stay in the address while the page's own state changes. */
function withWindowKeys(next: string, current: string): string {
  const keep = new URLSearchParams(current)
  const out = new URLSearchParams(next)
  for (const k of ['sku', 'tab']) { const v = keep.get(k); if (v) out.set(k, v) }
  return out.toString()
}

const dayWords = (at: string | null | undefined) => (at ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at)).replace(',', '') : 'never')

export function BySupplierClient() {
  return (
    <ToastProvider>
      <BySupplierPage />
    </ToastProvider>
  )
}

/** The scorecards of the suppliers on screen, read once each (lead time seen, on time %). null = read failed. */
function useScorecards(ids: readonly string[], enabled: boolean): Readonly<Record<string, Scorecard | null>> {
  const [cards, setCards] = useState<Record<string, Scorecard | null>>({})
  const asked = useRef(new Set<string>())
  const key = ids.join(',')
  useEffect(() => {
    if (!enabled) return
    const todo = ids.filter(id => !asked.current.has(id))
    for (const id of todo) {
      asked.current.add(id)
      fetch(`${getBackendUrl()}/api/fulfillment/suppliers/${encodeURIComponent(id)}/scorecard`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((b: Scorecard | null) => setCards(c => ({ ...c, [id]: b && b.leadTime ? b : null })))
    }
  }, [key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  return cards
}

function BySupplierPage() {
  const router = useRouter()
  const params = useSearchParams()
  const query = params?.toString() ?? ''
  const queryRef = useRef(query)
  queryRef.current = query
  const state = useMemo(() => bySupplierAddress(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((fn: (q: BySupplierState) => BySupplierState) => {
    const qs = withWindowKeys(bySupplierQuery(fn(stateRef.current)), queryRef.current)
    router.replace(qs ? `${PAGE}?${qs}` : PAGE, { scroll: false })
  }, [router])

  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const canRun = authed && has('replenishment.run')
  const heldReason = canRun ? null : RUN_HELD
  const narrow = useNarrow()
  const { toast } = useToast()
  const reading = authed && canView

  // ── Reads ──
  const po = usePoEvents()
  const inbound = useInboundEvents()
  const list = usePolledList<SuggestionsAnswer>({ url: reading ? `${API}?window=30` : null, intervalMs: 30_000, invalidationTypes: INVALIDATES })
  const supplierRead = usePolledList<unknown>({ url: reading ? '/api/fulfillment/suppliers' : null, intervalMs: 300_000 })
  const woRead = usePolledList<unknown>({ url: reading ? '/api/fulfillment/work-orders?status=ALL' : null, intervalMs: 60_000 })
  const spend = usePolledList<SpendAnswer>({ url: reading && state.view === 'suppliers' ? `${API}/suppliers/spend-summary?limit=50` : null, intervalMs: 300_000 })
  const leadStatus = usePolledList<LeadStatus>({ url: reading && state.view === 'suppliers' ? `${API}/lead-time-stats/status` : null, intervalMs: 300_000 })

  const answer = list.data && Array.isArray(list.data.suggestions) ? list.data : null
  const rows = useMemo(() => answer?.suggestions ?? [], [answer])
  const suppliers = useMemo(() => suppliersFrom(supplierRead.data), [supplierRead.data])
  const supplierById = useMemo(() => new Map((suppliers ?? []).map(x => [x.id, x])), [suppliers])
  const orders = useMemo(() => workOrdersFrom(woRead.data), [woRead.data])

  const [qty, setQtyMap] = useState<Record<string, number>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [fills, setFills] = useState<Record<string, FillAnswer>>({})
  const [filling, setFilling] = useState<ReadonlySet<string>>(() => new Set())
  const [savingAutoPo, setSavingAutoPo] = useState<ReadonlySet<string>>(() => new Set())
  const [conflict, setConflict] = useState<string | null>(null)
  const [draftKeys, setDraftKeys] = useState<string[] | null>(null)
  const [newWo, setNewWo] = useState(false)
  const [recomputing, setRecomputing] = useState(false)

  const groups = useMemo(() => supplierGroups({ rows, suppliers, fills: answer?.containerFill ?? [], qty }), [rows, suppliers, answer, qty])
  const groupMap = useMemo(() => new Map(groups.map(g => [g.key, g])), [groups])
  const shown = useMemo(() => filterGroups(groups, state), [groups, state])
  const offset = (state.page - 1) * state.pageSize
  const pageGroups = useMemo(() => shown.slice(offset, offset + state.pageSize), [shown, offset, state.pageSize])
  const make = useMemo(() => toMake(rows, orders), [rows, orders])
  const filters = hasFilters(state)
  const failed = !!list.error && !answer
  const open = state.supplier && groupMap.has(state.supplier) ? state.supplier : null

  const scorecards = useScorecards(pageGroups.map(g => g.supplierId).filter((x): x is string => !!x), reading && state.view === 'suppliers')
  const refresh = useCallback(() => { list.refetch(); supplierRead.refetch(); woRead.refetch(); spend.refetch() }, [list, supplierRead, woRead, spend])

  // ── Verbs ──
  const hrefFor = useCallback((sku: string, tab?: string) => areaWindowHref(SKU_WINDOW, `${PAGE}?${queryRef.current}`, sku, undefined, tab ?? null), [])
  const supplierHref = useCallback((key: string) => {
    const qs = withWindowKeys(bySupplierQuery({ ...stateRef.current, supplier: stateRef.current.supplier === key ? null : key }), queryRef.current)
    // Drawn as a plain <a> (grid and phone card), so it carries the business itself: a new tab must not lose it.
    return workspaceHref(browserWorkspaceId(), qs ? `${PAGE}?${qs}` : PAGE)
  }, [])
  const toggle = useCallback((key: string) => setState(q => ({ ...q, supplier: q.supplier === key ? null : key })), [setState])
  const setQty = useCallback((productId: string, n: number) => setQtyMap(m => ({ ...m, [productId]: Math.max(0, Math.round(n)) })), [])
  const setQtys = useCallback((next: Record<string, number>) => setQtyMap(m => ({ ...m, ...next })), [])
  const setNote = useCallback((key: string, words: string) => setNotes(n => ({ ...n, [key]: words })), [])
  const draft = useCallback((keys: readonly string[]) => setDraftKeys([...keys]), [])

  const fill = useCallback(async (g: SupplierGroup) => {
    const body = fillRequest(g)
    if (!body || filling.has(g.key)) return
    setFilling(f => new Set(f).add(g.key))
    try {
      const res = await fetch(`${getBackendUrl()}${API}/container-fill`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const b = await res.json().catch(() => null)
      const a = res.ok ? fillAnswerFrom(b) : null
      if (a) setFills(f => ({ ...f, [g.key]: a }))
      else if (res.status === 404) toast(`${g.name} has no shipping profile: set one on the supplier to read the container fill.`, 'danger')
      else toast((b as { error?: string } | null)?.error ?? `Could not read the container fill: Nexus answered ${res.status}.`, 'danger')
    } catch {
      toast('Could not read the container fill: Nexus did not answer.', 'danger')
    } finally {
      setFilling(f => { const n = new Set(f); n.delete(g.key); return n })
    }
  }, [filling, toast])

  const autoPo = useCallback(async (info: SupplierInfo, next: boolean) => {
    if (!canRun || savingAutoPo.has(info.id) || !info.updatedAt) return
    setSavingAutoPo(x => new Set(x).add(info.id))
    try {
      const res = await fetch(`${getBackendUrl()}/api/fulfillment/suppliers/${encodeURIComponent(info.id)}/auto-po`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ autoTriggerEnabled: next, expectedUpdatedAt: info.updatedAt }),
      })
      const b = (await res.json().catch(() => null)) as { error?: string } | null
      if (res.status === 409) setConflict(b?.error ?? `Someone changed ${info.name} first. Nothing was saved.`)
      else if (!res.ok) toast(b?.error ?? `Nexus answered ${res.status}. Nothing was saved.`, 'danger')
      else toast(`${info.name} is ${next ? 'marked' : 'no longer marked'} for auto-PO. Auto-PO itself stays off for this business.`, 'success')
      supplierRead.refetch()
    } catch {
      toast('Not sure if it was saved: Nexus did not answer. Load the new numbers to see.', 'danger')
    } finally {
      setSavingAutoPo(x => { const n = new Set(x); n.delete(info.id); return n })
    }
  }, [canRun, savingAutoPo, toast, supplierRead])

  const recompute = useCallback(async () => {
    if (recomputing || !canRun) return
    setRecomputing(true)
    try {
      const res = await fetch(`${getBackendUrl()}${API}/lead-time-stats/recompute`, { method: 'POST' })
      if (res.ok) { toast('Lead times recomputed from the received POs.', 'success'); leadStatus.refetch(); supplierRead.refetch() }
      else toast(`Nexus answered ${res.status}. The lead times were not recomputed.`, 'danger')
    } catch {
      toast('Nexus did not answer. Press again: recomputing twice changes nothing.', 'danger')
    } finally {
      setRecomputing(false)
    }
  }, [recomputing, canRun, toast, leadStatus, supplierRead])

  const verbs: SupplierVerbs = useMemo(() => ({
    groups: groupMap, open, toggle, setQty, setQtys, notes, setNote, draft, fill: g => void fill(g), fills, filling, scorecards,
    autoPo, savingAutoPo, windowHref: hrefFor, supplierHref, heldReason,
  }), [groupMap, open, toggle, setQty, setQtys, notes, setNote, draft, fill, fills, filling, scorecards, autoPo, savingAutoPo, hrefFor, supplierHref, heldReason])

  // ── The grid rows: each supplier, and its lines under the open one ──
  const displayRows = useMemo<SupplierDisplayRow[]>(() => pageGroups.flatMap(g => {
    const row: SupplierDisplayRow = { kind: 'supplier', id: g.key, key: g.key }
    if (open !== g.key) return [row]
    const read = fills[g.key]
    const shownFill = read ? { ...read, supplierId: g.supplierId ?? '', supplierName: g.name } : g.fill
    const height = detailHeight(g, !!shownFill, !!read?.skipped.length)
    return [row, { kind: 'detail', id: `${g.key}:lines`, key: g.key, height }]
  }), [pageGroups, open, fills])
  const apiRef = useRef<GridApi<SupplierDisplayRow> | null>(null)
  useEffect(() => { apiRef.current?.resetRowHeights() }, [displayRows])

  // ── Ticks ──
  const [ticked, setTicked] = useState<string[]>([])
  const tickedGroups = useMemo(() => ticked.map(k => groupMap.get(k)).filter((g): g is SupplierGroup => !!g && !!g.supplierId), [ticked, groupMap])
  const clearTicks = useCallback(() => { setTicked([]); apiRef.current?.deselectAll() }, [])
  const listKey = query.replace(/(^|&)(sku|tab|supplier)=[^&]*/g, '')
  useEffect(() => { clearTicks() }, [listKey, narrow, clearTicks])

  // ── Saved views, columns, density ──
  const gridState = useGridState<Record<string, never>>({
    surface: 'replenishment-by-supplier',
    baseUrl: getBackendUrl(),
    getPageState: () => ({}),
    applyPageState: () => {},
    persistKeys: ['columnVisibility', 'columnOrder', 'columnSizing'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [visible, setVisible] = useState<string[]>(DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const columnDefs = useMemo(() => supplierColumns(), [])
  const onGridReady = useCallback((e: GridReadyEvent<SupplierDisplayRow>) => {
    apiRef.current = e.api
    bindState.current(e.api)
    setVisible((e.api.getAllGridColumns() ?? []).filter(c => c.isVisible()).map(c => c.getColId()))
  }, [])
  const onColumns = useCallback((next: string[]) => {
    setVisible(next)
    const ids = COLUMN_SPECS.map(c => c.key as string)
    apiRef.current?.applyColumnState({ state: [...next, ...ids.filter(id => !next.includes(id))].map(colId => ({ colId, hide: !next.includes(colId) })), applyOrder: true })
  }, [])
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<SupplierDisplayRow>['onSelectionChanged']>>(e => {
    setTicked(e.api.getSelectedRows().filter(r => r.kind === 'supplier').map(r => r.key))
  }, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<SupplierDisplayRow>['onRowClicked']>>(e => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, [role="dialog"], .ag-selection-checkbox')) return
    if (e.data?.kind === 'supplier') toggle(e.data.key)
  }, [toggle])

  // ── Search (typed words reach the address after a pause) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  useEffect(() => { setSearchDraft(state.q) }, [state.q])
  useEffect(() => {
    if (searchDraft === stateRef.current.q) return
    const t = setTimeout(() => setState(q => ({ ...q, q: searchDraft, page: 1 })), 250)
    return () => clearTimeout(t)
  }, [searchDraft, setState])

  // ── Filters ──
  const dimensions: FilterDimension[] = [
    {
      key: 'urgency', label: 'Urgency', kind: 'multiselect', allLabel: 'Every urgency', value: state.urgency,
      options: URGENCIES.map(u => ({ value: u, label: URGENCY_WORDS[u] })),
      onChange: next => setState(q => ({ ...q, urgency: URGENCIES.filter(u => next.includes(u)), page: 1 })),
    },
    {
      key: 'ship', label: 'Shipping', kind: 'multiselect', allLabel: 'Every way', value: state.ship,
      options: SHIPS.map(x => ({ value: x, label: SHIP_WORDS[x] })),
      onChange: next => setState(q => ({ ...q, ship: SHIPS.filter(x => next.includes(x)), page: 1 })),
    },
    {
      key: 'moq', label: 'MOQ', kind: 'select', value: state.moq ?? '',
      options: [{ value: '', label: 'Every supplier' }, { value: 'met', label: 'MOQ met' }, { value: 'below', label: 'Below MOQ' }],
      onChange: next => setState(q => ({ ...q, moq: next === 'met' || next === 'below' ? next : null, page: 1 })),
    },
    {
      key: 'autoPo', label: 'Auto-PO', kind: 'select', value: state.autoPo ?? '',
      options: [{ value: '', label: 'Every supplier' }, { value: 'on', label: 'Marked for auto-PO' }, { value: 'off', label: 'Not marked' }],
      onChange: next => setState(q => ({ ...q, autoPo: next === 'on' || next === 'off' ? next : null, page: 1 })),
    },
  ]
  const activeCount = state.urgency.length + state.ship.length + (state.moq ? 1 : 0) + (state.autoPo ? 1 : 0) + (state.q ? 1 : 0)
  const clearAll = useCallback(() => { setSearchDraft(''); setState(clearFilters) }, [setState])

  const exportCsv = useCallback((only?: readonly SupplierGroup[]) => {
    const list = only && only.length ? only : shown
    if (!list.length) return
    downloadCsv(csvFileName('replenishment-by-supplier', { filtered: !!only?.length || filters }), suppliersCsv(list))
    toast(`${list.length} ${list.length === 1 ? 'supplier' : 'suppliers'} exported.`, 'success')
  }, [shown, filters, toast])

  const draftableKeys = useMemo(() => groups.filter(g => sendingLines(g).length > 0).map(g => g.key), [groups])
  const roundUpTicked = useCallback(() => {
    const next: Record<string, number> = {}
    for (const g of tickedGroups) Object.assign(next, roundUpToMoq(g))
    if (!Object.keys(next).length) { toast('Every ticked supplier meets its MOQ already.', 'success'); return }
    setQtys(next)
    toast(`Rounded up ${Object.keys(next).length} ${Object.keys(next).length === 1 ? 'line' : 'lines'} to the MOQ.`, 'success')
  }, [tickedGroups, setQtys, toast])

  // ── States (R07b) ──
  const readFailed = <ReadError thing="the suppliers" error={readFailedWords(list.error)} shown={false} onRetry={refresh} reading={list.loading} />
  const emptyState = !answer ? null : groups.length === 0 ? (
    <EmptyState icon={<Inbox size={20} aria-hidden />} title="Nothing to order from a supplier" description="Every bought SKU has enough stock and stock on the way for its lead time." />
  ) : shown.length === 0 ? (
    <EmptyState title="No supplier matches" description={`${filterWords(state)} hides every supplier.`} action={<Button size="sm" onClick={clearAll}>Clear filters</Button>} />
  ) : null

  const banners = (
    <>
      {answer && list.error && <RefreshFailedBanner thing="the suppliers" error={readFailedWords(list.error)} at={list.lastFetchedAt} onRetry={refresh} reading={list.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={list.loading} />}
    </>
  )

  const liveNote = <LiveNote updatedAt={list.lastFetchedAt} live={po.connected || inbound.connected} failed={!!list.error} reading={list.loading} onRefresh={narrow ? undefined : refresh} pollSeconds={30} />
  const draftAll = (
    <Button size="sm" touch={narrow} variant="primary" heldReason={heldReason ?? (draftableKeys.length ? null : 'No supplier has a line to order')} onClick={() => draft(draftableKeys)}>
      <ShoppingCart size={13} aria-hidden /> {draftAllLabel(draftableKeys.length)}
    </Button>
  )
  const draftAllPhone = (
    <Button touch block variant="primary" heldReason={heldReason ?? (draftableKeys.length ? null : 'No supplier has a line to order')} onClick={() => draft(draftableKeys)}>
      <ShoppingCart size={15} aria-hidden /> {draftAllLabel(draftableKeys.length)}
    </Button>
  )
  const headActions = state.view === 'in-house' ? (
    <span className={s.headActions}>
      {!narrow && liveNote}
      {narrow && <Button size="sm" touch onClick={refresh} heldReason={list.loading ? 'Reading…' : null} aria-label="Refresh" title="Refresh"><RefreshCw size={16} aria-hidden /></Button>}
      <Button size="sm" touch={narrow} variant="primary" heldReason={heldReason ?? (rows.some(r => r.isManufactured) ? null : 'No made SKU in Replenishment')} onClick={() => setNewWo(true)}>
        <Hammer size={13} aria-hidden /> New work order
      </Button>
    </span>
  ) : (
    <span className={s.headActions}>
      {!narrow && liveNote}
      {narrow && <Button size="sm" touch onClick={refresh} heldReason={list.loading ? 'Reading…' : null} aria-label="Refresh" title="Refresh"><RefreshCw size={16} aria-hidden /></Button>}
      {!narrow && draftAll}
    </span>
  )

  const draftGroups = draftKeys ? draftKeys.map(k => groupMap.get(k)).filter((g): g is SupplierGroup => !!g && !!g.supplierId) : []
  const dialogs = (
    <>
      {draftKeys && (
        <DraftSendModal
          groups={draftGroups}
          make={draftKeys.length > 1 ? make.filter(m => !m.open).map(m => m.row) : []}
          notes={notes}
          suppliers={supplierById}
          heldReason={heldReason}
          onQtys={setQtys}
          onClose={() => setDraftKeys(null)}
          onDone={() => { clearTicks(); setQtyMap({}); setNotes({}); refresh() }}
          onConflict={sentence => { setDraftKeys(null); setConflict(sentence) }}
        />
      )}
      {newWo && <NewWorkOrderModal rows={rows} heldReason={heldReason} onClose={() => setNewWo(false)} onChanged={() => { woRead.refetch(); list.refetch() }} />}
    </>
  )

  if (authed && !canView) {
    return (
      <ReplFrame kind="sheet" title="By supplier" subtitle="What to order from each supplier, and what to make in-house">
        <div className={s.above}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const tabs = (
    <Tabs
      ariaLabel="By supplier"
      active={state.view}
      onChange={v => setState(q => ({ ...q, view: v === 'in-house' ? 'in-house' : 'suppliers', supplier: null, page: 1 }))}
      tabs={[
        { id: 'suppliers', label: 'Suppliers', count: answer ? groups.filter(g => g.supplierId).length : null },
        { id: 'in-house', label: 'Made in house', count: answer ? make.length : null },
      ]}
    />
  )

  // ── Made in house (R09) ──
  if (state.view === 'in-house') {
    return (
      <ReplFrame kind="sheet" title="By supplier" subtitle="What to order from each supplier, and what to make in-house" actions={headActions}>
        <SupplierContext.Provider value={verbs}>
          <div className={s.page}>
            <div className={s.above}>
              {tabs}
              {banners}
              {failed && readFailed}
            </div>
            {!failed && (
              <InHouseView
                rows={rows}
                orders={orders}
                ordersFailed={woRead.error ? readFailedWords(woRead.error) : null}
                windowHref={hrefFor}
                heldReason={heldReason}
                onChanged={() => { woRead.refetch(); list.refetch() }}
              />
            )}
          </div>
          {dialogs}
        </SupplierContext.Provider>
      </ReplFrame>
    )
  }

  // ── Value to order (share by supplier) ──
  const share = valueShare(groups)
  const top = share.parts.slice(0, 5)
  const rest = share.parts.slice(5).reduce((n, p) => n + p.cents, 0)
  const segments: StageSegment[] = [
    ...top.map((p, i) => ({ id: p.id, label: p.label, value: Math.round(p.cents / 100), tone: SHARE_TONES[i] })),
    ...(rest > 0 ? [{ id: 'rest', label: `${share.parts.length - 5} more`, value: Math.round(rest / 100), tone: SHARE_TONES[5] }] : []),
  ]
  const valueCard = (
    <section className={s.card} aria-label="Value to order">
      <StageBar
        label="Value to order by supplier"
        variant="share"
        size="sm"
        title="Value to order"
        summary={answer ? <b>{valueShareWords(share)}</b> : undefined}
        segments={segments}
        format={n => euros(n * 100)}
        selected={open}
        onSelect={id => { if (id && id !== 'rest') toggle(id) }}
        status={failed ? 'failed' : answer ? 'ready' : 'loading'}
      />
      <span className={s.budgetLine}>
        <Button size="sm" heldReason={BUDGET_HELD}>Set a budget <Tag>Coming later</Tag></Button>
        <span className={s.cardSub}>Open-to-buy (a monthly purchase budget against committed POs)</span>
      </span>
    </section>
  )

  // ── Phone (R07P) ──
  if (narrow) {
    const phoneBulk = (
      <>
        <Button variant="primary" touch heldReason={heldReason ?? (tickedGroups.length ? null : 'Tick a supplier')} onClick={() => draft(tickedGroups.map(g => g.key))}>
          <ShoppingCart size={15} aria-hidden /> Draft POs · {tickedGroups.length}
        </Button>
        <Button touch heldReason={heldReason} onClick={roundUpTicked}>Round up to MOQ</Button>
        <Button variant="link" onClick={clearTicks}>Clear</Button>
      </>
    )
    return (
      <ReplFrame kind="sheet" title="By supplier" actions={headActions}>
        <SupplierContext.Provider value={verbs}>
          <div className={s.phone}>
            {tabs}
            {banners}
            {answer && <span className={s.phoneNote}>{valueShareWords(share)}</span>}
            <SupplierCards
              groups={failed ? [] : answer ? pageGroups : null}
              count={answer ? `${shown.length} ${shown.length === 1 ? 'supplier' : 'suppliers'}` : undefined}
              meta={liveNote}
              search={<Input type="search" touch fieldClassName={s.phoneSearch} aria-label="Search a supplier or SKU" placeholder="Search" leadingIcon={<Search size={15} aria-hidden />} value={searchDraft} onChange={e => setSearchDraft(e.target.value)} />}
              tools={<FilterBar layout="chips" dimensions={dimensions} onClear={activeCount ? clearAll : undefined} activeCount={activeCount} />}
              state={failed ? readFailed : emptyState}
              selected={ticked}
              onSelect={keys => setTicked(keys)}
              actions={phoneBulk}
            />
            {answer && shown.length > state.pageSize && (
              <AreaGridFooter offset={offset} pageSize={state.pageSize} total={shown.length} onPage={o => setState(q => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))} onPageSize={n => setState(q => ({ ...q, pageSize: n, page: 1 }))} />
            )}
            <FbaSendCard enabled={reading} />
            {ticked.length === 0 && answer && <div className={s.phoneBottom}>{draftAllPhone}</div>}
          </div>
          {dialogs}
        </SupplierContext.Provider>
      </ReplFrame>
    )
  }

  // ── Desktop (R07) ──
  const count = tickedGroups.length
    ? `${tickedGroups.length} ${tickedGroups.length === 1 ? 'supplier' : 'suppliers'} ticked`
    : failed ? 'Not read' : answer ? `${shown.length} ${shown.length === 1 ? 'supplier' : 'suppliers'} with something to order` : 'Reading…'
  const bulkActions = tickedGroups.length === 0 ? null : (
    <GridSelectionActions>
      <Button size="sm" variant="primary" heldReason={heldReason} onClick={() => draft(tickedGroups.map(g => g.key))}>
        <ShoppingCart size={13} aria-hidden /> <SelectionLabel>Draft POs ({tickedGroups.length})</SelectionLabel>
      </Button>
      <Button size="sm" heldReason={heldReason} onClick={roundUpTicked}><SelectionLabel>Round up to MOQ</SelectionLabel></Button>
      <Button size="sm" onClick={() => exportCsv(tickedGroups)}><Download size={13} aria-hidden /> <SelectionLabel>Export ticked</SelectionLabel></Button>
      <Button size="sm" variant="link" onClick={clearTicks}>Clear</Button>
    </GridSelectionActions>
  )

  return (
    <ReplFrame kind="sheet" title="By supplier" subtitle="What to order from each supplier, and what to make in-house" actions={headActions}>
      <SupplierContext.Provider value={verbs}>
        <div className={s.page}>
          <div className={s.above}>
            {tabs}
            {banners}
            <div className={s.topRow}>
              {valueCard}
              <FbaSendCard enabled={reading} />
            </div>
          </div>

          <GridCard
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
                    onExport={() => exportCsv()}
                    exportHeldReason={shown.length === 0 ? 'No supplier to export' : null}
                  />
                )}
              >
                {bulkActions ?? (
                  <>
                    <span className={s.search}>
                      <Input size="sm" type="search" fieldClassName={s.searchField} aria-label="Search a supplier or SKU" placeholder="Supplier, SKU, title" leadingIcon={<Search size={13} aria-hidden />} value={searchDraft} onChange={e => setSearchDraft(e.target.value)} />
                    </span>
                    <FilterBar layout="chips" dimensions={dimensions} onClear={activeCount ? clearAll : undefined} activeCount={activeCount} />
                  </>
                )}
              </GridToolbar>
            )}
            footer={failed ? undefined : (
              <AreaGridFooter
                offset={offset}
                pageSize={state.pageSize}
                total={answer ? shown.length : null}
                onPage={o => setState(q => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
                onPageSize={n => setState(q => ({ ...q, pageSize: n, page: 1 }))}
              />
            )}
          >
            {failed ? readFailed : emptyState ?? (
              <GridDensityProvider value={density}>
                <NexusGrid<SupplierDisplayRow>
                  domLayout="autoHeight"
                  rowData={displayRows}
                  getRowId={ROW_ID}
                  columnDefs={columnDefs}
                  rowSelection={SELECTION}
                  initialState={gridState.initialState}
                  getRowHeight={ROW_HEIGHT}
                  isFullWidthRow={IS_FULL}
                  fullWidthCellRenderer={SupplierDetail}
                  loading={!answer}
                  loadingOverlayComponent={GridLoadingOverlay}
                  noRowsOverlayComponent={GridNoRowsOverlay}
                  suppressCellFocus={false}
                  onGridReady={onGridReady}
                  onSelectionChanged={onSelectionChanged}
                  onRowClicked={onRowClicked}
                />
              </GridDensityProvider>
            )}
          </GridCard>

          <div className={s.below}>
            <SpendCard spend={spend.data} failed={spend.error} onRetry={spend.refetch} />
            <LeadTimesCard
              groups={groups.filter(g => g.supplierId)}
              scorecards={scorecards}
              status={leadStatus.data}
              heldReason={heldReason ?? (recomputing ? 'Recomputing…' : null)}
              onRecompute={() => void recompute()}
            />
          </div>
        </div>
        {dialogs}
      </SupplierContext.Provider>
    </ReplFrame>
  )
}

/** Spend by supplier (last 90 days). The server adds PO totals as written: a supplier in USD counts in USD, unconverted. */
function SpendCard({ spend, failed, onRetry }: { spend: SpendAnswer | null; failed: string | null; onRetry: () => void }) {
  const items = (spend?.suppliers ?? [])
    .filter(x => x.spend90dCents > 0 || x.openCommitmentCents > 0)
    .sort((a, b) => b.spend90dCents - a.spend90dCents)
    .slice(0, 6)
    .map(x => {
      const cur = x.currencies.length === 1 ? x.currencies[0] : x.currencies.length ? 'mixed' : 'EUR'
      return {
        id: x.supplierId,
        label: x.supplierName,
        value: Math.round(x.spend90dCents / 100),
        valueText: cur === 'EUR' ? euros(x.spend90dCents) : `${Math.round(x.spend90dCents / 100).toLocaleString('en-GB')} ${cur}`,
        sub: `${x.openPoCount} open ${x.openPoCount === 1 ? 'PO' : 'POs'}`,
      }
    })
  return (
    <section className={s.card} aria-label="Spend by supplier">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>Spend by supplier · 90 days</h2>
        <Button size="xs" variant="link" asChild><Link href="/fulfillment/purchase-orders">Purchase orders</Link></Button>
      </div>
      {failed && !spend ? (
        <EmptyState title="Could not read the spend" description={readFailedWords(failed)} action={<Button size="sm" onClick={onRetry}>Try again</Button>} />
      ) : !spend ? (
        <span className={s.cardSub}>Reading…</span>
      ) : items.length === 0 ? (
        <span className={s.cardSub}>No PO in the last 90 days.</span>
      ) : (
        <BarList label="Spend by supplier, last 90 days" items={items} format={n => n.toLocaleString('en-GB')} />
      )}
      <span className={s.cardSub}>PO totals as written, each in its PO&apos;s currency: not converted to euros.</span>
    </section>
  )
}

/** Lead times: seen on the received POs (± spread) against the stated one; under 3 POs, too few to measure. */
function LeadTimesCard({ groups, scorecards, status, heldReason, onRecompute }: {
  groups: readonly SupplierGroup[]
  scorecards: Readonly<Record<string, Scorecard | null>>
  status: LeadStatus | null
  heldReason: string | null
  onRecompute: () => void
}) {
  return (
    <section className={s.card} aria-label="Lead times">
      <div className={s.cardHead}>
        <h2 className={s.cardTitle}>Lead times</h2>
        <Button size="xs" heldReason={heldReason} onClick={onRecompute}><RefreshCw size={12} aria-hidden /> Recompute</Button>
      </div>
      {groups.length === 0 ? (
        <span className={s.cardSub}>No supplier on this page.</span>
      ) : (
        <SummaryTable
          label="Lead times"
          columns={['Supplier', 'Lead time', 'On time']}
          align={['left', 'left', 'left']}
          rows={groups.slice(0, 8).map(g => {
            const card = g.supplierId ? scorecards[g.supplierId] : null
            const lt = leadTimeWords(g.info, card, g.leadTimeDays)
            return { id: g.key, cells: [<b key="n">{g.name}</b>, <span key="l">{lt.main}</span>, <span key="o" className={s.cellSub}>{lt.sub ?? '—'}</span>] }
          })}
        />
      )}
      <span className={s.cardSub}>
        Computed {dayWords(status?.lastUpdatedAt)}{status ? ` · ${status.suppliersWithSigma} of ${status.activeSupplierCount} suppliers with a spread (at least ${status.minSampleCount} POs)` : ''}.
      </span>
    </section>
  )
}

