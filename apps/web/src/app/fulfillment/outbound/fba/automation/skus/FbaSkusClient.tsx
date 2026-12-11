'use client'

/**
 * Outbound › FBA automation › SKU settings (`/fulfillment/outbound/fba/automation/skus`, plan U12 PR 2; boards
 * F03FbaSkuSettings, F04FbaCalculator). Today half only (plan D4): every FBA SKU's numbers, live; the per-SKU settings
 * that do not exist yet say "—" and every control that would save one is held.
 *
 *   header   Rules (the FBA automation home) · Export CSV (the rows as filtered, made here)
 *   above    the Today banner · a read that failed
 *   card     GridCard: N FBA SKUs · search · Customize (held) — ticked: Selected n of N · Edit n… (held) · Clear
 *            Product · Level (—) · Case size · FBA available · FBA in transit · In open plans / drafts · Amazon sales a day
 *            · Amazon says · Ours · FBA cover · Action (Explain → the calculator)
 *   phone    cards; the title opens the calculator
 *
 * The address is the state (`?q=&calc=&market=`). The read, a GET: /api/fulfillment/replenishment/fba. Nothing writes.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Calculator, Download, ListChecks, Pencil, Search, SlidersHorizontal } from 'lucide-react'
import { useSearchParams } from 'next/navigation'

import { Banner, EmptyState, useNarrow } from '@/design-system/components'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import {
  GridCard, GridKeyHint, GridLoadingOverlay, GridSearchSlot, GridSelectionActions, IdentityCell, NexusGrid, SelectionLabel,
  gridSelection, useGridShortcuts,
  type ColDef, type GridApi, type GridReadyEvent, type GridShortcut, type ICellRendererParams, type NexusGridProps,
} from '@/design-system/grid'
import { GridToolbar, type DetailNav } from '@/design-system/patterns'
import { Button, Input, Select, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'

import { OutboundFrame } from '../../../_shell/OutboundShell'
import { readSkuAnswer, skuRefusalState, type SkuRead } from '../fbaAutoModel'
import { AutoTodayBanner } from '../AutoTodayBanner'
import { FbaCalcModal } from './FbaCalcModal'
import {
  HELD, KEY_HINTS, NOT_YET, PAGE_COPY, RULES_HREF, SKUS_EMPTY, SKUS_NO_MATCH, SKUS_PATH, TODAY_BANNER, calcView, countText, csvName,
  editLabel, footText, marketToRead, parseSkusParams, selectedText, skuSettingRows, skusCsv, skusRead, unknownSku, withSkusParams,
  type SkuSettingRow, type SkusParams,
} from './fbaSkusModel'
import s from './fbaSkus.module.css'

const SEARCH_DEBOUNCE_MS = 250

/* ── cells ────────────────────────────────────────────────────────────────────────────────────── */

type Cell = ICellRendererParams<SkuSettingRow>
const ROW_ID: NonNullable<NexusGridProps<SkuSettingRow>['getRowId']> = (p) => p.data.id

const ProductCell = memo(function ProductCell({ data }: Cell) {
  if (!data) return null
  // Title first, the SKU (mono) under it — as MCF, Removals and FNSKU rows (board F03).
  return <IdentityCell image={data.image} title={data.title !== data.sku ? data.title : <span className="nds-cell-sku">{data.sku}</span>} titleAttr={data.title} sub={data.title !== data.sku ? <span className="nds-cell-sku">{data.sku}</span> : undefined} />
})

const LevelCell = memo(function LevelCell() {
  return <span className={s.muted} title={NOT_YET.tip}>{NOT_YET.text}</span>
})

const CaseCell = memo(function CaseCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<Tag tone={data.caseTone}>{data.caseText}</Tag>} sub={<span title={NOT_YET.tip}>Rounding {NOT_YET.text}</span>} />
})

function twoLine(main: keyof SkuSettingRow, sub: keyof SkuSettingRow, strong = false) {
  return memo(function TwoLine({ data }: Cell) {
    if (!data) return null
    return (
      <span className={s.num}>
        <span className={strong ? s.strong : undefined}>{data[main] as string}</span>
        {data[sub] && <span className={s.sub}>{data[sub] as string}</span>}
      </span>
    )
  })
}
const InTransitCell = twoLine('inTransit', 'inTransitSub')
const OpenCell = twoLine('open', 'openSub')
const OursCell = memo(function OursCell({ data }: Cell) {
  if (!data) return null
  return (
    <span className={s.num} title={data.why ?? undefined}>
      <span className={s.strong}>{data.ours}</span>
      <span className={s.sub}>{data.oursSub}</span>
    </span>
  )
})

const CoverCell = memo(function CoverCell({ data }: Cell) {
  if (!data) return null
  return <IdentityCell noImage title={<Tag tone={data.coverTone}>{data.cover}</Tag>} sub={<span>{data.bandWord}</span>} />
})

function ActionCell({ data, context }: Cell & { context?: { explain: (sku: string) => void } }) {
  if (!data) return null
  return (
    <Button size="sm" aria-label={`Explain ${data.sku}`} title={PAGE_COPY.explain} data-fba-calc={data.sku} onClick={() => context?.explain(data.sku)}>
      <Calculator size={13} aria-hidden />
    </Button>
  )
}

const fixed = { sortable: false, suppressHeaderMenuButton: true } as const

function columns(market: string | null): ColDef<SkuSettingRow>[] {
  const num = (colId: 'available' | 'speed' | 'amazonSays', headerName: string): ColDef<SkuSettingRow> => ({
    colId, headerName, ...fixed, type: 'rightAligned', minWidth: 84, width: 96, wrapHeaderText: true, autoHeaderHeight: true,
    valueGetter: (p) => p.data?.[colId] ?? '',
  })
  const cell = (colId: string, headerName: string, cellRenderer: ColDef<SkuSettingRow>['cellRenderer'], width: number, extra: Partial<ColDef<SkuSettingRow>> = {}): ColDef<SkuSettingRow> => ({
    colId, headerName, ...fixed, cellRenderer, minWidth: width, width, wrapHeaderText: true, autoHeaderHeight: true, ...extra,
  })
  return [
    { colId: 'product', headerName: 'Product', ...fixed, valueGetter: (p) => p.data?.sku ?? '', cellRenderer: ProductCell, minWidth: 220, flex: 1.2, lockPosition: 'left' },
    cell('level', 'Level', LevelCell, 76, { headerTooltip: HELD.level }),
    cell('case', 'Case size', CaseCell, 154, { headerTooltip: 'Sealed cases free at the From warehouse, biggest first' }),
    num('available', 'FBA available'),
    cell('inTransit', 'FBA in transit', InTransitCell, 104, { type: 'rightAligned' }),
    cell('open', 'In open plans / drafts', OpenCell, 110, { type: 'rightAligned', headerTooltip: 'Not shipped yet: open plans and drafts. Taken off the need, never added to FBA cover' }),
    num('speed', 'Amazon sales a day'),
    num('amazonSays', market ? `Amazon says · ${market}` : 'Amazon says'),
    cell('ours', 'Ours', OursCell, 120, { type: 'rightAligned' }),
    cell('cover', 'FBA cover', CoverCell, 120, { headerTooltip: '(FBA available + FBA in transit) ÷ Amazon sales a day, as R08' }),
    cell('action', 'Action', ActionCell, 88, { resizable: false }),
  ]
}

const CARD_COLUMNS: ColDef<SkuSettingRow>[] = [
  { colId: 'product', headerName: 'Product', valueGetter: (p) => p.data?.sku ?? '' },
  { colId: 'cover', headerName: 'FBA cover' },
  { colId: 'numbers', headerName: 'Numbers' },
  { colId: 'case', headerName: 'Case size' },
]

const SELECTION = gridSelection<SkuSettingRow>({ selectAll: 'filtered' }) as NexusGridProps<SkuSettingRow>['rowSelection']

/* ── the page ─────────────────────────────────────────────────────────────────────────────────── */

export default function FbaSkusClient() {
  const router = useRouter()
  const search = useSearchParams()
  const query = search?.toString() ?? ''
  const state = useMemo(() => parseSkusParams(query), [query])
  const queryRef = useRef(query)
  queryRef.current = query
  const go = useCallback((change: Partial<SkusParams>, push = false) => {
    const href = `${SKUS_PATH}${withSkusParams(queryRef.current, change)}`
    if (push) router.push(href, { scroll: false })
    else router.replace(href, { scroll: false })
  }, [router])

  // ── The read (a GET), kept with its last good answer ──
  const [read, setRead] = useState<{ data: SkuRead | null; url: string | null; error: string | null }>({ data: null, url: null, error: null })
  const abort = useRef<AbortController | null>(null)
  // A ?market= the pool does not serve is ignored (read with the server's default) once the pool is known.
  const [poolMarkets, setPoolMarkets] = useState<readonly string[] | null>(null)
  const url = skusRead(marketToRead(state.market, poolMarkets))
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store', signal: controller.signal }) } catch (e) {
        if (controller.signal.aborted) return
        throw new Error(e instanceof Error && e.message ? e.message : 'No answer from the server.')
      }
      const body = await res.json().catch(() => null)
      if (controller.signal.aborted) return
      const data = readSkuAnswer(res.status, body)
      if (data.ok) setPoolMarkets(data.answer.pool.markets)
      setRead({ data, url, error: null })
    } catch (e) {
      if (controller.signal.aborted) return
      setRead((prev) => ({ data: prev.data, url: prev.url, error: e instanceof Error ? e.message : String(e) }))
    }
  }, [url])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])

  // Another market asked and not answered yet: the old market's numbers are not shown as the new one's.
  const current = read.url === url
  const answer = current && read.data?.ok ? read.data.answer : null
  const refusal = current && read.data && !read.data.ok ? read.data : null
  const rows = useMemo(() => (answer ? skuSettingRows(answer, state.q) : []), [answer, state.q])

  // ── The search box: typed here, written to the address a moment later ──
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const t = setTimeout(() => go({ q: draft }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [draft, state.q, go])
  const searchRef = useRef<HTMLInputElement>(null)

  // ── Ticks (only a held Edit follows them) ──
  const apiRef = useRef<GridApi<SkuSettingRow> | null>(null)
  const liveApi = useCallback(() => (apiRef.current && !apiRef.current.isDestroyed() ? apiRef.current : null), [])
  const [ticked, setTicked] = useState(0)
  const onSelectionChanged = useCallback<NonNullable<NexusGridProps<SkuSettingRow>['onSelectionChanged']>>((e) => setTicked(e.api.getSelectedRows().length), [])
  const clearTicks = useCallback(() => { liveApi()?.deselectAll(); setTicked(0) }, [liveApi])
  useEffect(() => { clearTicks() }, [state.q, clearTicks])

  // ── The calculator ──
  // Opened here by a push: closing goes Back, so Back after Esc is never a no-op. From a saved address: replace.
  // A calculator that opens after this page showed without one was pushed (Explain, a phone card, the home's link is a
  // page load instead); Prev / Next replace, so one Back still closes it.
  const pushed = useRef(false)
  const shownWithout = useRef(false)
  const lastCalc = useRef<string | null>(null)
  useEffect(() => {
    if (state.calc) {
      if (!lastCalc.current || !pushed.current) pushed.current = shownWithout.current
      lastCalc.current = state.calc
    } else {
      shownWithout.current = true
      pushed.current = false
    }
  }, [state.calc])
  const explain = useCallback((sku: string) => go({ calc: sku }, true), [go])
  const closeCalc = useCallback(() => {
    if (pushed.current) { pushed.current = false; router.back() } else go({ calc: null })
  }, [go, router])
  const calcRow = state.calc && answer ? answer.rows.find((r) => r.sku === state.calc) ?? null : null
  const view = useMemo(() => (calcRow && answer ? calcView(calcRow, answer) : null), [calcRow, answer])
  const calcError = state.calc
    ? answer && !calcRow ? unknownSku(state.calc)
      : refusal ? skuRefusalState(refusal.refusal, refusal.message).description
        : read.error && !answer ? `${read.error} Nothing was changed.` : null
    : null
  const navIds = useMemo(() => rows.map((r) => r.sku), [rows])
  const nav: DetailNav | undefined = calcRow && navIds.includes(calcRow.sku)
    ? { ids: navIds, current: calcRow.sku, onGo: (sku) => go({ calc: sku }), noun: 'SKU' }
    : undefined
  const returnFocusTo = useCallback(() => {
    const sku = lastCalc.current
    return sku ? document.querySelector<HTMLElement>(`[data-fba-calc="${CSS.escape(sku)}"]`) : null
  }, [])

  // ── Export CSV: the rows as filtered, made in the browser ──
  const exportCsv = useCallback(() => {
    const blob = new Blob([skusCsv(rows)], { type: 'text/csv;charset=utf-8' })
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = csvName()
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 0)
  }, [rows])

  // ── Keys: / search · j / k rows · x tick · Enter explain · Esc clear the ticks ──
  const phone = useCardList()
  const narrow = useNarrow()
  const hostRef = useRef<HTMLDivElement>(null)
  const focused = useCallback(() => {
    const api = liveApi()
    const cell = api?.getFocusedCell()
    return cell && api ? api.getDisplayedRowAtIndex(cell.rowIndex) ?? null : null
  }, [liveApi])
  const moveFocus = useCallback((by: number) => {
    const api = liveApi()
    if (!api) return
    const count = api.getDisplayedRowCount()
    if (count === 0) return
    const cell = api.getFocusedCell()
    const index = Math.max(0, Math.min(count - 1, cell ? cell.rowIndex + by : 0))
    api.ensureIndexVisible(index)
    api.setFocusedCell(index, cell?.column ?? 'product')
  }, [liveApi])
  const shortcuts: GridShortcut[] = [
    { key: '/', label: 'Search', run: () => searchRef.current?.focus() },
    { key: 'j', label: 'Next row', run: () => moveFocus(1), repeat: true },
    { key: 'k', label: 'Previous row', run: () => moveFocus(-1), repeat: true },
    { key: 'x', label: 'Tick the row', run: () => { const node = focused(); node?.setSelected(!node.isSelected()) } },
    { key: 'Enter', label: 'Explain', run: () => { const sku = focused()?.data?.sku; if (sku) explain(sku) } },
    { key: 'Escape', label: 'Clear the ticks', run: clearTicks },
  ]
  useGridShortcuts(hostRef, shortcuts, { enabled: !phone && !state.calc, fromPage: true })

  const columnDefs = useMemo(() => columns(answer?.market ?? null), [answer?.market])
  const context = useMemo(() => ({ explain }), [explain])
  const onGridReady = useCallback((e: GridReadyEvent<SkuSettingRow>) => { apiRef.current = e.api }, [])

  // ── Render ──
  const skuRefusal = refusal ? skuRefusalState(refusal.refusal, refusal.message) : null
  const failedCard = skuRefusal || (read.error && !answer) ? (
    <EmptyState
      title={skuRefusal?.title ?? 'FBA cover could not be read'}
      description={skuRefusal?.description ?? `${read.error} Nothing was changed.`}
      action={skuRefusal && !skuRefusal.retry ? undefined : <Button size="sm" onClick={() => void load()}>Try again</Button>}
    />
  ) : null
  const emptyCard = answer && rows.length === 0 ? (
    <EmptyState
      icon={<ListChecks size={20} aria-hidden />}
      title={(state.q ? SKUS_NO_MATCH(state.q) : SKUS_EMPTY).title}
      description={(state.q ? SKUS_NO_MATCH(state.q) : SKUS_EMPTY).description}
      action={state.q ? <Button size="sm" onClick={() => { setDraft(''); go({ q: '' }) }}>{PAGE_COPY.clear}</Button> : undefined}
    />
  ) : null
  const searchBox = (
    <Input
      ref={searchRef}
      size="sm"
      type="search"
      aria-label={PAGE_COPY.search}
      placeholder={PAGE_COPY.search}
      leadingIcon={<Search size={13} aria-hidden />}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
    />
  )
  const actions = (
    <>
      <Button size="sm" asChild><Link href={RULES_HREF}><ListChecks size={13} aria-hidden /> {PAGE_COPY.rules}</Link></Button>
      {!phone && <Button size="sm" onClick={exportCsv} heldReason={answer ? null : 'The FBA numbers are not read yet.'}><Download size={13} aria-hidden /> {PAGE_COPY.exportCsv}</Button>}
    </>
  )
  const readFailed = read.error && answer ? (
    <Banner tone="warning" title="FBA cover could not be read again" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
      {read.error} The rows below are from the last read.
    </Banner>
  ) : null

  return (
    <OutboundFrame kind="sheet" title={PAGE_COPY.title} subtitle={PAGE_COPY.subtitle} actions={actions}>
      <div ref={hostRef} className={s.page}>
        <div className={s.above}>
          <AutoTodayBanner title={TODAY_BANNER.title}>{TODAY_BANNER.text}</AutoTodayBanner>
          {readFailed}
        </div>
        <div className={phone ? s.card : s.sheet}>
          {phone ? (
            <GridCardList<SkuSettingRow>
              label={PAGE_COPY.title}
              rows={failedCard ? [] : answer ? rows : null}
              rowId={(r) => r.id}
              columns={CARD_COLUMNS}
              hrefOf={(r) => `${SKUS_PATH}${withSkusParams(query, { calc: r.sku })}`}
              search={searchBox}
              fields={{
                cover: { role: 'aside', draw: (r) => <Tag tone={r.coverTone}>{r.cover}</Tag> },
                numbers: { role: 'subtitle', draw: (r) => `FBA ${r.available} · in transit ${r.inTransit} · ours ${r.ours}` },
                case: { role: 'subtitle', draw: (r) => <span className={s.muted}>{r.caseText}</span> },
              }}
              count={answer ? countText(rows.length) : undefined}
              state={failedCard ?? emptyCard}
              linkAs={Link}
            />
          ) : (
            <GridCard
              dock
              toolbar={(
                <GridToolbar
                  count={ticked ? selectedText(ticked, rows.length) : answer ? countText(rows.length) : PAGE_COPY.title}
                  right={ticked
                    ? <Button size="sm" variant="quiet" onClick={clearTicks}>{PAGE_COPY.clear}</Button>
                    : (
                      <span className={s.actions}>
                        {answer && answer.pool.markets.length > 1 && (
                          <MarketSelect markets={answer.pool.markets} value={answer.market} onChange={(market) => go({ market })} />
                        )}
                        <Button size="sm" heldReason={HELD.customize}><SlidersHorizontal size={13} aria-hidden /> {PAGE_COPY.customize}</Button>
                      </span>
                    )}
                >
                  {ticked ? (
                    <GridSelectionActions>
                      <Button size="sm" variant="primary" heldReason={HELD.edit}><Pencil size={13} aria-hidden /> <SelectionLabel>{editLabel(ticked)}</SelectionLabel></Button>
                    </GridSelectionActions>
                  ) : <GridSearchSlot>{searchBox}</GridSearchSlot>}
                </GridToolbar>
              )}
              footer={(
                <div className="nds-grid-pager">
                  {!narrow && <GridKeyHint placement="pager" hints={[...KEY_HINTS]} />}
                  <span className="nds-grid-pager-grow" />
                  <span className="nds-grid-pager-count">{footText(answer)}</span>
                </div>
              )}
            >
              {failedCard ?? (!answer ? <GridLoadingOverlay rows={6} /> : emptyCard ?? (
                <NexusGrid<SkuSettingRow>
                  fill
                  rows="media"
                  density="compact"
                  rowData={rows}
                  getRowId={ROW_ID}
                  columnDefs={columnDefs}
                  rowSelection={SELECTION}
                  context={context}
                  suppressCellFocus={false}
                  onGridReady={onGridReady}
                  onSelectionChanged={onSelectionChanged}
                />
              ))}
            </GridCard>
          )}
        </div>
      </div>

      <FbaCalcModal
        open={!!state.calc}
        sku={state.calc}
        view={view}
        loading={!!state.calc && !answer && !calcError}
        error={calcError}
        onRetry={answer ? undefined : () => void load()}
        nav={nav}
        onClose={closeCalc}
        returnFocusTo={returnFocusTo}
      />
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
