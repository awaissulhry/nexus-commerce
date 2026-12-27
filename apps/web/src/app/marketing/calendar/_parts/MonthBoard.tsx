'use client'

/**
 * A month that carries entries. One line for each: a long one is a bar that keeps its line over the days, a short one an icon and
 * words. The board takes the room it gets; what does not fit is "+2 more". One tab stop: the chosen day; the arrows move it.
 */
import { useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import type { Entry } from '../_lib/answers'
import { addDays, between, dayNo, dayWords, fit, monthName, onDay, place, weekend, weeksOf } from '../_lib/days'
import { EntryWords } from './EntryWords'
import { kindOf } from './kinds'
import s from './month.module.css'

const HEAD = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const LINE = 18, TOP = 22
export function MonthBoard({ month, today, entries, day, picked, heldAdd, onDay: pick, onEntry, onAdd, onMove }: {
  month: string; today: string; entries: readonly Entry[]; day: string; picked: string | null; heldAdd: string | null
  onDay: (d: string) => void; onEntry: (e: Entry, d: string) => void; onAdd: (d: string) => void; onMove: (e: Entry, days: number) => void
}) {
  const weeks = weeksOf(month)
  const drag = useRef<{ e: Entry; at: string } | null>(null)
  const board = useRef<HTMLDivElement>(null)
  const [over, setOver] = useState<string | null>(null)
  // As many lines as the week has room for.
  const [lanes, setLanes] = useState(5)
  const [wide, setWide] = useState(128)
  useLayoutEffect(() => {
    const el = board.current
    if (!el) return
    // The board is watched, not a week: another month has other weeks, and a week that is gone is 0 high ("+3 more" beside free lines).
    const read = () => { setWide(el.clientWidth / 7); const high = el.querySelector<HTMLElement>('[data-week]')?.clientHeight; if (high) setLanes(Math.max(2, Math.floor((high - TOP) / LINE))) }
    read()
    const seen = new ResizeObserver(read)
    seen.observe(el)
    return () => seen.disconnect()
  }, [weeks.length])
  const landing = (d: string) => ({
    onDragOver: (ev: DragEvent) => { if (drag.current) { ev.preventDefault(); if (over !== d) setOver(d) } },
    onDrop: (ev: DragEvent) => { ev.preventDefault(); const g = drag.current; drag.current = null; setOver(null); if (g && g.at !== d) onMove(g.e, between(g.at, d)) },
  })
  /** The day under the pointer: a bar covers more than one. */
  const underPointer = (ev: { clientX: number }, week: string) => { const box = board.current!.getBoundingClientRect(); return addDays(week, Math.max(0, Math.min(6, Math.floor(((ev.clientX - box.left) / box.width) * 7)))) }
  const onKey = (ev: KeyboardEvent) => {
    if (!(ev.target as HTMLElement).hasAttribute('data-day')) return
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); if (!heldAdd) onAdd(day); return }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key]
    if (!step) return
    ev.preventDefault()
    const next = addDays(day, step)
    pick(next)
    window.setTimeout(() => board.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus(), 30)
  }
  const stop = weeks.some((w) => day >= w && day <= addDays(w, 6)) ? day : weeks[0]
  return (
    <div ref={board} className={s.board} role="grid" aria-label={`${monthName(month)} ${month.slice(0, 4)}`} onKeyDown={onKey}>
      <div className={s.head} role="row">{HEAD.map((h) => <span key={h} role="columnheader">{h}</span>)}</div>
      {weeks.map((w) => {
        const days = Array.from({ length: 7 }, (_, i) => addDays(w, i))
        const { shown, hidden } = fit(place(entries, w, 7), lanes)
        return (
          <div key={w} className={s.week} data-week="" role="row" style={{ gridTemplateRows: `20px repeat(${lanes}, ${LINE}px) 1fr` }}>
            {days.map((d, i) => {
              const n = entries.filter((e) => onDay(e, d)).length
              return (
                <div key={d} role="gridcell" className={s.day} data-day={d} style={{ gridColumn: i + 1, gridRow: '1 / -1' }} data-out={d.slice(0, 7) !== month.slice(0, 7) || undefined} data-weekend={weekend(d) || undefined} data-past={d < today || undefined} data-over={over === d || undefined}
                  aria-selected={d === day} tabIndex={d === stop ? 0 : -1} aria-label={`${dayWords(d)}, ${n === 1 ? '1 date' : `${n} dates`}`} onClick={() => pick(d)} {...landing(d)}>
                  <span className={s.no} data-today={d === today || undefined}>{dayNo(d)}</span>{(dayNo(d) === 1 || (i === 0 && w === weeks[0])) && <span className={s.mon}>{monthName(d).slice(0, 3)}</span>}{d === today && <span className={s.mon}>Today</span>}
                </div>
              )
            })}
            {!heldAdd && days.map((d, i) => <Button key={`a${d}`} variant="quiet" tabIndex={-1} className={s.add} style={{ gridColumn: i + 1, gridRow: 1 }} aria-label={`Add something on ${dayWords(d)}`} onClick={() => onAdd(d)}><Plus size={12} aria-hidden /></Button>)}
            {shown.map((p) => {
              const k = kindOf(p.entry.kind), Icon = k.icon, moves = !p.entry.lock
              return (
                <Button key={p.entry.id} variant="quiet" className={s.entry} data-kind={p.entry.kind} data-bar={p.entry.until ? '' : undefined} data-tone={p.entry.tone ?? undefined} data-before={p.before ? '' : undefined} data-after={p.after ? '' : undefined} data-picked={picked === p.entry.id ? '' : undefined} data-done={p.entry.own?.done ? '' : undefined}
                  style={{ gridColumn: `${p.start + 1} / span ${p.span}`, gridRow: p.lane + 2 }} draggable={moves} title={`${k.one}: ${p.entry.title}. ${moves ? 'Drag it to move it.' : p.entry.lock}`} aria-label={`${k.one}: ${p.entry.title}, ${dayWords(p.entry.from)}`}
                  onDragStart={(ev) => { ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', p.entry.id); drag.current = { e: p.entry, at: underPointer(ev, w) } }} onDragEnd={() => { drag.current = null; setOver(null) }}
                  onDragOver={(ev) => { if (drag.current) { ev.preventDefault(); setOver(underPointer(ev, w)) } }} onDrop={(ev) => landing(underPointer(ev, w)).onDrop(ev)} onClick={(ev) => onEntry(p.entry, p.entry.until ? underPointer(ev, w) : addDays(w, p.start))}>
                  <Icon size={12} aria-hidden /><EntryWords text={p.entry.text} room={p.span * wide - 32} letter={6.2} />
                </Button>
              )
            })}
            {hidden.map((n, i) => n > 0 && <Button key={`m${i}`} variant="link" inline className={s.more} style={{ gridColumn: i + 1, gridRow: lanes + 1 }} aria-label={`${n} more on ${dayWords(days[i])}`} onClick={() => pick(days[i])}>+{n} more</Button>)}
          </div>
        )
      })}
    </div>
  )
}
