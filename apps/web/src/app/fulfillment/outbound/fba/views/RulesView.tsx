'use client'

/**
 * FBA home › Rules (`?view=rules`, board F02FbaRuleEditor top half; spec P2 §B4, §B6). Below the tabs:
 *
 *   Automation level · this business   Off · Observe · Propose · Send by itself (LOCKED, held with its reason) ·
 *                                      Stop automation (the kill switch; the Owner only, the server says so) ·
 *                                      the run line · what each level does · the server switch · Changed
 *   Business defaults | Safety          the day ruler + bands from the business's days; Edit in Settings (`?rule=settings`)
 *   Rules                               the table (level · rule · which SKUs · proposes when · target · pack · caps · last
 *                                      run · ⋯ Open / Run now — watch only), New rule (`?rule=new`)
 *
 * Windows: `?rule=new|<id>` the rule window (RuleEditor), `?rule=settings` FBA settings (FbaSettingsWindow). Esc closes.
 * Reads: GET /api/fba/inbound/automation (level, switch, kill, rules) and GET /api/fba/inbound/settings, again on every
 * `ctx.automationTick`. Writes (each keyed, `sendCommand`): PUT …/automation/level (`confirm: true` after the person's yes
 * to a raise), PUT /api/fba/inbound/settings { fbaAutoKill }, POST …/rules/:id/run (watch only). After a change:
 * `ctx.reloadHeader()`.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, CircleStop, Info, Lock, MoreHorizontal, Play, Plus, Settings } from 'lucide-react'

import { Banner, Card, EmptyState, KeyValue, Menu, SummaryTable } from '@/design-system/components'
import { GridCardList } from '@/design-system/grid/card-list'
import type { ColDef } from '@/design-system/grid'
import Link from '@/lib/workspaces/Link'
import { Button, InfoTip, Pill, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'

import { statusTone } from '../../../_ui/statusTone'
import { useGet } from './useGet'
import { FBA_RUN_AT_DEFAULT } from './fbaLevel'
import { FBA_HOME } from '../../_lib/fbaLegacyRedirect'
import { writeOutcome } from '../fbaShipments'
import { withViewParams, type FbaViewContext } from './viewContext'
import FbaSettingsWindow from './rules/FbaSettingsWindow'
import RuleEditor from './rules/RuleEditor'
import {
  LEVEL_TONE, RULE_COPY, lastRunWords, packWords, proposesWhen, readTest, ruleSub, rulesCount, runColumnHead, targetWords, testWords, whichSkus,
  type Rule,
} from './rules/ruleEditorModel'
import {
  AUTOMATION_ROUTE, RULES_COPY, cappedWords, changedLine, readAutomation, ruleWindowOf, runLine, safetyItems, serverRunOn,
} from './rules/rulesModel'
import { LevelConfirm, LevelControl, DayRuler } from './rules/SettingsParts'
import {
  LEVELS, LEVEL_MEANING, LEVEL_WORDS, PACK_WORDS, ROUNDING_WORDS, SEND_BY_ITSELF, SETTINGS_ROUTE, aboveCeiling, errorOf, needsConfirm,
  readSettings, savedDays, type Level,
} from './rules/settingsModel'
import s from './rules/rules.module.css'

const UNKNOWN = 'The server did not answer in time. It may have done it: look again before you press again.'

/** The phone cards' fields (L4): name, level, where and which SKUs, when it proposes, target, the last run. */
const RULE_CARD_COLUMNS: ColDef<Rule>[] = [
  { colId: 'name', headerName: 'Rule' },
  { colId: 'level', headerName: 'Level' },
  { colId: 'sub', headerName: 'Which SKUs' },
  { colId: 'when', headerName: 'Proposes when' },
  { colId: 'target', headerName: 'Target' },
  { colId: 'run', headerName: 'Last run' },
]

export default function RulesView({ ctx }: { ctx: FbaViewContext }) {
  const auto = useGet(AUTOMATION_ROUTE, readAutomation)
  const settings = useGet(SETTINGS_ROUTE, readSettings)
  const { onNotice, reloadHeader, setParams, heldReason, timeZone } = ctx
  const a = auto.data
  const set = settings.data

  // A run finished or a proposal changed: read again.
  const { reload: reloadAuto } = auto
  const { reload: reloadSettings } = settings
  useEffect(() => {
    if (ctx.automationTick === 0) return
    reloadAuto(); reloadSettings()
  }, [ctx.automationTick, reloadAuto, reloadSettings])
  const reloadAll = useCallback(() => { reloadAuto(); reloadSettings(); reloadHeader() }, [reloadAuto, reloadSettings, reloadHeader])

  // ── the business level ──
  const [confirmTo, setConfirmTo] = useState<Level | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const sendLevel = useCallback(async (to: Level, confirm: boolean) => {
    setBusy('level')
    try {
      const { response, body } = await sendCommand(commandKeyFor(`fba-auto-level:${to}`), `${getBackendUrl()}/api/fba/inbound/automation/level`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: to, confirm }),
      })
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'unknown') onNotice({ tone: 'warning', title: 'Not sure the level changed', description: UNKNOWN })
      else if (outcome === 'refused') onNotice({ tone: 'danger', title: 'The level did not change', description: errorOf(response.status, body) })
      else onNotice({ tone: 'success', title: `Automation level: ${LEVEL_WORDS[to]}`, description: 'It counts from the next run.' })
    } catch {
      onNotice({ tone: 'warning', title: 'Not sure the level changed', description: UNKNOWN })
    } finally {
      setBusy(null); setConfirmTo(null); reloadAll()
    }
  }, [onNotice, reloadAll])
  const pressLevel = useCallback((to: Level) => {
    if (!a || to === a.chosen) return
    if (heldReason) { onNotice({ tone: 'warning', title: 'The level is held', description: heldReason }); return }
    const above = aboveCeiling(to, a.ceiling, a.ceilingReason)
    if (above) { onNotice({ tone: 'warning', title: `The level stays ${LEVEL_WORDS[a.chosen]}`, description: above }); return }
    if (needsConfirm(a.chosen, to)) setConfirmTo(to)
    else void sendLevel(to, false)
  }, [a, heldReason, onNotice, sendLevel])

  // ── the kill switch (the Owner only: the server answers 403 with its sentence for anyone else) ──
  const toggleKill = useCallback(async () => {
    if (!a) return
    const to = !a.kill
    setBusy('kill')
    try {
      const { response, body } = await sendCommand(commandKeyFor(`fba-auto-kill:${to}`), `${getBackendUrl()}/api/fba/inbound/settings`, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ fbaAutoKill: to }),
      })
      const outcome = writeOutcome(response.status, body)
      if (outcome === 'unknown') onNotice({ tone: 'warning', title: 'Not sure the kill switch moved', description: UNKNOWN })
      else if (outcome === 'refused') onNotice({ tone: 'danger', title: to ? 'The automation was not stopped' : 'The automation was not started', description: errorOf(response.status, body) })
      else onNotice(to
        ? { tone: 'warning', title: 'FBA automation stopped', description: 'No run and no Run now until the Owner starts it again. Open cards stay readable.' }
        : { tone: 'success', title: 'FBA automation started again', description: 'Rules switched on run at the next run time.' })
    } catch {
      onNotice({ tone: 'warning', title: 'Not sure the kill switch moved', description: UNKNOWN })
    } finally {
      setBusy(null); reloadAll()
    }
  }, [a, onNotice, reloadAll])

  // ── Run now — watch only (one rule; logs and an Observe card, never a pending one) ──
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

  // ── the windows ──
  const win = ruleWindowOf(ctx.query)
  const close = useCallback(() => setParams({ rule: null }), [setParams])
  const openRule = useCallback((id: string) => setParams({ rule: id }), [setParams])
  const newRule = useCallback(() => setParams({ rule: 'new' }), [setParams])

  // N = New rule (board F02 key hint), when no window is open and the focus is not in a field.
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
  const line = a ? runLine(a, timeZone) : null
  const changed = a ? changedLine(a, timeZone) : null
  const capped = a ? cappedWords(a) : null
  const killHeld = heldReason ?? (busy === 'kill' ? 'Saving…' : null)

  return (
    <div className={s.view}>
      {failures.map(([what, r]) => (
        <Banner key={what} tone="warning" title={`Could not read ${what}`} action={<Button size="sm" onClick={r.reload}>Try again</Button>}>{r.error}</Banner>
      ))}

      <Card
        header={RULES_COPY.levelTitle}
        description={RULES_COPY.levelSub}
        headerAction={a && (
          <Button size="sm" variant={a.kill ? 'secondary' : 'danger-outline'} heldReason={killHeld} onClick={() => void toggleKill()} title={RULES_COPY.killOwner}>
            {a.kill ? <Play size={13} aria-hidden /> : <CircleStop size={13} aria-hidden />} {a.kill ? RULES_COPY.start : RULES_COPY.stop}
          </Button>
        )}
      >
        <div className={s.stack}>
          <div className={s.bar}>
            <LevelControl label="Automation level" value={a?.chosen ?? 'OFF'} onChange={pressLevel} heldReason={heldReason ?? (a ? null : 'Reading the level…')} />
            <span className={s.grow} />
            {line && (
              <span className={s.muted}>
                {line.text}
                {line.last && <> · last {line.last.at} {line.last.status === 'done' && <Check size={13} aria-hidden className={s.icon} />} {line.last.status}</>}
                {line.next && <> · next {line.next}</>}
              </span>
            )}
          </div>
          {capped && <p className={s.warn}>{capped}</p>}
          <KeyValue
            columns={3}
            items={[
              ...LEVELS.map((l) => ({ label: LEVEL_WORDS[l], value: LEVEL_MEANING[l] })),
              { label: SEND_BY_ITSELF.label, value: <span className={s.lockLine}><Lock size={13} aria-hidden /> {SEND_BY_ITSELF.held}</span> },
              {
                label: RULES_COPY.serverRun,
                value: a
                  ? <span className={s.inline}><Tag tone={serverRunOn(a) ? 'success' : statusTone('Off')}>{serverRunOn(a) ? 'On' : 'Off'}</Tag> <span className={s.muted}>{RULES_COPY.serverRunWords}</span></span>
                  : '—',
              },
              { label: RULES_COPY.changed, value: changed ?? (a ? 'Never changed: it is where the business started' : '—') },
            ]}
          />
        </div>
      </Card>

      <div className={s.split}>
        <Card
          header={RULES_COPY.defaultsTitle}
          description={RULES_COPY.defaultsSub}
          headerAction={<Button size="sm" onClick={() => setParams({ rule: 'settings' })}><Settings size={13} aria-hidden /> {RULES_COPY.editSettings}</Button>}
        >
          <div className={s.stack}>
            {days ? <DayRuler days={days} /> : <p className={s.muted}>{settings.loading ? 'Reading the business’s days…' : '—'}</p>}
            <KeyValue
              columns={3}
              items={[
                { label: RULES_COPY.keepBack, value: set ? `${set.fbaKeepBackDays} d of own sales at the From warehouse` : '—' },
                { label: 'Pack', value: set ? PACK_WORDS[set.fbaPackMode] : '—' },
                { label: 'Rounding', value: set ? ROUNDING_WORDS[set.fbaRounding] : '—' },
              ]}
            />
          </div>
        </Card>
        <Card header={RULES_COPY.safetyTitle}>
          <KeyValue columns={3} items={safetyItems(set)} />
        </Card>
      </div>

      <section className={s.gridCard} aria-label="Rules">
        <div className={s.toolbar}>
          <span className={s.count}>{a ? rulesCount(rules) : auto.loading ? 'Reading the rules…' : '—'}</span>
          <span className={s.grow} />
          <Button size="sm" variant="primary" heldReason={heldReason} onClick={newRule}><Plus size={13} aria-hidden /> {RULES_COPY.newRule}</Button>
        </div>
        {a && rules.length === 0 ? (
          <EmptyState title={RULES_COPY.emptyTitle} description={RULES_COPY.emptyText} />
        ) : ctx.phone ? (
          // L4: a phone shows cards on every page, the settings pages too — one card per rule, its name opens the window.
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
              when: { role: 'field', label: 'Proposes when', draw: (r) => proposesWhen(r.trigger) },
              target: { role: 'field', label: 'Target', draw: (r) => { const t = targetWords(r, days); return `${t.main} ${t.sub}`.trim() } },
              run: { role: 'footer', draw: (r) => { const run = lastRunWords(r); return `${run.text}${run.units !== null ? `${run.units} u` : ''}` } },
            }}
          />
        ) : (
          <SummaryTable
            label="FBA rules"
            density="roomy"
            stackOnPhone
            columns={['Level', 'Rule', 'Which SKUs', 'Proposes when', 'Target', 'Pack · caps', runColumnHead(rules), 'More']}
            widths={['9%', '16%', '14%', '13%', '11%', '16%', '15%', '6%']}
            align={[undefined, undefined, undefined, undefined, undefined, undefined, 'left', 'right']}
            rows={rules.map((r) => {
              const target = targetWords(r, days)
              const pack = packWords(r, set ? { packMode: set.fbaPackMode, rounding: set.fbaRounding } : null)
              const run = lastRunWords(r)
              const runHeld = heldReason ?? (a?.kill ? 'The kill switch is on: nothing runs until the Owner starts the automation again.' : null)
              return {
                id: r.id,
                cells: [
                  <Pill key="l" tone={LEVEL_TONE[r.level]} dot>{LEVEL_WORDS[r.level]}</Pill>,
                  <span key="r" className={s.ident}>
                    <Button className={s.identLink} variant="link" inline onClick={() => openRule(r.id)}>{r.name}</Button>
                    <span className="nds-summary-sub">{ruleSub(r)}</span>
                  </span>,
                  whichSkus(r),
                  proposesWhen(r.trigger),
                  <span key="t">{target.own ? <b>{target.main}</b> : target.main} {target.sub}</span>,
                  <span key="p" className={s.ident}><span>{pack.pack}</span><span className="nds-summary-sub">{pack.caps}</span></span>,
                  <span key="u" className={run.tone === 'warning' ? s.warnText : undefined}>{run.text}{run.units !== null && <><b>{run.units}</b> u</>}</span>,
                  <Menu
                    key="m"
                    align="right"
                    label={<MoreHorizontal size={13} aria-hidden />}
                    triggerProps={{ className: 'nds-btn quiet sm', 'aria-label': `More for ${r.name}` }}
                    items={[
                      { id: 'open', label: RULES_COPY.edit, onSelect: () => openRule(r.id) },
                      { id: 'run', label: RULES_COPY.runNow, icon: <Play size={13} aria-hidden />, disabled: !!runHeld, description: runHeld ?? 'Logs what it would propose today; makes no card to approve.', onSelect: () => void runNow(r) },
                    ]}
                  />,
                ],
              }
            })}
          />
        )}
        <div className={s.pager}>
          <InfoTip tip={RULE_COPY.keys}><Info size={12} aria-hidden /></InfoTip>
          <span className={s.grow} />
          <span className={s.muted}>{RULE_COPY.footNote}</span>
        </div>
      </section>

      <LevelConfirm to={confirmTo} busy={busy === 'level'} onCancel={() => setConfirmTo(null)} onConfirm={() => confirmTo && void sendLevel(confirmTo, true)} />

      {(win?.kind === 'new' || win?.kind === 'rule') && (
        <RuleEditor
          ruleId={win.kind === 'rule' ? win.id : null}
          rule={win.kind === 'rule' ? rules.find((r) => r.id === win.id) ?? null : null}
          rulesRead={!!a}
          settings={set ?? null}
          runAt={set?.fbaAutoRunAt ?? a?.runAt ?? FBA_RUN_AT_DEFAULT}
          heldReason={heldReason}
          phone={ctx.phone}
          onClose={close}
          onChanged={(notice) => { onNotice(notice); reloadAll() }}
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

