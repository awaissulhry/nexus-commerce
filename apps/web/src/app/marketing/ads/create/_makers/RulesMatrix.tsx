'use client'

/** The rules that come along with new campaigns: when a search counts, and what is made of it in each campaign. They ask first. */
import { ArrowRight, Check, Plus, Target, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { Field, Listbox, SummaryTable } from '@/design-system/components'
import { Button, Checkbox, Input, SegmentedControl, ToolbarButton } from '@/design-system/primitives'
import { currencySymbol } from '../../_shell/adsMarkets'
import { matchWords, ruleRow, type Plan, type Rule, type RuleRow, type RuleWhen } from './plans'

const WHAT: ReadonlyArray<{ value: string; label: string; unit: '' | 'money' | '%' }> = [
  { value: 'PPC Orders', label: 'Orders', unit: '' }, { value: 'Clicks', label: 'Clicks', unit: '' }, { value: 'Sales', label: 'Sales', unit: 'money' }, { value: 'Spend', label: 'Spend', unit: 'money' }, { value: 'ACOS', label: 'ACoS', unit: '%' },
  { value: 'Impressions', label: 'Views', unit: '' }, { value: 'CTR', label: 'Click rate', unit: '%' }, { value: 'CVR', label: 'Sales rate', unit: '%' }, { value: 'CPC', label: 'Price of a click', unit: 'money' }, { value: 'ROAS', label: 'Sales for each money spent', unit: '' },
]
const SIGN = [{ value: 'gte', label: 'at least' }, { value: 'lte', label: 'at most' }, { value: 'eq', label: 'exactly' }, { value: 'gt', label: 'more than' }, { value: 'lt', label: 'less than' }]
/** Today's rules wrote these, and still read them. */
const known = (metric: string) => WHAT.some((w) => w.value === metric) ? [] : [{ value: metric, label: metric }]

type Col = { key: keyof RuleRow; label: string; for: ReadonlyArray<Plan['kind']> }
const HARVEST: readonly Col[] = [
  { key: 'st', label: 'Look here', for: ['auto', 'keyword', 'pat'] }, { key: 'tB', label: 'Make broad', for: ['keyword'] }, { key: 'tP', label: 'Make phrase', for: ['keyword'] }, { key: 'tE', label: 'Make exact', for: ['keyword', 'auto'] }, { key: 'tBox', label: 'Aim at product', for: ['pat', 'auto'] },
  { key: 'nP', label: 'Block here, phrase', for: ['auto', 'keyword'] }, { key: 'nE', label: 'Block here, exact', for: ['auto', 'keyword'] }, { key: 'nBox', label: 'Block here, product', for: ['auto', 'pat'] },
]
const BLOCK: readonly Col[] = [{ key: 'st', label: 'Look here', for: ['auto', 'keyword', 'pat'] }, { key: 'nP', label: 'Block phrase', for: ['auto', 'keyword'] }, { key: 'nE', label: 'Block exact', for: ['auto', 'keyword'] }, { key: 'nBox', label: 'Block product', for: ['auto', 'pat'] }]

export function RulesMatrix({ kind, rule, plans, currency, group, onChange }: { kind: 'harvest' | 'block'; rule: Rule; plans: readonly Plan[]; currency: string; group: string; onChange: (r: Rule) => void }) {
  const h = kind === 'harvest', cols = h ? HARVEST : BLOCK, when = (i: number, p: Partial<RuleWhen>) => onChange({ ...rule, when: rule.when.map((w, j) => (j === i ? { ...w, ...p } : w)) })
  const put = (id: string, k: keyof RuleRow, v: boolean) => onChange({ ...rule, rows: { ...rule.rows, [id]: { ...(rule.rows[id] ?? ruleRow()), [k]: v } } })
  return <>
    <div className="mk-setbox">
      <Field label="Rule name"><span className="mk-w230"><Input size="sm" value={rule.name} placeholder={`${group.trim() || 'Campaign'} — ${h ? 'Auto Harvest' : 'Negative Targeting'}`} onChange={(e) => onChange({ ...rule, name: e.target.value })} aria-label="Rule name" /></span></Field>
      <Field label="When a search has">
        <span className="ads-col">{rule.when.map((w, i) => { const unit = WHAT.find((x) => x.value === w.metric)?.unit; return (
          <span className="ads-row tight" key={i}>{i > 0 && <span className="ads-small ads-muted">and</span>}
            <Listbox size="sm" width={140} ariaLabel="What" value={w.metric} onChange={(metric) => when(i, { metric })} options={[...WHAT.map(({ value, label }) => ({ value, label })), ...known(w.metric)]} />
            <Listbox size="sm" width={112} ariaLabel="How much" value={w.op} onChange={(op) => when(i, { op })} options={SIGN} />
            <span className="mk-w90"><Input size="sm" inputMode="decimal" prefix={unit === 'money' ? currencySymbol(currency) : undefined} suffix={unit === '%' ? '%' : undefined} value={w.value} onChange={(e) => when(i, { value: e.target.value })} aria-label="Value" /></span>
            {rule.when.length > 1 && <ToolbarButton size="sm" icon={<X size={13} />} label="Take this away" onClick={() => onChange({ ...rule, when: rule.when.filter((_, j) => j !== i) })} />}
            {i === rule.when.length - 1 && <Button size="sm" onClick={() => onChange({ ...rule, when: [...rule.when, { metric: 'Clicks', op: 'gte', value: '' }] })}><Plus size={13} aria-hidden /> And</Button>}
          </span>) })}</span>
      </Field>
      <Field label="How"><SegmentedControl size="sm" ariaLabel="How" value={rule.on ? 'ask' : 'off'} onChange={(v) => onChange({ ...rule, on: v === 'ask' })} options={[{ value: 'off', label: 'Off' }, { value: 'ask', label: 'Ask me' }]} /></Field>
    </div>
    <SummaryTable label={h ? 'Good searches' : 'Bad searches'} density="roomy" stackOnPhone columns={['Campaign', ...cols.map((c) => c.label)]} widths={[h ? '24%' : '40%', ...cols.map(() => (h ? '9.5%' : '15%'))]} align={[undefined, ...cols.map(() => 'left' as const)]}
      rows={plans.map((p) => { const r = rule.rows[p.id] ?? ruleRow(); return { id: p.id, tone: rule.on ? undefined : 'muted' as const, cells: [<span key="n" className="ads-two-line ads-wraps"><b>{p.name}</b><em>{matchWords(p)}</em></span>, ...cols.map((c) => (c.for.includes(p.kind) ? <Checkbox key={c.key} checked={r[c.key]} disabled={!rule.on} onChange={(e) => put(p.id, c.key, e.target.checked)} aria-label={`${c.label}: ${p.name}`} /> : <span key={c.key} className="ads-muted" aria-label="Not possible here">–</span>))] } })} />
    {h && <p className="ads-small ads-sub">“Block here” = when a search became a keyword of its own, it is blocked in the campaign it came from. Without it two campaigns pay for the same search.</p>}
  </>
}

/** What Nexus sees → the goal → what it moves → the limits → what comes out. A press on a part turns it on or off. */
export interface Lever { id: string; label: string; on: boolean; /** Why it cannot be turned on. */ held?: string }
export function ControlPicture({ sees, goal, levers, onLever, limits, out }: { sees: readonly string[]; goal: ReactNode; levers: readonly Lever[]; onLever: (id: string) => void; limits: readonly string[]; out: string }) {
  const col = (head: string, children: ReactNode) => <div className="col"><span className="h">{head}</span>{children}</div>
  return (
    <div className="mk-ctl" role="group" aria-label="How Nexus works here">
      {col('It sees', <>{sees.map((s) => <span key={s} className="b">{s}</span>)}</>)}<ArrowRight size={16} aria-hidden />
      {col('Your goal', <><span className="b big"><Target size={14} aria-hidden /> {goal}</span></>)}<ArrowRight size={16} aria-hidden />
      {col('It moves', <>{levers.map((l) => <button key={l.id} type="button" className="b" data-on={l.on} aria-pressed={l.on} aria-disabled={!!l.held || undefined} title={l.held ?? (l.on ? 'Press to turn it off' : 'Press to turn it on')} onClick={() => !l.held && onLever(l.id)}>{l.on ? <Check size={12} aria-hidden /> : <X size={12} aria-hidden />} {l.label}</button>)}</>)}<ArrowRight size={16} aria-hidden />
      {col('Never past', <>{limits.map((s) => <span key={s} className="b">{s}</span>)}</>)}<ArrowRight size={16} aria-hidden />
      {col('What comes out', <><span className="b big">{out}</span></>)}
    </div>
  )
}
