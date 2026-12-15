'use client'

/**
 * Rules › Automation (boards R14, R14b).
 *
 *   Banner    the rule checker's server switch (GET …/automation/cron-status): off → "not scheduled in production"
 *   Level     "Automation level · replenishment" Off / Propose / Auto — Coming later (per rule today) · Emergency stop
 *             (POST …/automation/emergency-disable-all: every replenishment rule off; their settings stay)
 *   List      Rule · When → does · On · mode · Per day · Last run · Action (Test, Runs, ⋯ Edit / Delete)
 *             toolbar = count · search · State · Trigger · Clear | Add templates · Views · Export CSV
 *   Below     Test · <rule> (Coming later: one suggestion's facts) · Runs · <rule> (GET …/rules/:id/executions)
 *   Form      RuleModal (POST …/automation/rules, PATCH / DELETE …/rules/:id); one Idempotency-Key per press
 *
 * Header: Run now (POST …/automation/run) · New rule.
 */
import { useCallback, useMemo, useState } from 'react'
import { History, MoreHorizontal, OctagonX, Play, Plus, Search, Settings } from 'lucide-react'
import { Banner, Card, EmptyState, Menu, Modal, SummaryTable, useToast } from '@/design-system/components'
import { GridCard, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, Pill, Select, Skeleton, Tag, Toggle } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'
import { usePolledList, type UsePolledListResult } from '@/lib/sync/use-polled-list'
import Link from '@/lib/workspaces/Link'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { ReadError } from '../../_ui/ReadError'
import { PlanFooter } from '../_plan/PlanFooter'
import { answerError, conflictOf, csvLines, plural, readFailedWords, whenWords } from '../_plan/planWords'
import { replRoute } from '../_lib/replRoutes'
import {
  LEVEL_LATER, TEST_LATER, TRIGGERS, capsWords, executionWords, filterRules, filterWords, isFiltered,
  lastRunWords, modeOf, ruleBody, rulesCsvRows, triggerWords, whenDoes,
  type AutoRule, type RuleExecution, type RuleFilters, type RuleForm, type RuleState,
} from './automationModel'
import { useEmergencyStop } from './EmergencyStop'
import { RuleModal } from './RuleModal'
import { RULES_API, type RulesContext } from './rulesShared'
import s from './rules.module.css'

const API = `${RULES_API}/automation`
const NO_FILTERS: RuleFilters = { q: '', states: [], triggers: [] }
const VIEWS: ReadonlyArray<{ id: string; label: string; states: RuleState[] }> = [
  { id: 'all', label: 'All rules', states: [] },
  { id: 'on', label: 'Switched on', states: ['on'] },
  { id: 'off', label: 'Switched off', states: ['off'] },
]

interface CronStatus { enabledFlag?: boolean | null; lastRunAt?: string | null }

export interface AutomationTabProps {
  ctx: RulesContext
  read: UsePolledListResult<{ rules: AutoRule[] }>
  list: AutoRule[] | null
}

export function AutomationTab({ ctx, read, list }: AutomationTabProps) {
  const { toast } = useToast()
  const [filters, setFilters] = useState<RuleFilters>(NO_FILTERS)
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(50)
  const [picked, setPicked] = useState<string | null>(null)
  const [editing, setEditing] = useState<AutoRule | 'new' | null>(null)
  const [deleting, setDeleting] = useState<AutoRule | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [running, setRunning] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<string | null>(null)

  const cron = usePolledList<CronStatus>({ url: `${API}/cron-status`, intervalMs: 300_000 })
  const rules = useMemo(() => list ?? [], [list])
  const shown = useMemo(() => filterRules(rules, filters), [rules, filters])
  const page = shown.slice(offset, offset + pageSize)
  const filtered = isFiltered(filters)
  const onCount = rules.filter(r => r.enabled).length
  const pickedRule = rules.find(r => r.id === picked) ?? rules.find(r => r.enabled) ?? rules[0] ?? null
  const executions = usePolledList<{ executions: RuleExecution[] }>({ url: pickedRule ? `${API}/rules/${encodeURIComponent(pickedRule.id)}/executions?limit=20` : null, intervalMs: 120_000 })
  const healthLive = !!replRoute('health')?.live
  const emergency = useEmergencyStop({ heldReason: ctx.heldReason, narrow: ctx.narrow, onDone: read.refetch })
  const refresh = useCallback(() => { read.refetch(); cron.refetch(); executions.refetch() }, [read, cron, executions])
  const setF = (patch: Partial<RuleFilters>) => { setFilters(f => ({ ...f, ...patch })); setOffset(0) }
  const view = VIEWS.find(v => v.states.join() === filters.states.join() && !filters.triggers.length && !filters.q.trim())?.id ?? ''

  const mark = (id: string, on: boolean) => setBusy(b => { const n = new Set(b); if (on) n.add(id); else n.delete(id); return n })

  // ── Writes (one Idempotency-Key per press) ──
  const toggle = useCallback(async (r: AutoRule, next: boolean) => {
    if (!ctx.canRun || busy.has(r.id)) return
    mark(r.id, true)
    try {
      const res = await sendCommand<{ error?: string }>(
        commandKeyFor(`repl-rule-enabled:${r.id}:${next}`),
        `${getBackendUrl()}${API}/rules/${encodeURIComponent(r.id)}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: next }) },
      )
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'switch'), 'danger'); return }
      const c = conflictOf(res.response.status, res.body)
      if (c) { setConflict(c.sentence); return }
      if (!res.response.ok) { toast(`${r.name} was not switched: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      toast(`${r.name} is ${next ? 'on' : 'off'}${next && r.dryRun ? ' (dry run: it records what it would do)' : ''}.`, 'success')
      read.refetch()
    } catch {
      toast(`Not sure if ${r.name} was switched: Nexus did not answer. Press again: the same request never runs twice.`, 'danger')
    } finally {
      mark(r.id, false)
    }
  }, [ctx.canRun, busy, toast, read])

  const save = useCallback(async (form: RuleForm) => {
    if (!ctx.canRun || saving) return
    const original = editing && editing !== 'new' ? editing : null
    setSaving(true)
    setFormError(null)
    try {
      const body = original ? ruleBody(form, original) : { ...ruleBody(form), domain: 'replenishment', enabled: false }
      const res = await sendCommand<{ rule?: AutoRule; error?: string }>(
        commandKeyFor(original ? `repl-rule-update:${original.id}` : 'repl-rule-create'),
        `${getBackendUrl()}${API}/rules${original ? `/${encodeURIComponent(original.id)}` : ''}`,
        { method: original ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
      )
      if (res.conflict) { setFormError(commandConflictMessage(res.conflict, 'save')); return }
      const c = conflictOf(res.response.status, res.body)
      if (c) { setConflict(c.sentence); return }
      if (!res.response.ok) { setFormError(answerError(res.body, res.response.status)); return }
      setEditing(null)
      toast(original ? `${form.name.trim()} saved. It runs with these settings at the next check.` : `${form.name.trim()} added, switched off. Switch it on in the list when it looks right.`, 'success')
      if (res.body?.rule?.id) setPicked(res.body.rule.id)
      read.refetch()
    } catch {
      setFormError('Not sure if it was saved: Nexus did not answer. Press Save rule again: the same request never runs twice.')
    } finally {
      setSaving(false)
    }
  }, [ctx.canRun, saving, editing, toast, read])

  const remove = useCallback(async (r: AutoRule) => {
    setDeleting(null)
    setEditing(null)
    try {
      const res = await sendCommand<{ error?: string }>(commandKeyFor(`repl-rule-delete:${r.id}`), `${getBackendUrl()}${API}/rules/${encodeURIComponent(r.id)}`, { method: 'DELETE' })
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'delete'), 'danger'); return }
      if (!res.response.ok) { toast(`${r.name} was not deleted: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      toast(`${r.name} deleted. Its runs are gone with it.`, 'success')
      read.refetch()
    } catch {
      toast(`Not sure if ${r.name} was deleted: Nexus did not answer. Press again: the same request never runs twice.`, 'danger')
    }
  }, [toast, read])

  const runNow = useCallback(async () => {
    if (!ctx.canRun || running) return
    setRunning(true)
    try {
      const res = await sendCommand<{ ok?: boolean; summary?: string; error?: string }>(commandKeyFor('repl-rules-run'), `${getBackendUrl()}${API}/run`, { method: 'POST' })
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'run'), 'danger'); return }
      if (!res.response.ok) { toast(`The rules did not run: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      toast(`The rules ran: ${res.body?.summary ?? 'done'}.`, 'success')
      refresh()
    } catch {
      toast('Not sure if the rules ran: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    } finally {
      setRunning(false)
    }
  }, [ctx.canRun, running, toast, refresh])

  const seed = useCallback(async () => {
    if (!ctx.canRun || seeding) return
    setSeeding(true)
    try {
      const res = await sendCommand<{ created?: string[]; skippedExisting?: string[]; error?: string }>(commandKeyFor('repl-rules-seed'), `${getBackendUrl()}${API}/rules/seed-templates`, { method: 'POST' })
      if (res.conflict) { toast(commandConflictMessage(res.conflict, 'add'), 'danger'); return }
      if (!res.response.ok) { toast(`The templates were not added: ${answerError(res.body, res.response.status)}`, 'danger'); return }
      const n = res.body?.created?.length ?? 0
      toast(n ? `${plural(n, 'template', 'templates')} added, switched off and in dry run.` : 'Every template is already here. Nothing was added.', 'success')
      read.refetch()
    } catch {
      toast('Not sure if the templates were added: Nexus did not answer. Press again: the same request never runs twice.', 'danger')
    } finally {
      setSeeding(false)
    }
  }, [ctx.canRun, seeding, toast, read])


  // ── The list ──
  const columns: Column<AutoRule>[] = [
    {
      key: 'rule', label: 'Rule', width: 380, render: r => (
        <span className={s.cellStack}>
          <Button size="sm" variant="link" className={s.nameLink} onClick={() => { setFormError(null); setEditing(r) }}>{r.name}</Button>
          {r.description && <span className={`${s.cellSub} ${s.wrap}`}>{r.description.length > 80 ? `${r.description.slice(0, 80)}…` : r.description}</span>}
        </span>
      ),
    },
    {
      // A set width and wrapping text: the sentence is the one long cell, so the Action column stays inside the card.
      key: 'when', label: 'When → does', width: 310, render: r => {
        const w = whenDoes(r)
        return <span className={s.wrap}>{w.when} → <strong>{w.does}</strong></span>
      },
    },
    {
      key: 'mode', label: 'On · mode', width: 140, render: r => {
        const m = modeOf(r)
        return (
          <span className={s.row}>
            <Toggle size="sm" checked={m.on} aria-label={`${r.name}: ${m.on ? 'on' : 'off'}`} disabled={!!ctx.heldReason || busy.has(r.id)} title={ctx.heldReason ?? (busy.has(r.id) ? 'Saving…' : undefined)} onChange={next => void toggle(r, next)} />
            <Pill tone={m.tone}>{m.word}</Pill>
          </span>
        )
      },
    },
    {
      key: 'caps', label: 'Per day', width: 110, render: r => {
        const c = capsWords(r)
        return <span className={s.cellStack}><span className={s.num}>{c.runs}</span><span className={s.cellSub}>{c.value}</span></span>
      },
    },
    {
      key: 'last', label: 'Last run', width: 150, render: r => {
        const l = lastRunWords(r)
        return <span className={s.cellStack}><span>{l.when}</span>{l.sub && <span className={s.cellSub}>{l.sub}</span>}</span>
      },
    },
    {
      key: 'action', label: 'Action', width: 190, render: r => (
        <span className={s.actions}>
          <Button size="sm" touch={ctx.narrow} onClick={() => setPicked(r.id)}><Play size={13} aria-hidden /> Test</Button>
          <Button size="sm" variant="quiet" className="icon" touch={ctx.narrow} aria-label={`Runs of ${r.name}`} title="Runs" onClick={() => setPicked(r.id)}><History size={14} aria-hidden /></Button>
          <Menu
            align="right"
            touch={ctx.narrow}
            label={<MoreHorizontal size={15} aria-hidden />}
            triggerProps={{ 'aria-label': `More for ${r.name}` }}
            items={[
              { id: 'edit', label: 'Edit…', onSelect: () => { setFormError(null); setEditing(r) } },
              { id: 'delete', label: 'Delete…', tone: 'danger', disabled: !!ctx.heldReason, onSelect: () => setDeleting(r) },
            ]}
          />
        </span>
      ),
    },
  ]

  const readFailed = !list && !!read.error
  const body = readFailed
    ? <ReadError thing="the rules" error={readFailedWords(read.error)} shown={false} onRetry={refresh} reading={read.loading} />
    : !list
      ? <div className={s.skeleton} aria-busy="true" aria-label="Rules · loading">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} height={24} />)}</div>
      : shown.length === 0
        ? (filtered
          ? <EmptyState title="No rule matches" description={filterWords(filters)} action={<Button size="sm" onClick={() => setF(NO_FILTERS)}>Clear filters</Button>} />
          : (
            <EmptyState
              icon={<Settings size={20} aria-hidden />}
              title="No rules yet"
              description="Start from 8 templates (all start switched off, in dry run)."
              action={<Button variant="primary" heldReason={ctx.heldReason ?? (seeding ? 'Adding…' : null)} onClick={() => void seed()}>Add templates</Button>}
            />
          ))
        : (
          <DataGrid<AutoRule>
            ariaLabel="Replenishment rules"
            size="md"
            columns={columns}
            rows={page}
            rowKey={r => r.id}
            rowProps={r => (r.id === pickedRule?.id ? { 'aria-current': 'true' } : {})}
          />
        )

  const head = {
    updatedAt: read.lastFetchedAt, failed: !!read.error, reading: read.loading, onRefresh: refresh,
    buttons: (
      <>
        <Button size="sm" heldReason={ctx.heldReason ?? (running ? 'Running…' : null)} onClick={() => void runNow()}><Play size={14} aria-hidden /> Run now</Button>
        <Button size="sm" variant="primary" heldReason={ctx.heldReason} onClick={() => { setFormError(null); setEditing('new') }}><Plus size={14} aria-hidden /> New rule</Button>
      </>
    ),
  }

  const execRows = executions.data?.executions ?? []

  return ctx.frame(head, (
    <>
      {list && read.error && <RefreshFailedBanner thing="the rules" error={readFailedWords(read.error)} at={read.lastFetchedAt} onRetry={refresh} reading={read.loading} />}
      {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refresh() }} reading={read.loading} />}
      {!ctx.canRun && <Banner tone="info" title="You can look, not change">Your role can read rules and reorder settings. Changes need the &quot;Run replenishment&quot; permission.</Banner>}
      {emergency.ui}
      {cron.data?.enabledFlag === false && (
        <Banner
          tone="warning"
          title="The rule checker is not scheduled in production"
          action={healthLive ? <Button size="sm" touch={ctx.narrow} asChild><Link href="/fulfillment/replenishment/health">Open Health</Link></Button> : undefined}
        >
          The every-15-minutes check is switched off on the server (NEXUS_ENABLE_AUTOMATION_RULE_CRON). Rules run only when you press Run now. An admin switches it on in the server settings, not here.
        </Banner>
      )}

      <Card padded>
        <div className={s.cardBody}>
          <div className={s.cardHead}>
            <span className={s.cellStack}>
              <h2 className={s.cardTitle}>Automation level · replenishment</h2>
              <span className={s.muted}>The lower of this and each rule&apos;s own dry run counts. A Draft PO step makes a draft only; a person approves and sends it on Purchase orders.</span>
            </span>
            <Button variant="danger-outline" size="sm" touch={ctx.narrow} heldReason={ctx.heldReason ?? (onCount ? null : 'No rule is on.')} onClick={emergency.ask}><OctagonX size={14} aria-hidden /> Emergency stop</Button>
          </div>
          <span className={s.row}>
            <Tag tone="neutral" title={LEVEL_LATER}>Off · Propose · Auto — Coming later</Tag>
            <span className={s.cellSub}>{LEVEL_LATER}</span>
          </span>
          <dl className={s.facts}>
            <div><dt>Off</dt><dd>No rule runs, not even Run now</dd></div>
            <div><dt>Propose</dt><dd>Rules run; changes wait on the Approvals page</dd></div>
            <div><dt>Auto</dt><dd>Rules act by themselves inside their caps (drafts only, never sends)</dd></div>
          </dl>
        </div>
      </Card>

      <GridCard
        toolbar={(
          <GridToolbar
            count={list ? `${plural(rules.length, 'replenishment rule', 'replenishment rules')} · ${onCount} on` : read.error ? 'Not read' : 'Reading…'}
            right={(
              <>
                <Button size="sm" heldReason={ctx.heldReason ?? (seeding ? 'Adding…' : null)} onClick={() => void seed()}>Add templates</Button>
                <Select size="sm" aria-label="Views" value={view} onChange={e => { const v = VIEWS.find(x => x.id === e.target.value); if (v) setF({ ...NO_FILTERS, states: v.states }) }}>
                  {!view && <option value="">Views: Custom</option>}
                  {VIEWS.map(v => <option key={v.id} value={v.id}>Views: {v.label}</option>)}
                </Select>
                <Button size="sm" heldReason={shown.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-rules', { filtered }), csvLines(rulesCsvRows(shown)))}>Export CSV</Button>
              </>
            )}
          >
            <span className={s.toolbarSearch}>
              <Input size="sm" type="search" aria-label="Search a rule" placeholder="Search a rule" leadingIcon={<Search size={13} aria-hidden />} value={filters.q} onChange={e => setF({ q: e.target.value })} />
            </span>
            <FilterBar
              layout="chips"
              dimensions={[
                {
                  key: 'state', label: 'State', kind: 'multiselect', allLabel: 'Every state', value: filters.states,
                  options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }],
                  onChange: next => setF({ states: next as RuleState[] }),
                },
                {
                  key: 'trigger', label: 'Trigger', kind: 'multiselect', allLabel: 'Every trigger', value: filters.triggers,
                  options: TRIGGERS.map(t => ({ value: t.value, label: t.label })),
                  onChange: next => setF({ triggers: [...next] }),
                },
              ]}
              onClear={filtered ? () => setF(NO_FILTERS) : undefined}
              activeCount={(filters.q.trim() ? 1 : 0) + filters.states.length + filters.triggers.length}
            />
          </GridToolbar>
        )}
        footer={list && shown.length > 0 ? (
          <PlanFooter offset={offset} pageSize={pageSize} total={shown.length} noun="rules" note="a Draft PO step makes a draft only, never sends" onPage={setOffset} onPageSize={n => { setPageSize(n); setOffset(0) }} />
        ) : undefined}
      >
        {body}
      </GridCard>

      {pickedRule && (
        <div className={s.two}>
          <Card header={`Test · ${pickedRule.name}`} description="Against one suggestion, today's numbers. A preview: no run is saved, the daily counter does not move." headerAction={<Tag tone="neutral">Coming later</Tag>}>
            <div className={s.cardBody}>
              <span className={s.row}>
                <Select size="sm" aria-label="Suggestion to test against" disabled title={TEST_LATER}><option>Pick a suggestion</option></Select>
                <Button size="sm" variant="primary" heldReason={TEST_LATER}><Play size={13} aria-hidden /> Test</Button>
              </span>
              <p className={s.muted}>{TEST_LATER}</p>
              <p className={s.muted}>Trigger: {triggerWords(pickedRule.trigger)}.</p>
            </div>
          </Card>
          <Card header={`Runs · ${pickedRule.name}`} description="The latest 20 runs, newest first">
            {executions.error && !executions.data
              ? <ReadError thing="the runs" error={readFailedWords(executions.error)} shown={false} onRetry={executions.refetch} reading={executions.loading} />
              : !executions.data
                ? <div className={s.skeleton} aria-busy="true" aria-label="Runs · loading">{[0, 1, 2].map(i => <Skeleton key={i} height={22} />)}</div>
                : execRows.length === 0
                  ? <p className={s.muted}>No run yet.</p>
                  : (
                    <SummaryTable
                      label={`Runs of ${pickedRule.name}`}
                      stackOnPhone
                      columns={['Started', 'Result', 'What happened']}
                      widths={['22%', '18%', undefined]}
                      rows={execRows.map(e => {
                        const w = executionWords(e)
                        const at = whenWords(e.startedAt)
                        return { id: e.id, cells: [at.charAt(0).toUpperCase() + at.slice(1), <Pill key="r" tone={w.tone}>{w.result}</Pill>, w.what] }
                      })}
                    />
                  )}
          </Card>
        </div>
      )}

      <span><Tag tone="neutral" title="Coming later: a rule's notice goes to the bell today.">Alerts by e-mail or Slack · Coming later</Tag></span>

      {editing && (
        <RuleModal
          rule={editing === 'new' ? null : editing}
          heldReason={ctx.heldReason}
          busy={saving}
          error={formError}
          onClose={() => setEditing(null)}
          onSave={f => void save(f)}
          onDelete={r => { setEditing(null); setDeleting(r) }}
        />
      )}
      {deleting && (
        <Modal
          open
          size="sm"
          onClose={() => setDeleting(null)}
          title={`Delete "${deleting.name}"?`}
          subtitle="The rule and its runs are deleted. Drafts it made stay on Purchase orders."
          footer={(
            <>
              <Button onClick={() => setDeleting(null)}>Keep it</Button>
              <Button variant="danger" heldReason={ctx.heldReason} onClick={() => void remove(deleting)}>Delete rule</Button>
            </>
          )}
        />
      )}
    </>
  ))
}
