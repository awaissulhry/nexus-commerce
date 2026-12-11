'use client'

/**
 * Outbound › FBA automation (`/fulfillment/outbound/fba/automation`, plan U12 PR 1; boards F01FbaAutoHome,
 * F01FbaAutoHomePhone, F08FbaStates). Today half only (plan D4): what Nexus knows now, live; every rule control held.
 *
 *   header   Run now (dry run) · Emergency stop · New rule — held "Coming later"         (phone: none; Dry run · Stop all
 *            under the drafts, held)
 *   above    the Today banner · the states (plans held, Restock report old, SKUs skipped, a read that failed) ·
 *            the Status card (Automation OFF, Level shown locked, FBA settings held) · the tiles Critical · High ·
 *            Reorder point (filter SKUs to send) · Drafts waiting (opens its tab) · Last run
 *   tabs     Rules (none yet: New rule held) · Drafts waiting (the drafts in FBA shipments; Review opens the draft there)
 *            · SKUs to send (every SKU at or under the reorder point; Explain opens the calculator, U12 PR 2)
 *
 * The address is the state (`?tab=&band=&market=`). Reads, all GET: /api/fulfillment/replenishment/fba (R-14, the
 * server's shared maths), /api/fulfillment/replenishment/fba-restock/status, /api/fba/inbound/plans (drafts, and the
 * plans under way for Held). A plan event re-reads the plans. Nothing on this page writes.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Barcode, Calculator, ExternalLink, Inbox, Warehouse } from 'lucide-react'
import { useSearchParams } from 'next/navigation'

import type { FbaPlanView } from '@nexus/shared/fba-send'

import { Banner, EmptyState, Tabs, useNarrow } from '@/design-system/components'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridKeyHint, GridLoadingOverlay, IdentityCell, NexusGrid, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar } from '@/design-system/patterns'
import { Button, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { useListingEvents } from '@/lib/sync/use-listing-events'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'

import { FBA_ROUTES, isFbaPlanEvent, readPlanListAnswer } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { OutboundFrame } from '../../_shell/OutboundShell'
import { outboundHref } from '../../_lib/outboundRoutes'
import { AutoActions, AutoTiles, PhoneActions, RulesEmpty, StateBanners, StatusCard, TodayBanner } from './FbaAutoParts'
import {
  AUTO_TABS, DRAFTS_EMPTY, DRAFTS_FOOT, LINKS, PAGE_COPY, READS, RULES_COUNT, RULES_FOOT, SKUS_EMPTY, SKUS_EMPTY_BAND, SKUS_FOOT,
  PLAN_PAGE, TRUNCATED, bandCounts, draftRow, draftsCount, draftsHint, heldBanner, heldCount, keyHints, marketOptions, parseAutoParams, readFailure,
  readRestockStatus, readSkuAnswer,
  restockBanner, skipBanners, skuRefusalState, skuRows, skusCount, statusItems, tabForKey, withAutoParams,
  type AutoParams, type AutoTab, type DraftRow, type RestockStatus, type SkuRead, type SkuRowView, type StateBanner,
} from './fbaAutoModel'
import { calcHref } from './skus/fbaSkusModel'
import s from './fbaAuto.module.css'

const PAGE_PATH = outboundHref('fbaAutomation')
const LIVE_DEBOUNCE_MS = 400

/* ── one GET, kept with its last good answer ──────────────────────────────────────────────────── */

/** `status`: the HTTP status of the last answer (null: none). `data` is always the answer for THIS address: another
 *  address (another market) starts empty, so a number of one market never shows under another. */
interface Read<T> { url: string; data: T | null; error: string | null; status: number | null; loading: boolean }

function useGet<T>(url: string, parse: (status: number, body: unknown) => T): Read<T> & { reload: () => void } {
  const [state, setState] = useState<Read<T>>({ url, data: null, error: null, status: null, loading: true })
  const abort = useRef<AbortController | null>(null)
  const parseRef = useRef(parse)
  parseRef.current = parse
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    setState((prev) => (prev.url === url ? { ...prev, loading: true } : { url, data: null, error: null, status: null, loading: true }))
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store', signal: controller.signal }) } catch (e) {
        if (controller.signal.aborted) return
        throw new Error(e instanceof Error && e.message ? e.message : 'No answer from the server.')
      }
      const body = await res.json().catch(() => null)
      if (controller.signal.aborted) return
      try {
        const data = parseRef.current(res.status, body)
        setState({ url, data, error: null, status: res.status, loading: false })
      } catch (e) {
        setState((prev) => ({ url, data: prev.url === url ? prev.data : null, error: e instanceof Error ? e.message : String(e), status: res.status, loading: false }))
      }
    } catch (e) {
      if (controller.signal.aborted) return
      setState((prev) => ({ url, data: prev.url === url ? prev.data : null, error: e instanceof Error ? e.message : String(e), status: null, loading: false }))
    }
  }, [url])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])
  // While a new address is read, the old answer is not this address's.
  const mine = state.url === url
  return { ...state, data: mine ? state.data : null, error: mine ? state.error : null, status: mine ? state.status : null, loading: mine ? state.loading : true, reload: load }
}

/* ── cells ────────────────────────────────────────────────────────────────────────────────────── */

interface DraftGridRow { plan: FbaPlanView; row: DraftRow }
interface SkuGridRow { row: SkuRowView }
const DRAFT_ID: NonNullable<NexusGridProps<DraftGridRow>['getRowId']> = (p) => p.data.plan.id
const SKU_ID: NonNullable<NexusGridProps<SkuGridRow>['getRowId']> = (p) => p.data.row.id

type DraftCell = ICellRendererParams<DraftGridRow>
type SkuCell = ICellRendererParams<SkuGridRow>

const DraftNameCell = memo(function DraftNameCell({ data }: DraftCell) {
  if (!data) return null
  return <IdentityCell noImage title={<Link className="nds-cell-title-link" href={data.row.reviewHref}>{data.row.name}</Link>} sub={<span>{data.row.madeBy}</span>} />
})

function DraftActionCell({ data }: DraftCell) {
  if (!data) return null
  return (
    <span className={s.actions}>
      <Button size="sm" variant="primary" asChild><Link href={data.row.reviewHref} data-fba-auto-review={data.plan.id}>{PAGE_COPY.review}</Link></Button>
      <Button size="sm" asChild><Link href={data.row.fnskuHref}><Barcode size={13} aria-hidden /> {PAGE_COPY.fnsku}</Link></Button>
    </span>
  )
}

const SkuProductCell = memo(function SkuProductCell({ data }: SkuCell) {
  if (!data) return null
  return <IdentityCell noImage title={<span className="nds-cell-sku">{data.row.sku}</span>} sub={data.row.name ? <span>{data.row.name}</span> : undefined} />
})

const SkuCoverCell = memo(function SkuCoverCell({ data }: SkuCell) {
  if (!data) return null
  return <IdentityCell noImage title={<Tag tone={data.row.tone}>{data.row.cover}</Tag>} sub={<span>{data.row.bandWord}</span>} />
})

const SkuOpenCell = memo(function SkuOpenCell({ data }: SkuCell) {
  if (!data) return null
  return <span className={s.num}><span>{data.row.open}</span>{data.row.openSub && <span className={s.sub}>{data.row.openSub}</span>}</span>
})

const SkuResultCell = memo(function SkuResultCell({ data }: SkuCell) {
  if (!data) return null
  return <IdentityCell noImage title={<Tag tone={data.row.resultTone} title={data.row.why ?? undefined}>{data.row.result}</Tag>} sub={<span>{data.row.resultSub}</span>} />
})

function SkuActionCell({ data }: SkuCell) {
  const market = useSearchParams()?.get('market')
  if (!data) return null
  return (
    <Button size="sm" asChild>
      <Link href={calcHref(data.row.sku, market)} aria-label={`Explain ${data.row.sku}`} title="Explain the numbers"><Calculator size={13} aria-hidden /></Link>
    </Button>
  )
}

const fixed = { sortable: false, suppressHeaderMenuButton: true } as const

function draftColumns(): ColDef<DraftGridRow>[] {
  const num = (colId: 'skus' | 'units', headerName: string): ColDef<DraftGridRow> => ({
    colId, headerName, ...fixed, type: 'rightAligned', minWidth: 80, width: 90, valueGetter: (p) => (p.data ? p.data.row[colId].toLocaleString('en-GB') : ''),
  })
  return [
    { colId: 'name', headerName: 'Draft', ...fixed, valueGetter: (p) => p.data?.row.name ?? '', cellRenderer: DraftNameCell, minWidth: 240, flex: 1.4, lockPosition: 'left' },
    { colId: 'route', headerName: 'From → to', ...fixed, valueGetter: (p) => p.data?.row.route ?? '', minWidth: 170, flex: 0.8 },
    num('skus', 'SKUs'),
    num('units', 'Units'),
    { colId: 'made', headerName: 'Made', ...fixed, valueGetter: (p) => p.data?.row.made ?? '', minWidth: 120, width: 130, cellClass: 'nds-cell-date' },
    { colId: 'action', headerName: 'Action', ...fixed, cellRenderer: DraftActionCell, minWidth: 220, width: 230, resizable: false },
  ]
}

function skuColumns(): ColDef<SkuGridRow>[] {
  const num = (colId: 'available' | 'inTransit' | 'speed' | 'amazonSays' | 'ours', headerName: string, strong = false): ColDef<SkuGridRow> => ({
    colId, headerName, ...fixed, type: 'rightAligned', minWidth: 84, width: 96, wrapHeaderText: true, autoHeaderHeight: true,
    valueGetter: (p) => p.data?.row[colId] ?? '', cellClass: strong ? 'nds-cell-strong' : undefined,
  })
  return [
    { colId: 'product', headerName: 'Product', ...fixed, valueGetter: (p) => p.data?.row.sku ?? '', cellRenderer: SkuProductCell, minWidth: 220, flex: 1.2, lockPosition: 'left' },
    { colId: 'cover', headerName: 'FBA cover', ...fixed, valueGetter: (p) => p.data?.row.cover ?? '', cellRenderer: SkuCoverCell, minWidth: 120, width: 130 },
    num('available', 'FBA available'),
    num('inTransit', 'FBA in transit'),
    {
      colId: 'open', headerName: 'In open plans / drafts', headerTooltip: 'Not shipped yet: open plans and drafts. Taken off the need, not added to FBA cover',
      ...fixed, type: 'rightAligned', minWidth: 110, width: 120, wrapHeaderText: true, autoHeaderHeight: true, cellRenderer: SkuOpenCell,
    },
    num('speed', 'Amazon sales a day'),
    num('amazonSays', 'Amazon says'),
    num('ours', 'Ours', true),
    { colId: 'result', headerName: 'Today’s run · rule', ...fixed, valueGetter: (p) => p.data?.row.result ?? '', cellRenderer: SkuResultCell, minWidth: 170, flex: 0.8 },
    { colId: 'action', headerName: 'Action', ...fixed, cellRenderer: SkuActionCell, minWidth: 90, width: 90, resizable: false },
  ]
}

const DRAFT_CARD_COLUMNS: ColDef<DraftGridRow>[] = [
  { colId: 'name', headerName: 'Draft', valueGetter: (p) => p.data?.row.route ?? '' },
  { colId: 'tag', headerName: 'Status' },
  { colId: 'size', headerName: 'Size' },
  { colId: 'by', headerName: 'Made' },
  { colId: 'action', headerName: 'Action' },
]

/* ── the page ─────────────────────────────────────────────────────────────────────────────────── */

export default function FbaAutoClient() {
  useListingEvents()
  const router = useRouter()
  const search = useSearchParams()
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseAutoParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const go = useCallback((change: Partial<AutoParams>) => {
    router.replace(`${PAGE_PATH}${withAutoParams(queryRef.current, change)}`, { scroll: false })
  }, [router])

  // ── The reads (all GET) ──
  const skus = useGet<SkuRead>(READS.skus(state.market), readSkuAnswer)
  const restock = useGet<RestockStatus>(READS.restock(), readRestockStatus)
  const drafts = useGet(FBA_ROUTES.list('drafts', null, PLAN_PAGE), readPlanListAnswer)
  const active = useGet(FBA_ROUTES.list('active', null, PLAN_PAGE), readPlanListAnswer)

  // A plan event (a draft made, sent, deleted elsewhere) re-reads the plans, coalesced.
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reloadDrafts = drafts.reload
  const reloadActive = active.reload
  const reloadSkus = skus.reload
  // A plan changes "In open plans / drafts" and Ours too: the SKU read is read again with the plans.
  const replans = useCallback(() => {
    if (debounce.current) return
    debounce.current = setTimeout(() => { debounce.current = null; reloadDrafts(); reloadActive(); reloadSkus() }, LIVE_DEBOUNCE_MS)
  }, [reloadDrafts, reloadActive, reloadSkus])
  useInvalidationChannel('inventory.stock_changed', (event) => { if (isFbaPlanEvent(event)) replans() })
  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current) }, [])

  const answer = skus.data?.ok ? skus.data.answer : null
  const refusal = skus.data && !skus.data.ok ? skus.data : null
  const counts = useMemo(() => (answer ? bandCounts(answer) : null), [answer])
  const draftPlans = useMemo(() => drafts.data?.plans ?? [], [drafts.data])
  const draftCount = drafts.data ? drafts.data.counts.drafts : null
  const activePlans = active.data?.plans ?? []
  const skuViews = useMemo(() => (answer ? skuRows(answer, state.band) : []), [answer, state.band])
  const draftRows = useMemo<DraftGridRow[]>(() => draftPlans.map((plan) => ({ plan, row: draftRow(plan) })), [draftPlans])
  const skuGridRows = useMemo<SkuGridRow[]>(() => skuViews.map((row) => ({ row })), [skuViews])

  const phone = useCardList()
  const narrow = useNarrow()

  // ── The states (F08, Today half) ──
  const poolMarkets = answer?.pool.markets ?? []
  const banners: StateBanner[] = []
  const heldNow = active.data ? heldCount(activePlans, !!active.data.next) : null
  const held = active.data ? heldBanner(activePlans, heldNow?.partial) : null
  if (held) banners.push(held)
  const restockOld = restockBanner(restock.data ?? null, poolMarkets)
  if (restockOld) banners.push(restockOld)
  if (answer) banners.push(...skipBanners(answer.rows))
  const actionFor = (b: StateBanner) => (b === held ? { label: PAGE_COPY.fbaShipments, href: LINKS.activePlans } : b === restockOld ? { label: 'FBA restock', href: LINKS.restock } : null)
  // Every read that failed, in words; the SKU read only when it failed again over an answer still shown (a first
  // failure is the SKUs tab's own state). The drafts' first failure is the Drafts tab's state too.
  const failedReads = ([
    ['drafts', drafts, !!drafts.data],
    ['active', active, !!active.data],
    ['restock', restock, !!restock.data],
    ['skus', skus, !!answer],
  ] as const).flatMap(([name, read, hasOld]) => {
    if (!read.error) return []
    if (name === 'skus' && !hasOld) return []
    if (name === 'drafts' && !hasOld && !phone) return []
    return [{ name, reload: read.reload, ...readFailure(name, read.status, read.error, hasOld) }]
  })

  // ── Keys: j / k / Enter in the grid; 1–3 pick a tab from anywhere (never while typing or in a dialog) ──
  const hostRef = useRef<HTMLDivElement>(null)
  const draftApi = useRef<GridApi<DraftGridRow> | null>(null)
  const skuApi = useRef<GridApi<SkuGridRow> | null>(null)
  const apiOf = useCallback((): GridApi<DraftGridRow> | GridApi<SkuGridRow> | null => {
    const api = state.tab === 'drafts' ? draftApi.current : state.tab === 'skus' ? skuApi.current : null
    return api && !api.isDestroyed() ? api : null
  }, [state.tab])
  const moveFocus = useCallback((by: number) => {
    const api = apiOf()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? (state.tab === 'drafts' ? 'name' : 'product'))
  }, [apiOf, state.tab])
  const shortcuts: GridShortcut[] = [
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    ...(state.tab === 'drafts' ? [{
      key: 'Enter', label: 'Review the draft',
      run: () => {
        const api = draftApi.current
        const cell = api && !api.isDestroyed() ? api.getFocusedCell() : null
        const row = cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data : null
        if (row) router.push(row.row.reviewHref)
      },
    }] : []),
    ...(state.tab === 'skus' ? [{
      key: 'Enter', label: 'Explain the numbers',
      run: () => {
        const api = skuApi.current
        const cell = api && !api.isDestroyed() ? api.getFocusedCell() : null
        const row = cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex)?.data : null
        if (row) router.push(calcHref(row.row.sku, state.market))
      },
    }] : []),
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !phone })
  useEffect(() => {
    if (phone) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const tab = tabForKey(event.key)
      if (!tab || typingIn(event.target) || document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      go({ tab })
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [phone, go])

  const draftCols = useMemo(() => draftColumns(), [])
  const skuCols = useMemo(() => skuColumns(), [])
  const onDraftReady = useCallback((e: GridReadyEvent<DraftGridRow>) => { draftApi.current = e.api }, [])
  const onSkuReady = useCallback((e: GridReadyEvent<SkuGridRow>) => { skuApi.current = e.api }, [])

  // ── Render ──
  const tiles = (
    <AutoTiles
      counts={counts}
      capped={!!answer?.truncated}
      settings={answer?.settings ?? null}
      drafts={draftCount}
      draftUnitsHint={draftsHint(draftPlans, draftCount)}
      band={state.band}
      onBand={(band) => go({ band, tab: 'skus' })}
      onDrafts={() => go({ tab: 'drafts' })}
      phone={phone}
    />
  )
  const status = <StatusCard items={statusItems({ answer, restock: restock.data ?? null, heldPlans: heldNow })} phone={phone} />
  const readFailures = failedReads.map((f) => (
    <Banner key={f.name} tone="warning" title={f.title} action={f.retry ? <Button size="sm" onClick={f.reload}>Try again</Button> : undefined}>
      {f.text}
    </Banner>
  ))
  const truncatedNote = answer?.truncated ? <Banner tone="info" title={TRUNCATED} /> : null
  const skuRefusal = refusal ? skuRefusalState(refusal.refusal, refusal.message) : null
  const skuFailedCard = skuRefusal || (skus.error && !answer) ? (
    <EmptyState
      title={skuRefusal?.title ?? 'FBA cover could not be read'}
      description={skuRefusal?.description ?? `${skus.error} Nothing was changed.`}
      action={skuRefusal && !skuRefusal.retry ? undefined : <Button size="sm" onClick={skus.reload}>Try again</Button>}
    />
  ) : null

  if (phone) {
    return (
      <OutboundFrame kind="page" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle}>
        <div className={s.page}>
          <TodayBanner />
          <StateBanners banners={banners} actionFor={actionFor} />
          {readFailures}
          {truncatedNote}
          {tiles}
          {status}
          <GridCardList<DraftGridRow>
            label="Drafts waiting"
            rows={drafts.error && !drafts.data ? [] : drafts.data ? draftRows : null}
            rowId={(r) => r.plan.id}
            columns={DRAFT_CARD_COLUMNS}
            fields={{
              tag: { role: 'aside', draw: () => <Tag tone="neutral">Draft</Tag> },
              size: { role: 'subtitle', draw: (r) => r.row.sizeText },
              by: { role: 'subtitle', draw: (r) => <span className={s.muted}>{r.row.madeBy} · {r.row.made}</span> },
              action: {
                role: 'subtitle',
                draw: (r) => (
                  <span className={s.phoneActions}>
                    <Button variant="primary" asChild><Link href={r.row.reviewHref}>{PAGE_COPY.openDraft}</Link></Button>
                  </span>
                ),
              },
            }}
            count={drafts.data ? `Drafts waiting · ${draftCount ?? draftRows.length}` : undefined}
            state={drafts.data && draftRows.length === 0
              ? <EmptyState icon={<Inbox size={20} aria-hidden />} title={DRAFTS_EMPTY.title} description={DRAFTS_EMPTY.description} action={<Button variant="primary" asChild><Link href={LINKS.fbaShipments}>{PAGE_COPY.fbaShipments}</Link></Button>} />
              : null}
            linkAs={Link}
          />
          <PhoneActions />
        </div>
      </OutboundFrame>
    )
  }

  const tabs = AUTO_TABS.map((t) => ({
    id: t.id,
    label: t.label,
    // A read cut at its cap has no exact count: no pill (the note beside the tiles says why).
    count: t.id === 'drafts' ? draftCount : t.id === 'skus' && !answer?.truncated ? (counts ? counts.critical + counts.high + counts.reorder : null) : null,
  }))
  const footer = (right: string) => (
    <div className="nds-grid-pager">
      {!narrow && <GridKeyHint placement="pager" hints={keyHints(state.tab)} />}
      <span className="nds-grid-pager-grow" />
      <span className="nds-grid-pager-count">{right}</span>
    </div>
  )

  return (
    <OutboundFrame kind="page" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle} actions={<AutoActions />}>
      <div ref={hostRef} className={s.page}>
        <TodayBanner />
        <StateBanners banners={banners} actionFor={actionFor} />
        {readFailures}
        {status}
        {truncatedNote}
        {tiles}
        <div className={s.tabbed}>
          <Tabs ariaLabel={PAGE_COPY.tabsLabel} tabs={tabs} active={state.tab} onChange={(id) => go({ tab: id as AutoTab })} overflow="scroll" />

          {state.tab === 'rules' && (
            <GridCard toolbar={<GridToolbar count={RULES_COUNT} />} footer={footer(RULES_FOOT)}>
              <RulesEmpty />
            </GridCard>
          )}

          {state.tab === 'drafts' && (
            <GridCard
              toolbar={<GridToolbar
                count={drafts.data ? draftsCount(draftCount ?? draftRows.length) : 'Drafts waiting'}
                right={<Button size="sm" asChild><Link href={LINKS.allDrafts}><ExternalLink size={13} aria-hidden /> {PAGE_COPY.allDrafts}</Link></Button>}
              />}
              footer={footer(DRAFTS_FOOT)}
            >
              {drafts.error && !drafts.data ? (() => {
                const f = readFailure('drafts', drafts.status, drafts.error, false)
                return <EmptyState title={f.title} description={f.text} action={f.retry ? <Button size="sm" onClick={drafts.reload}>Try again</Button> : undefined} />
              })() : !drafts.data ? <GridLoadingOverlay rows={3} /> : draftRows.length === 0 ? (
                <EmptyState icon={<Inbox size={20} aria-hidden />} title={DRAFTS_EMPTY.title} description={DRAFTS_EMPTY.description} />
              ) : (
                <NexusGrid<DraftGridRow>
                  domLayout="autoHeight"
                  rows="media"
                  rowData={draftRows}
                  getRowId={DRAFT_ID}
                  columnDefs={draftCols}
                  suppressCellFocus={false}
                  onGridReady={onDraftReady}
                />
              )}
            </GridCard>
          )}

          {state.tab === 'skus' && (
            <GridCard
              toolbar={<GridToolbar
                count={answer ? skusCount(skuViews.length, state.band, answer.settings, answer.truncated) : 'SKUs to send'}
                right={(
                  <span className={s.actions}>
                    {answer && marketOptions(answer).length > 1 && (
                      <MarketSelect markets={marketOptions(answer)} value={answer.market} onChange={(market) => go({ market })} />
                    )}
                    <Button size="sm" asChild><Link href={LINKS.stockFba}><Warehouse size={13} aria-hidden /> {PAGE_COPY.stockAtAmazon}</Link></Button>
                  </span>
                )}
              />}
              footer={footer(SKUS_FOOT)}
            >
              {skuFailedCard ?? (!answer ? <GridLoadingOverlay rows={5} /> : skuViews.length === 0 ? (
                <EmptyState
                  icon={<Inbox size={20} aria-hidden />}
                  title={(state.band ? SKUS_EMPTY_BAND(state.band) : SKUS_EMPTY).title}
                  description={(state.band ? SKUS_EMPTY_BAND(state.band) : SKUS_EMPTY).description}
                />
              ) : (
                <NexusGrid<SkuGridRow>
                  key={state.band ?? 'all'}
                  domLayout="autoHeight"
                  rows="media"
                  rowData={skuGridRows}
                  getRowId={SKU_ID}
                  columnDefs={skuCols}
                  suppressCellFocus={false}
                  onGridReady={onSkuReady}
                />
              ))}
            </GridCard>
          )}
        </div>
      </div>
    </OutboundFrame>
  )
}

/** "Amazon says" for: the pool's markets (the cover is the pool's either way). */
function MarketSelect({ markets, value, onChange }: { markets: readonly string[]; value: string; onChange: (market: string) => void }) {
  return (
    <Select size="sm" aria-label="Amazon says for market" value={value} onChange={(e) => onChange(e.target.value)}>
      {markets.map((m) => <option key={m} value={m}>Amazon says: {m}</option>)}
    </Select>
  )
}

/** The key went to a field: it is the person's typing, not a command. */
function typingIn(target: EventTarget | null): boolean {
  const el = target instanceof HTMLElement ? target : null
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))
}

