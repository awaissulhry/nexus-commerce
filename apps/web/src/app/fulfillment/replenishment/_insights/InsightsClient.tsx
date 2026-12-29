'use client'

/**
 * ISR v2 RE-7 — Replenishment › Insights (board R19; states R18b "Insights · ABC not computed").
 *
 *   /fulfillment/replenishment/insights
 *
 *   Header   "Insights" · "ABC classes, order sizes (EOQ) and demand signals" · LiveNote + Refresh
 *   ABC      GET /stock/analytics/abc — the DS StageBar (A/B/C/D share) + what each class means; ONE Recompute… (it was in
 *            two places): POST /stock/analytics/abc/recompute, and with "Also recompute suggestions" the 04:30 job now
 *            (POST /sync-logs/cron/replenishment-recompute/trigger, the Admin role)
 *   EOQ      GET /stock/analytics/eoq — Product · Yearly units · Order cost · Unit cost · EOQ · Reorder qty now · Note;
 *            toolbar = what it is · search · Note · ABC × XYZ · Export CSV; "Use as reorder qty" sets the reorder quantity of the one
 *            SKU (UseQtyDialog; the same number as Rules › Reorder settings, which the list shows). The filters stand in the address
 *   ABC×XYZ  GET …/replenishment/steadiness — nine cells that filter the order sizes (XyzCard)
 *   Signals  GET …/replenishment/sales-jumps (the finder of the automation rules) and …/sales-falls + a link to the late orders
 *   Slow movers      SlowMoversSection (kept until the list moves to Stock › Analytics and markdowns to Pricing)
 *   Cannibalization  GET …/replenishment/cannibalization (read)
 *   New listing      GET …/replenishment/products/:id/new-listing-demand (on Estimate)
 *   Kept on Stock    links: slow movers, stockouts, Pan-EU distribution
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Info, RefreshCw, Search } from 'lucide-react'
import { StageBar, type StageSegment } from '@/design-system/charts/stage-bar'
import { Card, EmptyState, Modal, SummaryTable, ToastProvider, useNarrow, useToast } from '@/design-system/components'
import { GridCard, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar, LiveNote } from '@/design-system/patterns'
import { Button, Checkbox, Input, Pill, Select, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePolledList } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { withLock } from '../../../_shared/hidden/Hidden'
import { windowHref as areaWindowHref } from '../../_area/window/windowParam'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { SKU_WINDOW } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { PO_PAGE } from '../_orders/ordersParams'
import { PlanFooter } from '../_plan/PlanFooter'
import { readFailedWords } from '../_plan/planWords'
import { useStoredRules } from '../_rules/useStoredRules'
import { ReplFrame } from '../_shell/ReplShell'
import { LIVE_NOTE_EVERY } from '../_health/healthModel'
import { postCommand, readOnce } from '../_health/healthWrite'
import { SlowMoversSection } from './SlowMoversSection'
import { UseQtyDialog } from './UseQtyDialog'
import { XyzCard } from './XyzCard'
import s from '../_health/health.module.css'
import {
  ABC_MEANING, ABC_TONE, EOQ_NOTE_WORDS, KEPT_ON_STOCK, abcView, cannibalRows, eoqCsv, eoqFootWords, eoqRows, filterEoq,
  XYZ_CELLS, cellWords, fallRows, insightsQuery, jumpRows, newListingChoices, newListingWords, parseInsights, recomputeWords, steadyOf, steadyWords, unitEuros,
  type AbcSnapshot, type CannibalFinding, type CannibalRow, type EoqAnswer, type EoqNote, type EoqRow, type InsightsParams, type NewListingEstimate, type SalesFallsAnswer, type SalesJumpsAnswer, type SteadinessAnswer, type XyzCell,
} from './insightsModel'

export const INSIGHTS_PATH = `${REPL_ROOT}/insights`
const API = '/api/fulfillment/replenishment'
const TITLE = 'Insights'
const SUBTITLE = 'ABC classes, order sizes (EOQ) and demand signals'

const ABC_HELD = 'You can look, not change: a recompute needs the "Adjust inventory" permission.'
const SUGGEST_HELD = 'Recomputing suggestions now needs the Admin role ("Manage sync"); they pick the new classes up at 04:30.'
const USE_QTY_HELD = 'You can look, not change: the reorder quantity needs the "Run replenishment" permission.'
const SLOW_HELD = 'You can look, not change: this needs the "Run replenishment" permission.'

export function InsightsClient() {
  return (
    <ToastProvider>
      <InsightsPage />
    </ToastProvider>
  )
}

function InsightsPage() {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const on = authed && canView
  const narrow = useNarrow()

  const abc = usePolledList<AbcSnapshot>({ url: on ? '/api/stock/analytics/abc' : null, intervalMs: 600_000 })
  const eoq = usePolledList<EoqAnswer>({ url: on ? '/api/stock/analytics/eoq' : null, intervalMs: 600_000 })
  const cannibal = usePolledList<{ findings: CannibalFinding[] }>({ url: on ? `${API}/cannibalization` : null, intervalMs: 600_000 })

  const jumps = usePolledList<SalesJumpsAnswer>({ url: on ? `${API}/sales-jumps` : null, intervalMs: 600_000 })
  const falls = usePolledList<SalesFallsAnswer>({ url: on ? `${API}/sales-falls` : null, intervalMs: 600_000 })
  const steady = usePolledList<SteadinessAnswer>({ url: on ? `${API}/steadiness` : null, intervalMs: 600_000 })
  const stored = useStoredRules(on)

  // The filters of the order sizes stand in the address: a link and Back bring them again.
  const router = useRouter()
  const query = useSearchParams()?.toString() ?? ''
  const picks = useMemo(() => parseInsights(query), [query])
  const queryRef = useRef(query); queryRef.current = query
  const setPicks = useCallback((patch: Partial<InsightsParams>) => {
    const next = insightsQuery({ ...parseInsights(queryRef.current), ...patch }, queryRef.current)
    router.replace(next ? `${INSIGHTS_PATH}?${next}` : INSIGHTS_PATH, { scroll: false })
  }, [router])

  const [recomputeOpen, setRecomputeOpen] = useState(false)
  const [alsoSuggest, setAlsoSuggest] = useState(false)
  const [recomputing, setRecomputing] = useState(false)
  const [conflict, setConflict] = useState<string | null>(null)
  const { notes, cells } = picks
  const [q, setQ] = useState(picks.q)
  useEffect(() => { setQ(picks.q) }, [picks.q])
  useEffect(() => {
    if (q.trim() === parseInsights(queryRef.current).q) return
    const t = setTimeout(() => setPicks({ q }), 300)
    return () => clearTimeout(t)
  }, [q, setPicks])
  const [using, setUsing] = useState<(EoqRow & { eoq: number }) | null>(null)
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(50)
  const [pick, setPick] = useState<string>('')
  const [estimate, setEstimate] = useState<{ body: NewListingEstimate | null; error: string | null; running: boolean }>({ body: null, error: null, running: false })

  const abcHeld = authed && has('inventory.adjust') ? null : ABC_HELD
  const suggestHeld = authed && has('sync.manage') ? null : SUGGEST_HELD
  const slowHeld = authed && has('replenishment.run') ? null : SLOW_HELD

  const view = abcView(abc.data)
  const steadyMap = useMemo(() => steadyOf(steady.data), [steady.data])
  const rows = useMemo(() => eoqRows(eoq.data, stored.data, steadyMap), [eoq.data, stored.data, steadyMap])
  const shown = useMemo(() => (rows ? filterEoq(rows, { q, notes, cells }) : []), [rows, q, notes, cells])
  const page = shown.slice(offset, offset + pageSize)
  const filtered = !!(q.trim() || notes.length || cells.length)
  const clear = () => { setQ(''); setPicks({ q: '', notes: [], cells: [] }); setOffset(0) }
  const faster = useMemo(() => jumpRows(jumps.data), [jumps.data])
  const slower = useMemo(() => fallRows(falls.data), [falls.data])
  const pairs = useMemo(() => cannibalRows(cannibal.data), [cannibal.data])
  const choices = useMemo(() => newListingChoices(rows), [rows])
  const picked = pick || choices[0]?.productId || ''

  const refresh = useCallback(() => { abc.refetch(); eoq.refetch(); cannibal.refetch(); jumps.refetch(); falls.refetch(); steady.refetch(); stored.refetch() }, [abc, eoq, cannibal, jumps, falls, steady, stored])
  const windowHref = useCallback((sku: string) => areaWindowHref(SKU_WINDOW, query ? `${INSIGHTS_PATH}?${query}` : INSIGHTS_PATH, sku, undefined, null), [query])

  const recompute = useCallback(async () => {
    setRecomputeOpen(false)
    if (abcHeld || recomputing) return
    setRecomputing(true)
    try {
      const r = await postCommand('repl-insights-abc-recompute', '/api/stock/analytics/abc/recompute', {})
      if (r.kind === 'conflict') { setConflict(r.sentence); return }
      if (r.kind === 'failed') { toast(`ABC classes were not recomputed: ${r.words}`, 'danger'); return }
      toast(recomputeWords(r.body), 'success')
      abc.refetch()
      if (alsoSuggest && !suggestHeld) {
        const t = await postCommand('repl-insights-recompute-suggestions', '/api/sync-logs/cron/replenishment-recompute/trigger', {})
        toast(t.kind === 'ok' ? 'Suggestions recompute started (about 2 min).' : `Suggestions were not recomputed: ${t.kind === 'failed' ? t.words : t.sentence}`, t.kind === 'ok' ? 'success' : 'danger')
      }
    } finally {
      setRecomputing(false)
    }
  }, [abcHeld, recomputing, toast, abc, alsoSuggest, suggestHeld])

  const runEstimate = useCallback(async () => {
    if (!picked) return
    setEstimate(e => ({ ...e, running: true, error: null }))
    const r = await readOnce<NewListingEstimate>(`${API}/products/${encodeURIComponent(picked)}/new-listing-demand`)
    setEstimate(r.ok ? { body: r.body, error: null, running: false } : { body: null, error: r.words, running: false })
  }, [picked])

  if (authed && !canView) {
    return (
      <ReplFrame kind="page" title={TITLE} subtitle={SUBTITLE}>
        <div className={s.page}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const live = <LiveNote updatedAt={abc.lastFetchedAt ?? eoq.lastFetchedAt} live={false} failed={!!abc.error && !!eoq.error} reading={abc.loading || eoq.loading} onRefresh={narrow ? undefined : refresh} pollSeconds={600} labels={LIVE_NOTE_EVERY} />
  const actions = narrow
    ? <Button size="sm" touch aria-label="Refresh" title="Refresh" onClick={refresh} heldReason={abc.loading ? 'Reading…' : null}><RefreshCw size={16} aria-hidden /></Button>
    : <span className={s.headActions}>{live}</span>
  const recomputeButton = (
    <Button size="sm" touch={narrow} heldReason={recomputing ? 'Running…' : abcHeld} onClick={() => setRecomputeOpen(true)}>
      <RefreshCw size={13} aria-hidden /> Recompute…
    </Button>
  )

  // ── ABC card ──
  const segments: StageSegment[] = view
    ? view.classes.map(c => ({ id: c.cls, label: c.cls, value: c.count, tone: ABC_TONE[c.cls] }))
    : []
  const abcBody = !abc.data && abc.error
    ? <ReadError thing="the ABC classes" error={readFailedWords(abc.error)} shown={false} onRetry={() => abc.refetch()} reading={abc.loading} />
    : !abc.data
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the ABC classes">{[0, 1].map(i => <Skeleton key={i} height={24} />)}</div>
      : !view
        ? (
          <EmptyState
            icon={<Info size={20} aria-hidden />}
            title="No ABC classes yet"
            description="Needs sales in the window or press Recompute. Until then every SKU uses the default service level."
            action={recomputeButton}
          />
        )
        : (
          <div className={s.cardBody}>
            <StageBar label="ABC classes" variant="share" title="ABC classes" summary={<>{view.total.toLocaleString('en-GB')} SKUs{view.at ? ` · ${view.at}` : ''}</>} noun="SKUs" segments={segments} />
            <div className={s.four}>
              {view.classes.map(c => (
                <div key={c.cls} className={s.fact}>
                  <span className={s.factLabel}>{c.cls} · {c.count} SKUs</span>
                  <span>{ABC_MEANING[c.cls]}</span>
                </div>
              ))}
            </div>
            <p className={s.muted}>The class sets the service level of the safety stock. Stock shows the same class as a read-only chip.</p>
          </div>
        )

  // ── EOQ grid ──
  const columns: Column<EoqRow>[] = [
    {
      key: 'product', label: 'Product', width: 250, render: r => (
        <span className={s.cellStack}>
          <Link href={windowHref(r.sku)}>{r.name}</Link>
          <span className={s.mono}>{r.sku}{r.place ? ` · ${r.place}` : ''}</span>
        </span>
      ),
    },
    { key: 'yearly', label: 'Yearly units', width: 116, numeric: true, render: r => r.yearlyUnits.toLocaleString('en-GB') },
    { key: 'steady', label: 'Steady', width: 96, render: r => <span className={s.cellStack} title={r.steady?.xyz ? `Weekly sales lie ${Math.round(r.steady.cv! * 100)} % from their average` : undefined}><span className={s.num}>{steadyWords(r.steady)}</span></span> },
    { key: 'orderCost', label: 'Order cost', width: 110, numeric: true, render: r => withLock(unitEuros(r.orderCostCents)) },
    { key: 'unitCost', label: 'Unit cost', width: 106, numeric: true, render: r => withLock(unitEuros(r.unitCostCents)) },
    { key: 'eoq', label: 'EOQ', width: 80, numeric: true, render: r => <strong>{r.eoq ?? '—'}</strong> },
    { key: 'now', label: 'Reorder qty now', width: 146, numeric: true, render: r => r.reorderNow ?? '—' },
    { key: 'note', label: 'Note', width: 110, render: r => <Pill tone={EOQ_NOTE_WORDS[r.note].tone}>{EOQ_NOTE_WORDS[r.note].word}</Pill> },
    { key: 'use', label: '', width: 170, render: r => (r.eoq == null ? null : <Button size="sm" variant="link" touch={narrow} heldReason={slowHeld ? USE_QTY_HELD : r.reorderNow === r.eoq ? 'It is the reorder quantity already' : null} onClick={() => setUsing(r as EoqRow & { eoq: number })}>Use as reorder qty</Button>) },
  ]
  const eoqBody = !rows && eoq.error
    ? <ReadError thing="the order sizes" error={readFailedWords(eoq.error)} shown={false} onRetry={() => eoq.refetch()} reading={eoq.loading} />
    : !rows
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the order sizes">{[0, 1, 2, 3].map(i => <Skeleton key={i} height={28} />)}</div>
      : shown.length === 0
        ? (filtered
          ? <EmptyState title="No SKU matches" description="Clear a filter or the search to see more." action={<Button size="sm" onClick={clear}>Clear filters</Button>} />
          : <EmptyState title="No stock to size yet" description="EOQ needs a product with stock and a cost price." />)
        : <DataGrid<EoqRow> ariaLabel="Order sizes (EOQ)" size="md" columns={columns} rows={page} rowKey={r => r.id} />

  const cannibalCols: Column<CannibalRow>[] = [
    { key: 'grew', label: 'Grew', render: r => <span className={s.mono}>{r.grew}</span> },
    { key: 'shrank', label: 'Shrank', render: r => <span className={s.mono}>{r.shrank}</span> },
    { key: 'strength', label: 'Strength', numeric: true, render: r => r.strength },
    { key: 'since', label: 'Since', render: r => r.since },
  ]
  const nl = newListingWords(estimate.body)

  return (
    <ReplFrame kind="page" title={TITLE} subtitle={narrow ? undefined : SUBTITLE} actions={actions}>
      <div className={s.page}>
        {narrow && <div className={s.liveLine}>{live}</div>}
        {abc.data && abc.error && <RefreshFailedBanner thing="the ABC classes" error={readFailedWords(abc.error)} at={abc.lastFetchedAt} onRetry={refresh} reading={abc.loading} />}
        {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={abc.loading} />}

        <Card
          padded
          header="ABC classes · by revenue"
          description="A = top 80 % of revenue, B = next 15 %, C = the rest, D = no sale in the window. Recomputed every Monday 04:00 UTC."
          headerAction={view ? recomputeButton : undefined}
        >
          {abcBody}
        </Card>

        <XyzCard body={steady.data ?? null} error={steady.error} reading={steady.loading} onRetry={() => steady.refetch()} picked={cells} onPick={next => { setPicks({ cells: next }); setOffset(0) }} />

        <GridCard
          toolbar={(
            <GridToolbar
              count="EOQ · order size with the lowest yearly cost"
              right={<Button size="sm" heldReason={shown.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-eoq', { filtered }), eoqCsv(shown))}>Export CSV</Button>}
            >
              <span className={s.toolbarSearch}>
                <Input size="sm" type="search" aria-label="Search a SKU" placeholder="Search a SKU" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={e => { setQ(e.target.value); setOffset(0) }} />
              </span>
              <FilterBar
                layout="chips"
                dimensions={[{
                  key: 'note', label: 'Note', kind: 'multiselect', allLabel: 'Any', value: notes,
                  options: (Object.keys(EOQ_NOTE_WORDS) as EoqNote[]).map(k => ({ value: k, label: EOQ_NOTE_WORDS[k].word })),
                  onChange: next => { setPicks({ notes: next as EoqNote[] }); setOffset(0) },
                }, {
                  key: 'class', label: 'ABC × XYZ', kind: 'multiselect', allLabel: 'Any', value: cells,
                  options: XYZ_CELLS.map(c => ({ value: c, label: cellWords(c) })),
                  onChange: next => { setPicks({ cells: next as XyzCell[] }); setOffset(0) },
                }]}
                onClear={filtered ? clear : undefined}
                activeCount={(q.trim() ? 1 : 0) + notes.length + cells.length}
              />
            </GridToolbar>
          )}
          footer={rows && shown.length > 0 ? (
            <PlanFooter offset={offset} pageSize={pageSize} total={shown.length} noun={shown.length === 1 ? 'row' : 'rows'} note={eoqFootWords(eoq.data)} onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />
          ) : undefined}
        >
          {eoqBody}
        </GridCard>

        <SlowMoversSection enabled={on} narrow={narrow} heldReason={slowHeld} />

        <div className={s.pair}>
          <Card padded header="Signals · last 7 days" description="SKUs that sell at least twice as fast as in the last 30 days, or at most half as fast as before" headerAction={<Button size="sm" variant="link" touch={narrow} asChild><Link href={`${PO_PAGE}?view=late`}>Late orders</Link></Button>}>
            <div className={s.cardBody}>
            {!faster && jumps.error
              ? <ReadError thing="the sales jumps" error={readFailedWords(jumps.error)} shown={false} onRetry={() => jumps.refetch()} reading={jumps.loading} />
              : !faster
                ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the sales jumps">{[0, 1].map(i => <Skeleton key={i} height={24} />)}</div>
                : faster.length
                  ? (
                    <div className={s.cardBody}>
                      <SummaryTable
                        label="Sales jumps"
                        density="roomy"
                        columns={['Product', 'Sells', 'Faster']}
                        align={[undefined, 'right', 'right']}
                        widths={[undefined, '132px', '64px']}
                        rows={faster.map(r => ({ id: r.id, cells: [
                          <span key="p" className={s.cellStack}>
                            <Link href={areaWindowHref(SKU_WINDOW, INSIGHTS_PATH, r.sku, undefined, 'forecast')} scroll={false} className="nds-cell-title-link">{r.name}</Link>
                            <span className={s.cellSub}>{r.sku} · {r.where}</span>
                          </span>,
                          r.speed,
                          <strong key="t">{r.times}</strong>,
                        ] }))}
                      />
                      {jumps.data!.total > faster.length && <p className={s.muted}>The {faster.length} biggest of {jumps.data!.total} are shown.</p>}
                    </div>
                  )
                  : <p className={s.muted}>None found: no SKU sells twice as fast as before.</p>}
            {!slower && falls.error
              ? <ReadError thing="the falls in sales" error={readFailedWords(falls.error)} shown={false} onRetry={() => falls.refetch()} reading={falls.loading} />
              : !slower
                ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the falls in sales">{[0, 1].map(i => <Skeleton key={i} height={24} />)}</div>
                : slower.length
                  ? (
                    <div className={s.cardBody}>
                      <SummaryTable
                        label="Falls in sales"
                        density="roomy"
                        columns={['Product', 'Sells', 'Slower']}
                        align={[undefined, 'right', 'right']}
                        widths={[undefined, '132px', '64px']}
                        rows={slower.map(r => ({ id: r.id, cells: [
                          <span key="p" className={s.cellStack}>
                            <Link href={areaWindowHref(SKU_WINDOW, INSIGHTS_PATH, r.sku, undefined, 'forecast')} scroll={false} className="nds-cell-title-link">{r.name}</Link>
                            <span className={s.cellSub}>{r.sku} · {r.where}{r.out ? ' · out of stock now' : ''}</span>
                          </span>,
                          r.speed,
                          <strong key="t">{r.down}</strong>,
                        ] }))}
                      />
                      {falls.data!.total > slower.length && <p className={s.muted}>The {slower.length} biggest of {falls.data!.total} are shown.</p>}
                    </div>
                  )
                  : <p className={s.muted}>None found: no SKU that sold a piece a day fell to half of it.</p>}
            </div>
          </Card>
          <Card padded header="Cannibalization" description="When one SKU sells more, which sells less">
            {!pairs && cannibal.error
              ? <ReadError thing="the cannibalization" error={readFailedWords(cannibal.error)} shown={false} onRetry={() => cannibal.refetch()} reading={cannibal.loading} />
              : !pairs
                ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the cannibalization">{[0, 1].map(i => <Skeleton key={i} height={24} />)}</div>
                : pairs.length
                  ? <DataGrid<CannibalRow> ariaLabel="Cannibalization" size="sm" columns={cannibalCols} rows={pairs} rowKey={r => r.id} />
                  : <p className={s.muted}>None found: no new SKU took sales from an older one in the last weeks.</p>}
          </Card>
        </div>

        <div className={s.pair}>
          <Card padded header="Demand for a new listing" description="A first forecast for a SKU with no sales, from similar SKUs">
            <div className={s.cardBody}>
              <div className={s.row}>
                <Select size="sm" aria-label="SKU" value={picked} onChange={e => { setPick(e.target.value); setEstimate({ body: null, error: null, running: false }) }} disabled={!choices.length}>
                  {choices.length ? choices.map(c => <option key={c.productId} value={c.productId}>{c.sku}</option>) : <option value="">No SKU to estimate</option>}
                </Select>
                <Button size="sm" touch={narrow} heldReason={estimate.running ? 'Running…' : picked ? null : 'Pick a SKU first'} onClick={() => void runEstimate()}>Estimate</Button>
              </div>
              {estimate.error
                ? <p className={s.muted}>No estimate: {estimate.error}</p>
                : nl && (
                  <div className={s.three}>
                    <div className={s.fact}><span className={s.factLabel}>Like</span><span>{nl.like}</span></div>
                    <div className={s.fact}><span className={s.factLabel}>First 30 days</span><span>{nl.first30}</span></div>
                    <div className={s.fact}><span className={s.factLabel}>Compared with</span><span>{estimate.body?.comparableCount ?? 0} similar SKUs</span></div>
                  </div>
                )}
            </div>
          </Card>
          <Card padded header="Kept on Stock" description="You find these in Stock">
            <div className={s.links}>
              {KEPT_ON_STOCK.map(l => <Button key={l.href} size="sm" touch={narrow} asChild><Link href={l.href}>→ {l.label}</Link></Button>)}
            </div>
          </Card>
        </div>

        {using && (
          <UseQtyDialog
            row={using}
            rows={rows ?? []}
            narrow={narrow}
            heldReason={slowHeld ? USE_QTY_HELD : null}
            onClose={() => setUsing(null)}
            onSaved={words => { setUsing(null); toast(words, 'success'); stored.refetch() }}
          />
        )}
        {recomputeOpen && (
          <Modal
            open
            size="sm"
            onClose={() => setRecomputeOpen(false)}
            title="Recompute ABC classes now?"
            subtitle="Uses the revenue of the last 90 days. Takes about 10 s."
            footer={(
              <>
                <Button onClick={() => setRecomputeOpen(false)}>Cancel</Button>
                <Button variant="primary" heldReason={abcHeld} onClick={() => void recompute()}>Recompute</Button>
              </>
            )}
          >
            <div className={s.cardBody}>
              <p className={s.muted}>Suggestions pick up new classes at the 04:30 run, or right away with <strong>Also recompute suggestions</strong>.</p>
              <Checkbox
                checked={alsoSuggest && !suggestHeld}
                disabled={!!suggestHeld}
                onChange={e => setAlsoSuggest(e.target.checked)}
                label={suggestHeld ? `Also recompute suggestions (2 min) — ${suggestHeld}` : 'Also recompute suggestions (2 min)'}
              />
            </div>
          </Modal>
        )}
      </div>
    </ReplFrame>
  )
}
