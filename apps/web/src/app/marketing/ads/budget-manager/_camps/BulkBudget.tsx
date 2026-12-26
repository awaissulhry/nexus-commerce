'use client'

/** Many budgets at once: up or down by %, or one number, and how low and how high they may go. */
import { useState } from 'react'
import { Field, Modal } from '@/design-system/components'
import { Button, Input, RadioCard } from '@/design-system/primitives'
import { budgetPast, planOf, type Step } from '../../campaigns/_manager/changes'
import type { Outcome } from '../../campaigns/_manager/send'
import { nextDailyBudget, type BudgetMode } from '../../_shared/budgetInput'
import { Table } from '../../_parts/money/Fit'
import { budgetFault, centsOf, euro, many, oneCurrency, signOf } from '../../_parts/money/format'
import type { Camp } from '../_model/camps'
import { StepsReview } from './steps'

const HOWS: ReadonlyArray<readonly [BudgetMode, string]> = [['incPct', 'Raise by %'], ['decPct', 'Lower by %'], ['set', 'Set to an amount']]
export function BulkBudget({ camps, limits, onSent, onClose }: { camps: readonly Camp[]; /** Opened for the lowest and highest: the budgets stay unless a number is typed. */ limits?: boolean; onSent: (o: Outcome[]) => void; onClose: () => void }) {
  const [rows] = useState(camps), [how, setHow] = useState<BudgetMode>('incPct'), [v, setV] = useState(limits ? '' : '20'), [low, setLow] = useState(''), [high, setHigh] = useState(''), [look, setLook] = useState<Step[] | null>(null)
  const money = oneCurrency(rows.map((c) => ({ currency: c.line.currency }))), n = v.trim() === '' ? null : Number(v.trim().replace(',', '.')), lo = centsOf(low), hi = centsOf(high), touched = lo != null || hi != null
  const at = (c: Camp): number => (n == null || !(n > 0) ? c.budget : Math.round(nextDailyBudget(c.budget / 100, how, n).value * 100)), loOf = (c: Camp) => (lo == null ? c.low : lo), hiOf = (c: Camp) => (hi == null ? c.high : hi)
  const bad = n != null && !(n > 0) ? 'Type a number over 0' : how === 'set' && n != null ? budgetFault(Math.round(n * 100)) ?? (money ? null : 'These campaigns have two kinds of money: use %') : how === 'decPct' && n != null && n >= 100 ? 'A budget cannot go down by 100%' : null
  const badLow = lo == null ? null : budgetFault(lo) ?? (touched && !money ? 'These campaigns have two kinds of money' : hi != null && !Number.isNaN(hi) && lo > hi ? 'Over the highest' : null), badHigh = hi == null ? null : budgetFault(hi)
  const steps = (): Step[] => rows.flatMap((c) => {
    const after = touched ? planOf(c.line, 'limits', { limits: { min: loOf(c) == null ? null : loOf(c)! / 100, max: hiOf(c) == null ? null : hiOf(c)! / 100 } }) : null, first = after?.state === 'change' ? { ...after.step, what: 'Lowest and highest', note: 'Only in Nexus' } : null
    const to = at(c), p = to === c.budget ? null : planOf(c.line, 'budget', { budget: { mode: 'set', value: to / 100 } }), line = { ...c.line, settings: c.line.settings && { ...c.line.settings, minBudgetCents: loOf(c), maxBudgetCents: hiOf(c) } }, past = budgetPast(line, to)
    return [...(first ? [first] : []), ...(p?.state === 'change' ? [{ ...p.step, past, ...(first ? { after: first.id } : {}) }] : [])]
  })
  const held = bad ?? badLow ?? badHigh ?? (n == null && !touched ? 'Type a number first' : null), sum = (f: (c: Camp) => number) => (money ? euro(rows.reduce((a, c) => a + f(c), 0), money) : 'Two kinds of money')
  if (look) return <StepsReview steps={look} title={`Change ${many(rows.length, 'budget')}`} metrics={money ? [{ label: 'Together now', value: `${sum((c) => c.budget)} a day` }, { label: 'After', value: `${sum(at)} a day` }] : undefined} onSent={onSent} onClose={onClose} />
  return <Modal open onClose={onClose} size="lg" title={`Change ${many(rows.length, 'budget')}`} subtitle="And, if you want, how low and how high they may go." footer={<><span className="ads-grow" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" heldReason={held} onClick={() => setLook(steps())}>Look and save…</Button></>}><div className="ads-col ads-gap">
    <div className="ads-three">{HOWS.map(([k, t]) => <RadioCard key={k} name="how" checked={how === k} selected={how === k} onChange={() => setHow(k)} title={t} />)}</div>
    <div className="ads-three"><Field label="How much" hint={limits ? 'Empty = the budgets stay' : undefined} error={bad ?? undefined}><Input inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} prefix={how === 'set' ? signOf(money) : undefined} suffix={how === 'set' ? undefined : '%'} /></Field><Field label="Lowest a day" hint="Empty = stays as it is" error={badLow ?? undefined}><Input inputMode="decimal" prefix={signOf(money)} value={low} placeholder="As it is" onChange={(e) => setLow(e.target.value)} /></Field><Field label="Highest a day" hint="Empty = stays as it is" error={badHigh ?? undefined}><Input inputMode="decimal" prefix={signOf(money)} value={high} placeholder="As it is" onChange={(e) => setHigh(e.target.value)} /></Field></div>
    <Table narrow label="After" density="roomy" stackOnPhone columns={['Campaign', 'Now', 'After', 'Lowest to highest']} widths={['44%', '15%', '15%', '26%']} align={[undefined, 'right', 'right', 'right']} rows={[...rows.slice(0, 60).map((c) => ({ id: c.id, cells: [c.line.name, euro(c.budget, c.line.currency), <b key="b">{euro(at(c), c.line.currency)}</b>, loOf(c) == null && hiOf(c) == null ? 'None' : `${loOf(c) == null ? 'none' : euro(loOf(c), c.line.currency)} to ${hiOf(c) == null ? 'none' : euro(hiOf(c), c.line.currency)}`] })), { id: 's', tone: 'total' as const, cells: [rows.length > 60 ? `Together, with ${rows.length - 60} more` : 'Together', sum((c) => c.budget), sum(at), ''] }]} /></div></Modal>
}
