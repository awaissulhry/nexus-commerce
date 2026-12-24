'use client'

/**
 * Sales (bars) and profit (line) for each day, with notes on the days. The bars before the period are paler. More than 62 bars
 * become weeks. Notes come from two places: people write them, and Nexus adds "Sale started" and "Size sold out" by itself.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { NotebookPen } from 'lucide-react'
import { PerformanceGraph } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import type { DayNote, OverviewAnswer } from '../_lib/answers'
import { tabPath } from '../_lib/api'
import { chartPoints } from '../_lib/model'
import { useAnswer } from '../_lib/useAnswer'
import { clockWords, euros0, plural, rangeWords } from '../_lib/words'
import { About } from '../_parts/About'
import { Box } from '../_parts/parts'
import { useInsights } from '../_shell/InsightsShell'
import { DayNotes } from './DayNotes'
import { NotesWindow } from './NotesWindow'
import s from './overview.module.css'

/** The chart takes what a higher window gives, so the last row stays as low as its tables need. */
function useChartHeight(narrow: boolean): number {
  const [height, setHeight] = useState(250)
  useEffect(() => {
    const measure = () => setHeight(Math.min(460, Math.max(196, window.innerHeight - 650)))
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  return narrow ? 200 : height
}
function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!ref.current) return
    const watch = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    watch.observe(ref.current)
    return () => watch.disconnect()
  }, [])
  return { ref, width }
}

export function DayChart({ o, query, canWrite }: { o: OverviewAnswer; query: Record<string, string>; canWrite: boolean }) {
  const { narrow, tick, ready } = useInsights()
  const [open, setOpen] = useState(false)
  const [changed, setChanged] = useState(0)
  const notes = useAnswer<{ notes: DayNote[] }>(ready ? tabPath('/notes', query) : null, tick + changed)
  const chart = useMemo(() => chartPoints(o.days, { phone: narrow, withYear: o.period.compare?.key === 'year' }), [o.days, o.period.compare, narrow])
  const height = useChartHeight(narrow)
  const { ref, width } = useWidth()
  const per = chart.by === 'WEEK' ? 'week' : 'day'
  const title = o.money ? `Sales and profit per ${per}` : `Sales per ${per}`
  const before = chart.points.some((p) => p.before > 0)
  const words = [rangeWords(chart.first, chart.last), o.period.until ? `today until ${clockWords(o.period.until, o.period.timeZone)}` : null].filter(Boolean).join(', ')
  const points = chart.points.map((p) => ({ key: p.key, day: p.day, now: p.now, before: p.before, orders: p.orders, ...(p.profit === null ? {} : { profit: p.profit }) }))
  const shown = notes.data?.notes ?? []
  const parts = [{ key: 'now', label: 'Sales, this period', color: 'var(--nds-viz-cat-1)' }, ...(before ? [{ key: 'before', label: 'Sales, days before', color: 'var(--nds-viz-seq-2)' }] : [])]
  return (
    <Box className={s.chart} title={title} sub={`in euro · ${words}`}
      action={<>{!narrow && <About about={o.about} period={o.period} />}<Button size="sm" touch={narrow} onClick={() => setOpen(true)}><NotebookPen size={13} aria-hidden /> {canWrite ? 'Add a note' : 'Notes'}</Button></>}>
      <div ref={ref}>
        <DayNotes notes={shown} chart={chart} width={width} height={height}>
          <PerformanceGraph data={points} xKey="day" height={height}
            left={{ key: 'sales', label: 'Sales', ...(o.money ? {} : { axisLabel: 'Sales, euro' }), color: 'var(--nds-viz-cat-1)', axis: 'left', shape: 'bar', format: (v) => euros0(v * 100), stack: parts }}
            right={o.money
              ? { key: 'profit', label: 'Profit', color: 'var(--nds-viz-cat-2)', axis: 'left', shape: 'line', format: (v) => euros0(v * 100) }
              // Without the right for money: the orders, on their own axis.
              : { key: 'orders', label: 'Orders', axisLabel: 'Orders', color: 'var(--nds-viz-cat-2)', axis: 'right', shape: 'line', format: (v) => plural(v, 'order') }} />
        </DayNotes>
      </div>
      {open && <NotesWindow notes={shown} last={o.period.lastDay} canWrite={canWrite} onClose={() => setOpen(false)} onChanged={() => setChanged((n) => n + 1)} />}
    </Box>
  )
}
