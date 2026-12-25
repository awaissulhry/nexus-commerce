'use client'

/**
 * When do my ads sell? One number for each hour of the week. The number stands in the cell: colour is never alone.
 *
 * With `onPicked` a person picks hours: drag, or press one; press a day or an hour for a whole line; Ctrl or Shift adds to
 * what is picked. By keyboard: arrows move, Space or Enter picks and drops, Shift + arrows picks on the way, Ctrl + Space
 * the whole hour, Shift + Space the whole day.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { addUp, bestOf, hourCell, type HourGrid, type HourNumber } from '../_model/hourNumbers'
import { DAYS, DAYS_LONG, hh, HOURS } from '../_model/week'
import '../hours.css'

export const spot = (d: number, h: number) => `${d}-${h}`
const STEP: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }

export function HourMap({ number, grid, symbol, picked, onPicked, busy, unread }: { number: HourNumber; grid: HourGrid; symbol?: string; picked: ReadonlySet<string>; onPicked?: (s: Set<string>) => void; busy?: boolean; /** Nothing is read yet: empty cells, never a 0. */ unread?: boolean }) {
  const cell = (c: Parameters<typeof hourCell>[1]) => hourCell(number, c, symbol)
  const cells = useMemo(() => grid.map((r) => r.map(cell)), [grid, number, symbol])
  const days = useMemo(() => grid.map(addUp), [grid]), hours = useMemo(() => HOURS.map((h) => addUp(grid.map((r) => r[h]!))), [grid])
  const top = Math.max(...cells.flat().map((c) => c.v)) || 1, bestDay = bestOf(number, days), bestHour = bestOf(number, hours)
  const from = useRef<[number, number] | null>(null), base = useRef<ReadonlySet<string>>(new Set())
  const [focus, setFocus] = useState<[number, number]>([0, 0])
  const root = useRef<HTMLDivElement>(null)
  // A phone starts at 8 o'clock: the night has little to say.
  useEffect(() => { const w = root.current?.parentElement; if (w && w.scrollWidth > w.clientWidth) w.scrollLeft = 46 + ((w.scrollWidth - 104) / 24) * 8 }, [])
  useEffect(() => { const up = () => { from.current = null }; window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) } }, [])

  const drag = (d: number, h: number) => {
    if (!from.current) return
    const [a, b] = from.current, next = new Set(base.current)
    for (let i = Math.min(a, d); i <= Math.max(a, d); i++) for (let j = Math.min(b, h); j <= Math.max(b, h); j++) next.add(spot(i, j))
    onPicked?.(next)
  }
  /** A whole day or hour: picked, and dropped again when all of it is picked. */
  const line = (on: (d: number, h: number) => boolean): void => {
    const of = DAYS.flatMap((_, d) => HOURS.filter((h) => on(d, h)).map((h) => spot(d, h))), next = new Set(picked), all = of.every((s) => picked.has(s))
    for (const s of of) if (all) next.delete(s); else next.add(s)
    onPicked?.(next)
  }
  const onKey = (d: number, h: number) => (e: KeyboardEvent): void => {
    const step = STEP[e.key]
    if (step) {
      e.preventDefault()
      const to: [number, number] = [Math.min(6, Math.max(0, d + step[0])), Math.min(23, Math.max(0, h + step[1]))]
      setFocus(to)
      root.current?.querySelector<HTMLElement>(`[data-c="${spot(...to)}"]`)?.focus()
      if (e.shiftKey) onPicked?.(new Set([...picked, spot(d, h), spot(...to)]))
    } else if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      if (e.ctrlKey) return line((_, x) => x === h)
      if (e.shiftKey) return line((x) => x === d)
      const next = new Set(picked), s = spot(d, h)
      if (!next.delete(s)) next.add(s)
      onPicked?.(next)
    }
  }
  const all = cell(addUp(grid.flat()))
  // An hour is as wide as the longest number in it ("1,234%"), so numbers never run into each other.
  const letters = Math.max(3, ...[...cells.flat(), ...hours.map(cell)].flatMap((c) => c.words.split(' ').map((w) => w.length)))
  return (
    <div className="ads-hmap-wrap">
      <div className="ads-hmap" ref={root} style={{ '--letters': letters } as CSSProperties} role="grid" aria-label={`${number} by day and hour`} aria-multiselectable={!!onPicked} aria-busy={busy}>
        <div className="r head" role="row">
          <span role="columnheader" aria-label="Day" />
          {HOURS.map((h) => <span role="columnheader" className="h" key={h} onClick={() => line((_, x) => x === h)} aria-label={hh(h)} title={`Pick ${hh(h)} on every day`}>{h}</span>)}
          <span className="sum small" role="columnheader">All day</span>
        </div>
        {cells.map((row, d) => (
          <div className="r" role="row" key={d}>
            <span role="rowheader" className="d" onClick={() => line((x) => x === d)} aria-label={DAYS_LONG[d]} title={`Pick all of ${DAYS_LONG[d]}`}>{DAYS[d]}</span>
            {row.map((c, h) => (
              <div role="gridcell" key={h} data-c={spot(d, h)} aria-selected={picked.has(spot(d, h))} tabIndex={focus[0] === d && focus[1] === h ? 0 : -1} className={c.thin ? `c ${c.thin}` : 'c'}
                style={{ '--p': c.thin ? 0 : Math.round((c.v / top) * 62) } as CSSProperties} aria-label={`${DAYS_LONG[d]} ${hh(h)}, ${number} ${unread ? 'not read yet' : c.words}`} title={unread ? undefined : `${DAYS_LONG[d]} ${hh(h)} · ${number} ${c.words}`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return
                  e.preventDefault(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); (e.currentTarget as HTMLElement).focus({ preventScroll: true })
                  base.current = e.shiftKey || e.metaKey || e.ctrlKey ? new Set(picked) : new Set()
                  from.current = [d, h]; setFocus([d, h]); drag(d, h)
                }}
                onPointerEnter={() => drag(d, h)} onKeyDown={onKey(d, h)}>{unread ? '' : c.words}</div>
            ))}
            <span className="sum" role="gridcell" data-best={d === bestDay}>{unread ? '' : cell(days[d]!).words}</span>
          </div>
        ))}
        <div className="r tot" role="row">
          <span className="lbl" role="rowheader">All</span>
          {hours.map((c, h) => <span key={h} role="gridcell" className="sum" data-best={h === bestHour}>{unread ? '' : cell(c).words}</span>)}
          <span className="sum" role="gridcell"><b>{unread ? '' : all.words}</b></span>
        </div>
      </div>
    </div>
  )
}
