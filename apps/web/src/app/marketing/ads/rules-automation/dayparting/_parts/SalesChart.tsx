'use client'

/** Two numbers by hour or by day, as two lines: the same numbers as the bars of the week. */
import { useState } from 'react'
import { Listbox, PerformanceGraph } from '@/design-system/components'
import { SegmentedControl } from '@/design-system/primitives'
import { addUp, HOUR_NUMBERS, hourValue, isHourNumber, needsMoney, type HourGrid, type HourNumber } from '../_model/hourNumbers'
import { DAYS, hh, HOURS } from '../_model/week'

const OF: Record<string, number[]> = { all: [0, 1, 2, 3, 4, 5, 6], work: [0, 1, 2, 3, 4], end: [5, 6] }
/** `familyOnly`: the grid is the whole product line, which knows only orders and sales. */
export function SalesChart({ grid, first, symbol, familyOnly, noSales, noMoney }: { grid: HourGrid; first: HourNumber; symbol: string; familyOnly?: boolean; /** What the shop sold is not for this person. */ noSales?: boolean; noMoney?: boolean }) {
  const numbers = HOUR_NUMBERS.filter((m) => (!familyOnly || m === 'Orders' || (m === 'Sales' && !noSales)) && (!noMoney || !needsMoney(m)))
  const [by, setBy] = useState('h'), [days, setDays] = useState('all'), [second, setSecond] = useState<HourNumber>(numbers.find((m) => m !== first && (familyOnly || m === 'Spend' || noMoney)) ?? 'Orders')
  const on = OF[days]!, sums = by === 'h' ? HOURS.map((h) => ({ x: hh(h), s: addUp(on.map((d) => grid[d]![h]!)) })) : on.map((d) => ({ x: DAYS[d]!, s: addUp(grid[d]!) }))
  const round = (m: HourNumber) => (v: number) => (needsMoney(m) && m !== 'ACoS' && m !== 'ROAS' ? `${symbol}${v >= 100 ? Math.round(v).toLocaleString('en-GB') : v.toFixed(2)}` : m === 'ACoS' ? `${Math.round(v)}%` : Number.isInteger(v) ? v.toLocaleString('en-GB') : v.toFixed(1))
  const line = (key: string, m: HourNumber, axis: 'left' | 'right', color: string) => ({ key, label: m, axis, axisLabel: needsMoney(m) && m !== 'ACoS' && m !== 'ROAS' ? `${m}, ${symbol}` : m, color, format: round(m) })
  return (
    <div className="ads-col ads-gap">
      <div className="ads-row">
        <SegmentedControl size="sm" ariaLabel="By" value={by} onChange={setBy} options={[{ value: 'h', label: 'By hour' }, { value: 'd', label: 'By day' }]} />
        <SegmentedControl size="sm" ariaLabel="Days" value={days} onChange={setDays} options={[{ value: 'all', label: 'All days' }, { value: 'work', label: 'Mon to Fri' }, { value: 'end', label: 'Weekend' }]} />
        <span className="ads-grow" /><span className="ads-sub">Second number</span>
        <Listbox size="sm" width={186} ariaLabel="Second number" value={second} onChange={(v) => isHourNumber(v) && setSecond(v)} options={numbers.map((m) => ({ value: m, label: m }))} />
      </div>
      <PerformanceGraph data={sums.map(({ x, s }) => ({ x, a: Math.round(hourValue(first, s) * 100) / 100, b: Math.round(hourValue(second, s) * 100) / 100 }))} xKey="x" left={line('a', first, 'left', 'var(--nds-viz-cat-1)')} right={line('b', second, 'right', 'var(--nds-viz-cat-2)')} height={290} />
    </div>
  )
}
