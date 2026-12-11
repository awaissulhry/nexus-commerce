'use client'

/**
 * Outbound › FBA shipments (`/fulfillment/outbound/fba`, plan U9; boards O25FbaShipments, O25FbaShipmentsPhone): every
 * product's FBA drafts and shipments to Amazon in one list.
 *
 *   header        FBA automation · FNSKU labels · New draft      (phone: FBA automation)
 *   above         the last press's notice · R-4 "Amazon FBA lives in three places" → FBA stock, FBA restock ·
 *                 the tabs Drafts · In progress · Done with the server's counts
 *   card          GridCard: the count; Name · To · From · SKUs · Units · Boxes · Status · Updated · Action (Open, FNSKU
 *                 labels on a plan ready to ship); the pager with the ONE key hint. Phone (< 720 px): the DS card list.
 *   keys          j / k walk the rows from anywhere on the page (the first press takes the first row), Enter opens it;
 *                 1–3 pick a tab
 *   window        `?plan=<id>&tab=` opens the plan's DetailModal (`FbaPlanModal`); J / K walk the tab's rows; Esc and
 *                 Close give the focus back to the row's Open button
 *   New draft     `NewDraftModal`: From, To and the SKUs; the draft opens on its SKUs tab
 *
 * Everything shown is in the address (`?view=&page=&plan=&tab=`). Live: the server's plan event re-reads the tab and the
 * open plan (coalesced); while the job moves a plan the tab is read every 8 s. Reads GET /api/fba/inbound/plans
 * (`inbound.manage`); a person without it sees the list's refusal and held buttons.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Barcode, ListChecks, Package, Plus } from 'lucide-react'
import { useSearchParams } from 'next/navigation'

import { FBA_PLAN_VIEWS, type FbaPlanListView, type FbaPlanView } from '@nexus/shared/fba-send'

import { Banner, EmptyState, Tabs, useNarrow } from '@/design-system/components'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridLoadingOverlay, GridPager, GridSheetFooter, IdentityCell, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import type { DetailNav } from '@/design-system/patterns'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Pill } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'

import { FBA_ROUTES, isFbaPlanEvent, isRunning, readOnePlanAnswer, readPlanListAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { OutboundFrame } from '../_shell/OutboundShell'
import { outboundHref } from '../_lib/outboundRoutes'
import { FbaPlanModal } from './FbaPlanModal'
import { NewDraftModal } from './NewDraftModal'
import {
  EMPTY, KEY_HINTS, NOTICES, NO_PERMISSION, PAGE_COPY, PAGE_SIZE, R4, automationLink, cardPlace, countWords, cursorWalk, defaultView,
  fnskuHref, pageCountOf, parseFbaParams, shipmentRow, tabLabel, withFbaParams, type FbaParams, type Notice, type ShipmentRow,
} from './fbaShipments'
import s from './fbaShipments.module.css'

const FBA_PATH = outboundHref('fbaShipments')
const LIVE_DEBOUNCE_MS = 400
const RUNNING_POLL_MS = 8_000

/** The row's Open button (grid or card): where the plan's window gives the focus back. */
const openButton = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-fba-open="${CSS.escape(id)}"]`)

interface Row { plan: FbaPlanView; row: ShipmentRow }
const ROW_ID: NonNullable<NexusGridProps<Row>['getRowId']> = (p) => p.data.plan.id

interface Loaded {
  key: string
  plans: FbaPlanView[]
  counts: Record<FbaPlanListView, number> | null
  error: string | null
  status: number | null
}

/* ── cells ────────────────────────────────────────────────────────────────────────────────────── */

interface RowVerbs { open: (id: string) => void }
type Cell = ICellRendererParams<Row> & { verbs: RefObject<RowVerbs> }

const NameCell = memo(function NameCell({ data, verbs }: Cell) {
  if (!data) return null
  return (
    <IdentityCell
      noImage
      title={<Button size="sm" variant="link" inline onClick={() => verbs.current?.open(data.plan.id)}>{data.row.name}</Button>}
      sub={data.row.conf === '—' ? undefined : <span className="nds-cell-sku">{data.row.conf}</span>}
    />
  )
})

const ToCell = memo(function ToCell({ data }: Cell) {
  if (!data) return null
  // No shipment yet (no FC): no second line, rather than a lone dash under the market.
  return <IdentityCell noImage title={data.row.to} sub={data.row.fc === '—' ? undefined : <span>{data.row.fc}</span>} />
})

const StatusCell = memo(function StatusCell({ data }: Cell) {
  if (!data) return null
  return <Pill tone={data.row.tone} dot={data.row.dot} title={data.row.why ?? undefined}>{data.row.status}</Pill>
})

function ActionCell({ data, verbs }: Cell) {
  if (!data) return null
  return (
    <span className={s.actions}>
      <Button size="sm" data-fba-open={data.plan.id} onClick={() => verbs.current?.open(data.plan.id)}>{PAGE_COPY.open}</Button>
      {data.row.labels && (
        <Button size="sm" asChild><Link href={fnskuHref(data.plan.id)}><Barcode size={13} aria-hidden /> {PAGE_COPY.fnsku}</Link></Button>
      )}
    </span>
  )
}

function columns(verbs: RefObject<RowVerbs>): ColDef<Row>[] {
  const params = { verbs }
  const fixed = { sortable: false, suppressHeaderMenuButton: true } as const
  const num = (colId: 'skus' | 'units' | 'boxes', headerName: string): ColDef<Row> => ({
    colId, headerName, ...fixed, type: 'rightAligned', minWidth: 80, width: 90,
    valueGetter: (p) => (p.data ? (colId === 'boxes' ? p.data.row.boxes : p.data.row[colId].toLocaleString('en-GB')) : ''),
  })
  return [
    { colId: 'name', headerName: PAGE_COPY.columns.name, ...fixed, valueGetter: (p) => p.data?.row.name ?? '', cellRenderer: NameCell, cellRendererParams: params, minWidth: 240, flex: 1.4, lockPosition: 'left' },
    { colId: 'to', headerName: PAGE_COPY.columns.to, ...fixed, valueGetter: (p) => p.data?.row.to ?? '', cellRenderer: ToCell, cellRendererParams: params, minWidth: 140, flex: 0.7 },
    { colId: 'from', headerName: PAGE_COPY.columns.from, ...fixed, valueGetter: (p) => p.data?.row.from ?? '', minWidth: 110, flex: 0.5 },
    num('skus', PAGE_COPY.columns.skus),
    num('units', PAGE_COPY.columns.units),
    num('boxes', PAGE_COPY.columns.boxes),
    { colId: 'status', headerName: PAGE_COPY.columns.status, ...fixed, valueGetter: (p) => p.data?.row.status ?? '', cellRenderer: StatusCell, cellRendererParams: params, minWidth: 160, width: 170 },
    { colId: 'updated', headerName: PAGE_COPY.columns.updated, ...fixed, valueGetter: (p) => p.data?.row.updated ?? '', minWidth: 120, width: 130, cellClass: 'nds-cell-date' },
    { colId: 'action', headerName: PAGE_COPY.columns.action, ...fixed, cellRenderer: ActionCell, cellRendererParams: params, minWidth: 210, width: 220, resizable: false },
  ]
}

/** The phone card's parts, in the board's order: the name, the status aside, then the lines. */
const CARD_COLUMNS: ColDef<Row>[] = [
  { colId: 'name', headerName: 'Name', valueGetter: (p) => p.data?.row.name ?? '' },
  { colId: 'status', headerName: 'Status' },
  { colId: 'place', headerName: 'To' },
  { colId: 'size', headerName: 'Size' },
  { colId: 'action', headerName: 'Action' },
]

/* ── the page ─────────────────────────────────────────────────────────────────────────────────── */

export default function FbaShipmentsClient() {
  useListingEvents()
  const router = useRouter()
  const search = useSearchParams()
  const { status: authStatus, has } = useAuth()
  const canManage = authStatus !== 'authed' || has('inbound.manage')
  const held = canManage ? null : NO_PERMISSION

  // ── The address is the state ──
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseFbaParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const go = useCallback((change: Partial<FbaParams>) => {
    router.replace(`${FBA_PATH}${withFbaParams(queryRef.current, change)}`, { scroll: false })
  }, [router])

  // ── The list: one tab, one page (the API pages by cursor; the cursors met are kept per tab) ──
  const [list, setList] = useState<Loaded | null>(null)
  const view: FbaPlanListView = state.view ?? (list?.counts ? defaultView(list.counts) : 'drafts')
  const readKey = `${view}|${state.page}`
  const readKeyRef = useRef({ key: readKey, view, page: state.page })
  readKeyRef.current = { key: readKey, view, page: state.page }
  const cursors = useRef<Partial<Record<FbaPlanListView, Array<string | null>>>>({})
  const abort = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    const { key, view: v, page } = readKeyRef.current
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const known = (cursors.current[v] ??= [null])
    try {
      let { readPage, cursor } = cursorWalk(known, page)
      for (;;) {
        let res: Response
        try { res = await fetch(`${getBackendUrl()}${FBA_ROUTES.list(v, cursor, PAGE_SIZE)}`, { cache: 'no-store', signal: controller.signal }) } catch (e) {
          if (controller.signal.aborted) return
          throw new Error(e instanceof Error ? e.message : 'No answer from the server.')
        }
        const body = await res.json().catch(() => null)
        if (controller.signal.aborted) return
        if (!res.ok) {
          const status = res.status
          setList((prev) => ({ key, plans: prev?.key === key ? prev.plans : [], counts: prev?.counts ?? null, error: readPlanError(body, status), status }))
          return
        }
        const answer = readPlanListAnswer(res.status, body)
        known[readPage] = answer.next
        if (readPage >= page || !answer.next) {
          setList({ key, plans: answer.plans, counts: answer.counts, error: null, status: res.status })
          return
        }
        readPage += 1
        cursor = answer.next
      }
    } catch (e) {
      if (controller.signal.aborted) return
      const error = e instanceof Error ? e.message : String(e)
      setList((prev) => ({ key, plans: prev?.key === key ? prev.plans : [], counts: prev?.counts ?? null, error, status: null }))
    }
  }, [])
  useEffect(() => { void load() }, [readKey, load])
  useEffect(() => () => abort.current?.abort(), [])

  const current = list && list.key === readKey ? list : null
  const answered = !!current && !current.error
  const failed = !!current?.error && current.plans.length === 0
  const forbidden = current?.status === 403
  const rows = useMemo<Row[]>(() => (current?.plans ?? []).map((plan) => ({ plan, row: shipmentRow(plan) })), [current])
  const total = current?.counts?.[view] ?? rows.length
  const pageCount = pageCountOf(current?.counts?.[view])

  // ── The open plan: read fresh (`GET /plans/:id`); the list's copy shows while it is read ──
  const [detail, setDetail] = useState<{ id: string; plan: FbaPlanView | null; error: string | null } | null>(null)
  const detailSeq = useRef(0)
  const readPlan = useCallback(async (id: string) => {
    const mine = ++detailSeq.current
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}${FBA_ROUTES.plan(id)}`, { cache: 'no-store' }) } catch { throw new Error('No answer from the server.') }
      const plan = readOnePlanAnswer(res.status, await res.json().catch(() => null))
      if (mine !== detailSeq.current) return
      setDetail({ id, plan, error: plan ? null : PAGE_COPY.notHere })
    } catch (e) {
      if (mine !== detailSeq.current) return
      setDetail((prev) => ({ id, plan: prev?.id === id ? prev.plan : null, error: e instanceof Error ? e.message : String(e) }))
    }
  }, [])
  useEffect(() => {
    if (!state.plan) { setDetail(null); return }
    setDetail((prev) => (prev?.id === state.plan ? prev : { id: state.plan!, plan: null, error: null }))
    void readPlan(state.plan)
  }, [state.plan, readPlan])
  const shownPlan = detail?.plan ?? rows.find((r) => r.plan.id === state.plan)?.plan ?? null

  // ── Live: a plan event re-reads the tab and the open plan (coalesced); a running plan every 8 s ──
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const planRef = useRef(state.plan)
  planRef.current = state.plan
  const reload = useCallback(() => {
    if (debounce.current) return
    debounce.current = setTimeout(() => {
      debounce.current = null
      void load()
      if (planRef.current) void readPlan(planRef.current)
    }, LIVE_DEBOUNCE_MS)
  }, [load, readPlan])
  useInvalidationChannel('inventory.stock_changed', (event) => { if (isFbaPlanEvent(event)) reload() })
  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current) }, [])
  const running = rows.some((r) => isRunning(r.plan.status)) || (!!shownPlan && isRunning(shownPlan.status))
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => { if (document.visibilityState === 'visible') reload() }, RUNNING_POLL_MS)
    return () => clearInterval(t)
  }, [running, reload])

  // ── Notices, New draft ──
  const [notice, setNotice] = useState<Notice | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const onCreated = useCallback((planId: string, skus: number) => {
    setNewOpen(false)
    setNotice(NOTICES.created(skus))
    cursors.current = {}
    // Drafts, with the draft open on its SKUs tab (a tab change alone drops `plan`: one address for both).
    const drafts = withFbaParams(queryRef.current, { view: 'drafts' }).replace(/^\?/, '')
    router.replace(`${FBA_PATH}${withFbaParams(drafts, { plan: planId, tab: 'skus' })}`, { scroll: false })
    reload()
  }, [router, reload])

  // ── The window ──
  const open = useCallback((id: string) => { setNotice(null); go({ plan: id, tab: 'overview' }) }, [go])
  const verbsRef = useRef<RowVerbs>({ open })
  verbsRef.current = { open }
  const columnDefs = useMemo(() => columns(verbsRef), [])
  const lastOpen = useRef<string | null>(null)
  if (state.plan) lastOpen.current = state.plan
  const ids = useMemo(() => rows.map((r) => r.plan.id), [rows])
  const nav: DetailNav = {
    ids,
    current: state.plan ?? '',
    onGo: (id) => go({ plan: id }),
    noun: 'shipment',
    offset: (state.page - 1) * PAGE_SIZE,
    total,
  }
  const close = useCallback(() => go({ plan: null }), [go])
  const returnFocusTo = useCallback(() => (lastOpen.current ? openButton(lastOpen.current) : null), [])
  // A press's answer wins over any read still on its way: each bumps the read sequence, so an older poll's answer is
  // dropped instead of painting the plan as it was before the press.
  const applied = useCallback((plan: FbaPlanView) => {
    detailSeq.current += 1
    setDetail({ id: plan.id, plan, error: null })
    cursors.current = {}
    reload()
  }, [reload])
  const changed = useCallback(() => { detailSeq.current += 1; cursors.current = {}; reload() }, [reload])
  const gone = useCallback(() => { detailSeq.current += 1; cursors.current = {}; close(); reload() }, [close, reload])

  // ── Keys (the ONE info icon by the pager lists them) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const apiRef = useRef<GridApi<Row> | null>(null)
  const onGridReady = useCallback((e: GridReadyEvent<Row>) => { apiRef.current = e.api }, [])
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'name')
  }, [liveApi])
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    {
      key: 'Enter', label: 'Open the shipment',
      run: () => {
        const api = liveApi()
        const cell = api?.getFocusedCell()
        const row = cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data : null
        if (row) open(row.plan.id)
      },
    },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !state.plan && !newOpen, fromPage: true })
  // 1–3 pick a tab, and j / k take the grid's rows, from anywhere on the page as soon as it has loaded (not only once
  // the grid has the focus — the hint promises them on a fresh load): never while a window is open, while typing, or
  // with a modifier. Inside the page's host `useGridShortcuts` already answers j / k / Enter, so they are left to it there.
  const tabKeysOn = !state.plan && !newOpen
  useEffect(() => {
    if (!tabKeysOn) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      if (typingIn(event.target)) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      if (event.target instanceof Element && event.target.closest('[role="menu"],[role="listbox"],[role="combobox"]')) return
      const step = event.key === 'j' ? 1 : event.key === 'k' ? -1 : 0
      if (step !== 0) {
        if (event.target instanceof Node && hostRef.current?.contains(event.target)) return
        if (!liveApi()) return
        event.preventDefault()
        moveFocus(step)
        return
      }
      const index = tabKeyIndex(event.key)
      if (index === null) return
      event.preventDefault()
      go({ view: FBA_PLAN_VIEWS[index] })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [tabKeysOn, go, liveApi, moveFocus])

  // ── Render ──
  const phone = useCardList()
  const narrow = useNarrow()
  const automation = automationLink()
  const automationButton = automation.href
    ? <Button size="sm" asChild><Link href={automation.href}><ListChecks size={13} aria-hidden /> {PAGE_COPY.automation}</Link></Button>
    : <Button size="sm" heldReason={automation.held}><ListChecks size={13} aria-hidden /> {PAGE_COPY.automation}</Button>
  const tabs = FBA_PLAN_VIEWS.map((v) => ({ id: v, label: tabLabel(v), count: current?.counts ? current.counts[v] : null }))
  const empty = EMPTY[view]
  const emptyCard = (
    <EmptyState
      icon={<Package size={20} aria-hidden />}
      title={empty.title}
      description={view === 'drafts' ? <>{empty.description}<br />Let a rule make drafts → {automation.href ? <Link className="nds-cell-title-link" href={automation.href}>{PAGE_COPY.automation}</Link> : <>{PAGE_COPY.automation} (coming later)</>}</> : empty.description}
    />
  )
  const failedCard = (
    <EmptyState
      title={forbidden ? 'You cannot see FBA shipments' : PAGE_COPY.readFailed}
      description={forbidden ? NO_PERMISSION : `${current?.error ?? ''} Nothing was changed.`}
      action={forbidden ? undefined : <Button size="sm" onClick={() => void load()}>Try again</Button>}
    />
  )
  const pager = (
    <GridPager
      page={state.page}
      pageCount={pageCount}
      pageSize={PAGE_SIZE}
      pageSizes={[PAGE_SIZE]}
      hidePageSize
      onPage={(page) => go({ page })}
      onPageSize={() => {}}
      count={answered ? countWords(total) : undefined}
      touch
    />
  )
  const cardFields = {
    status: { role: 'aside' as const, draw: (r: Row) => <Pill tone={r.row.tone} dot={r.row.dot}>{r.row.status}</Pill> },
    place: { role: 'subtitle' as const, draw: (r: Row) => cardPlace(r.row) },
    size: { role: 'subtitle' as const, draw: (r: Row) => <span className={s.muted}>{r.row.sizeText} · {r.row.updated}</span> },
    action: {
      role: 'subtitle' as const,
      draw: (r: Row) => (
        <span className={s.phoneActions}>
          <Button data-fba-open={r.plan.id} onClick={() => open(r.plan.id)}>{PAGE_COPY.open}</Button>
          {r.row.labels && <Button asChild><Link href={fnskuHref(r.plan.id)}>{PAGE_COPY.fnsku}</Link></Button>}
        </span>
      ),
    },
  }

  return (
    <OutboundFrame
      kind="sheet"
      title={PAGE_COPY.title}
      subtitle={PAGE_COPY.subtitle}
      actions={phone ? automationButton : (
        <>
          {automationButton}
          <Button size="sm" asChild><Link href={fnskuHref()}><Barcode size={13} aria-hidden /> {PAGE_COPY.fnsku}</Link></Button>
          <Button size="sm" variant="primary" heldReason={held} onClick={() => { setNotice(null); setNewOpen(true) }}>
            <Plus size={13} aria-hidden /> {PAGE_COPY.newDraft}
          </Button>
        </>
      )}
    >
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          <FbaAbove notice={notice} onDismiss={() => setNotice(null)} />
          {current?.error && !failed && (
            <Banner tone="warning" title={PAGE_COPY.readFailed} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
              {current.error} The rows below are from the last read.
            </Banner>
          )}
          <Tabs ariaLabel={PAGE_COPY.tabsLabel} tabs={tabs} active={view} onChange={(id) => go({ view: id as FbaPlanListView })} overflow="scroll" />
        </div>
        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            <>
              <GridCardList<Row>
                label={PAGE_COPY.tabsLabel}
                rows={failed ? [] : current ? rows : null}
                rowId={(r) => r.plan.id}
                columns={CARD_COLUMNS}
                fields={cardFields}
                count={answered ? countWords(total) : undefined}
                state={failed ? failedCard : answered && rows.length === 0 ? emptyCard : null}
                linkAs={Link}
              />
              {pageCount > 1 && pager}
            </>
          ) : (
            <GridCard
              dock
              toolbar={<GridToolbar count={answered ? countWords(total) : PAGE_COPY.tabsLabel} />}
              // The DS's one sheet footer (round 2, L2): the count, the pages (more than one only), the `?`.
              footer={(
                <GridSheetFooter
                  count={answered ? countWords(total) : null}
                  hints={narrow ? null : KEY_HINTS}
                  touch={narrow}
                  pager={{ page: state.page, pageCount, pageSize: PAGE_SIZE, pageSizes: [PAGE_SIZE], onPage: (page) => go({ page }), onPageSize: () => {} }}
                />
              )}
            >
              {failed ? failedCard : !current ? <GridLoadingOverlay rows={4} /> : rows.length === 0 ? emptyCard : (
                <NexusGrid<Row>
                  key={view}
                  fill
                  rows="media"
                  density="compact"
                  rowData={rows}
                  getRowId={ROW_ID}
                  columnDefs={columnDefs}
                  suppressCellFocus={false}
                  onGridReady={onGridReady}
                />
              )}
            </GridCard>
          )}
        </div>
      </div>

      <FbaPlanModal
        open={!!state.plan}
        plan={shownPlan}
        loading={!shownPlan && !detail?.error}
        error={!shownPlan ? detail?.error ?? null : null}
        onRetryRead={() => state.plan && void readPlan(state.plan)}
        tab={state.tab}
        onTab={(tab) => go({ tab })}
        nav={nav}
        onClose={close}
        heldReason={held}
        onApplied={applied}
        onChanged={changed}
        onGone={gone}
        onNotice={setNotice}
        returnFocusTo={returnFocusTo}
      />
      <NewDraftModal open={newOpen} heldReason={held} onClose={() => setNewOpen(false)} onCreated={onCreated} />
    </OutboundFrame>
  )
}

/** Keys 1–3 → the tab's index; anything else null. */
const tabKeyIndex = (key: string): number | null => (key === '1' || key === '2' || key === '3' ? Number(key) - 1 : null)

/** The key went to a field (a search box, a select, an editable cell): it is the person's typing, not a command. */
function typingIn(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

/** The server's sentence of a refused read. */
function readPlanError(body: unknown, status: number): string {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : null
  return typeof b?.error === 'string' ? b.error : `Nexus answered ${status}.`
}

/** Above the tabs: the last press's notice and R-4 (board O25). Exported for the markup test. */
export function FbaAbove({ notice, onDismiss }: { notice: Notice | null; onDismiss: () => void }) {
  return (
    <>
      {notice && <Banner tone={notice.tone} title={notice.title} onDismiss={onDismiss}>{notice.description}</Banner>}
      <Banner
        tone="info"
        title={R4.title}
        action={(
          <span className={s.actions}>
            <Button size="sm" asChild><Link href={R4.stock.href}>{R4.stock.label}</Link></Button>
            <Button size="sm" asChild><Link href={R4.restock.href}>{R4.restock.label}</Link></Button>
          </span>
        )}
      >
        {R4.text}
      </Banner>
    </>
  )
}
