'use client'

/**
 * FBA home › SKUs view v3 (`?view=skus`; board F39FbaSkusV3, the window F40FbaSkuWindowV3; before F03/F04, X11/X13).
 *
 *   strip    "Supply status at Amazon, every SKU in a rule · N SKUs · n out or critical" — the one ladder Out · Critical ·
 *            Low · OK · Over (`SupplyLadderBar`; the level from `fbaSupplyLevel`, the band's own days); a part is the
 *            Supply filter (`&supply=`, the old `&band=` read the same). It counts the SKUs in a rule that runs.
 *   note     what the send line draws; Amazon's advice is never in our maths; case packs are edited on the product
 *   list     the SKUs in a rule (`views/skus/SkusGrid.tsx`; the Rule chip's "No rule" shows the others), 25 a page;
 *            Market · Supply · Rule · Last night chips (DS FilterBar) · Views · Columns · Export CSV (`AreaToolbarEnd`)
 *   window   `&sku=<sku>` (old `?calc=` read the same) — `views/skus/SkuWindow.tsx`; `&tab=forecast|case|supply|runs`
 *
 * Markets: no `market` = every market a rule names (one read each; a SKU is listed once per market, each with its own
 * rule). Reads (GET only) are re-read when `ctx.automationTick` moves: the per-SKU maths, the rules, each rule's last
 * run and the business's units a SKU; the window adds the SKU's history and the cards that hold it. Nothing here writes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { SUPPLY_LEVELS, SUPPLY_LEVEL_WORDS, type SupplyLevel } from '@nexus/shared/supply-status'

import { Banner, EmptyState } from '@/design-system/components'
import { useGridState, type GridApi, type GridDensityName } from '@/design-system/grid'
import { FilterBar, type DetailNav, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { SupplyLadderBar } from '@/design-system/viz/supply'
import { getBackendUrl } from '@/lib/backend-url'

import { ReadError } from '../../../_ui/ReadError'
import { AreaToolbarEnd } from '../../../_ui/AreaToolbarEnd'
import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { useStockSupply } from '../../../_area/supply/useStockSupply'
import { SKU_COLUMNS, SkusGrid } from './skus/SkusGrid'
import { SkuWindow } from './skus/SkuWindow'
import { SendNeedButton } from '../send/SendNeedButton'
import {
  COPY, NOT_READ_TEXT, DECISION_FILTER_WORDS, DECISION_KEYS, READS, SKUS_EMPTY, SKUS_NO_MATCH, countText, csvName, filterRows,
  SKUS_NONE_UNREAD, SUPPLY_TAB, lastRuns, marketsToRead, notRead, notReadCount, notReadTitle, parseSkusParams, readHistory, readPending, readRules, readRunLines, readSkuAnswer, ruleWords,
  skuRefusalState, skuRows, skusChange, skusCsv, skusPress, stripRows, unknownSku, windowRow, windowView,
  type AutoRead, type DecisionKey, type FbaSkuAnswer, type PendingProposal, type RunLine, type SkuRead, type SkuRowView, type SkusParams,
} from './skus/skusModel'
import { STRIP_COPY, readProposalRefs, supplyCounts, supplySummary, windowAction, type SkuProposalRef } from './skus/skusV3'
import { supplyRowOf } from './skus/skusSupply'
import { SETTINGS_ROUTE, readSettings } from './rules/settingsModel'
import { withViewParams, type FbaViewContext } from './viewContext'
import s from './skus/skus.module.css'

const SEARCH_DEBOUNCE_MS = 250
const PAGE_SIZES = [25, 50, 100, 200] as const
/** The supply hook writes no address here (the Supply filter is this view's own). */
const noop = () => {}
const APPROVED = '/api/fba/inbound/automation/proposals?status=APPROVED&limit=50'

async function getJson(url: string, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  let res: Response
  try { res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store', signal }) } catch (e) {
    if (signal?.aborted) throw e
    throw new Error(e instanceof Error && e.message ? e.message : 'No answer from the server.')
  }
  return { status: res.status, body: await res.json().catch(() => null) }
}

interface SheetView { columns?: string[]; density?: GridDensityName }
const ALL_COLUMNS = SKU_COLUMNS.map((c) => c.colId as string)
const COLUMN_SPECS = SKU_COLUMNS.map((c) => ({ key: c.colId as string, label: c.headerName as string, locked: !!c.lockVisible }))

export default function SkusView({ ctx }: { ctx: FbaViewContext }) {
  const { query, setParams, phone, automationTick, timeZone } = ctx
  const state = useMemo(() => parseSkusParams(query), [query])
  const go = useCallback((change: Partial<SkusParams>) => setParams(skusChange(change)), [setParams])

  // ── The reads: the rules [R], their last runs [RL] and the business's units a SKU first (they name the markets and
  //    the limits), then the maths [Q] per market (kept with its last good answer) ──
  const [read, setRead] = useState<{ answers: FbaSkuAnswer[] | null; refusal: Extract<SkuRead, { ok: false }> | null; key: string | null; error: string | null }>({ answers: null, refusal: null, key: null, error: null })
  const [auto, setAuto] = useState<{ data: AutoRead | null; error: string | null }>({ data: null, error: null })
  const readKey = state.market ?? '*'
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const signal = controller.signal
    let rules: AutoRead['rules'] | null = null
    try {
      const [r, set] = await Promise.all([getJson(READS.rules(), signal), getJson(SETTINGS_ROUTE, signal).catch(() => null)])
      const list = readRules(r.status, r.body)
      if (!list) throw new Error(r.status === 403 ? 'You may not see the FBA rules.' : `The rules answered ${r.status}.`)
      rules = list
      let unitLimits: AutoRead['unitLimits']
      try { const x = set ? readSettings(set.status, set.body) : null; unitLimits = x ? { min: x.fbaAutoMinUnits, max: x.fbaAutoMaxUnitsPerSku } : undefined } catch { unitLimits = undefined }
      const runIds = [...new Set(list.flatMap((x) => (x.lastRunId ? [x.lastRunId] : [])))]
      const runs = await Promise.all(runIds.map((id) => getJson(READS.run(id), signal).then((a) => readRunLines(a.status, a.body)).catch(() => [] as RunLine[])))
      if (signal.aborted) return
      setAuto({ data: { rules: list, lines: runs.flat(), unitLimits }, error: null })
    } catch (e) {
      if (signal.aborted) return
      setAuto((prev) => ({ data: prev.data, error: e instanceof Error ? e.message : String(e) }))
    }
    try {
      const markets = marketsToRead(state.market, rules)
      const answers = await Promise.all(markets.map(async (m) => { const { status, body } = await getJson(READS.skus(m), signal); return readSkuAnswer(status, body) }))
      if (signal.aborted) return
      const ok = answers.flatMap((a) => (a.ok ? [a.answer] : []))
      const refusal = answers.find((a): a is Extract<SkuRead, { ok: false }> => !a.ok) ?? null
      setRead({ answers: ok.length ? ok : null, refusal: ok.length ? null : refusal, key: readKey, error: null })
    } catch (e) {
      if (signal.aborted) return
      setRead((prev) => ({ ...prev, error: e instanceof Error ? e.message : String(e) }))
    }
  }, [state.market, readKey])
  useEffect(() => { void load() }, [load, automationTick])
  useEffect(() => () => abort.current?.abort(), [])

  const current = read.key === readKey
  const answers = current ? read.answers : null
  const answer = answers?.[0] ?? null
  const refusal = current ? read.refusal : null
  const all = useMemo(() => (answers ? skuRows(answers, auto.data) : []), [answers, auto.data])
  // v3 lists the SKUs in a rule once the rules are read (the Rule chip's "No rule" shows the rest).
  // With no rule at all every FBA SKU is listed: a person can send without one.
  const noRules = auto.data?.rules.length === 0
  const inRuleOnly = !!auto.data && !noRules
  const rows = useMemo(() => filterRows(all, state, inRuleOnly), [all, state, inRuleOnly])

  // ── The pages (25 a page; a filter starts again at page 1) ──
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0])
  const [page, setPage] = useState(1)
  const filterKey = `${state.q}|${state.supply}|${state.rule}|${state.decision}|${state.unread}|${readKey}`
  useEffect(() => { setPage(1) }, [filterKey])
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const shownPage = Math.min(page, pageCount)
  const pageRows = useMemo(() => rows.slice((shownPage - 1) * pageSize, shownPage * pageSize), [rows, shownPage, pageSize])

  // ── X11: the shown rows' supply statuses (batched GET /api/fulfillment/supply?ids=…), read again with the FBA read and
  //    on supply.status_changed (the Outbound stream). Cells only: the strip counts the FBA levels of this read. ──
  const supplyRows = useMemo(() => pageRows.map(supplyRowOf), [pageRows])
  const supplyStamp = answer ? Date.parse(answer.generatedAt) || automationTick : null
  const supply = useStockSupply({ rows: supplyRows, query: '', navigate: noop, enabled: !!answer, stamp: supplyStamp, stream: 'outbound', counts: false })

  // ── Views · Columns (each saved view keeps its columns and density) ──
  const [visible, setVisible] = useState<string[]>(ALL_COLUMNS)
  const [density, setDensity] = useState<GridDensityName>('compact')
  const sheetRef = useRef({ visible, density })
  sheetRef.current = { visible, density }
  const gridState = useGridState<SheetView>({
    surface: 'outbound-fba-skus', baseUrl: getBackendUrl(), autoRestore: false,
    getPageState: () => ({ columns: sheetRef.current.visible, density: sheetRef.current.density }),
    applyPageState: (v) => {
      if (!v || typeof v !== 'object') return
      if (Array.isArray(v.columns) && v.columns.length) setVisible(v.columns.filter((c) => ALL_COLUMNS.includes(c)))
      if (v.density) setDensity(v.density)
    },
    persistKeys: ['columnSizing', 'columnOrder'],
  })
  const bindRef = useRef(gridState.bind)
  bindRef.current = gridState.bind
  const bindViews = useCallback((e: { api: GridApi<SkuRowView> }) => { bindRef.current(e.api) }, [])
  const columns = useMemo(() => SKU_COLUMNS.filter((c) => c.lockVisible || visible.includes(c.colId as string)), [visible])

  // ── The search box: typed here, written to the address a moment later ──
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const t = setTimeout(() => go({ q: draft }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [draft, state.q, go])
  const searchRef = useRef<HTMLInputElement>(null)

  // ── The window: its row, the SKU's history [H] and the cards that hold it (open [P], and the sends the run made) ──
  const win = useMemo(() => (state.sku && answers ? windowRow(state.sku, answers, all, state.market) : null), [state.sku, answers, all, state.market])
  const winRow = win?.row ?? null
  const view = useMemo(() => (win ? windowView(win.row, win.answer, auto.data, timeZone) : null), [win, auto.data, timeZone])
  const [hist, setHist] = useState<{ productId: string; lines: RunLine[] | null; pending: PendingProposal[]; refs: SkuProposalRef[]; error: string | null } | null>(null)
  const winProduct = winRow?.productId ?? null
  useEffect(() => {
    if (!winProduct) return
    const controller = new AbortController()
    setHist((prev) => (prev?.productId === winProduct ? prev : { productId: winProduct, lines: null, pending: [], refs: [], error: null }))
    const none = { status: 0, body: null }
    void (async () => {
      try {
        const [h, p, a] = await Promise.all([
          getJson(READS.history(winProduct), controller.signal),
          getJson(READS.pending(), controller.signal).catch(() => none),
          getJson(APPROVED, controller.signal).catch(() => none),
        ])
        if (controller.signal.aborted) return
        const lines = readHistory(h.status, h.body)
        setHist({ productId: winProduct, lines, pending: readPending(p.status, p.body), refs: [...readProposalRefs(p.status, p.body), ...readProposalRefs(a.status, a.body)], error: lines ? null : 'The last runs could not be read.' })
      } catch {
        if (controller.signal.aborted) return
        setHist({ productId: winProduct, lines: null, pending: [], refs: [], error: 'The last runs could not be read.' })
      }
    })()
    return () => controller.abort()
  }, [winProduct, automationTick])
  const winHist = hist && hist.productId === winProduct ? hist : null
  const runs = useMemo(() => (winHist?.lines ? lastRuns(winHist.lines, winHist.pending, winRow?.inDrafts ?? 0) : null), [winHist, winRow?.inDrafts])
  // "Send 36 units": the SKUs shown that need units, or this SKU. An open card on the SKU is decided first, there.
  const [sendFailed, setSendFailed] = useState<{ sku: string | null; words: string } | null>(null)
  useEffect(() => { setSendFailed(null) }, [state.sku, filterKey])
  const sends = ctx.today?.needsYou.sends ?? []
  const fromCode = answer?.from.code ?? null
  const listPress = skusPress(rows, fromCode, sends)
  const winPress = winRow && win ? skusPress(all.filter((r) => r.productId === winRow.productId && r.market === win.answer.market), fromCode, sends) : null
  const sendButton = (p: NonNullable<ReturnType<typeof skusPress>>, sku: string | null, extra: { className?: string; block?: boolean; size?: 'md' } = {}) => (
    <SendNeedButton
      label={p.label} productIds={p.productIds} market={p.market} shown={p.shown} heldReason={ctx.heldReason ?? p.held} phone={phone}
      onFailed={(words) => setSendFailed({ sku, words })} {...extra}
    />
  )
  const action = winProduct && winHist ? windowAction(winProduct, winHist.refs, query) : null

  const open = useCallback((sku: string) => go({ sku }), [go])
  const close = useCallback(() => go({ sku: null }), [go])
  const winError = state.sku
    ? answer && !winRow ? unknownSku(state.sku)
      : refusal ? skuRefusalState(refusal.refusal, refusal.message).description
        : read.error && !answer ? `${read.error} Nothing was changed.` : null
    : null
  const navIds = useMemo(() => [...new Set(rows.map((r) => r.sku))], [rows])
  const nav: DetailNav | undefined = winRow && navIds.includes(winRow.sku)
    ? { ids: navIds, current: winRow.sku, onGo: (sku) => go({ sku, tab: state.tab }), noun: 'SKU' }
    : undefined
  const today = useMemo(() => new Date(answer?.generatedAt ?? Date.now()), [answer?.generatedAt])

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

  // ── Render ──
  const skuRefusal = refusal ? skuRefusalState(refusal.refusal, refusal.message) : null
  // A refusal (no Amazon account, …) has its own words; a failed read is the Outbound ReadError (R-V1).
  const failed = skuRefusal ? (
    <EmptyState
      title={skuRefusal.title}
      description={skuRefusal.description}
      action={skuRefusal.retry ? <Button size="sm" onClick={() => void load()}>Try again</Button> : undefined}
    />
  ) : read.error && !answer ? <ReadError thing="the FBA cover" error={read.error} shown={false} onRetry={() => void load()} /> : null
  const filtered = !!(state.q || state.supply || state.rule || state.decision || state.unread)
  const noneUnread = !!state.unread && !all.some(notRead)
  const noRuleYet = inRuleOnly && !filtered && all.length > 0
  const empty = answer && rows.length === 0 ? (
    <EmptyState
      title={noRuleYet ? 'No SKU is in a rule yet' : (noneUnread ? SKUS_NONE_UNREAD : filtered ? SKUS_NO_MATCH : SKUS_EMPTY).title}
      description={noRuleYet ? `${all.length} FBA SKUs have no rule. Make a rule, or pick “No rule” in the Rule filter to see them.` : (noneUnread ? SKUS_NONE_UNREAD : filtered ? SKUS_NO_MATCH : SKUS_EMPTY).description}
      action={filtered
        ? <Button size="sm" onClick={() => { setDraft(''); go({ q: '', supply: null, rule: null, decision: null, unread: null }) }}>{COPY.clear}</Button>
        : noRuleYet ? <Button size="sm" onClick={() => go({ rule: 'none' })}>Show the SKUs with no rule</Button> : undefined}
    />
  ) : null

  const search = (
    <Input
      ref={searchRef}
      size="sm"
      type="search"
      aria-label={COPY.search}
      placeholder={COPY.search}
      leadingIcon={<Search size={13} aria-hidden />}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
    />
  )
  const markets = useMemo(() => [...new Set([...(auto.data?.rules.map((r) => r.market) ?? []), ...(answers ?? []).flatMap((a) => [a.market, ...a.pool.markets]), ...(state.market ? [state.market] : [])])].filter(Boolean).sort(), [auto.data, answers, state.market])
  const rules = auto.data?.rules.filter((r) => !state.market || r.market === state.market) ?? []
  const dimensions: FilterDimension[] = [
    {
      key: 'market', label: COPY.market, kind: 'listbox', value: state.market ?? '', onChange: (v) => go({ market: v || null }),
      options: [{ value: '', label: 'All markets' }, ...markets.map((m) => ({ value: m, label: `Amazon ${m}`, short: m }))],
    },
    {
      key: 'supply', label: 'Supply', kind: 'listbox', value: state.supply ?? '', onChange: (v) => go({ supply: (v || null) as SupplyLevel | null }),
      options: [{ value: '', label: 'Every level' }, ...SUPPLY_LEVELS.map((l) => ({ value: l, label: SUPPLY_LEVEL_WORDS[l] }))],
    },
    {
      key: 'rule', label: COPY.rule, kind: 'listbox', value: state.rule ?? '', onChange: (v) => go({ rule: v || null }),
      options: [{ value: '', label: 'Every rule' }, ...rules.map((r) => ({ value: r.id, label: ruleWords(r) })), { value: 'none', label: 'No rule' }],
    },
    {
      key: 'decision', label: 'Last night', kind: 'listbox', value: state.decision ?? '', onChange: (v) => go({ decision: (v || null) as DecisionKey | null }),
      options: [{ value: '', label: 'Every decision' }, ...DECISION_KEYS.map((k) => ({ value: k, label: DECISION_FILTER_WORDS[k] }))],
    },
  ]
  const activeFilters = (state.market ? 1 : 0) + (state.supply ? 1 : 0) + (state.rule ? 1 : 0) + (state.decision ? 1 : 0)
  const filters = (
    <FilterBar layout="chips" dimensions={dimensions} activeCount={activeFilters} onClear={() => go({ market: null, supply: null, rule: null, decision: null })} />
  )
  const tools = (
    <>
      {listPress && sendButton(listPress, null)}
      <AreaToolbarEnd
        views={gridState as never}
        viewsHeldReason={ctx.heldReason}
        columns={COLUMN_SPECS}
        defaultVisible={ALL_COLUMNS}
        visible={visible}
        onColumns={(next) => { setVisible(next); gridState.markDirty() }}
        density={density}
        onDensity={(d) => { setDensity(d); gridState.markDirty() }}
        onExport={exportCsv}
        exportHeldReason={answer ? (rows.length ? null : 'No rows to export') : 'The FBA numbers are not read yet.'}
      />
    </>
  )

  const counted = noRules ? all : stripRows(all)
  const stripTitle = noRules ? STRIP_COPY.titleAll : STRIP_COPY.title
  // SKUs, not rows: a SKU is listed once per market.
  const unreadCount = new Set(all.filter(notRead).map((r) => r.productId)).size
  const summary = supplySummary(counted)
  const from = rows.length ? (shownPage - 1) * pageSize + 1 : 0
  const pageCountWords = <><b>{from}–{Math.min(rows.length, shownPage * pageSize)}</b> of {rows.length.toLocaleString('en-GB')} SKUs{answer?.truncated ? ' · only the first 2,000 FBA SKUs are read' : ''}</>

  return (
    <div className={s.view}>
      <div className={s.strip}>
        <SupplyLadderBar
          label={stripTitle}
          title={stripTitle}
          counts={supplyCounts(counted)}
          summary={answer ? <><span className={s.stripCount}>{summary.count}</span>{summary.atRisk && <> · <span className={s.stripBelow}>{summary.atRisk}</span></>}</> : undefined}
          noun="SKUs"
          status={answer ? 'ready' : failed ? 'failed' : 'loading'}
          selected={state.supply}
          onSelect={(level) => go({ supply: level })}
          phone="grid"
          size={phone ? 'sm' : undefined}
        />
        {!phone && <p className={s.note}>{STRIP_COPY.note}</p>}
      </div>
      {answer && <ReadError thing="the FBA cover" error={read.error} shown onRetry={() => void load()} />}
      {auto.error && (
        <Banner tone="warning" title={COPY.rulesFailed} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
          {auto.error} {auto.data ? 'The Rule and Last night columns are from the last read.' : 'Every FBA SKU is listed; Min – max and Last night show “—”.'}
        </Banner>
      )}
      {unreadCount > 0 && (
        <Banner tone="warning" title={notReadTitle(unreadCount)}
          action={<Button size="sm" onClick={() => go({ unread: state.unread ? null : '1' })}>{state.unread ? 'Show every SKU' : 'Show them'}</Button>}>
          {NOT_READ_TEXT}
        </Banner>
      )}
      {sendFailed && sendFailed.sku === null && <Banner tone="warning" title="No send was opened" onDismiss={() => setSendFailed(null)}>{sendFailed.words}</Banner>}
      {phone && listPress && sendButton(listPress, null, { block: true })}
      <SkusGrid
        phone={phone}
        rows={answer ? pageRows : null}
        state={failed ?? empty}
        count={answer ? (state.unread ? notReadCount(rows.length) : countText(rows.length, inRuleOnly && state.rule !== 'none')) : 'FBA SKUs'}
        search={search}
        filters={filters}
        tools={tools}
        columns={columns}
        density={density}
        pager={answer ? { page: shownPage, pageCount, pageSize, sizes: PAGE_SIZES, onPage: setPage, onPageSize: (n) => { setPageSize(n); setPage(1) }, count: pageCountWords } : null}
        hrefOf={(r) => `${FBA_HOME}${withViewParams(query, skusChange({ sku: r.sku }))}`}
        onOpen={open}
        focusSearch={() => searchRef.current?.focus()}
        windowOpen={!!state.sku}
        supply={supply.store}
        onGridReady={bindViews}
      />

      <SkuWindow
        open={!!state.sku}
        sku={state.sku}
        view={view}
        loading={!!state.sku && !answer && !winError}
        error={winError}
        onRetry={answer ? undefined : () => void load()}
        nav={nav}
        onClose={close}
        runs={runs}
        runsError={winHist?.error ?? null}
        action={action}
        send={winPress ? (className) => sendButton(winPress, state.sku, { className, size: 'md' }) : null}
        sendFailed={sendFailed && sendFailed.sku === state.sku ? sendFailed.words : null}
        today={today}
        tab={state.tab}
        onTab={(tab) => go({ tab })}
        storyHref={`${FBA_HOME}${withViewParams(query, skusChange({ tab: SUPPLY_TAB }))}`}
        phone={phone}
      />
    </div>
  )
}
