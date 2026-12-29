'use client'

/**
 * Plan › What-if (boards R11, R11b).
 *
 *   List     the scenarios: Scenario (name + what changes) · Kind · Dates · Last run · Result vs real · Action
 *            (Run · Edit · "…" Delete permanently…); toolbar = count · search · Kind · Clear | Views · Export CSV;
 *            the shared area footer. A press on a row opens its result below.
 *   Result   "Result · <name>": the last three runs to pick from, Run again; tiles SKUs affected · Units vs real ·
 *            Cost vs real · Run out in this scenario; the changed SKUs (real vs scenario) + Export CSV;
 *            "Show on Cash flow" opens Cash flow with the payments of this what-if beside today's plan.
 *   Weeks    "Week by week": stock and money of each week (ScenarioWeeksCard), counted with the run.
 *   Year     "12-month plan": what to order in each month, Achievable or At risk (YearPlanCard).
 *   Ask      a person who may only look sends the open scenario to the people who may order (AskBanner): a notice in the bell.
 *   Form     ScenarioModal; PATCH sends expectedUpdatedAt → a 409 is the one banner with the server's sentence.
 *   States   loading (a run going: skeleton + words) · empty "No scenario yet" · filtered empty · read failed with Try
 *            again (never "no scenario") · refresh failed · 409 · no permission · a failed run ("could not run").
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Calculator, MoreHorizontal, Pencil, Play, Search } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, MetricStrip, Modal, SummaryTable, useToast } from '@/design-system/components'
import { GridCard, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, SegmentedControl, Select, Skeleton, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import type { UsePolledListResult } from '@/lib/sync/use-polled-list'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { withLock } from '../../../_shared/hidden/Hidden'
import { HIDDEN_HINT, HIDDEN_WORD, isHidden, shownOr } from '../../../_shared/hidden/hiddenMoney'
import { PLAN_API, type PlanContext } from './PlanClient'
import { AskBanner } from './AskBanner'
import { PlanFooter } from './PlanFooter'
import { ScenarioModal } from './ScenarioModal'
import { ScenarioWeeksCard } from './ScenarioWeeksCard'
import { YearPlanCard } from './YearPlanCard'
import { answerError, conflictOf, plural, readFailedWords, signedUnits } from './planWords'
import {
  KINDS, KIND_WORDS, VIEW_WORDS, changedRows, costSum, costWords, createBody, filterScenarios, kindWords, lastRun, lastRunWords, noteWords, patchBody,
  pickScenario, resultCsv, resultSummary, resultWords, runOutWords, runPickWords, runningWords, scenarioDates, scenarioLine, scenariosCsv,
  type RunDetail, type RunSummary, type Scenario, type ScenarioForm, type ScenarioView, type Supplier,
} from './whatIfModel'
import { weeksOf } from './weeksModel'
import s from './plan.module.css'

const PAGE_SIZE = 25
const RESULT_ROWS = 12
const CASH_HELD = 'Cash flow is money, and you may not see what things cost us.'

export interface WhatIfTabProps {
  ctx: PlanContext
  read: UsePolledListResult<{ scenarios: Scenario[] }>
  list: Scenario[] | null
  suppliers: Supplier[]
}

export function WhatIfTab({ ctx, read, list, suppliers }: WhatIfTabProps) {
  const { toast } = useToast()
  const [q, setQ] = useState('')
  const [kinds, setKinds] = useState<string[]>([])
  const [view, setView] = useState<ScenarioView>('all')
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  // Which scenario is open stands in the address: a notice in the bell and Back lead to it.
  const wanted = ctx.scenarioId, show = ctx.show, setWanted = useCallback((id: string | null) => show({ scenario: id }), [show])
  const [editing, setEditing] = useState<Scenario | 'new' | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState<string | null>(null)
  const runningRef = useRef<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<Scenario | null>(null)

  const shown = useMemo(() => (list ? filterScenarios(list, q, kinds, view) : []), [list, q, kinds, view])
  const page = shown.slice(offset, offset + pageSize)
  const filtered = !!(q.trim() || kinds.length || view !== 'all')
  useEffect(() => { setOffset(0) }, [q, kinds, view])
  const selected = list ? pickScenario(list, wanted) : null

  // ── The selected scenario's runs and the picked run's output ──
  const runs = usePolledList<{ runs: RunSummary[] }>({ url: selected ? `${PLAN_API}/scenarios/${encodeURIComponent(selected.id)}/runs?limit=3` : null, intervalMs: 0 })
  const [runId, setRunId] = useState<string | null>(null)
  const runList = useMemo(() => (runs.data?.runs ?? []).filter(r => !r.scenarioId || r.scenarioId === selected?.id), [runs.data, selected?.id])
  useEffect(() => { setRunId(null) }, [selected?.id])
  const pickedRun = runList.find(r => r.id === runId) ?? runList[0] ?? null
  const detail = usePolledList<{ run: RunDetail }>({
    url: selected && pickedRun ? `${PLAN_API}/scenarios/${encodeURIComponent(selected.id)}/runs/${encodeURIComponent(pickedRun.id)}` : null, intervalMs: 0,
  })

  /** The answer of the run on the screen: not while another run is counted, or when it could not run. */
  const output = running !== selected?.id && pickedRun?.status !== 'FAILED' && detail.data?.run?.id === pickedRun?.id ? detail.data?.run?.output ?? null : null

  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => { read.refetch(); runs.refetch(); detail.refetch(); setTick(n => n + 1) }, [read, runs, detail])

  // ── Writes ──
  const run = useCallback(async (sc: Scenario) => {
    if (!ctx.canRun || runningRef.current) return // one run at a time: a second press sends nothing
    runningRef.current = sc.id
    setRunning(sc.id)
    setWanted(sc.id)
    try {
      const res = await fetch(`${getBackendUrl()}${PLAN_API}/scenarios/${encodeURIComponent(sc.id)}/run`, { method: 'POST' })
      const body = (await res.json().catch(() => null)) as { status?: string; errorMessage?: string; runId?: string } | null
      if (!res.ok) toast(`${sc.name} did not run: ${answerError(body, res.status)}`, 'danger')
      else if (body?.status === 'FAILED') toast(`${sc.name} could not run: ${body.errorMessage ?? 'no reason given'}`, 'danger')
      else toast(`${sc.name} ran. Nothing real was changed.`, 'success')
      if (body?.runId) setRunId(body.runId)
    } catch {
      toast(`Not sure if ${sc.name} ran: Nexus did not answer. Its runs list says.`, 'danger')
    } finally {
      runningRef.current = null
      setRunning(null)
      read.refetch()
      runs.refetch()
    }
  }, [ctx.canRun, toast, read, runs, setWanted])

  const save = useCallback(async (form: ScenarioForm, andRun: boolean) => {
    if (!ctx.canRun || saving) return
    const original = editing && editing !== 'new' ? editing : null
    setSaving(true)
    setFormError(null)
    try {
      const url = `${getBackendUrl()}${PLAN_API}/scenarios${original ? `/${encodeURIComponent(original.id)}` : ''}`
      const res = await sendCommand<{ scenario?: Scenario; error?: string; code?: string }>(
        commandKeyFor(original ? `repl-scenario-update:${original.id}` : 'repl-scenario-create'), url,
        { method: original ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(original ? patchBody(form, original) : createBody(form)) },
      )
      if (res.conflict) { setFormError(commandConflictMessage(res.conflict, 'save')); return }
      const c = conflictOf(res.response.status, res.body)
      if (c) { setEditing(null); setConflict(c.sentence); return }
      if (!res.response.ok || !res.body?.scenario) { setFormError(answerError(res.body, res.response.status)); return }
      const saved = res.body.scenario
      setEditing(null)
      toast(`${saved.name} saved.`, 'success')
      read.refetch()
      setWanted(saved.id)
      if (andRun) void run(saved)
    } catch {
      setFormError('Not sure if it was saved: Nexus did not answer. Press Save again: the same request never runs twice.')
    } finally {
      setSaving(false)
    }
  }, [ctx.canRun, saving, editing, toast, read, run, setWanted])

  const remove = useCallback(async (sc: Scenario) => {
    setDeleting(null)
    setEditing(null)
    try {
      const res = await fetch(`${getBackendUrl()}${PLAN_API}/scenarios/${encodeURIComponent(sc.id)}`, { method: 'DELETE' })
      if (!res.ok && res.status !== 404) { toast(`${sc.name} was not deleted: ${answerError(await res.json().catch(() => null), res.status)}`, 'danger'); return }
      toast(`${sc.name} deleted with its runs.`, 'success')
      if (wanted === sc.id) setWanted(null)
      read.refetch()
    } catch {
      toast(`Not sure if ${sc.name} was deleted: Nexus did not answer.`, 'danger')
    }
  }, [toast, read, wanted, setWanted])

  const exportList = useCallback(() => {
    if (!shown.length) return
    downloadCsv(csvFileName('replenishment-scenarios', { filtered }), scenariosCsv(shown, suppliers))
  }, [shown, filtered, suppliers])

  // ── The list ──
  const columns: Column<Scenario>[] = [
    {
      key: 'name', label: 'Scenario', render: sc => (
        <span className={s.cellStack}>
          <Button variant="link" size="sm" inline className={s.nameLink} onClick={e => { e.stopPropagation(); setWanted(sc.id) }}>{sc.name}</Button>
          <span className={s.cellSub}>{scenarioLine(sc, suppliers)}</span>
        </span>
      ),
    },
    { key: 'kind', label: 'Kind', render: sc => <Tag tone="info">{kindWords(sc.kind)}</Tag> },
    { key: 'dates', label: 'Dates', render: sc => scenarioDates(sc) },
    { key: 'last', label: 'Last run', render: sc => (running === sc.id ? 'Running…' : lastRunWords(lastRun(sc))) },
    {
      key: 'result', label: 'Result vs real', render: sc => {
        const r = lastRun(sc)
        const known = selected?.id === sc.id && pickedRun?.id === r?.id && detail.data?.run?.output ? resultSummary(detail.data.run.output) : null
        return (
          <span className={s.cellStack}>
            <span className={s.num}>{resultWords(r)}</span>
            {known && (known.runOut.length
              ? <span className={s.bad}><AlertTriangle size={12} aria-hidden /> {plural(known.runOut.length, 'runs out', 'run out')}</span>
              : <span className={s.cellSub}>none run out</span>)}
          </span>
        )
      },
    },
    {
      key: 'action', label: 'Action', render: sc => (
        <span className={s.actions} onClick={e => e.stopPropagation()}>
          <Button size="sm" variant={lastRun(sc) ? 'secondary' : 'primary'} touch={ctx.narrow} heldReason={ctx.heldReason ?? (running ? 'A scenario is running…' : null)} onClick={() => void run(sc)}>
            <Play size={13} aria-hidden /> Run
          </Button>
          <Button size="sm" variant="quiet" touch={ctx.narrow} heldReason={ctx.heldReason} onClick={() => { setFormError(null); setEditing(sc) }}>
            <Pencil size={13} aria-hidden /> Edit
          </Button>
          <Menu
            align="right"
            touch={ctx.narrow}
            label={<MoreHorizontal size={15} aria-hidden />}
            triggerProps={{ 'aria-label': `More for ${sc.name}` }}
            items={[
              { id: 'open', label: 'Show its result', onSelect: () => setWanted(sc.id) },
              { id: 'delete', label: 'Delete permanently…', tone: 'danger', disabled: !!ctx.heldReason, onSelect: () => setDeleting(sc) },
            ]}
          />
        </span>
      ),
    },
  ]

  const readFailed = !list && !!read.error
  const body = readFailed
    ? <ReadError thing="the scenarios" error={readFailedWords(read.error)} shown={false} onRetry={refresh} reading={read.loading} />
    : !list
      ? <div className={s.skeleton} aria-busy="true" aria-label="Reading the scenarios">{[0, 1, 2].map(i => <Skeleton key={i} height={28} />)}</div>
      : list.length === 0
        ? (
          <EmptyState
            icon={<Calculator size={20} aria-hidden />}
            title="No scenario yet"
            description="Try a change before it happens: more demand, a late supplier, or another supplier."
            action={<Button variant="primary" heldReason={ctx.heldReason} onClick={() => setEditing('new')}>New scenario</Button>}
          />
        )
        : shown.length === 0
          ? (
            <EmptyState
              title={kinds.length === 1 ? 'No scenario of this kind' : 'No scenario matches'}
              description={kinds.length ? `Kind: ${kinds.map(kindWords).join(', ')}.` : 'Clear the search to see more.'}
              action={<Button size="sm" onClick={() => { setQ(''); setKinds([]); setView('all') }}>Clear filters</Button>}
            />
          )
          : (
            <DataGrid<Scenario>
              ariaLabel="Scenarios"
              size="md"
              columns={columns}
              rows={page}
              rowKey={sc => sc.id}
              rowProps={sc => ({ onClick: () => setWanted(sc.id), 'aria-selected': selected?.id === sc.id })}
            />
          )

  const head = {
    updatedAt: read.lastFetchedAt, failed: !!read.error, reading: read.loading, onRefresh: refresh,
    primary: { label: 'New scenario', onClick: () => { setFormError(null); setEditing('new') }, heldReason: ctx.heldReason },
  }

  return ctx.frame(head, (
    <>
      {list && read.error && <RefreshFailedBanner thing="the scenarios" error={readFailedWords(read.error)} at={read.lastFetchedAt} onRetry={refresh} reading={read.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={read.loading} />}
      {!ctx.canRun && <AskBanner scenario={selected} narrow={ctx.narrow} />}
      {wanted && list && !list.some(sc => sc.id === wanted) && !read.loading && (
        <Banner tone="info" title="This scenario is not there any more" action={<Button size="sm" touch={ctx.narrow} onClick={() => setWanted(null)}>Close</Button>}>Somebody deleted it. Below is the last one that ran.</Banner>
      )}

      <GridCard
        toolbar={(
          <GridToolbar
            count={list ? plural(shown.length, 'scenario', 'scenarios') : read.error ? 'Not read' : 'Reading…'}
            right={(
              <>
                <Select size="sm" aria-label="Views" value={view} onChange={e => setView(e.target.value as ScenarioView)}>
                  {(Object.keys(VIEW_WORDS) as ScenarioView[]).map(v => <option key={v} value={v}>Views: {VIEW_WORDS[v]}</option>)}
                </Select>
                <Button size="sm" onClick={exportList} heldReason={shown.length ? null : 'No rows to export'}>Export CSV</Button>
              </>
            )}
          >
            <span className={s.toolbarSearch}>
              <Input size="sm" type="search" aria-label="Search a scenario" placeholder="Search a scenario" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={e => setQ(e.target.value)} />
            </span>
            <FilterBar
              layout="chips"
              dimensions={[{ key: 'kind', label: 'Kind', kind: 'multiselect', allLabel: 'Every kind', value: kinds, options: KINDS.map(k => ({ value: k, label: KIND_WORDS[k] })), onChange: next => setKinds([...next]) }]}
              onClear={filtered ? () => { setQ(''); setKinds([]); setView('all') } : undefined}
              activeCount={(q.trim() ? 1 : 0) + kinds.length + (view !== 'all' ? 1 : 0)}
            />
          </GridToolbar>
        )}
        footer={list && shown.length > 0 ? (
          <PlanFooter offset={offset} pageSize={pageSize} total={shown.length} noun="scenarios" note="a scenario never changes a real suggestion, PO or rule" onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />
        ) : undefined}
      >
        {body}
      </GridCard>

      {selected && (
        <ResultCard
          scenario={selected}
          runs={runList}
          runsFailed={!!runs.error}
          picked={pickedRun}
          onPick={setRunId}
          detail={detail.data?.run?.id === pickedRun?.id ? detail.data?.run ?? null : null}
          detailError={detail.error}
          detailReading={detail.loading}
          onRetry={() => { runs.refetch(); detail.refetch() }}
          running={running === selected.id}
          heldReason={ctx.heldReason ?? (running ? 'A scenario is running…' : null)}
          onRun={() => void run(selected)}
          onEdit={() => { setFormError(null); setEditing(selected) }}
          onCash={() => ctx.onCashFlow(selected.id)}
        />
      )}
      {selected && output && (
        <ScenarioWeeksCard name={selected.name} weeks={weeksOf(output)} narrow={ctx.narrow} heldReason={ctx.heldReason ?? (running ? 'A scenario is running…' : null)} onRun={() => void run(selected)} />
      )}
      {list && <YearPlanCard scenario={selected} withScenario={ctx.yearIf && !!selected} onWithScenario={on => ctx.show({ year: on ? 'if' : null, ...(on && selected ? { scenario: selected.id } : {}) })} narrow={ctx.narrow} tick={tick} />}

      {editing && (
        <ScenarioModal
          scenario={editing === 'new' ? null : editing}
          suppliers={suppliers}
          heldReason={ctx.heldReason}
          busy={saving}
          error={formError}
          onClose={() => setEditing(null)}
          onSave={(f, r) => void save(f, r)}
          onDelete={sc => { setEditing(null); setDeleting(sc) }}
        />
      )}
      {deleting && (
        <DeleteScenario scenario={deleting} heldReason={ctx.heldReason} onCancel={() => setDeleting(null)} onDelete={() => void remove(deleting)} />
      )}
    </>
  ))
}

function DeleteScenario({ scenario, heldReason, onCancel, onDelete }: { scenario: Scenario; heldReason: string | null; onCancel: () => void; onDelete: () => void }) {
  return (
    <Modal
      open
      size="sm"
      onClose={onCancel}
      title={`Delete "${scenario.name}" permanently?`}
      subtitle={`This removes the scenario and ${scenario.runs?.length ? 'its runs' : 'nothing else'}. Real suggestions, POs and rules are not touched.`}
      footer={(
        <>
          <Button onClick={onCancel}>Keep it</Button>
          <Button variant="danger" heldReason={heldReason} onClick={onDelete}>Delete permanently</Button>
        </>
      )}
    />
  )
}

interface ResultCardProps {
  scenario: Scenario
  runs: RunSummary[]
  runsFailed: boolean
  picked: RunSummary | null
  onPick: (id: string) => void
  detail: RunDetail | null
  detailError: string | null
  detailReading: boolean
  onRetry: () => void
  running: boolean
  heldReason: string | null
  onRun: () => void
  onEdit: () => void
  onCash: () => void
}

function ResultCard({ scenario, runs, runsFailed, picked, onPick, detail, detailError, detailReading, onRetry, running, heldReason, onRun, onEdit, onCash }: ResultCardProps) {
  const p = scenario.params as { fromDate?: string; toDate?: string } | null
  const window = p?.fromDate || p?.toDate ? `, only between ${scenarioDates(scenario)}` : ''
  const output = detail?.id === picked?.id ? detail?.output ?? null : null
  const summary = output ? resultSummary(output) : null
  const rows = output ? changedRows(output) : []
  const [all, setAll] = useState(false)
  const shownRows = all ? rows : rows.slice(0, RESULT_ROWS)
  const failed = picked?.status === 'FAILED'

  let content
  if (running) {
    content = (
      <div className={s.skeleton} aria-busy="true">
        <Skeleton height={8} />
        <p className={s.muted}>{runningWords(scenario.name, null)}</p>
        {[0, 1, 2, 3].map(i => <Skeleton key={i} height={18} width={`${70 - i * 8}%`} />)}
      </div>
    )
  } else if (runsFailed && !runs.length) {
    content = <ReadError thing="the runs" error={readFailedWords(detailError ?? 'HTTP')} shown={false} onRetry={onRetry} reading={detailReading} />
  } else if (!picked) {
    content = <EmptyState title="Not run yet" description="Run it to see what it would change against the real suggestions." action={<Button variant="primary" heldReason={heldReason} onClick={onRun}><Play size={13} aria-hidden /> Run</Button>} />
  } else if (failed) {
    content = (
      <Banner tone="warning" title="The scenario could not run" action={<Button size="sm" heldReason={heldReason} onClick={onEdit}>Edit scenario</Button>}>
        {picked.errorMessage ?? 'The planner gave no reason.'}
      </Banner>
    )
  } else if (!output) {
    content = detailError
      ? <ReadError thing="this run" error={readFailedWords(detailError)} shown={false} onRetry={onRetry} reading={detailReading} />
      : <div className={s.skeleton} aria-busy="true">{[0, 1, 2].map(i => <Skeleton key={i} height={24} />)}</div>
  } else {
    content = (
      <>
        <MetricStrip
          size="sm"
          metrics={[
            { label: 'SKUs affected', value: String(summary!.affected), hint: 'with a stored suggestion' },
            { label: 'Units vs real', value: signedUnits(summary!.unitsDelta), hint: `${summary!.baseUnits.toLocaleString('en-GB')} → ${summary!.scenarioUnits.toLocaleString('en-GB')}` },
            { label: 'Cost vs real', ...(isHidden(summary!.costDeltaCents) ? { value: withLock(HIDDEN_WORD), hint: HIDDEN_HINT } : costSum(summary!)) },
            {
              label: 'Run out in this scenario', value: String(summary!.runOut.length), hint: runOutWords(summary!.runOut),
              ...(summary!.runOut.length ? { accent: 'var(--nds-danger)' } : {}),
            },
          ]}
        />
        {rows.length > 0 ? (
          <SummaryTable
            label={`What ${scenario.name} changes`}
            density="roomy"
            stackOnPhone
            columns={['SKU', 'Real qty', 'Scenario qty', 'Change', 'Real cost', 'Scenario cost', 'Note']}
            align={[undefined, 'right', 'right', 'right', 'right', 'right', 'left']}
            widths={['24%', '9%', '11%', '8%', '11%', '12%', undefined]}
            rows={shownRows.map(r => ({
              id: r.id,
              cells: [
                <span key="sku" className={s.mono}>{r.sku}</span>,
                r.baselineQty.toLocaleString('en-GB'),
                <strong key="q">{r.scenarioQty.toLocaleString('en-GB')}</strong>,
                signedUnits(r.deltaQty),
                withLock(shownOr(r.baselineCostCents, costWords)),
                withLock(shownOr(r.scenarioCostCents, costWords)),
                r.note && /stockout/i.test(r.note) ? <span key="n" className={s.bad}>{noteWords(r)}</span> : noteWords(r),
              ],
            }))}
          />
        ) : <p className={s.muted}>{summary!.affected && isHidden(summary!.costDeltaCents) ? 'This scenario changes only costs, and you may not see them.' : 'This scenario changes no suggestion.'}</p>}
        <div className={s.row}>
          <span className={s.muted}>Showing {shownRows.length} of {plural(rows.length, 'changed SKU', 'changed SKUs')}</span>
          {rows.length > RESULT_ROWS && <Button size="sm" variant="link" onClick={() => setAll(a => !a)}>{all ? 'Show fewer' : 'Show all'}</Button>}
          <Button size="sm" variant="link" heldReason={rows.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-scenario-result', { suffix: scenario.name }), resultCsv(rows))}>Export CSV</Button>
        </div>
        {output.warnings?.length > 0 && <Banner tone="warning" title="The planner warns">{output.warnings.join(' · ')}</Banner>}
        <div className={s.row}>
          <Button size="sm" heldReason={isHidden(summary!.costDeltaCents) ? CASH_HELD : null} onClick={onCash}>Show on Cash flow</Button>
          <span className={s.muted}>What this what-if pays, beside today&apos;s plan. Nothing is saved.</span>
        </div>
      </>
    )
  }

  return (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <div>
            <h3 className={s.cardTitle}>Result · {scenario.name}</h3>
            <p className={s.muted}>Real = the stored suggestion of the last nightly run. Scenario = the same with this change{window}.</p>
          </div>
          <div className={s.row}>
            {runs.length > 1 && (
              <SegmentedControl ariaLabel="Run" size="sm" value={picked?.id ?? ''} onChange={onPick} options={runs.map(r => ({ value: r.id, label: runPickWords(r) }))} />
            )}
            {picked && <Button size="sm" heldReason={heldReason} onClick={onRun}><Play size={13} aria-hidden /> Run again</Button>}
          </div>
        </div>
        {content}
      </div>
    </Card>
  )
}
