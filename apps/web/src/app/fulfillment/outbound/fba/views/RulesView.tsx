'use client'

/**
 * FBA home › Rules (`?view=rules`, FBA v3 board F32 "Rules view v3: the ladder, the limits and the do / never list on top
 * of the live rules table"). Below the tabs:
 *
 *   Autonomy · this business       the ladder Off · Watch · Propose · Auto within limits (the header pill's own
 *                                  `useLevelControl` steps: a held step says why, raising asks once — Auto in the F33
 *                                  "Turn on Auto" dialog) · Edit limits · Emergency stop / Start again · Changed
 *   Limits Auto keeps | What Auto will do · never do + Business defaults (the day ruler; Edit in Settings)
 *   Rules                          the v3 table (level · rule · markets · send as · target cover · min – max a SKU ·
 *                                  partnered carrier · schedule · last run · ⋯ Open / Run now — watch only), Test all on
 *                                  today's data (each rule's POST …/test: nothing saved), New rule (`?rule=new`)
 *
 * Windows: `?rule=new|<id>` the rule window (RuleEditor, F34), `?rule=limits` the limits window (LimitsWindow, F33),
 * `?rule=settings` FBA settings (FbaSettingsWindow). Esc closes.
 * Reads: GET /api/fba/inbound/automation (level, switch, kill, rules), GET …/settings and GET …/automation/limits, again on
 * every `ctx.automationTick`; Today's read from the home (`ctx.today`: the Owner, capacity, open bookings, read ages).
 * Writes (each keyed, `sendCommand`): the level is the home's (`ctx.levelSteps`), POST …/rules/:id/run (watch only); the
 * stop and Start again are the home's (`ctx.onStop`, `ctx.onStartAgain`). After a change: `ctx.reloadHeader()`.
 */
import { useCallback, useEffect, useState } from 'react'
import { CircleStop, Info, MoreHorizontal, Play, Plus, SlidersHorizontal } from 'lucide-react'

import { Banner, Card, EmptyState, Menu, SummaryTable } from '@/design-system/components'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import { Button, InfoTip, Pill } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import { useGet } from './useGet'
import { FBA_RUN_AT_DEFAULT } from './fbaLevel'
import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { writeOutcome } from '../fbaShipments'
import { withViewParams, type FbaViewContext } from './viewContext'
import { readAgesWords } from './today/todayModel'
import FbaSettingsWindow from './rules/FbaSettingsWindow'
import LimitsWindow from './rules/LimitsWindow'
import RuleEditor from './rules/RuleEditor'
import { DoNeverCard, Ladder, LimitsCard } from './rules/AutonomyParts'
import {
  CARRIER_WORDS, LEVEL_TONE, RULE_COPY, fromWords, lastRunWords, minMaxWords, readTest, ruleSub, rulesCountV3, scheduleWords, sendAsWords,
  targetWords, testWords, whichSkus, type Rule,
} from './rules/ruleEditorModel'
import { AUTOMATION_ROUTE, RULES_COPY, cappedWords, changedLine, readAutomation, ruleWindowOf } from './rules/rulesModel'
import { LIMITS_ROUTE, limitRows, readLimitsView } from './rules/limitsModel'
import { DayRuler } from './rules/SettingsParts'
import { LEVEL_WORDS, SETTINGS_ROUTE, errorOf, readSettings, savedDays, type Level } from './rules/settingsModel'
import s from './rules/rules.module.css'

const UNKNOWN = 'The server did not answer in time. It may have done it: look again before you press again.'

/** The phone cards' fields (L4): name, level, where and which SKUs, target, the last run. */
const RULE_CARD_COLUMNS: ColDef<Rule>[] = [
  { colId: 'name', headerName: 'Rule' },
  { colId: 'level', headerName: 'Level' },
  { colId: 'sub', headerName: 'Markets' },
  { colId: 'target', headerName: 'Target cover' },
  { colId: 'run', headerName: 'Last run' },
]

export default function RulesView({ ctx }: { ctx: FbaViewContext }) {
  const auto = useGet(AUTOMATION_ROUTE, readAutomation)
  const settings = useGet(SETTINGS_ROUTE, readSettings)
  const limits = useGet(LIMITS_ROUTE, readLimitsView)
  const { onNotice, reloadHeader, setParams, heldReason, timeZone } = ctx
  const a = auto.data
  const set = settings.data
  const today = ctx.today ?? null
  const isOwner = today?.viewer.mayEditLimits ?? false

  // A run finished or a proposal changed: read again.
  const { reload: reloadAuto } = auto
  const { reload: reloadSettings } = settings
  const { reload: reloadLimits } = limits
  useEffect(() => {
    if (ctx.automationTick === 0) return
    reloadAuto(); reloadSettings(); reloadLimits()
  }, [ctx.automationTick, reloadAuto, reloadSettings, reloadLimits])
  const reloadAll = useCallback(() => { reloadAuto(); reloadSettings(); reloadLimits(); reloadHeader() }, [reloadAuto, reloadSettings, reloadLimits, reloadHeader])

  // ── the emergency stop (anyone; asks once in the home's dialog) and Start again (the Owner; POST …/automation/start) ──
  const toggleKill = useCallback(() => {
    if (!a) return
    if (a.kill) ctx.onStartAgain?.()
    else ctx.onStop?.()
  }, [a, ctx])

  const [busy, setBusy] = useState<string | null>(null)

  // FBA settings' level control goes through the same steps as the ladder and the header pill (one hook, asks once).
  const pressLevel = useCallback((to: Level) => {
    const out = to === 'OBSERVE' ? 'WATCH' : to
    const step = ctx.levelSteps?.find((x) => x.level === out)
    if (!step || step.current) return
    const why = heldReason ?? step.heldReason
    if (why) onNotice({ tone: 'warning', title: `The level stays as it is`, description: why })
    else step.pick()
  }, [ctx.levelSteps, heldReason, onNotice])

  // ── Run now — watch only (one rule; logs and a Watch card, never a pending one) ──
  const runNow = useCallback(async (rule: Rule) => {
    setBusy(`run:${rule.id}`)
    try {
      const { response, body } = await sendCommand(commandKeyFor(`fba-rule-run:${rule.id}`), `${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(rule.id)}/run`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      const outcome = writeOutcome(response.status, body)
      const answer = outcome === 'ok' ? readTest(body) : null
      if (outcome === 'unknown') onNotice({ tone: 'warning', title: `Not sure "${rule.name}" ran`, description: UNKNOWN })
      else if (outcome === 'refused') onNotice({ tone: 'danger', title: `"${rule.name}" did not run`, description: errorOf(response.status, body) })
      else {
        const w = answer ? testWords(answer, rule.market) : null
        onNotice({ tone: 'info', title: `Run now (watch only): ${rule.name}`, description: w ? `${w.head ? `Would propose ${w.head} ${w.text}` : w.text} It is in the Run log; nothing was proposed.` : 'It is in the Run log; nothing was proposed.' })
      }
    } catch {
      onNotice({ tone: 'warning', title: `Not sure "${rule.name}" ran`, description: UNKNOWN })
    } finally {
      setBusy(null); reloadAll()
    }
  }, [onNotice, reloadAll])

  // ── Test all on today's data (each rule's POST …/test: nothing saved, no key — a read) ──
  const testAll = useCallback(async (list: readonly Rule[]) => {
    setBusy('test-all')
    const lines: string[] = []
    for (const rule of list) {
      try {
        const res = await fetch(`${getBackendUrl()}/api/fba/inbound/automation/rules/${encodeURIComponent(rule.id)}/test`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
        const b = await res.json().catch(() => null)
        const answer = res.ok ? readTest(b) : null
        const w = answer ? testWords(answer, rule.market) : null
        lines.push(`${rule.name}: ${w ? (w.head ? `${w.head} ${w.text}` : w.text) : errorOf(res.status, b)}`)
      } catch {
        lines.push(`${rule.name}: the test got no answer`)
      }
    }
    setBusy(null)
    onNotice({ tone: 'info', title: 'Test on today’s data · nothing saved', description: lines.join(' · ') })
  }, [onNotice])

  // ── the windows ──
  const win = ruleWindowOf(ctx.query)
  const close = useCallback(() => setParams({ rule: null }), [setParams])
  const openRule = useCallback((id: string) => setParams({ rule: id }), [setParams])
  const newRule = useCallback(() => setParams({ rule: 'new' }), [setParams])
  const openLimits = useCallback(() => setParams({ rule: 'limits' }), [setParams])

  // N = New rule (board key hint), when no window is open and the focus is not in a field.
  useEffect(() => {
    if (win) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'n' && e.key !== 'N') return
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      e.preventDefault(); newRule()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [win, newRule])

  const failures = ([['the automation', auto], ['the FBA settings', settings]] as const).filter(([, r]) => r.error)
  const rules = a?.rules ?? []
  const days = set ? savedDays(set) : null
  const changed = a ? changedLine(a, timeZone) : null
  const capped = a ? cappedWords(a) : null
  const killHeld = heldReason ?? (a?.kill ? (ctx.onStartAgain ? null : 'Start again is on the FBA home') : (ctx.onStop ? null : 'The emergency stop is on the FBA home'))
  const now = Date.now()
  const rows = limits.data ? limitRows(limits.data, today, readAgesWords(today?.readAges, now, timeZone)) : []
  const lowStockOn = today?.nextRun.onLowStock.on ?? false
  const skuMax = limits.data?.limits.skuUnits ?? null
  const runHeld = heldReason ?? (a?.kill ? 'The emergency stop is on: nothing runs until the Owner starts the automation again.' : null)

  return (
    <div className={s.view}>
      {failures.map(([what, r]) => (
        <Banner key={what} tone="warning" title={`Could not read ${what}`} action={<Button size="sm" onClick={r.reload}>Try again</Button>}>{r.error}</Banner>
      ))}

      <Card
        header="Autonomy · this business"
        description="Each rule has its own level; the lower of the business and the rule counts. There is no level without limits."
        headerAction={(
          <span className={s.inline}>
            <Button size="sm" heldReason={heldReason} onClick={openLimits}><SlidersHorizontal size={13} aria-hidden /> Edit limits</Button>
            {a && (
              <Button size="sm" variant={a.kill ? 'secondary' : 'danger-outline'} heldReason={killHeld} onClick={toggleKill}>
                {a.kill ? <Play size={13} aria-hidden /> : <CircleStop size={13} aria-hidden />} {a.kill ? RULES_COPY.start : 'Emergency stop'}
              </Button>
            )}
          </span>
        )}
      >
        <div className={s.stack} data-fba-ladder>
          <Ladder steps={ctx.levelSteps} heldReason={heldReason} />
          {capped && <p className={s.warn}>{capped}</p>}
          <p className={s.changedLine}>{changed ? `Changed ${changed}` : a ? 'Never changed: it is where the business started' : ''}</p>
        </div>
      </Card>

      <div className={s.split}>
        <LimitsCard
          limits={limits.data}
          rows={rows}
          error={limits.error}
          loading={limits.loading}
          now={now}
          onEdit={openLimits}
          editHeld={heldReason}
          onRetry={limits.reload}
        />
        <div className={s.rightStack}>
          <DoNeverCard />
          <Card
            header={RULES_COPY.defaultsTitle}
            headerAction={<Button size="sm" variant="link" inline onClick={() => setParams({ rule: 'settings' })}>{RULES_COPY.editSettings}</Button>}
          >
            {days ? <DayRuler days={days} /> : <p className={s.muted}>{settings.loading ? 'Reading the business’s days…' : '—'}</p>}
          </Card>
        </div>
      </div>

      <section className={s.gridCard} aria-label="Rules">
        <div className={s.toolbar}>
          <span className={s.count}>{a ? rulesCountV3(rules) : auto.loading ? 'Reading the rules…' : '—'}</span>
          <span className={s.grow} />
          <Button size="sm" heldReason={rules.length === 0 ? 'No rule to test' : busy === 'test-all' ? 'Testing…' : null} onClick={() => void testAll(rules)}>
            <Play size={13} aria-hidden /> Test all on today’s data
          </Button>
          <Button size="sm" variant="primary" heldReason={heldReason} onClick={newRule}><Plus size={13} aria-hidden /> {RULES_COPY.newRule}</Button>
        </div>
        {a && rules.length === 0 ? (
          <EmptyState title={RULES_COPY.emptyTitle} description={RULES_COPY.emptyText} />
        ) : ctx.phone ? (
          // L4: a phone shows cards on every page — one card per rule, its name opens the window.
          <GridCardList<Rule>
            label="FBA rules"
            rows={a ? rules : null}
            rowId={(r) => r.id}
            columns={RULE_CARD_COLUMNS}
            hrefOf={(r) => `${FBA_HOME}${withViewParams(ctx.query, { rule: r.id })}`}
            linkAs={Link}
            touch
            fields={{
              name: { role: 'title', draw: (r) => r.name },
              level: { role: 'aside', draw: (r) => <Pill tone={LEVEL_TONE[r.level]} dot>{LEVEL_WORDS[r.level]}</Pill> },
              sub: { role: 'subtitle', draw: (r) => `${ruleSub(r)} · ${whichSkus(r)}` },
              target: { role: 'field', label: 'Target cover', draw: (r) => targetWords(r, days).main },
              run: { role: 'footer', draw: (r) => { const run = lastRunWords(r); return `${run.text}${run.units !== null ? `${run.units} u` : ''}` } },
            }}
          />
        ) : (
          <SummaryTable
            label="FBA rules"
            density="roomy"
            stackOnPhone
            columns={['Level', 'Rule', 'Markets', 'Send as', 'Target cover', 'Min – max a SKU', 'Partnered carrier', 'Schedule', 'Last night', 'More']}
            widths={['12%', '15%', '7%', '7%', '8%', '9%', '13%', '11%', '13%', '5%']}
            align={[undefined, undefined, undefined, undefined, 'right', 'right', undefined, undefined, 'left', 'right']}
            rows={rules.map((r) => {
              const run = lastRunWords(r)
              return {
                id: r.id,
                cells: [
                  <Pill key="l" tone={LEVEL_TONE[r.level]} dot>{LEVEL_WORDS[r.level]}</Pill>,
                  <span key="r" className={s.ident}>
                    <Button className={s.identLink} variant="link" inline onClick={() => openRule(r.id)}>{r.name}</Button>
                    <span className="nds-summary-sub">{fromWords(r)}</span>
                  </span>,
                  r.market || '—',
                  sendAsWords(r, set?.fbaPackMode ?? null),
                  targetWords(r, days).main,
                  minMaxWords(r, skuMax),
                  CARRIER_WORDS,
                  scheduleWords(r, lowStockOn),
                  <span key="u" className={run.tone === 'warning' ? s.warnText : undefined}>{run.text}{run.units !== null && <><b>{run.units}</b> u</>}</span>,
                  <Menu
                    key="m"
                    align="right"
                    label={<MoreHorizontal size={13} aria-hidden />}
                    triggerProps={{ className: 'nds-btn quiet sm', 'aria-label': `More for ${r.name}` }}
                    items={[
                      { id: 'open', label: RULES_COPY.edit, onSelect: () => openRule(r.id) },
                      { id: 'run', label: RULES_COPY.runNow, icon: <Play size={13} aria-hidden />, disabled: !!runHeld || busy === `run:${r.id}`, description: runHeld ?? 'Logs what it would propose today; makes no card to approve.', onSelect: () => void runNow(r) },
                    ]}
                  />,
                ],
              }
            })}
          />
        )}
        <div className={s.pager}>
          <span className={s.grow} />
          <span className={s.muted}>{RULE_COPY.footNote}</span>
          <InfoTip tip={RULE_COPY.keys}><Info size={12} aria-hidden /></InfoTip>
        </div>
      </section>

      {(win?.kind === 'new' || win?.kind === 'rule') && (
        <RuleEditor
          ruleId={win.kind === 'rule' ? win.id : null}
          rule={win.kind === 'rule' ? rules.find((r) => r.id === win.id) ?? null : null}
          rulesRead={!!a}
          settings={set ?? null}
          limits={limits.data}
          isOwner={isOwner}
          autoSwitch={limits.data?.autoSwitch ?? today?.nextRun.level.autoSwitch ?? false}
          lowStockOn={lowStockOn}
          runAt={set?.fbaAutoRunAt ?? a?.runAt ?? FBA_RUN_AT_DEFAULT}
          heldReason={heldReason}
          phone={ctx.phone}
          onClose={close}
          onChanged={(notice) => { onNotice(notice); reloadAll() }}
        />
      )}
      {win?.kind === 'limits' && (
        <LimitsWindow
          today={today}
          isOwner={isOwner}
          heldReason={heldReason}
          onClose={close}
          onSaved={(notice) => { onNotice(notice); reloadAll() }}
        />
      )}
      {win?.kind === 'settings' && (
        <FbaSettingsWindow
          settings={set ?? null}
          settingsError={settings.error}
          onRetry={settings.reload}
          automation={a ?? null}
          heldReason={heldReason}
          onLevel={pressLevel}
          onClose={close}
          onSaved={(notice) => { onNotice(notice); reloadAll() }}
        />
      )}
    </div>
  )
}
