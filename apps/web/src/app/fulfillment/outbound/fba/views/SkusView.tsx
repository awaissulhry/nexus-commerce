'use client'

/**
 * FBA home › SKUs view (`?view=skus`; visual pass spec P2 §B3, boards F03FbaSkuSettings + F04FbaCalculator).
 *
 *   strip    Cover at Amazon, every SKU in a rule · N SKUs · n low or critical — the band strip Critical · Low · OK, the
 *            one ladder (`fbaBand.ts`; a chip = `&band=`);
 *            it counts the SKUs in a rule that runs, as the run's bands on Proposals do (fix batch V)
 *   note     where the numbers come from
 *   list     the SKU grid (1440) / SKU cards (390) — `views/skus/SkusGrid.tsx`; its last column is the supply status
 *            (X11, FW-12: `skus/skusSupply.ts`, the statuses read by the shared `useStockSupply`, live on supply.status_changed)
 *   window   `&sku=<sku>` (old `?calc=` read the same) — `views/skus/SkuWindow.tsx`; `&tab=supply` its Supply story tab
 *            (FW-14, X13: the Overview starts with the M card)
 *
 * Markets: no `market` = every market a rule names (one read each; a SKU is listed once per market, each with its own
 * rule), so the SKU a DE proposal is about opens here too. The Market / Rule / Decision chips are the DS FilterBar's
 * (board V02, lead ruling R-V10); a phone keeps one "Filters (n)" button.
 * The address is the state (`q`, `band`, `market`, `srule`, `decision`, `sku`). Reads (GET only) are re-read when
 * `ctx.automationTick` moves: the per-SKU maths, the rules and each rule's last run; the window adds the SKU's history
 * and the open proposals. Nothing here writes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Search } from 'lucide-react'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState } from '@/design-system/components'
import { ReadError } from '../../../_ui/ReadError'
import { FilterBar, type DetailNav, type FilterDimension } from '@/design-system/patterns'
import { Button, Input } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'

import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { useStockSupply } from '../../../_area/supply/useStockSupply'
import { SkusGrid } from './skus/SkusGrid'
import { SkuWindow } from './skus/SkuWindow'
import {
  COPY, DECISION_FILTER_WORDS, DECISION_KEYS, READS, SKUS_EMPTY, SKUS_NO_MATCH, bandSegments, countText, csvName, filterRows, footText,
  SUPPLY_TAB, lastRuns, marketsToRead, parseSkusParams, pendingFor, proposalHref, readHistory, readPending, readRules, readRunLines, readSkuAnswer, ruleWords,
  skuRefusalState, skuRows, skusChange, skusCsv, stripRows, stripSummary, unknownSku, windowRow, windowView,
  type AutoRead, type BandKey, type DecisionKey, type FbaSkuAnswer, type PendingProposal, type RunLine, type SkuRead, type SkusParams,
} from './skus/skusModel'
import { supplyRowOf } from './skus/skusSupply'
import { withViewParams, type FbaViewContext } from './viewContext'
import s from './skus/skus.module.css'

const SEARCH_DEBOUNCE_MS = 250
/** The supply hook writes no address here (no filter on this page). */
const noop = () => {}

async function getJson(url: string, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  let res: Response
  try { res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store', signal }) } catch (e) {
    if (signal?.aborted) throw e
    throw new Error(e instanceof Error && e.message ? e.message : 'No answer from the server.')
  }
  return { status: res.status, body: await res.json().catch(() => null) }
}

export default function SkusView({ ctx }: { ctx: FbaViewContext }) {
  const { query, setParams, phone, automationTick, timeZone } = ctx
  const state = useMemo(() => parseSkusParams(query), [query])
  const go = useCallback((change: Partial<SkusParams>) => setParams(skusChange(change)), [setParams])

  // ── The reads: the rules [R] and their last runs [RL] first (they name the markets), then the maths [Q] per market
  //    (kept with its last good answer) ──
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
      const r = await getJson(READS.rules(), signal)
      const list = readRules(r.status, r.body)
      if (!list) throw new Error(r.status === 403 ? 'You may not see the FBA rules.' : `The rules answered ${r.status}.`)
      rules = list
      const runIds = [...new Set(list.flatMap((x) => (x.lastRunId ? [x.lastRunId] : [])))]
      const runs = await Promise.all(runIds.map((id) => getJson(READS.run(id), signal).then((a) => readRunLines(a.status, a.body)).catch(() => [] as RunLine[])))
      if (signal.aborted) return
      setAuto({ data: { rules: list, lines: runs.flat() }, error: null })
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
  const rows = useMemo(() => filterRows(all, state), [all, state])

  // ── X11: the shown rows' supply statuses (batched GET /api/fulfillment/supply?ids=…), read again with the FBA read and
  //    on supply.status_changed (the Outbound stream). Cells only: no ladder counts, no filter here. ──
  const supplyRows = useMemo(() => rows.map(supplyRowOf), [rows])
  const supplyStamp = answer ? Date.parse(answer.generatedAt) || automationTick : null
  const supply = useStockSupply({ rows: supplyRows, query: '', navigate: noop, enabled: !!answer, stamp: supplyStamp, stream: 'outbound', counts: false })

  // ── The search box: typed here, written to the address a moment later ──
  const [draft, setDraft] = useState(state.q)
  useEffect(() => { setDraft(state.q) }, [state.q])
  useEffect(() => {
    if (draft.trim() === state.q) return
    const t = setTimeout(() => go({ q: draft }), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [draft, state.q, go])
  const searchRef = useRef<HTMLInputElement>(null)

  // ── The window: its row, the SKU's history [H] and the open proposals [P] ──
  const win = useMemo(() => (state.sku && answers ? windowRow(state.sku, answers, all, state.market) : null), [state.sku, answers, all, state.market])
  const winRow = win?.row ?? null
  const view = useMemo(() => (win ? windowView(win.row, win.answer, auto.data, timeZone) : null), [win, auto.data, timeZone])
  const [hist, setHist] = useState<{ productId: string; lines: RunLine[] | null; pending: PendingProposal[]; error: string | null } | null>(null)
  const winProduct = winRow?.productId ?? null
  useEffect(() => {
    if (!winProduct) return
    const controller = new AbortController()
    setHist((prev) => (prev?.productId === winProduct ? prev : { productId: winProduct, lines: null, pending: [], error: null }))
    void (async () => {
      try {
        const [h, p] = await Promise.all([getJson(READS.history(winProduct), controller.signal), getJson(READS.pending(), controller.signal).catch(() => ({ status: 0, body: null }))])
        if (controller.signal.aborted) return
        const lines = readHistory(h.status, h.body)
        setHist({ productId: winProduct, lines, pending: readPending(p.status, p.body), error: lines ? null : 'The last runs could not be read.' })
      } catch {
        if (controller.signal.aborted) return
        setHist({ productId: winProduct, lines: null, pending: [], error: 'The last runs could not be read.' })
      }
    })()
    return () => controller.abort()
  }, [winProduct, automationTick])
  const winHist = hist && hist.productId === winProduct ? hist : null
  const runs = useMemo(() => (winHist?.lines ? lastRuns(winHist.lines, winHist.pending, winRow?.inDrafts ?? 0) : null), [winHist, winRow?.inDrafts])
  const pending = winProduct && winHist ? pendingFor(winProduct, winHist.pending) : null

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
  const filtered = !!(state.q || state.band || state.rule || state.decision)
  const empty = answer && rows.length === 0 ? (
    <EmptyState
      title={(filtered ? SKUS_NO_MATCH : SKUS_EMPTY).title}
      description={(filtered ? SKUS_NO_MATCH : SKUS_EMPTY).description}
      action={filtered ? <Button size="sm" onClick={() => { setDraft(''); go({ q: '', band: null, rule: null, decision: null }) }}>{COPY.clear}</Button> : undefined}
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
      key: 'rule', label: COPY.rule, kind: 'listbox', value: state.rule ?? '', onChange: (v) => go({ rule: v || null }),
      options: [{ value: '', label: 'All rules' }, ...rules.map((r) => ({ value: r.id, label: ruleWords(r) })), { value: 'none', label: 'No rule' }],
    },
    {
      key: 'decision', label: COPY.decision, kind: 'listbox', value: state.decision ?? '', onChange: (v) => go({ decision: (v || null) as DecisionKey | null }),
      options: [{ value: '', label: 'All decisions' }, ...DECISION_KEYS.map((k) => ({ value: k, label: DECISION_FILTER_WORDS[k] }))],
    },
  ]
  const activeFilters = (state.market ? 1 : 0) + (state.rule ? 1 : 0) + (state.decision ? 1 : 0)
  const filters = (
    <FilterBar layout="chips" dimensions={dimensions} activeCount={activeFilters} onClear={() => go({ market: null, rule: null, decision: null })} />
  )
  const tools = <Button size="sm" onClick={exportCsv} heldReason={answer ? null : 'The FBA numbers are not read yet.'}><Download size={13} aria-hidden /> {COPY.exportCsv}</Button>

  const counted = stripRows(all)
  const segments = bandSegments(counted)
  const summary = stripSummary(counted)

  return (
    <div className={s.view}>
      <div className={s.strip}>
        <StageBar
          label={COPY.stripTitle}
          title={COPY.stripTitle}
          summary={answer ? <><span className={s.stripCount}>{summary.count}</span>{summary.below && <> · <span className={s.stripBelow}>{summary.below}</span></>}{summary.noBand && <> · {summary.noBand}</>}</> : undefined}
          noun="SKUs"
          status={answer ? 'ready' : failed ? 'failed' : 'loading'}
          segments={segments.map((g) => ({ ...g, heldReason: `No SKU is ${g.label}` }))}
          selected={state.band}
          onSelect={(id) => go({ band: id as BandKey | null })}
          touch={phone}
        />
        {!phone && <p className={s.note}>{COPY.note}</p>}
      </div>
      {answer && <ReadError thing="the FBA cover" error={read.error} shown onRetry={() => void load()} />}
      {auto.error && (
        <Banner tone="warning" title={COPY.rulesFailed} action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
          {auto.error} {auto.data ? 'The Rule and Last run columns are from the last read.' : 'The Rule and Last run columns show “—”.'}
        </Banner>
      )}
      <SkusGrid
        phone={phone}
        rows={answer ? rows : null}
        state={failed ?? empty}
        count={answer ? countText(all.length) : 'FBA SKUs'}
        foot={answer ? footText(rows.length, all.length, answer.truncated) : 'Reading…'}
        search={search}
        filters={filters}
        tools={tools}
        hrefOf={(r) => `${FBA_HOME}${withViewParams(query, skusChange({ sku: r.sku }))}`}
        onOpen={open}
        focusSearch={() => searchRef.current?.focus()}
        windowOpen={!!state.sku}
        supply={supply.store}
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
        proposalHref={pending ? proposalHref(pending.id) : null}
        today={today}
        tab={state.tab}
        onTab={(tab) => go({ tab })}
        storyHref={`${FBA_HOME}${withViewParams(query, skusChange({ tab: SUPPLY_TAB }))}`}
        phone={phone}
      />
    </div>
  )
}
