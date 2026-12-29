'use client'

/**
 * FBA v3 FW-3 — Replenishment › Supply desk (boards X19 desktop, X20 phone): a VIEW on Replenishment. Every SKU at risk,
 * own and at Amazon, and the page that takes the next step. No Draft PO and never an Amazon FBA quantity here: each row's
 * one link opens the page that acts at that SKU, and a send to Amazon is one press that makes its draft (easy send).
 *
 *   Header      "Supply desk" · LiveNote · Send to FBA · By supplier (phone: Refresh + Send to FBA icons)
 *   At risk     the DS SupplyLadderBar on Out · Critical · Low (a part is the filter) + Where chips (All · Own only ·
 *               Amazon only · Both, at-risk counts per lane)
 *   Cards       by the page that acts (countsByPage; Out of them red), each opens that page; phone: one line
 *   Grid        Product · Level + where · Own cover · Amazon cover · pipeline dots · Next step · Acts in · open;
 *               toolbar = count · search · Level · Where · Acts in · Brand · Sort | Views · Columns · Export
 *               (the sizes of one product stand under it; the product's row shows its worst size)
 *   Phone       the same rows as cards (the DS card list), the page that acts at the card's foot
 *
 * Reads: GET /api/fulfillment/supply (lane F, supply.routes.ts) — the paged list, and three count-only reads for the Where
 * chips. Every 60 s, on focus, and on `supply.status_changed` (useSupplyStatusChanged). State in the address (deskModel).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Boxes, Inbox, Package, RefreshCw, Search, Truck, Users } from 'lucide-react'
import { SUPPLY_PAGES, type SupplyListRow, type SupplyStatus, type SupplyWhich } from '@nexus/shared/supply-status'
import { Banner, EmptyState, MetricStrip, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import {
  GridCard, GridDensityProvider, GridLoadingOverlay, GridNoRowsOverlay, NexusGrid, SkuTag,
  csvFileName, downloadCsv, useGridShortcuts, useGridState,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type NexusGridProps,
} from '@/design-system/grid'
import { GridCardList } from '@/design-system/grid/card-list'
import { FilterBar, GridToolbar, LiveNote, type FilterDimension } from '@/design-system/patterns'
import { Button, Input, Tag } from '@/design-system/primitives'
import type { GridDensityName } from '@/design-system/tokens/grid'
import { SUPPLY_LABELS, SupplyDots, SupplyLadderBar, SupplyLevelPill, supplyCoverText, supplyDots } from '@/design-system/viz/supply'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useInboundEvents } from '@/lib/sync/use-inbound-events'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import type { SupplyListAnswer } from '../../_area/supply/stockSupplyModel'
import { useSupplyStatusChanged } from '../../_area/supply/useSupplyLive'
import { windowHref as areaWindowHref } from '../../_area/window/windowParam'
import { keyHintWords } from '../../_lib/keyHintWords'
import { AreaGridFooter } from '../../_ui/AreaGridFooter'
import { RefreshFailedBanner } from '../../_ui/AreaStates'
import { AreaToolbarEnd } from '../../_ui/AreaToolbarEnd'
import { ReadError } from '../../_ui/ReadError'
import { childRowSelection, useChildRows } from '../../_ui/table/useChildRows'
import { childrenOfFamily, familyRows, sizesWords } from '../_lib/families'
import { SKU_WINDOW } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { useOpenFamilies } from '../_lib/useOpenFamilies'
import { useTreeTicks } from '../_lib/useTreeTicks'
import { NO_PERMISSION } from '../../outbound/fba/fbaShipments'
import { SendNeedButton, useSendNeed } from '../../outbound/fba/send/SendNeedButton'
import { ReplFrame } from '../_shell/ReplShell'
import { COLUMN_SPECS, DEFAULT_VISIBLE, NextWords, deskColumns, type DeskRow, type DeskVerbs } from './deskColumns'
import {
  AT_RISK_LEVELS, DEFAULT_DESK, DESK_FAMILY, SORT_CHOICES, WHERE_LANES, actsInWords, addressHasDeskKeys, atRiskSummary, deskAddress, deskCsv,
  actsInOptions, brandOptions, deskListUrl, deskQuery, hasFilters, pageCards, pageCardsLine, sendPress, shownSize, shownWords, whereChips, whereCountsOf, worstWords,
  type AtRiskLevel, type DeskSort, type DeskState,
} from './deskModel'
import s from './desk.module.css'

export const DESK_PATH = `${REPL_ROOT}/supply-desk`
const TITLE = 'Supply desk'
const SUBTITLE = 'Every SKU at risk, own and at Amazon, and the page that takes the next step'
const rowIdOf = (d: DeskRow) => d.id
const isFamily = (d: DeskRow) => d.kind === 'family'
const sizesOf = (d: DeskRow) => childrenOfFamily(d, DESK_FAMILY)
// Ticks are for Export only, so the box stands on the top rows: a product's box takes all its sizes shown (rule 6).
const SELECTION = childRowSelection<DeskRow>({ selectAll: 'currentPage', canTick: (d) => d.kind === 'family' || !d.child }) as NexusGridProps<DeskRow>['rowSelection']
const PAGE_ICON = { replenishment: RefreshCw, inbound: Package, stock: Boxes, outbound: Truck } as const
/** Export reads every matching row, a page of 200 at a time, at most this many. */
const EXPORT_MAX = 2_000

type ViewState = Pick<DeskState, 'levels' | 'where' | 'actsIn' | 'brands' | 'sort' | 'pageSize'>

/** The window's keys stay in the address while the page's own state changes. */
function withWindowKeys(next: string, current: string): string {
  const keep = new URLSearchParams(current)
  const out = new URLSearchParams(next)
  for (const k of ['sku', 'tab']) { const v = keep.get(k); if (v) out.set(k, v) }
  return out.toString()
}

export function SupplyDeskClient() {
  return (
    <ToastProvider>
      <SupplyDeskPage />
    </ToastProvider>
  )
}

function SupplyDeskPage() {
  const router = useRouter()
  const params = useSearchParams()
  const query = params?.toString() ?? ''
  const queryRef = useRef(query)
  queryRef.current = query
  const state = useMemo(() => deskAddress(query), [query])
  const stateRef = useRef(state)
  stateRef.current = state
  const setState = useCallback((fn: (q: DeskState) => DeskState) => {
    const qs = withWindowKeys(deskQuery(fn(stateRef.current)), queryRef.current)
    router.replace(qs ? `${DESK_PATH}?${qs}` : DESK_PATH, { scroll: false })
  }, [router])

  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const on = authed && canView
  const narrow = useNarrow()
  const { toast } = useToast()

  // ── Reads: the list (its countsByWhere feeds the Where chips); live on supply.status_changed ──
  const inbound = useInboundEvents()
  const list = usePolledList<Omit<SupplyListAnswer, 'rows'> & { rows: SupplyListRow[]; brands?: Array<{ name: string; count: number }>; outByPage?: Record<string, number>; countsByWhere?: Partial<Record<SupplyWhich, number>> }>({ url: on ? deskListUrl(state) : null, intervalMs: 60_000 })
  const refresh = useCallback(() => { list.refetch() }, [list])
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useSupplyStatusChanged({ enabled: on, onEvent: () => refreshRef.current() })

  const answer = list.data && Array.isArray(list.data.rows) ? list.data : null
  const rows = useMemo(() => answer?.rows ?? [], [answer])
  const whereCounts = whereCountsOf(answer)
  const summary = atRiskSummary(answer?.counts ?? null, whereCounts)
  const cards = pageCards(answer)
  const filters = hasFilters(state)
  const read: 'loading' | 'failed' | 'empty' | 'filtered-empty' | 'rows' =
    !answer ? (list.error ? 'failed' : 'loading') : answer.total === 0 ? (filters ? 'filtered-empty' : 'empty') : 'rows'

  // ── Window, ticks ──
  const hrefFor = useCallback((sku: string) => areaWindowHref(SKU_WINDOW, `${DESK_PATH}?${queryRef.current}`, sku), [])
  const heads = useMemo(() => familyRows(rows, DESK_FAMILY), [rows])
  const tree = useChildRows<DeskRow>({
    rows: heads,
    rowId: rowIdOf,
    hasChildren: isFamily,
    childrenOf: sizesOf,
    ...useOpenFamilies(heads),
    linesWords: (d) => (d.kind === 'family' ? sizesWords(d.members.length) : ''),
    nameOf: (d) => (d.kind === 'family' ? d.head.name ?? d.head.sku ?? 'this product' : d.row.name ?? d.row.sku),
  })
  const shown = tree.data
  const toggleRow = tree.toggle
  // A send to Amazon is one press here ("Send 25 units" makes the draft and opens it).
  const sendHeld = !authed || has('inbound.manage') ? null : NO_PERMISSION
  const onSendFailed = useCallback((words: string) => toast(words, 'warning'), [toast])
  const sendNeed = useSendNeed(onSendFailed)
  const verbs: DeskVerbs = { windowHref: hrefFor, tree: tree.control, sendHeld, onSendFailed }
  const verbsRef = useRef<DeskVerbs>(verbs)
  verbsRef.current = verbs
  const columnDefs = useMemo(() => deskColumns(verbsRef), [sendHeld]) // eslint-disable-line react-hooks/exhaustive-deps -- its cells read the ref
  const apiRef = useRef<GridApi<DeskRow> | null>(null)
  const ticks = useTreeTicks<DeskRow>(
    useMemo(() => shown.map((d) => ({ id: d.id, leaves: d.kind === 'family' ? d.members.map((m) => m.productId) : d.child ? [] : [d.id] })), [shown]),
    useMemo(() => new Set(rows.map((r) => r.productId)), [rows]),
  )
  const selected = useMemo(() => rows.filter((r) => ticks.ticked.has(r.productId)), [rows, ticks.ticked])
  const clearTicks = ticks.clear
  const listKey = query.replace(/(^|&)(sku|tab)=[^&]*/g, '')
  useEffect(() => { clearTicks() }, [listKey, narrow, clearTicks])

  // ── Saved views (the server's default view applies on load; a link's own filters win) ──
  const landing = useRef(query)
  const appliedOnce = useRef(false)
  const gridState = useGridState<ViewState>({
    surface: 'replenishment-supply-desk',
    baseUrl: getBackendUrl(),
    getPageState: () => { const { levels, where, actsIn, brands, sort, pageSize } = stateRef.current; return { levels, where, actsIn, brands, sort, pageSize } },
    applyPageState: (v) => {
      const first = !appliedOnce.current
      appliedOnce.current = true
      if (first && addressHasDeskKeys(landing.current)) return
      setState((q) => ({
        ...q,
        levels: AT_RISK_LEVELS.filter((l) => (v?.levels ?? []).includes(l)),
        where: v?.where && (WHERE_LANES as readonly string[]).includes(v.where) ? v.where : null,
        // A view saved before these two filters has none of them.
        actsIn: SUPPLY_PAGES.filter((p) => (v?.actsIn ?? []).includes(p)),
        brands: (v?.brands ?? []).filter((b) => typeof b === 'string'),
        sort: SORT_CHOICES.some((c) => c.value === v?.sort) ? (v!.sort as DeskSort) : DEFAULT_DESK.sort,
        pageSize: typeof v?.pageSize === 'number' ? v.pageSize : q.pageSize,
        page: 1,
      }))
    },
    persistKeys: ['columnVisibility', 'columnOrder', 'columnSizing'],
  })
  const bindState = useRef(gridState.bind)
  bindState.current = gridState.bind
  const [visible, setVisible] = useState<string[]>(DEFAULT_VISIBLE)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const bindTicks = ticks.bind
  const onGridReady = useCallback((e: GridReadyEvent<DeskRow>) => {
    apiRef.current = e.api
    bindState.current(e.api)
    setVisible((e.api.getAllGridColumns() ?? []).filter((c) => c.isVisible()).map((c) => c.getColId()))
    bindTicks(e.api)
  }, [bindTicks])
  const onColumns = useCallback((next: string[]) => {
    setVisible(next)
    const api = apiRef.current
    if (!api) return
    const ids = COLUMN_SPECS.map((c) => c.key as string)
    api.applyColumnState({ state: [...next, ...ids.filter((id) => !next.includes(id))].map((colId) => ({ colId, hide: !next.includes(colId) })), applyOrder: true })
  }, [])
  const onRowClicked = useCallback<NonNullable<NexusGridProps<DeskRow>['onRowClicked']>>((e) => {
    const target = (e.event?.target ?? null) as HTMLElement | null
    if (target?.closest?.('a, button, input, [role="dialog"], .ag-selection-checkbox')) return
    if (e.data?.kind === 'family') toggleRow(e.data)
    else if (e.data) router.replace(hrefFor(e.data.row.sku), { scroll: false })
  }, [router, hrefFor, toggleRow])

  // ── Search (typed words reach the address after a pause) ──
  const [searchDraft, setSearchDraft] = useState(state.q)
  const searchRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => { setSearchDraft(state.q) }, [state.q])
  useEffect(() => {
    if (searchDraft === stateRef.current.q) return
    const t = setTimeout(() => setState((q) => ({ ...q, q: searchDraft, page: 1 })), 250)
    return () => clearTimeout(t)
  }, [searchDraft, setState])

  const toggleLevel = useCallback((level: string | null) => setState((q) => {
    if (!level) return { ...q, levels: [], page: 1 }
    const l = level as AtRiskLevel
    return { ...q, levels: q.levels.includes(l) ? q.levels.filter((x) => x !== l) : AT_RISK_LEVELS.filter((x) => x === l || q.levels.includes(x)), page: 1 }
  }), [setState])
  const setWhere = useCallback((where: SupplyWhich | null) => setState((q) => ({ ...q, where, page: 1 })), [setState])
  const clearAll = useCallback(() => { setSearchDraft(''); setState((q) => ({ ...DEFAULT_DESK, sort: q.sort, pageSize: q.pageSize })) }, [setState])

  // ── Keys (one "?" in the footer lists them) ──
  const hostRef = useRef<HTMLDivElement | null>(null)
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
  const focusedRow = useCallback((): DeskRow | null => {
    const i = apiRef.current?.getFocusedCell()?.rowIndex
    return i == null ? null : shown[i] ?? null
  }, [shown])
  const windowOpen = new URLSearchParams(query).has('sku')
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'Enter', label: 'Open the SKU', run: () => { const d = focusedRow(); if (d?.kind === 'family') toggleRow(d); else if (d) router.replace(hrefFor(d.row.sku), { scroll: false }) } },
    {
      key: 'o', label: 'Send to Amazon, or open the page that acts', run: () => {
        const d = focusedRow()
        if (d?.kind !== 'sku') return
        const send = sendPress(d.row)
        if (!send) { if (d.row.next.href) router.push(d.row.next.href) } else if (sendHeld) toast(sendHeld, 'info')
        else void sendNeed.press(send)
      },
    },
    ...AT_RISK_LEVELS.map((l, i) => ({ key: String(i + 1), label: `${SUPPLY_LABELS.levels[l]} only`, run: () => toggleLevel(l) })),
    { key: '0', label: 'Every level at risk', run: () => toggleLevel(null) },
    { key: 'r', label: 'Refresh', run: refresh },
  ]
  const hints = useGridShortcuts(hostRef, shortcuts, { enabled: !narrow && !windowOpen, fromPage: true })
  const keyHints = useMemo(() => keyHintWords(hints, ['1', '2', '3']), [hints])

  // ── Export: the ticked rows, else every matching row (read again, 200 a page) ──
  const [exporting, setExporting] = useState(false)
  const exportCsv = useCallback(async () => {
    if (selected.length) {
      downloadCsv(csvFileName('supply-desk', { filtered: true }), deskCsv(selected))
      toast(`${selected.length} ${selected.length === 1 ? 'SKU' : 'SKUs'} exported.`, 'success')
      return
    }
    setExporting(true)
    try {
      const all: SupplyStatus[] = []
      for (let page = 1; all.length < EXPORT_MAX; page += 1) {
        const res = await fetch(`${getBackendUrl()}${deskListUrl({ ...stateRef.current, page, pageSize: 200 })}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const body = (await res.json()) as SupplyListAnswer
        all.push(...body.rows)
        if (body.rows.length < 200 || all.length >= body.total) break
      }
      downloadCsv(csvFileName('supply-desk', { filtered: hasFilters(stateRef.current) }), deskCsv(all.slice(0, EXPORT_MAX)))
      toast(`${Math.min(all.length, EXPORT_MAX)} ${all.length === 1 ? 'SKU' : 'SKUs'} exported.`, 'success')
    } catch (err) {
      toast(`Nothing was exported: the supply list did not answer (${err instanceof Error ? err.message : 'no answer'}).`, 'danger')
    } finally {
      setExporting(false)
    }
  }, [selected, toast])

  // ── Filters ──
  const dimensions: FilterDimension[] = [
    {
      key: 'level', label: 'Level', kind: 'multiselect', allLabel: 'Every level at risk', value: state.levels,
      options: AT_RISK_LEVELS.map((l) => ({ value: l, label: SUPPLY_LABELS.levels[l], count: answer ? answer.counts[l] ?? 0 : undefined })),
      onChange: (next) => setState((q) => ({ ...q, levels: AT_RISK_LEVELS.filter((l) => next.includes(l)), page: 1 })),
    },
    {
      key: 'where', label: 'Where', kind: 'select', value: state.where ?? '',
      options: whereChips(whereCounts).map((c) => ({ value: c.value ?? '', label: c.label, ...(c.count != null ? { count: c.count } : {}) })),
      onChange: (next) => setWhere((WHERE_LANES as readonly string[]).includes(next) ? (next as SupplyWhich) : null),
    },
    {
      key: 'actsIn', label: 'Acts in', kind: 'multiselect', allLabel: 'Every page', value: state.actsIn, options: actsInOptions(cards),
      onChange: (next) => setState((q) => ({ ...q, actsIn: SUPPLY_PAGES.filter((p) => next.includes(p)), page: 1 })),
    },
    {
      key: 'brand', label: 'Brand', kind: 'multiselect', allLabel: 'Every brand', searchable: true, value: state.brands, options: brandOptions(answer?.brands, state.brands),
      onChange: (next) => setState((q) => ({ ...q, brands: [...next], page: 1 })),
    },
  ]
  const sortChip = {
    options: SORT_CHOICES.map((c) => ({ ...c })),
    value: state.sort,
    onChange: (next: string) => setState((q) => ({ ...q, sort: (SORT_CHOICES.find((c) => c.value === next)?.value ?? 'level'), page: 1 })),
  }
  const activeCount = (state.levels.length ? 1 : 0) + (state.where ? 1 : 0) + (state.actsIn.length ? 1 : 0) + (state.brands.length ? 1 : 0) + (state.q ? 1 : 0)

  // ── Pieces ──
  const readFailed = <ReadError thing="the supply status" error={list.error} shown={false} onRetry={refresh} reading={list.loading} />
  const emptyState = read === 'empty' ? (
    <EmptyState icon={<Inbox size={20} aria-hidden />} title="Nothing at risk" description="Every SKU has enough cover, own and at Amazon. Nexus checks again with every sale and every delivery." />
  ) : read === 'filtered-empty' ? (
    <EmptyState title="No SKU at risk matches" description="Clear a filter or the search to see more." action={<Button size="sm" onClick={clearAll}>Clear filters</Button>} />
  ) : null
  const noRowsParams = useMemo(() => ({ title: 'No SKU at risk matches', message: 'Clear a filter or the search to see more.', action: { label: 'Clear filters', onClick: clearAll } }), [clearAll])
  const warnings = answer?.warnings ?? []
  const banners = (
    <>
      {answer && list.error && <RefreshFailedBanner thing="the supply status" error={list.error} at={list.lastFetchedAt} onRetry={refresh} reading={list.loading} />}
      {warnings.length > 0 && (
        <Banner tone="warning" title={`Part of the supply status was not read: ${warnings.map((w) => w.message).join(' · ')}`} />
      )}
    </>
  )

  const ladderSummary = summary.total == null ? (list.error ? 'Not read' : 'Reading…') : (
    <>
      <b>{summary.total.toLocaleString('en-GB')}</b> SKUs
      {summary.outOrCritical ? <> · <span className={s.lateText}>{summary.outOrCritical} out or critical</span></> : null}
      {summary.lanes && <> · {summary.lanes}</>}
    </>
  )
  const ladder = (
    <SupplyLadderBar
      counts={answer?.counts ?? {}}
      levels={AT_RISK_LEVELS}
      label="At risk"
      title="At risk"
      summary={ladderSummary}
      selected={state.levels}
      onSelect={toggleLevel}
      status={answer ? 'ready' : list.error ? 'failed' : 'loading'}
      size="sm"
      phone={narrow ? 'grid' : undefined}
    />
  )
  const chips = (
    <div className={s.where} role="group" aria-label="Where">
      <span className={s.whereLabel} aria-hidden>Where</span>
      {whereChips(whereCounts).map((c) => {
        const pressed = state.where === c.value
        return (
          <Button key={c.label} size="sm" touch={narrow} active={pressed} aria-pressed={pressed} onClick={() => setWhere(c.value)}>
            {c.label}{c.count != null && <span className={s.chipCount}>{c.count}</span>}
          </Button>
        )
      })}
    </div>
  )
  const liveNote = <LiveNote updatedAt={list.lastFetchedAt} live={inbound.connected} failed={!!list.error} reading={list.loading} onRefresh={narrow ? undefined : refresh} pollSeconds={60} />
  const headActions = narrow ? (
    <>
      <Button size="sm" touch aria-label="Refresh" title="Refresh" onClick={refresh} heldReason={list.loading ? 'Reading…' : null}><RefreshCw size={16} aria-hidden /></Button>
      <Button size="sm" touch asChild><Link href="/fulfillment/outbound/fba?view=skus" aria-label="Send to FBA" title="Send to FBA"><Truck size={16} aria-hidden /></Link></Button>
    </>
  ) : (
    <span className={s.headActions}>
      {liveNote}
      <Button size="sm" asChild><Link href="/fulfillment/outbound/fba?view=skus"><Truck size={13} aria-hidden /> Send to FBA</Link></Button>
      <Button size="sm" asChild><Link href="/fulfillment/replenishment/suppliers"><Users size={13} aria-hidden /> Suppliers</Link></Button>
    </span>
  )

  if (authed && !canView) {
    return (
      <ReplFrame kind="sheet" title={TITLE} subtitle={SUBTITLE}>
        <div className={s.above}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const footer = (hintsOn: boolean) => (
    <AreaGridFooter
      offset={(state.page - 1) * state.pageSize}
      pageSize={state.pageSize}
      total={answer ? answer.total : null}
      onPage={(o) => setState((q) => ({ ...q, page: Math.floor(o / q.pageSize) + 1 }))}
      onPageSize={(n) => setState((q) => ({ ...q, pageSize: n, page: 1 }))}
      hints={hintsOn ? keyHints : undefined}
    />
  )

  // ── Phone (≤ 760 px, board X20) ──
  if (narrow) {
    const line = pageCardsLine(cards)
    return (
      <ReplFrame kind="sheet" title={TITLE} actions={headActions}>
        <div className={s.phone}>
          {banners}
          {ladder}
          {chips}
          {line && <p className={s.byPage}><b>By the page that acts</b> · {line}</p>}
          <GridCardList<DeskRow>
            touch
            label="SKUs at risk"
            rows={read === 'failed' ? [] : answer ? tree.list : null}
            rowId={rowIdOf}
            tree={tree.cardTree}
            photo={photoOf}
            columns={CARD_COLUMNS}
            fields={cardFields(hrefFor, sendHeld, onSendFailed)}
            search={<Input ref={searchRef} type="search" touch fieldClassName={s.phoneSearch} aria-label="Search SKU or title" placeholder="SKU, title" leadingIcon={<Search size={15} aria-hidden />} value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} />}
            tools={<FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={activeCount ? clearAll : undefined} activeCount={activeCount} />}
            state={read === 'failed' ? readFailed : emptyState}
            linkAs={Link}
          />
          {answer && answer.total > 0 && <p className={s.cardsNote}>{shownWords(Math.min(answer.total, (state.page - 1) * state.pageSize + rows.length), answer.total)}</p>}
          {answer && answer.total > state.pageSize && footer(false)}
        </div>
      </ReplFrame>
    )
  }

  // ── Desktop (board X19) ──
  const count = selected.length
    ? `${selected.length} ${selected.length === 1 ? 'SKU' : 'SKUs'} ticked`
    : read === 'failed' ? 'Not read' : answer ? `${answer.total.toLocaleString('en-GB')} at risk` : 'Reading…'
  return (
    <ReplFrame kind="sheet" title={TITLE} subtitle={SUBTITLE} actions={headActions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          {banners}
          <div className={s.riskRow}>
            {ladder}
            {chips}
          </div>
          <MetricStrip
            size="sm"
            linkAs={Link}
            metrics={cards.map((c) => {
              const Icon = PAGE_ICON[c.page]
              return {
                label: <span className={s.cardLabel}><Icon size={14} aria-hidden /> {c.name}</span>,
                value: c.count == null ? '—' : <>{c.count} <span className={s.cardWords}>{c.words}</span></>,
                hint: c.out == null ? undefined : c.out > 0 ? <span className={s.lateText}>{c.out} out</span> : 'none out',
                href: c.href,
              }
            })}
          />
        </div>

        <GridCard
          dock
          toolbar={(
            <GridToolbar
              count={count}
              right={(
                <AreaToolbarEnd
                  views={gridState}
                  columns={COLUMN_SPECS.map((c) => ({ ...c }))}
                  defaultVisible={DEFAULT_VISIBLE}
                  visible={visible}
                  onColumns={onColumns}
                  density={density}
                  onDensity={setDensity}
                  onExport={() => void exportCsv()}
                  exportHeldReason={exporting ? 'Exporting…' : !answer || answer.total === 0 ? 'No rows to export' : null}
                />
              )}
            >
              <span className={s.search}>
                <Input ref={searchRef} size="sm" type="search" fieldClassName={s.searchField} aria-label="Search SKU or title" placeholder="SKU, title" leadingIcon={<Search size={13} aria-hidden />} value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} />
              </span>
              <FilterBar layout="chips" dimensions={dimensions} sort={sortChip} onClear={activeCount ? clearAll : undefined} activeCount={activeCount} />
            </GridToolbar>
          )}
          footer={read === 'failed' ? undefined : footer(true)}
        >
          {read === 'failed' ? readFailed : read === 'empty' ? emptyState : (
            <GridDensityProvider value={density}>
              <NexusGrid<DeskRow>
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
    </ReplFrame>
  )
}

// ── The phone card (X20): photo, name, SKU; the level at its head; cover, pipeline, next step; the page that acts at its foot ──

const CARD_COLUMNS: ColDef<DeskRow>[] = [
  { colId: 'name', headerName: 'Product', valueGetter: (p) => (p.data ? (p.data.kind === 'family' ? p.data.head.name ?? p.data.head.sku : p.data.row.name ?? p.data.row.sku) : '') },
  { colId: 'level', headerName: 'Level' },
  { colId: 'sku', headerName: 'SKU' },
  { colId: 'cover', headerName: 'Cover' },
  { colId: 'pipeline', headerName: 'On the way' },
  { colId: 'next', headerName: 'Next step' },
  { colId: 'action', headerName: 'Acts in' },
]
const photoOf = (d: DeskRow) => ({ src: d.kind === 'family' ? d.head.thumbnailUrl ?? d.members[0]?.thumbnailUrl ?? null : d.row.thumbnailUrl ?? d.parentPhoto })
const levelPill = (d: DeskRow) => { const r = shownSize(d); return <SupplyLevelPill level={r.level} title={r.rule} /> }

function cardFields(hrefFor: (sku: string) => string, sendHeld: string | null, onSendFailed: (words: string) => void) {
  return {
    name: {
      role: 'title' as const,
      draw: (d: DeskRow) => (d.kind === 'family' ? <b>{d.head.name ?? d.head.sku}</b> : <Link href={hrefFor(d.row.sku)} scroll={false} className="nds-cardlist-link">{d.row.name ?? d.row.sku}</Link>),
    },
    // The state is an `aside`, not `cardMeta`: that one cut it ("O…"); an aside goes under a long name as a whole.
    level: { role: 'aside' as const, draw: levelPill },
    sku: {
      role: 'subtitle' as const,
      draw: (d: DeskRow) => (d.kind === 'family' ? <span className={s.cardLine}>{d.head.sku && <SkuTag>{d.head.sku}</SkuTag>}<span>{worstWords(d)}</span></span> : <SkuTag>{d.row.sku}</SkuTag>),
    },
    cover: {
      role: 'field' as const,
      draw: (d: DeskRow) => {
        const r = shownSize(d)
        return <span className={s.cardLine}>{supplyCoverText(r, SUPPLY_LABELS)} <Tag tone="neutral" title={SUPPLY_LABELS.whereTitle[r.where.which]}>{SUPPLY_LABELS.where[r.where.which]}</Tag></span>
      },
    },
    pipeline: { role: 'field' as const, draw: (d: DeskRow) => <SupplyDots dots={supplyDots(shownSize(d))} /> },
    next: { role: 'field' as const, draw: (d: DeskRow) => <NextWords status={shownSize(d)} /> },
    action: {
      role: 'footer' as const,
      draw: (d: DeskRow) => {
        if (d.kind === 'family') return null
        const send = sendPress(d.row)
        if (send) return <SendNeedButton {...send} heldReason={sendHeld} onFailed={onSendFailed} phone block />
        const page = actsInWords(d.row)
        if (page && d.row.next.href) return <Button touch block asChild><Link href={d.row.next.href}>Open {page}</Link></Button>
        return <span className={s.cardSub}>{d.row.next.waits ? 'Waits' : 'Nothing to do'} · {d.row.rule}</span>
      },
    },
  }
}
