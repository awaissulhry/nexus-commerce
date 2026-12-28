'use client'

/** Settings › Alerts: rules that watch the channels and the jobs, what they said, and who hears about low stock. */
import { useEffect, useState } from 'react'
import { Bell, Pencil, Plus, Trash2 } from 'lucide-react'
import { Banner, EmptyState, Field, Listbox, Modal } from '@/design-system/components'
import { Button, FilterChip, Input, Pill, Skeleton, Toggle } from '@/design-system/primitives'
import { amountError } from '@/lib/typed-money'
import { query, send, useRead } from '../../channels/_lib/api'
import { agoWords, momentWords } from '../../channels/_lib/words'
import { useUndo } from '../../marketing/content/_parts/useUndo'
import { SupplyAlertsSection } from '../notifications/_supplyAlerts/SupplyAlertsSection'
import { NotInUse, SetCard, SettingsPage, settingsStyles as s } from '../_shell/SettingsShell'
import { bodyOf, CHANNEL, formOf, metricOf, METRICS, NEW_RULE, numberWords, OPERATORS, ruleWords, sameRule, waysWords, whyHeld, type AlertEvent, type AlertRule, type RuleForm } from './rulesModel'
import c from './alerts.module.css'

const TABS: ReadonlyArray<[AlertEvent['status'] | 'ALL', string]> = [['TRIGGERED', 'Now'], ['ACKNOWLEDGED', 'Seen'], ['RESOLVED', 'Solved'], ['ALL', 'All']]
export function AlertsPage({ unused }: { /** The old choices that nothing reads: what each was set to. */ unused: Array<{ label: string; value: string }> }) {
  const { done, failed } = useUndo()
  const [tab, setTab] = useState<AlertEvent['status'] | 'ALL'>('TRIGGERED')
  const rules = useRead<{ items: AlertRule[] }>('/sync-logs/alerts/rules', 60_000), events = useRead<{ items: AlertEvent[] }>(query('/sync-logs/alerts/events', { status: tab, limit: 50 }), 60_000)
  const [edit, setEdit] = useState<{ rule: AlertRule | null } | null>(null), [busy, setBusy] = useState<string | null>(null)
  const now = new Date(), reload = () => { void rules.reload(); void events.reload() }
  const flip = async (r: AlertRule) => {
    rules.set((v) => ({ items: v.items.map((x) => (x.id === r.id ? { ...x, enabled: !r.enabled } : x)) }))
    const { error } = await send('PATCH', `/sync-logs/alerts/rules/${r.id}`, { enabled: !r.enabled })
    if (error) { failed(error); reload() }
  }
  const remove = async (r: AlertRule) => {
    rules.set((v) => ({ items: v.items.filter((x) => x.id !== r.id) }))
    const { error } = await send('DELETE', `/sync-logs/alerts/rules/${r.id}`)
    reload()
    if (error) { failed(error); return }
    done(`“${r.name}” is deleted.`, async () => { const back = await send('POST', '/sync-logs/alerts/rules', { ...bodyOf(formOf(r)), channel: r.channel ?? undefined, description: r.description ?? undefined, enabled: r.enabled }); reload(); return back.error })
  }
  const act = async (e: AlertEvent, to: 'acknowledge' | 'resolve') => {
    setBusy(e.id)
    const { error } = await send('POST', `/sync-logs/alerts/events/${e.id}/${to}`, {})
    setBusy(null); reload()
    if (error) failed(error); else done(to === 'resolve' ? 'Solved.' : 'Seen. It stands under “Seen”.')
  }
  return (
    <SettingsPage title="Alerts" subtitle="What Nexus watches, and who hears about it. What reaches only you stands in My account.">
      <div className={c.two}>
        <SetCard id="rules" title="Rules" used="Nexus looks every few minutes" action={<Button size="sm" onClick={() => setEdit({ rule: null })}><Plus size={13} aria-hidden /> New rule</Button>}>
          {rules.error && <Banner tone="danger" title="The rules could not be read" action={<Button size="sm" onClick={reload}>Try again</Button>}>{rules.error}</Banner>}
          {rules.loading && !rules.error && <Skeleton height={160} />}
          {rules.data?.items.length === 0 && <EmptyState title="No rule yet" description="A rule tells you when calls fail, or when a job stops." />}
          <ul className={s.lines}>{rules.data?.items.map((r) => (
            <li key={r.id} className={c.line}>
              <span className={c.rule}><b>{r.name} {r.lastFired && <Pill tone="danger" dot size="sm">Now</Pill>}</b><small>{ruleWords(r)}</small><small>{r.lastEvaluatedAt ? `Last look ${agoWords(new Date(r.lastEvaluatedAt), now)}: ${numberWords(r.metric, r.lastValue)}` : 'Not looked at yet'}. {waysWords(r.notificationChannels)}</small></span>
              <span className={c.tools}><Toggle size="sm" checked={r.enabled} onChange={() => void flip(r)} aria-label={`Rule ${r.name}`} /><Button size="sm" variant="quiet" aria-label={`Change ${r.name}`} title="Change" onClick={() => setEdit({ rule: r })}><Pencil size={13} aria-hidden /></Button><Button size="sm" variant="quiet" aria-label={`Delete ${r.name}`} title="Delete" onClick={() => void remove(r)}><Trash2 size={13} aria-hidden /></Button></span>
            </li>
          ))}</ul>
        </SetCard>
        <SetCard title="What the rules said">
          <div className={s.row} role="group" aria-label="Which ones">{TABS.map(([id, label]) => <FilterChip key={id} pressed={tab === id} onClick={() => setTab(id)}>{label}</FilterChip>)}</div>
          {events.error && <Banner tone="danger" title="This could not be read">{events.error}</Banner>}
          {events.loading && !events.error && <Skeleton height={160} />}
          {events.data?.items.length === 0 && <EmptyState icon={<Bell size={20} aria-hidden />} title={tab === 'TRIGGERED' ? 'No rule says anything now' : 'Nothing here'} />}
          <ul className={s.lines}>{events.data?.items.map((e) => (
            <li key={e.id} className={c.line}>
              <span className={c.rule}><b>{e.rule.name} <Pill tone={e.status === 'TRIGGERED' ? 'danger' : e.status === 'ACKNOWLEDGED' ? 'warning' : 'success'} dot size="sm">{e.status === 'TRIGGERED' ? 'Now' : e.status === 'ACKNOWLEDGED' ? 'Seen' : e.resolvedBy === 'auto' ? 'Solved by itself' : 'Solved'}</Pill></b>
                <small>{numberWords(e.rule.metric, e.value)}, {momentWords(new Date(e.triggeredAt), now)}</small>
                {!!e.notifications?.length && <small>{e.notifications.map((n) => `${n.channel.split(':')[0]}: ${n.ok ? 'sent' : 'not sent'}`).join(', ')}</small>}</span>
              {e.status !== 'RESOLVED' && <span className={c.tools}>{e.status === 'TRIGGERED' && <Button size="sm" heldReason={busy === e.id ? 'One moment…' : null} onClick={() => void act(e, 'acknowledge')}>I look at it</Button>}<Button size="sm" heldReason={busy === e.id ? 'One moment…' : null} onClick={() => void act(e, 'resolve')}>Solved</Button></span>}
            </li>
          ))}</ul>
        </SetCard>
      </div>
      <div id="set-stock-alerts" className={c.stock}><SupplyAlertsSection /></div>
      <div className={c.two}>
        <SetCard id="not-yet" title="By mail for other things" used="Somebody chose these once. Nexus does not send them yet">
          {unused.map((u) => <NotInUse key={u.label} label={u.label} value={u.value} />)}
        </SetCard>
      </div>
      <RuleWindow open={edit} onClose={() => setEdit(null)} onDone={(w) => { reload(); done(w) }} />
    </SettingsPage>
  )
}

function RuleWindow({ open, onClose, onDone }: { open: { rule: AlertRule | null } | null; onClose: () => void; onDone: (words: string) => void }) {
  const [f, setF] = useState<RuleForm>(NEW_RULE), [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const rule = open?.rule ?? null
  useEffect(() => { if (open) { setF(open.rule ? formOf(open.rule) : NEW_RULE); setError(null) } }, [open])
  const set = (patch: Partial<RuleForm>) => setF((o) => ({ ...o, ...patch })), way = (patch: Partial<RuleForm['ways']>) => set({ ways: { ...f.ways, ...patch } })
  const why = busy ? 'Saving…' : whyHeld(f) ?? (rule && sameRule(rule, f) ? 'Nothing is changed yet.' : null), unit = METRICS.find((m) => m.value === f.metric)?.unit
  const save = async () => {
    if (why) return
    setBusy(true)
    const { metric, operator, channel, ...rest } = bodyOf(f)
    const { error: no } = rule ? await send('PATCH', `/sync-logs/alerts/rules/${rule.id}`, { ...rest, channel }) : await send('POST', '/sync-logs/alerts/rules', { ...rest, metric, operator, channel: channel ?? undefined })
    setBusy(false)
    if (no) { setError(no); return }
    onDone(`“${rest.name}” is saved.`); onClose()
  }
  return (
    <Modal open={!!open} onClose={onClose} size="md" busy={busy} title={rule ? 'Change the rule' : 'New rule'} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={why} onClick={() => void save()}>Save</Button></>}>
      <div className={c.form}>
        {error && <div className={c.full}><Banner tone="danger" title="Not saved">{error}</Banner></div>}
        <div className={c.full}><Field label="Name"><Input autoFocus value={f.name} maxLength={80} placeholder="eBay does not answer" onChange={(e) => set({ name: e.target.value })} /></Field></div>
        <div className={c.full}><Field label="Tell me when" hint={rule ? 'What is measured stays. For another thing, make another rule.' : undefined}><Listbox ariaLabel="Tell me when" width="100%" value={f.metric} disabled={!!rule} onChange={(metric) => set({ metric })} options={(METRICS.some((m) => m.value === f.metric) ? METRICS : [metricOf(f.metric), ...METRICS]).map((m) => ({ value: m.value, label: m.label }))} /></Field></div>
        <Field label="is"><Listbox ariaLabel="More or less" width="100%" value={f.operator} disabled={!!rule} onChange={(operator) => set({ operator })} options={OPERATORS.map((o) => ({ ...o }))} /></Field>
        <Field label="this number" error={amountError(f.threshold, 'Type a number')}><Input inputMode="decimal" value={f.threshold} suffix={unit || undefined} onChange={(e) => set({ threshold: e.target.value })} /></Field>
        <Field label="Looked at over"><Input inputMode="numeric" value={f.minutes} suffix="minutes" onChange={(e) => set({ minutes: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="Channel"><Listbox ariaLabel="Channel" width="100%" value={f.channel} onChange={(channel) => set({ channel })} options={[{ value: '', label: 'All channels' }, ...Object.entries(CHANNEL).map(([value, label]) => ({ value, label }))]} /></Field>
        <div className={c.full}><Field label="Mail to" hint="More addresses with a comma"><Input type="text" inputMode="email" value={f.ways.mail} placeholder="name@company.example" onChange={(e) => way({ mail: e.target.value })} /></Field></div>
        <div className={c.full}><Field label="Slack address"><Input value={f.ways.slack} placeholder="https://hooks.slack.com/…" onChange={(e) => way({ slack: e.target.value })} /></Field></div>
        <div className={c.full}><Field label="Webhook address"><Input value={f.ways.webhook} placeholder="https://…" onChange={(e) => way({ webhook: e.target.value })} /></Field></div>
      </div>
    </Modal>
  )
}
