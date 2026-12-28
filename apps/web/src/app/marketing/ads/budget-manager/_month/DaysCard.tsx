'use client'

/**
 * The money of each day of a month: the same every day, more at weekends, or typed for one day. The days still to come are
 * always 100% of what is left, so a sum can never be wrong. A month that is over shows what each day cost.
 */
import { adsMonthFirstWeekday, adsMonthPlus, type AdsMonthAnswer, type AdsMonthRow } from '@nexus/shared/ads-month'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { PercentStepper } from '../../_parts/PercentStepper'
import { Fig } from '../../_parts/money/Tiles'
import { euro0, many } from '../../_parts/money/format'
import { useRead } from '../../rules-automation/dayparting/_data/api'
import { quietName, restParts, weekdayOf, WEEKDAYS, weightsOf, withDay, type Shape } from '../_model/calendar'
import { dayWords, monthName } from '../_model/month'

export interface DaysValue { weights: number[]; /** null: a person made it by hand. */ shape: Shape | null }
export function DaysCard({ m, row, budgetCents, value, onChange, held, day, onDay }: {
  m: Pick<AdsMonthAnswer, 'month' | 'kind' | 'days' | 'done'>; row: AdsMonthRow
  /** The money of the month; null: none is set, so there is nothing to share. */
  budgetCents: number | null
  value: DaysValue; onChange: (v: DaysValue) => void; held: boolean; day: number; onDay: (d: number) => void
}) {
  const past = m.kind === 'past', costs = row.dailySpendCents ?? [], lastMonth = adsMonthPlus(m.month, -1), spent = row.spendCents ?? 0, rest = Math.max(0, (budgetCents ?? 0) - spent), left = m.days - m.done
  const last = useRead<AdsMonthAnswer>(past ? null : `money-pages/month?month=${lastMonth}`), before = last.data?.rows.find((r) => r.id === row.id)?.dailySpendCents ?? null
  const parts = restParts(value.weights, past ? m.days : m.done), top = past ? Math.max(1, ...costs.map((v) => v ?? 0)) : Math.max(0.001, ...parts), money = (d: number) => (parts[d - 1]! / 100) * rest, say = (c: number | null) => (c == null ? 'Not read' : euro0(c, row.currency))
  const pick = (shape: Shape) => onChange({ shape, weights: weightsOf(shape, m.month, m.days, before, lastMonth) }), at = Math.max(m.done + 1, Math.min(m.days, day))
  const shapes: Array<{ value: Shape; label: string; heldReason?: string }> = [{ value: 'same', label: 'Same every day' }, { value: 'weekend', label: 'More at weekends' }, { value: 'last', label: `Like ${monthName(lastMonth, m.month)}`, ...(before?.some((v) => v != null) ? {} : { heldReason: 'No day of that month was read' }) }, { value: 'quiet', label: quietName(m.month) }]
  return (
    <div className="ads-col ads-gap">
      {!past && <div className="ads-row"><SegmentedControl size="sm" overflow="scroll" ariaLabel="How to share the month" value={value.shape ?? ''} onChange={(v) => { if (!held) pick(v as Shape) }} options={shapes as never} /><span className="ads-grow" /><span className="ads-sub">{budgetCents == null ? 'Without a budget there is nothing to share.' : <>{euro0(rest, row.currency)} {m.kind === 'now' ? `is left for ${many(left, 'day')}` : `for ${many(m.days, 'day')}`}. “Keep the pace” follows this.</>}</span></div>}
      <div className="ads-m-days31">
        {WEEKDAYS.map((d) => <span className="dn" key={d}>{d}</span>)}
        {Array.from({ length: adsMonthFirstWeekday(m.month) }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: m.days }, (_, i) => {
          const d = i + 1, over = past || d <= m.done
          return over ? <span className="d past" key={d} style={past ? ({ '--p': Math.round(((costs[i] ?? 0) / top) * 30) } as never) : undefined}><em>{d}</em>{costs[i] == null ? say(null) : <Fig>{say(costs[i]!)}</Fig>}</span>
            : <Button variant="ghost" key={d} className="d" aria-pressed={at === d} onClick={() => onDay(d)} aria-label={`${dayWords(m.month, d)}: ${say(money(d))}`} style={{ '--p': Math.round((parts[i]! / top) * 30) } as never}><em>{d}{m.kind === 'now' && d === m.done + 1 ? ' today' : ''}</em><b><Fig>{say(money(d))}</Fig></b></Button>
        })}
      </div>
      {!past && budgetCents != null && <div className="ads-row ads-picked-line"><b>{WEEKDAYS[weekdayOf(m.month, at)]} {dayWords(m.month, at)}</b><PercentStepper key={at} decimals={1} size="sm" value={Number(parts[at - 1]!.toFixed(1))} min={0} max={100} step={1} suffix="%" disabled={held} aria-label="Part of what is left" onChange={(v) => onChange({ shape: null, weights: withDay(value.weights, m.done, at, v) })} /><span>= <b>{say(money(at))}</b></span><span className="ads-sub">of {m.kind === 'now' ? 'what is left' : 'the month'}. Nexus fits the other days, so that it stays 100%.</span></div>}
      <span className="ads-sub">{past ? 'Darker = more was spent on that day. A day is a UTC day.' : m.kind === 'now' && m.done ? 'Grey days are over: they show what was spent.' : 'Darker = more money on that day.'}</span>
    </div>
  )
}
