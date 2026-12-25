'use client'

/** Two numbers of the picked campaigns by hour, by day of the week, or as a map: beside the week a person paints. What is chosen here is saved with the schedule. */
import { useMemo } from 'react'
import { Listbox, type ChartSeries } from '@/design-system/components'
import { Button, SegmentedControl } from '@/design-system/primitives'
import { Graph } from '../../../_parts/money/Fit'
import { addUp, hourCell, HOUR_NUMBERS, needsMoney, type HourGrid, type HourNumber, type HourSums } from '../../dayparting/_model/hourNumbers'
import { DAYS, HOURS } from '../../dayparting/_model/week'
import { HourMap } from '../../dayparting/_parts/HourMap'

/** The words a stored schedule carries for its chart, and the words of the page. */
const STORED: Record<string, HourNumber> = { Spend: 'Spend', ACoS: 'ACoS', Sales: 'Sales', Orders: 'Orders', Clicks: 'Clicks', Impressions: 'Views', CPC: 'Price of a click', CTR: 'Clicks per 100 views', CVR: 'Orders per 100 clicks', ROAS: 'ROAS', CPA: 'Cost of an order' }
const wordOf = (v: unknown, d: HourNumber): HourNumber => STORED[String(v)] ?? d, storedOf = (m: HourNumber) => Object.keys(STORED).find((k) => STORED[k] === m)!
const RATE: readonly HourNumber[] = ['ACoS', 'ROAS', 'Cost of an order']
export function TwoNumbers({ grid, said, campaigns, symbol, noMoney, prefs, onPrefs, error, onRetry }: {
  /** null: read, or not there. */
  grid: HourGrid | null; /** "24 Oct to 23 Dec". */ said: string; campaigns: number; symbol: string; noMoney: boolean; prefs: Record<string, unknown>; onPrefs: (next: Record<string, unknown>) => void; error: string | null; onRetry: () => void
}) {
  const all = HOUR_NUMBERS.filter((m) => !noMoney || !needsMoney(m)), a0 = wordOf(prefs.metric1, 'Spend'), b0 = wordOf(prefs.metric2, 'ACoS'), a = all.includes(a0) ? a0 : 'Clicks', b = all.includes(b0) ? b0 : 'Orders', by = prefs.view === 'map' ? 'map' : prefs.groupBy === 'weekday' ? 'day' : 'hour', days = ['weekdays', 'weekends'].includes(String(prefs.daysFilter)) ? String(prefs.daysFilter) : 'all'
  const rows = useMemo(() => (days === 'weekdays' ? (grid ?? []).slice(0, 5) : days === 'weekends' ? (grid ?? []).slice(5) : grid ?? []), [grid, days]), hours = useMemo(() => HOURS.map((h) => addUp(rows.map((r) => r[h]!))), [rows]), week = useMemo(() => (grid ?? []).map(addUp), [grid]), some = !!grid?.some((r) => r.some((c) => c.views || c.clicks || c.cost))
  const said1 = (m: HourNumber) => (v: number) => (m === 'Price of a click' || m === 'Cost of an order' ? `${symbol}${v.toFixed(2)}` : m === 'Spend' || m === 'Sales' ? `${symbol}${Math.round(v).toLocaleString('en-GB')}` : /100|ACoS/.test(m) ? `${v.toFixed(m === 'ACoS' ? 0 : 1)}%` : m === 'ROAS' ? v.toFixed(1) : Math.round(v).toLocaleString('en-GB'))
  const point = (s: HourSums, x: string) => ({ h: x, ...Object.fromEntries([a, b].flatMap((m) => { const c = hourCell(m, s, symbol); return c.thin ? [] : [[m, c.v]] })) }), side = (m: HourNumber, axis: 'left' | 'right'): ChartSeries => ({ key: m, label: m, axisLabel: m, axis, color: axis === 'left' ? 'var(--nds-viz-seq-2)' : 'var(--nds-viz-cat-2)', shape: axis === 'left' ? 'bar' : 'line', format: said1(m) })
  const pick = (label: string, v: HourNumber, key: 'metric1' | 'metric2', other: HourNumber) => <Listbox size="sm" width={168} ariaLabel={label} value={v} onChange={(m) => onPrefs({ ...prefs, [key]: storedOf(m as HourNumber) })} options={all.map((m) => ({ value: m, label: m, disabled: m === other && by !== 'map' }))} />
  const set = (v: string) => { const { view: _view, ...rest } = prefs; onPrefs(v === 'map' ? { ...rest, view: 'map' } : { ...rest, groupBy: v === 'day' ? 'weekday' : 'hour' }) }, gaps = hours.filter((s) => !s.sales).length
  const head = <b className="ads-h">Their numbers by hour</b>
  if (!campaigns) return <div className="ads-m-chart">{head}<span className="ads-sub">Add campaigns to see when they spend and sell.</span></div>
  if (!grid) return <div className="ads-m-chart">{head}{error ? <span className="ads-row tight ads-sub">The numbers by hour could not be read. This does not mean that there are none. <Button size="xs" onClick={onRetry}>Try again</Button></span> : <span className="ads-sub" role="status">Reading when they spend and sell…</span>}</div>
  if (!some) return <div className="ads-m-chart">{head}<span className="ads-sub">{campaigns === 1 ? 'The picked campaign has' : `None of the ${campaigns} picked campaigns has`} {campaigns === 1 ? 'no ' : ''}numbers by hour in the last 60 days. The schedule can still work: you paint the week by hand.</span></div>
  return (
    <div className="ads-m-chart">
      <div className="ads-row">{head}<span className="ads-sub">{said}</span><span className="ads-grow" /><SegmentedControl size="sm" ariaLabel="Group by" value={by} onChange={set} options={[{ value: 'hour', label: 'Hours' }, { value: 'day', label: 'Days' }, { value: 'map', label: 'Map' }]} /></div>
      <div className="ads-row">{pick('First number', a, 'metric1', b)}{by !== 'map' && <><span className="ads-sub">and</span>{pick('Second number', b, 'metric2', a)}</>}{by === 'hour' && <SegmentedControl size="sm" ariaLabel="Days" value={days} onChange={(v) => onPrefs({ ...prefs, daysFilter: v })} options={[{ value: 'all', label: 'All days' }, { value: 'weekdays', label: 'Mon to Fri' }, { value: 'weekends', label: 'Weekend' }]} />}</div>
      {by === 'map' ? <HourMap number={a} grid={grid} symbol={symbol} picked={new Set()} /> : <Graph data={(by === 'hour' ? hours.map((s, h) => point(s, String(h))) : week.map((s, i) => point(s, DAYS[i]!))) as never} xKey="h" height={170} left={side(a, 'left')} right={side(b, 'right')} />}
      {by === 'hour' && (RATE.includes(a) || RATE.includes(b)) && gaps > 0 && <span className="ads-small ads-sub">In {gaps} {gaps === 1 ? 'hour' : 'hours'} nothing was sold: the line has a gap there. It is not zero.</span>}
    </div>
  )
}
