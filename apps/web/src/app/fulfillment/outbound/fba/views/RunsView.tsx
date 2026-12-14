'use client'

/**
 * FBA home › Run log (`?view=runs`, spec P2 §B5, board F06FbaRunLog). The 30 day bars (a day picks its run: `&day=`),
 * the runs (`&run=<id>` opens one: its rules, the data it used, its SKU lines), and Why (`&why=<snapshot id>`: the
 * numbers the run stored that day, not today's). Reads GET /api/fba/inbound/automation/runs and …/runs/:id; reads again
 * on every `ctx.automationTick`. Run now (one rule, watch only) and Export CSV (what is shown) in the runs' toolbar.
 */
import { useMemo, useState } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'

import { Banner, EmptyState } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import {
  RUNS_COPY, batchOf, batchOfDay, batchRuns, dayBars, dayWords, daysSummary, addDay, todayIn,
  runNowHeld, runNowNotice, runRowView, rulesOf, runsCsv, whyView, type RuleRef, type SkuLine,
} from './runs/runLogModel'
import { DaysCard, RunCards, RunDetailBody, RunsFoot, RunsTable, RunsToolbar, WhyPanel } from './runs/RunLogParts'
import { useRunDetails, useRunList } from './runs/useRunLog'
import type { FbaViewContext } from './viewContext'
import s from './runs/runLog.module.css'

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function RunsView({ ctx }: { ctx: FbaViewContext }) {
  const params = useMemo(() => new URLSearchParams(ctx.query), [ctx.query])
  const runParam = params.get('run')
  const dayParam = params.get('day')
  const whyParam = params.get('why')
  const { user } = useAuth()
  const me = user?.email ?? null

  const list = useRunList(ctx.automationTick)
  const batches = useMemo(() => batchRuns(list.runs ?? []), [list.runs])
  const open = batchOf(batches, runParam)
  const detail = useRunDetails(open ? open.runIds : null, ctx.automationTick)

  const span = ctx.phone ? 14 : 30
  const today = todayIn(ctx.timeZone)
  const days = useMemo(() => dayBars(list.runs ?? [], today, span), [list.runs, today, span])
  // R-V1: an unread count is "—", never 0.
  const summary = useMemo(() => (list.runs ? daysSummary(list.runs, addDay(today, -span + 1)) : '—'), [list.runs, today, span])
  const activeDay = dayParam ?? open?.runDay ?? null

  const rules = useMemo(() => rulesOf(ctx.auto?.rules ?? []), [ctx.auto])
  const unread = list.runs == null && !!list.error
  const held = runNowHeld({ heldReason: ctx.heldReason, kill: ctx.auto?.kill ?? false, rules }) ?? (unread ? RUNS_COPY.unreadHeld : null)
  const [running, setRunning] = useState(false)

  const pickDay = (day: string | null) => {
    if (!day) { ctx.setParams({ day: null }); return }
    const b = batchOfDay(batches, day)
    ctx.setParams({ day, run: b ? b.id : null, why: null })
  }
  const toggle = (id: string) => ctx.setParams(open?.id === id ? { run: null, why: null, day: null } : { run: id, why: null, day: null })
  const openCard = (proposalId: string) => ctx.setParams({ view: 'proposals', proposal: proposalId, run: null, day: null, why: null })
  const onWhy = (line: SkuLine) => ctx.setParams({ why: whyParam === line.id ? null : line.id })

  const runNow = async (rule: RuleRef) => {
    setRunning(true)
    try {
      const { response, body } = await sendCommand(commandKeyFor(`fba-auto-run:${rule.id}`), `${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(rule.id)}/run`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      ctx.onNotice(runNowNotice(rule.name, response.status, body))
    } catch {
      ctx.onNotice({ tone: 'warning', title: `${rule.name}: no answer`, description: 'The run may have started. Read the log again before pressing Run now again.' })
    } finally {
      setRunning(false)
      list.reload()
      ctx.reloadHeader()
    }
  }

  const exportCsv = () => download(`fba-runs-${today}.csv`, runsCsv(batches, ctx.timeZone, me))

  // Why: the line from the open run's stored SKU lines.
  const why = useMemo(() => {
    if (!whyParam || !detail.details) return null
    for (const d of detail.details) {
      const line = d.skus.find((l) => l.id === whyParam)
      if (line) return { line, run: d.run, view: whyView(line, d.run, d.settings, ctx.timeZone) }
    }
    return null
  }, [whyParam, detail.details, ctx.timeZone])

  const rows = batches.map((b) => runRowView(b, ctx.timeZone, me))
  const body = open ? (
    <RunDetailBody
      batch={open}
      details={detail.details}
      error={detail.error}
      loadingMore={detail.loadingMore}
      onMore={detail.more}
      onOpenCard={openCard}
      whyId={whyParam}
      onWhy={onWhy}
      phone={ctx.phone}
    />
  ) : null

  const whyCard = why ? why.run.proposals.find((p) => p.fromLocationId === why.line.fromLocationId)?.id ?? null : null

  return (
    <div className={`${s.page}${ctx.phone ? ` ${s.phone}` : ''}`}>
      <DaysCard days={days} summary={summary} span={span} active={activeDay} onPick={pickDay} />

      <div className={s.gridCard}>
        <RunsToolbar
          rules={rules}
          runNowHeld={held}
          running={running}
          onRunNow={(r) => void runNow(r)}
          onExport={exportCsv}
          exportHeld={batches.length ? null : 'There is no run to export.'}
          phone={ctx.phone}
        />
        {unread && (
          <EmptyState
            icon={<AlertTriangle size={20} aria-hidden />}
            title={RUNS_COPY.readFailed}
            description={`${list.error} Nothing was changed.`}
            action={<Button size="sm" onClick={list.reload}><RotateCcw size={14} aria-hidden /> {RUNS_COPY.retry}</Button>}
          />
        )}
        {list.error && list.runs != null && (
          <Banner tone="warning" title={RUNS_COPY.refreshFailed} action={<Button size="sm" onClick={list.reload}><RotateCcw size={14} aria-hidden /> {RUNS_COPY.retry}</Button>}>
            {list.error} The runs below are from the last read.
          </Banner>
        )}
        {list.runs == null && !list.error && <p className={s.pad} role="status">{RUNS_COPY.loading}</p>}
        {list.runs != null && batches.length === 0 && !list.error && <EmptyState title={RUNS_COPY.emptyTitle} description={RUNS_COPY.emptyText} />}
        {batches.length > 0 && (ctx.phone
          ? <RunCards rows={rows} openId={open?.id ?? null} onToggle={toggle} detail={body} />
          : <RunsTable rows={rows} openId={open?.id ?? null} onToggle={toggle} detail={body} />)}
        {list.next && (
          <div className={s.pad}>
            <Button size="sm" touch={ctx.phone} heldReason={list.loadingOlder ? 'Reading…' : null} onClick={list.loadOlder}>{RUNS_COPY.older}</Button>
          </div>
        )}
      </div>

      {why && (
        <WhyPanel
          view={why.view}
          ours={why.line.ours}
          sku={why.line.sku}
          day={dayWords(why.run.runDay)}
          onSkuWindow={() => ctx.setParams({ view: 'skus', sku: why.line.sku, run: null, day: null, why: null })}
          cardId={whyCard}
          onOpenCard={openCard}
          onClose={() => ctx.setParams({ why: null })}
          phone={ctx.phone}
        />
      )}

      <RunsFoot />
    </div>
  )
}
