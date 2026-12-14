'use client'

/**
 * FBA home › SKUs view (`?view=skus`; visual pass spec P2 §B3, boards F03FbaSkuSettings + F04FbaCalculator).
 *
 *   strip    Cover at Amazon, every FBA SKU · N SKUs · n below the reorder point — the band strip (a chip = `&band=`)
 *   note     where the numbers come from
 *   list     the SKU grid (1440) / SKU cards (390) — `views/skus/SkusGrid.tsx`
 *   window   `&sku=<sku>` (old `?calc=` read the same) — `views/skus/SkuWindow.tsx`
 *
 * The address is the state (`q`, `band`, `market`, `srule`, `decision`, `sku`). Reads (GET only) are re-read when
 * `ctx.automationTick` moves: the per-SKU maths, the rules and each rule's last run; the window adds the SKU's history
 * and the open proposals. Nothing here writes.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Search } from 'lucide-react'

import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, EmptyState } from '@/design-system/components'
import type { DetailNav } from '@/design-system/patterns'
import { Button, Input, Select } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'

import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { SkusGrid } from './skus/SkusGrid'
import { SkuWindow } from './skus/SkuWindow'
import {
  COPY, DECISION_FILTER_WORDS, DECISION_KEYS, READS, SKUS_EMPTY, SKUS_NO_MATCH, bandSegments, countText, csvName, filterRows, footText,
  lastRuns, marketToRead, parseSkusParams, pendingFor, proposalHref, readHistory, readPending, readRules, readRunLines, readSkuAnswer, ruleWords,
  skuRefusalState, skuRows, skusChange, skusCsv, stripSummary, unknownSku, windowView,
  type AutoRead, type BandKey, type DecisionKey, type PendingProposal, type RunLine, type SkuRead, type SkusParams,
} from './skus/skusModel'
import { withViewParams, type FbaViewContext } from './viewContext'
import s from './skus/skus.module.css'

const SEARCH_DEBOUNCE_MS = 250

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

  // ── The reads: the maths [Q] (kept with its last good answer), the rules [R] and their last runs [RL] ──
  const [read, setRead] = useState<{ data: SkuRead | null; url: string | null; error: string | null }>({ data: null, url: null, error: null })
  const [auto, setAuto] = useState<{ data: AutoRead | null; error: string | null }>({ data: null, error: null })
  const [poolMarkets, setPoolMarkets] = useState<readonly string[] | null>(null)
  const url = READS.skus(marketToRead(state.market, poolMarkets))
  const abort = useRef<AbortController | null>(null)
  const load = useCallback(async () => {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const signal = controller.signal
    const maths = (async () => {
      try {
        const { status, body } = await getJson(url, signal)
        if (signal.aborted) return
        const data = readSkuAnswer(status, body)
        if (data.ok) setPoolMarkets(data.answer.pool.markets)
        setRead({ data, url, error: null })
      } catch (e) {
        if (signal.aborted) return
        setRead((prev) => ({ data: prev.data, url: prev.url, error: e instanceof Error ? e.message : String(e) }))
      }
    })()
    const rules = (async () => {
      try {
        const r = await getJson(READS.rules(), signal)
        const list = readRules(r.status, r.body)
        if (!list) throw new Error(r.status === 403 ? 'You may not see the FBA rules.' : `The rules answered ${r.status}.`)
        const runIds = [...new Set(list.flatMap((x) => (x.lastRunId ? [x.lastRunId] : [])))]
        const runs = await Promise.all(runIds.map((id) => getJson(READS.run(id), signal).then((a) => readRunLines(a.status, a.body)).catch(() => [] as RunLine[])))
        if (signal.aborted) return
        setAuto({ data: { rules: list, lines: runs.flat() }, error: null })
      } catch (e) {
        if (signal.aborted) return
        setAuto((prev) => ({ data: prev.data, error: e instanceof Error ? e.message : String(e) }))
      }
    })()
    await Promise.all([maths, rules])
  }, [url])
  useEffect(() => { void load() }, [load, automationTick])
  useEffect(() => () => abort.current?.abort(), [])

  const current = read.url === url
  const answer = current && read.data?.ok ? read.data.answer : null
  const refusal = current && read.data && !read.data.ok ? read.data : null
  const all = useMemo(() => (answer ? skuRows(answer, auto.data) : []), [answer, auto.data])
  const rows = useMemo(() => filterRows(all, state), [all, state])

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
  const winRow = state.sku && answer ? answer.rows.find((r) => r.sku === state.sku) ?? null : null
  const view = useMemo(() => (winRow && answer ? windowView(winRow, answer, auto.data, timeZone) : null), [winRow, answer, auto.data, timeZone])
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
  const navIds = useMemo(() => rows.map((r) => r.sku), [rows])
  const nav: DetailNav | undefined = winRow && navIds.includes(winRow.sku)
    ? { ids: navIds, current: winRow.sku, onGo: (sku) => go({ sku }), noun: 'SKU' }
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
  const failed = skuRefusal || (read.error && !answer) ? (
    <EmptyState
      title={skuRefusal?.title ?? 'FBA cover could not be read'}
      description={skuRefusal?.description ?? `${read.error} Nothing was changed.`}
      action={skuRefusal && !skuRefusal.retry ? undefined : <Button size="sm" onClick={() => void load()}>Try again</Button>}
    />
  ) : null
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
  const rules = auto.data?.rules.filter((r) => !answer || r.market === answer.market) ?? []
  const filters = (
    <>
      <Select size="sm" aria-label={COPY.market} value={answer?.market ?? state.market ?? ''} onChange={(e) => go({ market: e.target.value || null })}>
        {(answer?.pool.markets.length ? answer.pool.markets : [answer?.market ?? state.market ?? '']).filter(Boolean).map((m) => <option key={m} value={m}>{COPY.market}: {m}</option>)}
        {!answer && !state.market && <option value="">{COPY.market}</option>}
      </Select>
      <Select size="sm" aria-label={COPY.rule} value={state.rule ?? ''} onChange={(e) => go({ rule: e.target.value || null })}>
        <option value="">{COPY.rule}: all</option>
        {rules.map((r) => <option key={r.id} value={r.id}>{ruleWords(r)} · {r.name}</option>)}
        <option value="none">No rule</option>
      </Select>
      <Select size="sm" aria-label={COPY.decision} value={state.decision ?? ''} onChange={(e) => go({ decision: (e.target.value || null) as DecisionKey | null })}>
        <option value="">{COPY.decision}: all</option>
        {DECISION_KEYS.map((k) => <option key={k} value={k}>{DECISION_FILTER_WORDS[k]}</option>)}
      </Select>
    </>
  )
  const tools = <Button size="sm" onClick={exportCsv} heldReason={answer ? null : 'The FBA numbers are not read yet.'}><Download size={13} aria-hidden /> {COPY.exportCsv}</Button>

  const segments = bandSegments(all)
  const summary = stripSummary(all)

  return (
    <div className={s.view}>
      <div className={s.strip}>
        <StageBar
          label={COPY.stripTitle}
          title={COPY.stripTitle}
          summary={answer ? <><span className={s.stripCount}>{summary.count}</span>{summary.below && <> · <span className={s.stripBelow}>{summary.below}</span></>}</> : undefined}
          noun="SKUs"
          status={answer ? 'ready' : failed ? 'failed' : 'loading'}
          segments={segments.map((g) => ({ ...g, heldReason: `No SKU is ${g.label}` }))}
          selected={state.band}
          onSelect={(id) => go({ band: id as BandKey | null })}
          touch={phone}
        />
        {!phone && <p className={s.note}>{COPY.note}</p>}
      </div>
      {read.error && answer && (
        <Banner tone="warning" title="FBA cover could not be read again" action={<Button size="sm" onClick={() => void load()}>Try again</Button>}>
          {read.error} The rows below are from the last read.
        </Banner>
      )}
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
      />
    </div>
  )
}
