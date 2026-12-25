'use client'

/** 14 days, one row for each kind, so two things that touch each other stand above each other. */
import { useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import type { Entry, Kind } from '../_lib/answers'
import { addDays, between, dayNo, dayWords, monthName, rowsOf, weekday, weekend } from '../_lib/days'
import { EntryWords } from './EntryWords'
import { KINDS } from './kinds'
import s from './fourteen.module.css'

const N = 14, NAMES = 148
export function FourteenDays({ entries, first, today, day, picked, shown, onDay, onEntry, onMove }: { entries: readonly Entry[]; first: string; today: string; day: string; picked: string | null; shown: readonly Kind[]; onDay: (d: string) => void; onEntry: (e: Entry, d: string) => void; onMove: (e: Entry, days: number) => void }) {
  const days = Array.from({ length: N }, (_, i) => addDays(first, i))
  const wrap = useRef<HTMLDivElement>(null)
  const drag = useRef<{ e: Entry; at: string } | null>(null)
  const [wide, setWide] = useState(66)
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const read = () => setWide((el.clientWidth - NAMES) / N)
    read()
    const seen = new ResizeObserver(read)
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  const dayAt = (x: number) => { const box = wrap.current!.getBoundingClientRect(); return addDays(first, Math.max(0, Math.min(N - 1, Math.floor((x - box.left - NAMES) / wide)))) }
  const landing = { onDragOver: (ev: DragEvent) => { if (drag.current) ev.preventDefault() }, onDrop: (ev: DragEvent) => { ev.preventDefault(); const g = drag.current, to = dayAt(ev.clientX); drag.current = null; if (g && g.at !== to) onMove(g.e, between(g.at, to)) } }
  return (
    <div ref={wrap} className={s.wrap} role="grid" aria-label={`14 days from ${dayWords(first)}`}>
      <div className={s.head} role="row">
        <span role="columnheader" aria-label="Kind" />
        {days.map((d) => <span key={d} role="columnheader" className={s.headCell}><Button variant="quiet" className={s.dayHead} data-today={d === today ? '' : undefined} aria-pressed={d === day} aria-label={dayWords(d)} onClick={() => onDay(d)}><b>{dayNo(d)}</b> {dayNo(d) === 1 ? monthName(d).slice(0, 3) : weekday(d)}</Button></span>)}
      </div>
      <div className={s.body} {...landing}>
        <div className={s.lines} aria-hidden><span />{days.map((d) => <i key={d} data-today={d === today || undefined} data-weekend={weekend(d) || undefined} data-day={d === day || undefined} />)}</div>
        {KINDS.filter((k) => shown.includes(k.id)).map((k) => {
          const put = rowsOf(entries, k.id, first, today, wide), lanes = Math.max(1, ...put.map((p) => p.lane + 1)), Icon = k.icon
          return (
            <div key={k.id} className={s.row} role="row" data-kind={k.id} style={{ flexGrow: lanes, gridTemplateRows: `repeat(${lanes}, 23px)` }}>
              <span className={s.name} role="rowheader" style={{ gridRow: `1 / span ${lanes}` }}><Icon size={14} aria-hidden />{k.label}<small>{put.length || 'None'}</small></span>
              {put.map((p) => (
                <Button key={p.entry.id} variant="quiet" className={s.entry} data-kind={k.id} data-bar={p.entry.until ? '' : undefined} data-tone={p.entry.tone ?? undefined} data-before={p.before ? '' : undefined} data-after={p.after ? '' : undefined} data-picked={picked === p.entry.id ? '' : undefined} draggable={!p.entry.lock}
                  style={{ gridColumn: `${p.start + 2} / span ${p.span}`, gridRow: p.lane + 1 }} title={`${p.entry.title}. ${p.entry.detail}`} onDragStart={(ev) => { ev.dataTransfer.setData('text/plain', p.entry.id); drag.current = { e: p.entry, at: dayAt(ev.clientX) } }} onDragEnd={() => { drag.current = null }} onClick={() => onEntry(p.entry, p.late ? today : addDays(first, p.start))}>
                  {p.before && <ChevronLeft size={12} aria-label="Started before" />}<EntryWords text={p.entry.text} room={p.span * wide - 24 - (p.before ? 16 : 0) - (p.after ? 16 : 0)} letter={6.9} />{p.after && <ChevronRight size={12} aria-label="Goes on" />}
                </Button>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
