'use client'

/**
 * The same week as rows a person can type: days, from, to, level. Two rows may want the same hour while a person works on
 * them: the lower one wins, and the week holds one answer for each hour.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, Copy, Plus, Trash2 } from 'lucide-react'
import { Button, Select, ToolbarButton } from '@/design-system/primitives'
import { DAYS, DAYS_LONG, hh, HOURS, rowsOfWeek, sameWeek, weekOfRows, type ListRow, type Week } from '../../rules-automation/dayparting/_model/week'
import type { PaintLevel, PaintWords } from './WeekPainter'

/** `line`: what a row says beside its level; without it, what the level does and what it costs. */
export function WeekList<L extends PaintLevel>({ week, levels, words, brush, onWeek, line }: { week: Week; levels: readonly L[]; words: PaintWords<L>; brush: string; onWeek?: (w: Week) => void; line?: (l: L) => ReactNode }) {
  const [rows, setRows] = useState<ListRow[]>(() => rowsOfWeek(week)), last = useRef(week)
  // The week changed somewhere else (undo, a template, the rubber): the rows are read from it again.
  useEffect(() => { if (last.current !== week && !sameWeek(last.current, week)) setRows(rowsOfWeek(week)); last.current = week }, [week])
  const put = (next: ListRow[]) => { setRows(next); const w = weekOfRows(next); last.current = w; onWeek?.(w) }
  const set = (i: number, more: Partial<ListRow>) => put(rows.map((r, x) => (x === i ? { ...r, ...more } : r)))
  return (
    <div className="ads-list-edit">
      {rows.map((r, i) => {
        const l = words.of(r.key), price = words.cost(l)
        return (
          <div className="ads-win" key={i} role="group" aria-label={`Row ${i + 1}`}>
            <span className="days" role="group" aria-label="Days">{DAYS.map((d, k) => <Button size="xs" key={d} className="ads-day" disabled={!onWeek} aria-pressed={r.days.includes(k)} aria-label={DAYS_LONG[k]} onClick={() => set(i, { days: (r.days.includes(k) ? r.days.filter((x) => x !== k) : [...r.days, k]).sort((a, b) => a - b) })}>{d[0]}</Button>)}</span>
            <Select size="sm" aria-label="From" disabled={!onWeek} value={String(r.from)} onChange={(e) => { const from = Number(e.target.value); set(i, { from, to: Math.max(from + 1, r.to) }) }}>{HOURS.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</Select><span className="ads-muted">to</span>
            <Select size="sm" aria-label="To" disabled={!onWeek} value={String(r.to)} onChange={(e) => { const to = Number(e.target.value); set(i, { to, from: Math.min(to - 1, r.from) }) }}>{HOURS.map((h) => <option key={h + 1} value={h + 1}>{hh(h + 1)}</option>)}</Select>
            <ArrowRight size={14} aria-hidden className="ads-muted" />
            <Select size="sm" aria-label="Level" disabled={!onWeek} value={r.key} onChange={(e) => set(i, { key: e.target.value })}>{levels.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}{!levels.some((x) => x.key === r.key) && <option value={r.key}>{l.name}</option>}</Select>
            <span className="ads-sub ads-grow">{!r.days.length ? 'No day is chosen: this row does nothing' : line ? line(l) : `${words.says(l)}${price ? ` · ${words.aloud(price)}` : ''}`}</span>
            {onWeek && <><ToolbarButton size="sm" tooltipAlign="end" icon={<Copy size={14} />} label="Copy to every day" onClick={() => set(i, { days: [0, 1, 2, 3, 4, 5, 6] })} /><ToolbarButton size="sm" tone="danger" tooltipAlign="end" icon={<Trash2 size={14} />} label="Remove" onClick={() => put(rows.filter((_, x) => x !== i))} /></>}
          </div>
        )
      })}
      {!rows.length && <p className="ads-sub">Nothing painted. Add hours here, or paint them in the week.</p>}
      {onWeek && <div className="ads-row"><Button size="sm" onClick={() => put([...rows, { days: [0, 1, 2, 3, 4, 5, 6], from: 18, to: 22, key: brush || levels[0]?.key || '' }])}><Plus size={13} aria-hidden /> Add hours</Button><span className="ads-small ads-sub">Two rows for the same hour? The lower row wins, and the week shows it at once.</span></div>}
    </div>
  )
}
