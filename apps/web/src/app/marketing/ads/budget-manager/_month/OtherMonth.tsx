'use client'

/**
 * Another month: the arrows open it. A month that is over is closed, only to look at. A month to come is a plan: the budget,
 * each helper alone, the money of each day.
 */
import { useEffect, useMemo, useState } from 'react'
import { CalendarPlus } from 'lucide-react'
import { adsMonthParts, type AdsMonthAnswer } from '@nexus/shared/ads-month'
import { Banner, EmptyState, Listbox, type Metric } from '@/design-system/components'
import { EditModeBar } from '@/design-system/patterns'
import type { ColDef } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { AdsLink, useWhere } from '../../_frame'
import { Card } from '../../_parts/Card'
import { ListCard } from '../../_parts/ListCard'
import { Tiles } from '../../_parts/money/Fit'
import { headRoom } from '../../_parts/money/room'
import { euro0, many, pct } from '../../_parts/money/format'
import { Num2 } from '../../_parts/money/parts'
import type { Read } from '../../rules-automation/dayparting/_data/api'
import { BarNum, Curve } from '../_parts'
import { calendarOf, shapeOf, weightsOf } from '../_model/calendar'
import { campaignWords, curveOf, dayWords, draftKey, firstFault, lineOf, listWords, monthName, placeWords, reviewOf, savePlan, sums, sumWords, withChange, type MonthDraft, type MonthField, type MonthLine, type PlanChange } from '../_model/month'
import { DaysCard, type DaysValue } from './DaysCard'
import { budgetCol, modeCol, MonthReview, stopCol, whereCol, type TabProps } from './MonthTab'
import { BoxesOf, useBoxes } from '../../_parts/boxes'

const SLIM = { suppressHeaderMenuButton: true }
const SHAPES = { same: 'Same every day', weekend: 'More at weekends', last: 'Like the month before', quiet: 'Less on some days' } as const
export function OtherMonth({ answer: m, read, q, put, held, onDirty, now }: Omit<TabProps, 'say'> & { /** This month, beside which a plan is made. */ now: Read<AdsMonthAnswer> }) {
  const boxes = useBoxes(), [dropped, setDropped] = useState(0), where = useWhere(), past = m.kind === 'past', name = monthName(m.month, now.data?.month ?? m.month), here = now.data ? monthName(now.data.month) : 'This month'
  const [draft, setDraft] = useState<MonthDraft>({}), [days, setDays] = useState<Record<string, DaysValue>>({}), [day, setDay] = useState(6), [look, setLook] = useState(false), [who, setWho] = useState('')
  const rows = useMemo(() => m.rows.filter((r) => where.has(r.channel, r.market)), [m.rows, where]), lines = useMemo(() => rows.map((r) => lineOf(r, draft, m)), [rows, draft, m]), whole = lines.filter((l) => !l.row.tag)
  const beside = useMemo(() => new Map((now.data?.rows ?? []).map((r) => [r.id, lineOf(r, {}, now.data!)])), [now.data])
  const mine = useMemo(() => Object.fromEntries(Object.entries(draft).filter(([k]) => rows.some((r) => k.startsWith(`${r.id}:`)))), [draft, rows]), myDays = Object.entries(days).filter(([id]) => rows.some((r) => r.id === id)), n = Object.keys(mine).length + myDays.length, wrong = firstFault(rows, mine)
  useEffect(() => { onDirty(n); return () => onDirty(0) }, [n, onDirty])
  const edit = (l: MonthLine, f: MonthField, v: number | boolean | null) => setDraft((d) => withChange(d, l.row, f, v))
  const copy = (ls: readonly MonthLine[]) => setDraft((d) => ls.reduce((x, l) => { const b = beside.get(l.id); if (!b || l.held || l.row.standing || l.row.tag) return x; return (['budget', 'pace', 'stop'] as const).reduce((y, f) => withChange(y, l.row, f, f === 'budget' ? b.row.plan.budgetCents ?? null : f === 'pace' ? b.row.plan.pace ?? false : b.row.plan.stop), x) }, d))
  const pending = useMemo(() => (f: MonthField) => (l: MonthLine) => `${l.id}:${f}` in draft, [draft]), gone = (l: MonthLine) => (l.row.spendCents ?? 0) - (l.budget ?? 0), wentOver = (l: MonthLine) => l.budget != null && gone(l) > 0, noHelper = (l: MonthLine) => l.pace !== 'AUTO' && !l.stop
  const f = q.get('f'), shown = lines.filter((l) => (f === 'none' ? l.budget == null : f === 'nohelper' ? noHelper(l) : f === 'over' ? wentOver(l) : true)), toggle = (key: string, label: string) => ({ key, label, kind: 'toggle' as const, value: f === key, onChange: (v: boolean) => put({ f: v ? key : null }) })

  const cols = useMemo((): ColDef<MonthLine>[] => ((past ? [
    whereCol(196),
    { colId: 'budget', headerName: 'Budget', width: 120, ...SLIM, type: 'rightAligned', valueGetter: (p) => p.data?.budget, valueFormatter: (p) => (p.value == null ? 'Not kept' : euro0(p.value as number, p.data?.row.currency)) },
    { colId: 'spent', headerName: 'Spent', width: 204, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.row.spendCents, cellRenderer: ({ data: l }: { data: MonthLine }) => { const part = l.budget && l.row.spendCents != null ? (l.row.spendCents / l.budget) * 100 : null; return l.row.spendCents == null ? <span className="ads-muted">Not read</span> : <BarNum value={euro0(l.row.spendCents, l.row.currency)} sub={part == null ? 'no budget' : pct(part)} part={part} bad={wentOver(l)} /> } },
    { colId: 'end', headerName: 'Ended', width: 142, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data && gone(p.data), cellRenderer: ({ data: l }: { data: MonthLine }) => (l.budget == null || l.row.spendCents == null ? <span className="ads-muted">–</span> : wentOver(l) ? <b className="ads-m-bad">{euro0(gone(l), l.row.currency)} over</b> : <span>{euro0(-gone(l), l.row.currency)} left</span>) },
    { colId: 'day', headerName: 'A day', width: 100, ...SLIM, type: 'rightAligned', valueGetter: (p) => p.data?.look.perDayCents, valueFormatter: (p) => euro0(p.value as number | null, p.data?.row.currency) },
    { colId: 'pace', headerName: 'Keep the pace', width: 132, ...SLIM, valueGetter: (p) => p.data && (p.data.pace === 'NONE' ? 'Not on eBay' : p.data.pace === 'AUTO' ? 'Auto' : 'Off') }, { colId: 'stop', headerName: 'Stop at limit', width: 128, ...SLIM, valueGetter: (p) => p.data && (p.data.row.standing ? '–' : p.data.stop ? 'On' : 'Off') },
    { colId: 'what', headerName: 'What happened', width: 218, valueGetter: (p) => p.data && (p.data.row.spendCents == null ? 'No day was read' : p.data.budget == null ? 'No budget was stored' : wentOver(p.data) ? (p.data.stop ? 'Went over, the stop was on' : 'Went over: nothing stopped it') : 'Fitted, no stop was needed') },
  ] : [
    whereCol(),
    budgetCol('budget', `Budget, ${name}`, 'Not set', held, edit),
    { colId: 'day', headerName: 'A day', width: 104, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data?.budget && p.data.budget / m.days, cellRenderer: ({ data: l }: { data: MonthLine }) => (l.budget && !Number.isNaN(l.budget) ? <span className="ads-num">{euro0(l.budget / m.days, l.row.currency)}</span> : <span className="ads-muted">No limit</span>) },
    { colId: 'now', headerName: here, width: 170, ...SLIM, cellClass: 'nds-ag-cell', valueGetter: (p) => p.data && beside.get(p.data.id)?.budget, cellRenderer: ({ data: l }: { data: MonthLine }) => { const b = beside.get(l.id); return !b ? <span className="ads-muted">–</span> : <Num2 v={b.budget == null ? 'No budget' : euro0(b.budget, l.row.currency)} s={b.look.lineCents == null ? undefined : `would cost ${euro0(b.look.lineCents, l.row.currency)}`} /> } },
    modeCol(held, pending('pace')), stopCol(held, pending('stop')),
    { colId: 'from', headerName: 'Comes from', width: 190, valueGetter: (p) => p.data && (p.data.row.standing ? 'One limit for all months' : p.data.row.plan.id ? 'You typed it' : draftKey(p.data.id, 'budget') in draft ? 'Not saved yet' : 'Nothing yet') },
  ]) satisfies ColDef<MonthLine>[]).map((c): ColDef<MonthLine> => ({ ...headRoom(c), equals: () => false })), [past, m, name, here, held, pending, beside, draft]) // eslint-disable-line react-hooks/exhaustive-deps

  const none = whole.filter((l) => l.budget == null && !l.row.standing && !l.held && (beside.get(l.id)?.budget != null || l.row.last.budgetCents != null)), can = whole.filter((l) => !l.row.standing && !l.held && beside.get(l.id)?.budget != null)
  const caps = sums(whole, (l) => (l.budget != null && !Number.isNaN(l.budget) ? l.budget : null)), spent = sums(whole, (l) => l.row.spendCents), one = caps.length === 1 && spent.length === 1 ? { cap: caps[0]!.cents, spent: whole.filter((l) => l.budget != null).reduce((a, l) => a + (l.row.spendCents ?? 0), 0), currency: caps[0]!.currency } : null, over = whole.filter(wentOver).length
  const tiles: Metric[] = past ? [
    { label: `Budget of ${name}`, value: sumWords(caps), accent: 'var(--nds-primary)', hint: many(whole.filter((l) => l.budget != null).length, 'budget') }, { label: 'Spent', value: sumWords(spent), accent: 'var(--nds-viz-cat-1)', hint: one?.cap ? `${pct((one.spent / one.cap) * 100)} of the money with a budget` : `${many(m.days, 'day')}` },
    { label: 'Left at the end', value: one ? euro0(Math.max(0, one.cap - one.spent), one.currency) : '–', accent: 'var(--nds-success)', hint: `${over} went over` }, { label: 'A day', value: sumWords(sums(whole, (l) => l.look.perDayCents)), accent: 'var(--nds-warning)', hint: many(m.days, 'day') },
  ] : [
    { label: `Budget of ${name}`, value: sumWords(caps), accent: 'var(--nds-primary)', hint: `${here} has ${sumWords(sums([...beside.values()].filter((l) => where.has(l.row.channel, l.row.market)), (l) => l.budget))}` }, { label: 'A day', value: sumWords(caps.map((c) => ({ ...c, cents: Math.round(c.cents / m.days) }))), accent: 'var(--nds-viz-cat-1)', hint: `for ${many(m.days, 'day')}` },
    { label: 'Without a budget', value: none.length, accent: 'var(--nds-warning)', hint: none.length ? 'Nothing guards them' : 'All have one' }, { label: 'Helpers that start on the 1st', value: whole.filter((l) => l.pace === 'AUTO').length + whole.filter((l) => l.stop && !l.row.standing).length, accent: 'var(--nds-success)', hint: `${whole.filter((l) => l.pace === 'AUTO').length} keep the pace, ${whole.filter((l) => l.stop && !l.row.standing).length} stop at the limit` },
  ]

  const sel = whole.find((l) => l.id === who) ?? whole[0] ?? null, kinds = [...new Set(whole.map((l) => l.row.currency).filter((c): c is string => !!c))], together = whole.filter((l) => l.row.currency === (caps[0]?.currency ?? spent[0]?.currency ?? kinds[0]))
  const valueOf = (l: MonthLine): DaysValue => { if (days[l.id]) return days[l.id]!; const c = l.row.plan.calendar, shape = shapeOf(c, m.month, m.days); return { shape, weights: shape && shape !== 'last' ? weightsOf(shape, m.month, m.days, null, m.month) : adsMonthParts(c, m.days) } }
  const changeOf = (l: MonthLine): { change: PlanChange; keys: string[] } => {
    const has = (x: MonthField) => draftKey(l.id, x) in mine, d = days[l.id]
    return { keys: [...(['budget', 'pace', 'stop'] as const).filter(has).map((x) => draftKey(l.id, x)), ...(d ? [`${l.id}:days`] : [])], change: { ...(has('budget') ? { budgetCents: l.budget } : {}), ...(has('pace') ? { pace: l.pace === 'AUTO' } : {}), ...(has('stop') ? { stop: l.stop } : {}), ...(d ? { calendar: d.shape === 'same' ? [] : calendarOf(d.weights, 0, []) } : {}) } }
  }
  return (<BoxesOf boxes={boxes}>
    {past ? <Banner tone="info" title={`${name} is closed`} action={<Button size="sm" onClick={() => put({ m: null, open: null })}>Back to {here}</Button>}>You can look, and change nothing. All bids that were very low came back on the 1st.</Banner>
      : <Banner tone={none.length ? 'warning' : 'info'} icon={<CalendarPlus size={18} aria-hidden />} title={none.length ? `${listWords(none.map((l) => placeWords(l.row)))}: no budget for ${name}` : `${name} is ready`} action={can.length ? <Button size="sm" heldReason={held} onClick={() => copy(none.length ? none : can)}>Copy {here}, with both helpers</Button> : undefined}>{none.length ? `From ${dayWords(m.month, 1)} nothing guards ${none.length === 1 ? 'this market' : 'these markets'}. ` : ''}The plan starts on {dayWords(m.month, 1)}, 00:00 UTC. Each helper has its own switch. “Every month” is planned: today nothing copies a month, so copy it here, look and save.</Banner>}
    <Tiles metrics={tiles} linkAs={AdsLink} />
    <ListCard<MonthLine> key={past ? 'past' : 'next'} noun="budgets" remember={past ? 'budget-month-past' : 'budget-month-next'} rows={shown} total={lines.length} cols={cols} kind="two-line" pager={false} searchWords="Search a market" searchIn={(l) => placeWords(l.row)} onOpen={(l) => put({ open: l.id, t: null })} cardSub={(l) => campaignWords(l.row)}
      filters={past ? [toggle('over', 'Went over')] : [toggle('none', 'No budget'), toggle('nohelper', 'No helper on')]} onClear={() => put({ f: null })} handlers={{ onMode: held ? undefined : (l: MonthLine, v: string) => edit(l, 'pace', v === 'AUTO'), onSwitch: held ? undefined : (l: MonthLine, v: boolean, x: string) => edit(l, x as MonthField, v) }}
      rowMenu={(l) => [{ id: 'o', label: 'Open', onSelect: () => put({ open: l.id, t: null }) }, ...(past || l.row.standing ? [] : [{ id: 'c', label: `Copy ${here}, with both helpers`, disabled: !!(held ?? l.held) || beside.get(l.id)?.budget == null, onSelect: () => copy([l]) }])]} rowMenuName={(l) => `More for ${placeWords(l.row)}`}
      nothing={<EmptyState title={rows.length ? 'Nothing fits these filters' : 'No budget here'} description={rows.length ? 'Take one away.' : `Nothing is known of ${name} here.`} />} />
    <div className="ads-m-side">
      <Card title={`Money for each day${sel ? `, ${placeWords(sel.row)}` : ''}`} sub={!sel ? undefined : past ? `What each day of ${name} cost` : sel.row.standing ? 'eBay has one limit for every month, and no plan by day' : sel.budget ? 'A sale day can have more. The rest gets less by itself' : 'Set a budget first'} right={sel && <Listbox size="sm" width={186} ariaLabel="Which market" value={sel.id} onChange={setWho} options={whole.map((l) => ({ value: l.id, label: placeWords(l.row) }))} />}>
        {sel && (past || (sel.budget && !sel.row.standing) ? <DaysCard key={`${sel.id} ${dropped}`} m={m} row={sel.row} budgetCents={sel.budget && !Number.isNaN(sel.budget) ? sel.budget : null} value={valueOf(sel)} onChange={(v) => setDays((d) => ({ ...d, [sel.id]: v }))} held={!!(held ?? sel.held)} day={day} onDay={setDay} /> : <p className="ads-sub">{sel.row.standing ? 'Change the limit in the list.' : 'Without a budget there is nothing to share.'}</p>)}
      </Card>
      <Card title={past ? `How ${name} went` : `The plan of ${name}`} sub={`${kinds.length > 1 ? `All budgets in ${together[0]?.row.currency}` : 'All budgets together'}${past ? ', day by day' : '. The line is where you should be on each day'}`}>
        {together.length > 0 && <Curve data={curveOf(together, m.days, past ? m.days : 0)} capCents={together.reduce((a, l) => a + (l.budget && !Number.isNaN(l.budget) ? l.budget : 0), 0)} currency={together[0]!.row.currency} height={340} done={0} />}
      </Card>
    </div>
    {n > 0 && <EditModeBar message={<><b>{many(n, 'change')}</b> for {name}, not saved{wrong && <span className="ads-m-bad"> · {wrong}</span>}</>} count={n} applyLabel="Look and save…" applyHeldReason={boxes.why ?? wrong ?? undefined} onApply={() => setLook(true)} onDiscard={() => { setDraft({}); setDays({}); setDropped((x) => x + 1) }} />}
    {look && <MonthReview m={m} changes={() => [...reviewOf(lines, mine, m.month), ...myDays.map(([id, d]) => ({ id: `${id}:days`, where: placeWords(lines.find((l) => l.id === id)!.row), what: 'Money for each day', now: 'As before', next: d.shape ? SHAPES[d.shape] : 'By hand' }))]}
      saves={() => lines.flatMap((l) => { const c = changeOf(l); return c.keys.length ? [savePlan(l.row, m.month, l.row.plan, c.change, c.keys)] : [] })}
      onSent={(keys) => { setDraft((d) => Object.fromEntries(Object.entries(d).filter(([k]) => !keys.includes(k)))); setDays((d) => Object.fromEntries(Object.entries(d).filter(([id]) => !keys.includes(`${id}:days`)))); void read.again() }} onClose={() => setLook(false)} />}
  </BoxesOf>)
}
