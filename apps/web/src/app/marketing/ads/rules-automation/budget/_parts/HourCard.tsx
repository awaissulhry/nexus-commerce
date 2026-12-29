'use client'

/** When the money is needed: two numbers by hour, by day or as a week, and how many campaigns have no money left in that hour. Hours a person picks go into a schedule. */
import { useMemo, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Banner, EmptyState, Heatmap, Listbox, type ChartSeries } from '@/design-system/components'
import { Button, SegmentedControl } from '@/design-system/primitives'
import type { CSSProperties } from 'react'
import { useRouter } from '@/lib/workspaces/navigation'
import { currencySymbol } from '../../../_shell/adsMarkets'
import { Card } from '../../../_parts/Card'
import { Graph } from '../../../_parts/money/Fit'
import { many } from '../../../_parts/money/format'
import { NotRead, ReadingLines } from '../../../_parts/states'
import type { Read } from '../../dayparting/_data/api'
import { dateSaid } from '../../dayparting/_model/clock'
import { addUp, hourCell, hourGrid, HOUR_NUMBERS, isHourNumber, needsMoney, type HourNumber, type HourSums } from '../../dayparting/_model/hourNumbers'
import { DAYS, DAYS_LONG, hh, HOURS, spotsToText } from '../../dayparting/_model/week'
import { HourMap } from '../../dayparting/_parts/HourMap'
import type { EmptyHours, HoursRead } from '../_data/board'

const RATIO: readonly HourNumber[] = ['ACoS', 'ROAS', 'Cost of an order', 'Price of a click', 'Orders per 100 clicks', 'Clicks per 100 views'], EMPTY = 'No money left'
export type HourView = 'hour' | 'day' | 'week'
export function HourCard({ hours, empty, where, mixed, noMoney, by, onBy, onAllMarkets }: {
  hours: Read<HoursRead>; empty: Read<EmptyHours>; where: string
  /** The chosen markets pay in two kinds of money: amounts are not added up. */
  mixed: boolean; noMoney: boolean; by: HourView; onBy: (v: HourView) => void; onAllMarkets: (() => void) | null
}) {
  const router = useRouter(), money = !mixed && !noMoney, all = HOUR_NUMBERS.filter((m) => money || !needsMoney(m)), [bars, setBars] = useState<HourNumber | null>(null), [line, setLine] = useState<HourNumber | null>(null), [map, setMap] = useState<string>(money ? 'Spend' : 'Clicks'), [hide, setHide] = useState(false), [picked, setPicked] = useState<Set<string>>(new Set())
  const a = bars && all.includes(bars) ? bars : money ? 'Spend' : 'Clicks', b = line && all.includes(line) ? line : money ? 'Sales' : 'Orders', d = hours.data, grid = useMemo(() => hourGrid(d?.cells), [d]), sign = currencySymbol('EUR')
  const byHour = useMemo(() => HOURS.map((h) => addUp(grid.map((r) => r[h]!))), [grid]), byDay = useMemo(() => grid.map(addUp), [grid]), sell = money ? 'Sales' as const : 'Orders' as const
  const point = (s: HourSums, x: string) => { const v = (m: HourNumber) => { const c = hourCell(m, s, sign); return c.thin ? undefined : c.v }; return { h: x, ...Object.fromEntries([a, b].flatMap((m) => { const n = v(m); return n === undefined ? [] : [[m, n]] })) } }
  const said = (m: HourNumber) => (v: number) => (m === 'Price of a click' || m === 'Cost of an order' ? `${sign}${v.toFixed(2)}` : needsMoney(m) && m !== 'ACoS' && m !== 'ROAS' ? `${sign}${Math.round(v).toLocaleString('en-GB')}` : /100|ACoS/.test(m) ? `${v.toFixed(m === 'ACoS' ? 0 : 1)}%` : m === 'ROAS' ? v.toFixed(1) : Math.round(v).toLocaleString('en-GB'))
  const side = (m: HourNumber, axis: 'left' | 'right'): ChartSeries => ({ key: m, label: m, axisLabel: m, axis, color: axis === 'left' ? 'var(--nds-viz-seq-2)' : 'var(--nds-viz-cat-2)', shape: axis === 'left' ? 'bar' : 'line', format: said(m) })
  const none = empty.data, dry = none?.campaigns ?? [], worst = Math.max(1, ...dry), best = byHour.reduce((x, s, h) => (hourCell(sell, s).v > hourCell(sell, byHour[x]!).v ? h : x), 0), gaps = byHour.filter((s) => !s.sales).length
  const days = byDay.map((s, i) => ({ i, v: hourCell(sell, s).v })).sort((x, y) => y.v - x.v), other = (v: number) => (v >= 10 ? String(Math.round(v)) : v.toFixed(1).replace(/\.0$/, ''))
  const options = (skip: HourNumber) => all.map((m) => ({ value: m, label: m, disabled: m === skip, title: m === skip ? 'It is shown already' : undefined }))
  return (
    <Card title="When the money is needed" sub={d ? `All campaigns, ${where}, ${dateSaid(d.from)} to ${dateSaid(d.to)}, Rome time` : `All campaigns, ${where}, Rome time`}
      right={<div className="ads-row tight">{!hide && <SegmentedControl size="sm" ariaLabel="Group by" value={by} onChange={(v) => onBy(v as HourView)} options={[{ value: 'hour', label: 'Hours' }, { value: 'day', label: 'Days' }, { value: 'week', label: 'Week' }]} />}<Button size="sm" aria-expanded={!hide} onClick={() => setHide(!hide)}>{hide ? <><Eye size={13} aria-hidden /> Show</> : <><EyeOff size={13} aria-hidden /> Hide</>}</Button></div>}>
      {hide ? null : !d ? (hours.error ? <NotRead what="The numbers by hour" onRetry={() => void hours.again()}>This does not mean that there are none. Your schedules go on as before.</NotRead> : <ReadingLines rows={4} label="the numbers by hour" />)
        : !d.hasData ? <EmptyState title={`No numbers by hour in ${where}`} description={`Amazon sent none from ${dateSaid(d.from)} to ${dateSaid(d.to)}. They come one day after the first ad runs.`} action={onAllMarkets ? <Button onClick={onAllMarkets}>Show all markets</Button> : undefined} />
        : by === 'week' ? (
          <div className="ads-col">
            <div className="ads-m-cardtop"><Listbox size="sm" width={186} ariaLabel="Number in the map" value={map} onChange={(v) => { setMap(v); setPicked(new Set()) }} options={[{ value: EMPTY, label: EMPTY }, ...all.map((m) => ({ value: m, label: m, disabled: RATIO.includes(m) && m !== 'Price of a click', title: RATIO.includes(m) && m !== 'Price of a click' ? 'One hour of one weekday has only a few orders: a rate there says nothing' : undefined }))]} />
              <span className="ads-sub">{map === EMPTY ? 'On how many of 100 days the money was gone' : picked.size ? `${many(picked.size, 'hour')} picked` : 'Drag over good hours to give them more money'}</span>
              {picked.size > 0 && <><span className="ads-grow" /><Button size="sm" variant="tonal" onClick={() => router.push(`/marketing/ads/rules-automation/budget/new-schedule?hours=${encodeURIComponent(spotsToText(picked))}`)}>Put {many(picked.size, 'hour')} in a schedule…</Button><Button size="sm" variant="link" onClick={() => setPicked(new Set())}>Clear</Button></>}</div>
            {map === EMPTY || !isHourNumber(map) ? none ? <Heatmap className="ads-m-gone" data={none.share} rowLabels={[...DAYS]} colLabels={HOURS.map((h) => (h % 3 ? '' : String(h)))} colTitles={HOURS.map(hh)} format={(v) => `no money on ${other(v)} of 100 days`} /> : empty.error ? <NotRead what="When the money was gone" onRetry={() => void empty.again()} /> : <ReadingLines rows={3} label="when the money was gone" /> : <HourMap number={map} grid={grid} symbol={sign} picked={picked} onPicked={setPicked} />}
          </div>
        ) : <>
          <div className="ads-m-cardtop"><span className="ads-sub">Bars</span><Listbox size="sm" width={186} ariaLabel="Bars" value={a} onChange={(v) => setBars(v as HourNumber)} options={options(b)} /><span className="ads-sub">and line</span><Listbox size="sm" width={186} ariaLabel="Line" value={b} onChange={(v) => setLine(v as HourNumber)} options={options(a)} />{mixed && <span className="ads-sub">These markets pay in different money, so amounts are left out. Pick one market to see them.</span>}</div>
          <Graph data={(by === 'hour' ? byHour.map((s, h) => point(s, String(h))) : byDay.map((s, i) => point(s, DAYS[i]!))) as never} xKey="h" height={196} left={side(a, 'left')} right={side(b, 'right')} />
          {by === 'hour' && (none ? <div className="ads-m-state"><span className="ads-m-strip-t">Campaigns with no money left, by hour, on a usual day{none.days < 14 && ` (Nexus has seen ${many(none.days, 'day')} so far)`}</span><div className="ads-m-hour-strip" role="img" aria-label={dry.some(Boolean) ? `Campaigns with no money left: ${dry.map((v, h) => (v ? `${hh(h)} ${other(v)}` : '')).filter(Boolean).join(', ')}` : 'No campaign is out of money in any hour'}>{dry.map((v, h) => <i key={h} title={`${hh(h)}: ${other(v)} ${v === 1 ? 'campaign' : 'campaigns'}`} style={{ '--p': Math.round((v / worst) * 62) } as CSSProperties}>{v ? other(v) : ''}</i>)}</div></div>
            : empty.error ? <Banner tone="warning" title="When the money was gone could not be read" action={<Button size="sm" onClick={() => void empty.again()}>Try again</Button>} /> : null)}
          <p className="ads-sub">{by === 'hour' ? <>You sell the most at <b>{hh(best)}</b>.{none && <> {dry[best] ? <>In that hour <b>{other(dry[best]!)} {dry[best] === 1 ? 'campaign has' : 'campaigns have'}</b> no money left on a usual day.</> : 'No campaign is out of money then.'}</>}{(RATIO.slice(0, 3).includes(a) || RATIO.slice(0, 3).includes(b)) && gaps > 0 && ` In ${many(gaps, 'hour')} nothing was sold: there the line has a gap, it is not zero.`}</> : days[0]!.v > 0 && <><b>{DAYS_LONG[days[0]!.i]}</b> sells the most, {DAYS_LONG[days[6]!.i]} the least.</>}</p>
        </>}
    </Card>
  )
}
