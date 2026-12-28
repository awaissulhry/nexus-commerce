'use client'

/** The rule itself: what Nexus always asks for, the checks of the person, and what happens then. One line explains the picked action. */
import type { ReactNode } from 'react'
import { ArrowUp, Copy, Lock, Plus, Trash2, X } from 'lucide-react'
import { Listbox } from '@/design-system/components'
import { Button, Input, Select, Tag, ToolbarButton } from '@/design-system/primitives'
import { roomFor } from '../../_parts/fieldRoom'
import { Fixed, Line, focusSoon } from './bits'
import { newKey, needsValue, windowDays, type Check, type Part, type RuleDraft } from './draft'
import { KINDS, OPS, PLACES, actOf, inSign, loose, metricOf } from './kinds'
import { numberSaid } from './outcome'
import { partProblems } from './problems'

/** One click for the checks people add most: they keep a rule away from things with too few numbers. */
const OFTEN: Array<Check & { words: string }> = [
  { metric: 'Clicks', op: 'gte', value: '10', words: 'at least 10 clicks' }, { metric: 'Spend', op: 'gte', value: '5', words: 'at least €5 spent' }, { metric: 'Impressions', op: 'gte', value: '500', words: 'at least 500 views' },
]

export interface ChecksProps {
  d: RuleDraft
  sign: string
  onParts: (parts: Part[]) => void
  onDays: (days: string) => void
  /** Numbers Nexus has no source for now, each with its reason. */
  held: ReadonlyMap<string, string>
  /** "Then" of a harvest or a negative rule: its own controls. */
  then?: ReactNode
  readOnly?: boolean
}
export function Checks({ d, sign, onParts, onDays, held, then, readOnly }: ChecksProps) {
  const k = KINDS[d.kind], places = k.moves === 'place', closed = d.closed, days = windowDays(d)
  const parts = d.parts, put = (i: number, p: Partial<Part>) => onParts(parts.map((x, j) => (j === i ? { ...x, ...p } : x)))
  const check = (i: number, n: number, c: Partial<Check>) => put(i, { checks: parts[i].checks.map((x, j) => {
    if (j !== n) return x
    // Another number is another check: the engine's own name of the old one must not stay with it.
    const { field, ...rest } = x
    return { ...(c.metric && c.metric !== x.metric ? rest : { ...rest, ...(field ? { field } : {}) }), ...c }
  }) })
  const copy = (p: Part): Part => ({ ...p, key: newKey(), checks: p.checks.map((c) => ({ ...c })) })
  return (
    <>
      {parts.map((p, i) => {
        const act = actOf(k, p.op), wrong = partProblems(d, p), bad = wrong.checks.find(Boolean)
        const often = OFTEN.filter((q) => k.metrics.some((m) => m.metric === q.metric) && !p.checks.some((c) => c.metric === q.metric))
        const free = k.metrics.find((m) => !held.has(m.metric) && !p.checks.some((c) => c.metric === m.metric)) ?? k.metrics[0]
        const onePlace = !closed && places && p.checks.some((c) => c.scope && c.scope !== 'campaign')
        return (
          <div className="ads-rule" key={p.key} role="group" aria-label={parts.length > 1 ? `Part ${i + 1} of ${parts.length}` : 'The rule'}>
            {parts.length > 1 && (
              <div className="rh">
                <b>{i === 0 ? (k.groups ? 'This' : 'First') : k.groups ? 'Or this' : 'Else'}</b><span className="ads-small ads-muted">{i === 0 && !k.groups ? 'The first part that fits is used' : ''}</span><span className="ads-grow" />
                {!closed && !readOnly && <>
                  {i > 0 && <ToolbarButton size="sm" icon={<ArrowUp size={14} />} label="Move up" onClick={() => { const n = [...parts]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; onParts(n) }} />}
                  <ToolbarButton size="sm" icon={<Copy size={14} />} label="Copy this part" onClick={() => onParts([...parts, copy(p)])} />
                  <ToolbarButton size="sm" tone="danger" icon={<Trash2 size={14} />} label="Remove this part" onClick={() => { onParts(parts.filter((_, j) => j !== i)); focusSoon(`add-check-${parts[i ? i - 1 : 1].key}`) }} />
                </>}
              </div>
            )}
            {i === 0 && (!closed || closed.floor) && <div className="ads-rule-row always"><span className="lead always"><Lock size={12} aria-hidden /> Always</span><div className="ads-r-always">{k.floor.chips.map((x) => <span className="chip" key={x}>{inSign(x, sign)}</span>)}<span className="tx">{k.floor.note}</span></div></div>}
            <div className="ads-rule-row">
              <span className="lead when">When</span>
              <div className="conds" data-many={p.checks.length > 1 ? '' : undefined}>
                {closed?.level === 'meta' ? (
                  <div className="ads-row tight">
                    {p.checks.filter((c) => c.value !== '').map((c, n) => <Fixed key={n}><span><b>{metricOf(k, c.metric).label}</b> {OPS.find((o) => o.op === c.op)?.label ?? c.op} <b>{numberSaid(k, c.metric, loose(c.value), sign)}</b></span></Fixed>)}
                    {i === 0 && closed.unknown.map((f) => <Fixed key={f}><span>a check on <b>{fieldSaid(f)}</b>, not on this page</span></Fixed>)}
                  </div>
                ) : (
                  <>
                    {p.checks.map((c, n) => {
                      const m = metricOf(k, c.metric), known = k.metrics.some((x) => x.metric === c.metric), soft = k.floor.soft?.[c.metric]
                      return (
                        <div className="cond" style={roomFor(c.value, m.unit === 'pct')} key={n}>
                          {n > 0 && <span className="and">and</span>}
                          {places && <span className="ads-r-where"><Select size="sm" aria-label="Where" value={c.scope ?? 'campaign'} disabled={readOnly} onChange={(e) => check(i, n, { scope: e.target.value })}>{PLACES.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select></span>}
                          <Listbox className="ads-r-full" size="sm" width="var(--ads-r-check)" ariaLabel="What to check" disabled={readOnly} value={c.metric} onChange={(v) => check(i, n, { metric: v })}
                            options={[...k.metrics, ...(known ? [] : [m])].map((x) => ({ value: x.metric, label: x.label, note: held.get(x.metric) ?? (x.hint ? inSign(x.hint, sign) : undefined), heldReason: held.get(x.metric) }))} />
                          <Select size="sm" aria-label="How to compare" value={c.op} disabled={readOnly} onChange={(e) => check(i, n, { op: e.target.value })}>{OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}</Select>
                          <span className="ads-val"><Input size="sm" inputMode="decimal" aria-label={`${m.label}: the number`} aria-invalid={!!wrong.checks[n]} value={c.value} disabled={readOnly} onChange={(e) => check(i, n, { value: e.target.value })} prefix={m.unit === 'eur' ? sign : undefined} suffix={m.unit === 'pct' ? '%' : undefined} /></span>
                          {p.checks.length > 1 && !readOnly && <span className="ads-r-remove"><ToolbarButton size="sm" icon={<X size={14} />} label="Remove this check" onClick={() => { put(i, { checks: p.checks.filter((_, j) => j !== n) }); focusSoon(`add-check-${p.key}`) }} /></span>}
                          {soft != null && c.op.startsWith('g') && c.value.trim() !== '' && loose(c.value) + (c.op === 'gt' ? 1 : 0) < soft && <Tag>Nexus still asks for {m.unit === 'eur' ? `${sign}${soft}` : soft}</Tag>}
                        </div>
                      )
                    })}
                    {bad && <Line tone="bad">{bad}</Line>}
                    {!readOnly && <div className="ads-row tight">
                      <Button size="xs" id={`add-check-${p.key}`} onClick={() => put(i, { checks: [...p.checks, { metric: free.metric, op: 'gte', value: '', ...(places ? { scope: 'campaign' } : {}) }] })}><Plus size={12} aria-hidden /> Add a check</Button>
                      {!closed && <Button size="xs" onClick={() => onParts([...parts, copy(p)])}><Copy size={12} aria-hidden /> Copy this part</Button>}
                      {often.length > 0 && <span className="ads-small ads-muted">Often used:</span>}
                      {often.map(({ words, ...q }) => <Button key={q.metric} size="xs" variant="quiet" onClick={() => put(i, { checks: [...p.checks, { ...q, ...(places ? { scope: 'campaign' } : {}) }] })}>{inSign(words, sign)}</Button>)}
                    </div>}
                    {onePlace && <Line tone={days < 30 ? 'warn' : undefined}>One place has few numbers: in {days} days {days < 30 ? 'only a few campaigns reach' : 'more campaigns reach'} 20 clicks there.{days < 30 && !readOnly && <> <Button size="xs" onClick={() => onDays('30')}>Look at 30 days</Button></>}</Line>}
                  </>
                )}
              </div>
            </div>
            <div className="ads-rule-row then">
              <span className="lead">Then</span>
              {closed ? (
                <div className="ads-r-act"><div className="ads-row tight">{(closed.does.length ? closed.does : ['What Nexus set']).map((x) => <Fixed key={x}><span>{x}</span></Fixed>)}</div><span className="ads-sub">Nexus keeps doing this as it is. Saving here never changes it.</span></div>
              ) : then ?? (
                <div className="ads-r-act">
                  <div className="cond">
                    {places && <Select size="sm" aria-label="Which place" value={p.place} disabled={readOnly} onChange={(e) => put(i, { place: e.target.value })}>{PLACES.slice(1).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</Select>}
                    <Listbox className="ads-r-full" size="sm" width={k.moves === 'bid' ? 'var(--ads-r-act-wide)' : 'var(--ads-r-act)'} ariaLabel="What to do" disabled={readOnly} value={p.op} onChange={(op) => put(i, { op, ...(actOf(k, op).unit === act.unit ? {} : { value: '' }) })}
                      options={k.acts.map((a) => ({ value: a.op, label: inSign(a.label, sign), ...(a.planned ? { note: a.planned, heldReason: a.planned } : {}) }))} />
                    {needsValue(d, p) && <span className="ads-val" style={roomFor(p.value, act.unit === 'pct')}><Input size="sm" inputMode="decimal" aria-label="How much" aria-invalid={!!wrong.act} value={p.value} disabled={readOnly} onChange={(e) => put(i, { value: e.target.value })} prefix={act.unit === 'eur' ? sign : undefined} suffix={act.unit === 'pct' ? '%' : undefined} /></span>}
                  </div>
                  {wrong.act ? <Line tone="bad">{wrong.act}</Line> : act.unit !== 'none' && !p.value.trim() ? null : <Line>{act.note(p.value, sign)}</Line>}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </>
  )
}
const FIELD_SAID: Record<string, string> = { 'fbaAge.stockDaysLeft': 'the days of stock left', 'fbaAge.ageDays': 'the age of the stock', 'product.stockDaysLeft': 'the days of stock left' }
/** An engine field without a name on this page: "campaign.dailyBudgetCents" → "daily budget". */
const fieldSaid = (f: string) => FIELD_SAID[f] ?? (f.split('.').pop() ?? f).replace(/(Cents|Pct)$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
