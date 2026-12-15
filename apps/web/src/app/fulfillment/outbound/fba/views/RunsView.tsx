'use client'

/**
 * FBA home › Run log (`?view=runs`, FBA v3 FW-24, board F38 FbaRunLogV3). The last 30 nights in € (a bar picks its night:
 * `&day=`), the runs (a row per run time: SKUs looked, booked, stopped for you, watched, voided; `&run=<id>` opens one:
 * a line per send — decision, why, limits, €, void — and the per-SKU line whose SKUs open their stored waterfall,
 * `&why=<snapshot id>`). A send's name opens its plan window (`?plan=`), "Needs you" its exception window
 * (`?exception=<id>`, FW-22). Paged under the runs (25 · 50 · 100 · 200). Keys: J / K next and previous run, Enter
 * opens, R Run now (watch only).
 *
 * Reads: GET …/automation/runs (+ …/runs/:id for the open one), GET …/automation/decisions (FB-11, the last 30 nights) and
 * the home's live Today read (`ctx.today`: FB-17 bookings and their void windows). All read again on every
 * `ctx.automationTick` (fba.automation_changed). Run now (watch only) and Export CSV in the runs' toolbar. Nothing here
 * changes an Amazon FBA quantity.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState } from '@/design-system/components'
import { GridSheetFooter } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import { ReadError } from '../../../_ui/ReadError'
import { rangeWords } from '../../../_ui/AreaGridFooter'

import {
  BOARD_COPY, bookingsOf, decisionsByCard, nightBars, nightsNote, nightsOf, nightsSummary, perSkuWords, ruleOutcomes, runRowView,
  sendRows, sendsHeading, sendsOf, skuPicks, watchOnly,
} from './runs/runBoard'
import {
  RUNS_COPY, batchOf, batchOfDay, batchRuns, dayWords, runNowHeld, runNowNotice, rulesOf, runsCsv, todayIn, whyView,
  type RuleRef, type SkuLine,
} from './runs/runLogModel'
import { NightsCard, RunCards, RunDetailBody, RunsFoot, RunsTable, RunsToolbar, WhyPanel } from './runs/RunLogParts'
import { useDecisions, useRunDetails, useRunList } from './runs/useRunLog'
import type { FbaViewContext } from './viewContext'
import s from './runs/runLog.module.css'

const PAGE_SIZES = [25, 50, 100, 200] as const
const KEY_HINTS = [
  { keyLabel: 'J', label: 'Next run' }, { keyLabel: 'K', label: 'Previous run' }, { keyLabel: 'Enter', label: 'Open the run' }, { keyLabel: 'R', label: 'Run now (watch only)' },
] as const

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** The rules' From warehouses by id (the header's rules read names their codes). */
function codesOf(rules: readonly unknown[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const r of rules) {
    const from = (r as { from?: unknown })?.from
    if (!Array.isArray(from)) continue
    for (const f of from) {
      const { id, code } = (f ?? {}) as { id?: unknown; code?: unknown }
      if (typeof id === 'string' && typeof code === 'string' && code) out.set(id, code)
    }
  }
  return out
}

export default function RunsView({ ctx }: { ctx: FbaViewContext }) {
  const params = useMemo(() => new URLSearchParams(ctx.query), [ctx.query])
  const runParam = params.get('run')
  const dayParam = params.get('day')
  const whyParam = params.get('why')
  const { user } = useAuth()
  const me = user?.email ?? null

  const list = useRunList(ctx.automationTick)
  const decisions = useDecisions(ctx.automationTick)
  const batches = useMemo(() => batchRuns(list.runs ?? []), [list.runs])
  const open = batchOf(batches, runParam)
  const detail = useRunDetails(open ? open.runIds : null, ctx.automationTick)

  const byCard = useMemo(() => decisionsByCard(decisions.decisions ?? []), [decisions.decisions])
  const bookings = useMemo(() => bookingsOf(ctx.today, list.runs ?? []), [ctx.today, list.runs])
  const codes = useMemo(() => codesOf(ctx.auto?.rules ?? []), [ctx.auto])
  const decisionsUnread = decisions.decisions == null && decisions.error ? `${BOARD_COPY.decisionsUnread} ${decisions.error}` : null

  // ── the 30 nights ──
  const span = ctx.phone ? 14 : 30
  const today = todayIn(ctx.timeZone)
  const nights = useMemo(() => nightsOf(list.runs ?? [], byCard, today, span), [list.runs, byCard, today, span])
  const days = useMemo(() => nightBars(nights, bookings), [nights, bookings])
  // R-V1: an unread count is "—", never 0.
  const summary = list.runs && decisions.decisions ? nightsSummary(nights, bookings) : null
  const activeDay = dayParam ?? open?.runDay ?? null
  const note = useMemo(() => (list.runs ? nightsNote(nights, bookings) : null), [list.runs, nights, bookings])

  // ── the runs, paged ──
  const [pageSize, setPageSize] = useState<number>(25)
  const [offset, setOffset] = useState(0)
  const shown = batches.slice(offset, offset + pageSize)
  // A run the address names (a picked night, a link) is shown on its page — once, when it is named.
  const shownFor = useRef<string | null>(null)
  useEffect(() => {
    if (!open || shownFor.current === open.id) return
    shownFor.current = open.id
    const i = batches.indexOf(open)
    if (i >= 0) setOffset(Math.floor(i / pageSize) * pageSize)
  }, [open, batches, pageSize])
  const rows = shown.map((b) => runRowView(b, sendsOf(b, byCard), bookings, ctx.timeZone, decisionsUnread))

  // ── Run now (watch only) ──
  const rules = useMemo(() => rulesOf(ctx.auto?.rules ?? []), [ctx.auto])
  const unread = list.runs == null && !!list.error
  const held = runNowHeld({ heldReason: ctx.heldReason, kill: ctx.auto?.kill ?? false, rules }) ?? (unread ? RUNS_COPY.unreadHeld : null)
  const [running, setRunning] = useState(false)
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
  const exportCsv = () => download(`fba-runs-${today}.csv`, runsCsv(batches, ctx.timeZone))

  // ── the address ──
  const pickDay = (day: string | null) => {
    if (!day) { ctx.setParams({ day: null }); return }
    const b = batchOfDay(batches, day)
    ctx.setParams({ day, run: b ? b.id : null, why: null })
  }
  const toggle = (id: string) => ctx.setParams(open?.id === id ? { run: null, why: null, day: null } : { run: id, why: null, day: null })
  const openCard = (proposalId: string) => ctx.setParams({ view: 'proposals', proposal: proposalId, run: null, day: null, why: null })
  const onPick = (line: SkuLine) => ctx.setParams({ why: whyParam === line.id ? null : line.id })

  // ── keys: J / K walk the runs, Enter opens (the focused toggle), R Run now ──
  const windowOpen = params.has('plan') || params.has('exception')
  useEffect(() => {
    if (windowOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      const t = e.target instanceof HTMLElement ? e.target : null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const k = e.key.toLowerCase()
      if (k === 'r') {
        const b = document.querySelector<HTMLButtonElement>('[data-run-now] button')
        if (!b) return
        e.preventDefault()
        b.click()
        return
      }
      if (k !== 'j' && k !== 'k') return
      const toggles = [...document.querySelectorAll<HTMLButtonElement>('[data-run-toggle]')]
      if (!toggles.length) return
      e.preventDefault()
      const at = toggles.findIndex((b) => b === document.activeElement)
      const next = at < 0 ? 0 : Math.min(toggles.length - 1, Math.max(0, at + (k === 'j' ? 1 : -1)))
      toggles[next].focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [windowOpen])

  // ── the open run ──
  const now = Date.now()
  const detailRuns = detail.details ? detail.details.map((d) => d.run) : null
  const body = open ? (() => {
    const sends = sendsOf(open, byCard, detailRuns)
    const lines = detail.details ? detail.details.flatMap((d) => d.skus) : []
    const sendViews = sendRows(sends, { codeOf: (id) => (id ? codes.get(id) ?? null : null), bookings, now, me })
    return (
      <RunDetailBody
        heading={sendsHeading(sends.length)}
        sends={decisionsUnread ? [] : sendViews}
        sendsError={decisionsUnread ?? detail.error}
        outcomes={ruleOutcomes(open.runs)}
        perSku={perSkuWords(open.runs.some((r) => r.counts) ? open.counts : null, watchOnly(open))}
        picks={skuPicks(lines)}
        picksLoading={detail.details == null && !detail.error}
        whyId={whyParam}
        onPick={onPick}
        onPlan={(planId) => ctx.setParams({ plan: planId })}
        onException={(proposalId) => ctx.setParams({ exception: proposalId })}
        phone={ctx.phone}
      />
    )
  })() : null

  // Why: the line from the open run's stored SKU lines.
  const why = useMemo(() => {
    if (!whyParam || !detail.details) return null
    for (const d of detail.details) {
      const line = d.skus.find((l) => l.id === whyParam)
      if (line) return { line, run: d.run, view: whyView(line, d.run, d.settings, ctx.timeZone) }
    }
    return null
  }, [whyParam, detail.details, ctx.timeZone])
  const whyCard = why ? why.run.proposals.find((p) => p.fromLocationId === why.line.fromLocationId)?.id ?? null : null

  return (
    <div className={`${s.page}${ctx.phone ? ` ${s.phone}` : ''}`} data-fba-runs>
      <NightsCard days={days} summary={summary} span={span} active={activeDay} onPick={pickDay} note={note} />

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
        {/* R-V1: one ReadError (EmptyState before any read, a banner over runs already shown). */}
        <ReadError thing={RUNS_COPY.readThing} error={list.error} shown={list.runs != null} onRetry={list.reload} />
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
        {batches.length > 0 && (
          <GridSheetFooter
            count={BOARD_COPY.count(rangeWords(offset, pageSize, batches.length))}
            hints={ctx.phone ? null : KEY_HINTS}
            touch={ctx.phone}
            pager={{
              page: Math.floor(offset / pageSize) + 1,
              pageCount: Math.max(1, Math.ceil(batches.length / pageSize)),
              pageSize,
              pageSizes: PAGE_SIZES,
              onPage: (page) => setOffset((page - 1) * pageSize),
              onPageSize: (size) => { setPageSize(size); setOffset(0) },
            }}
          />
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
