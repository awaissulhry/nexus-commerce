'use client'

/**
 * A week of 7 days × 24 hours that a person paints with levels: hourly bids and budget schedules use this one. What a level
 * is, says and costs comes from the page (`words`); a level here is a key, a name and a colour.
 *
 *   mouse      click, drag (the whole block between the first hour and this one, so a fast hand leaves no hole; back is
 *              smaller again), press a day or an hour.
 *   keyboard   arrows move, Space or Enter paints, Shift + arrows paint on the way, Ctrl + Space the whole hour, Shift + Space
 *              the whole day; 1 … 9 choose a level, 0 the rubber.
 *   phone      one day of big tiles at a time.
 *
 * A cell says its level in words or numbers, never by colour alone; the small bar in it is what happened in that hour.
 * One drag is one step to undo (`onStroke` tells when it is over). Without `onChange` the week is only shown.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { widthIn } from '../money/room'
import { useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { DAYS, DAYS_LONG, hh, HOURS, paint as paintWeek, type Moment, type Week } from '../../rules-automation/dayparting/_model/week'
import { colour, moveIn, pressed } from './bits'

/** What the bars show: a height (0 … 1 of the highest) and its words for each hour; the words for a whole day at the right. */
export interface Bars { of: string; days: string; at: (d: number, h: number) => { v: number; words: string }; hour: (h: number) => number; end?: (d: number) => { words: string; best: boolean } }
export interface PaintLevel { key: string; name: string; color: string }
/** What the painter says about a level. */
export interface PaintWords<L extends PaintLevel = PaintLevel> {
  /** The level of a key; also of hours without one, and of a level that is gone. */
  of: (key: string) => L
  /** "Bids at €0.02, never paused" · "+50% of the own budget". */
  says: (l: L) => string
  /** For a narrow cell. */
  short: (l: L) => string
  /** The amount that goes with it ("€0.45" a click, "€30" a day); null when nobody knows it. */
  cost: (l: L) => string | null
  /** The amount in a sentence ("about €0.45 a click"), beside a brush (" a click"), and in the note of an hour. */
  aloud: (cost: string) => string
  unit: (cost: string) => string
  note: (cost: string) => ReactNode
}
export interface PainterProps<L extends PaintLevel = PaintLevel> {
  week: Week
  rest: string
  levels: readonly L[]
  words: PaintWords<L>
  brush: string
  onChange?: (w: Week) => void
  onStroke?: () => void
  bars?: Bars | null
  now?: Moment | null
  /** A column of the page's own at the right, in place of the sums of the bars. */
  /** The last column; `wide`: its width in px when its words need more than the usual. */
  end?: { head: string; cell: (d: number) => ReactNode; wide?: number } | null
}

export function WeekPainter<L extends PaintLevel>(p: PainterProps<L>) {
  const phone = useNarrow()
  return phone ? <DayPainter {...p} /> : <WeekGrid {...p} />
}

function DayPainter<L extends PaintLevel>({ week, rest, words, brush, onChange, onStroke, bars, now }: PainterProps<L>) {
  const [d, setD] = useState(now?.day ?? 0)
  const put = (w: Week) => { onChange?.(w); onStroke?.() }
  return (
    <div className="ads-dayp">
      <div className="days" role="tablist" aria-label="Day">
        {DAYS.map((name, i) => <div role="tab" tabIndex={i === d ? 0 : -1} aria-selected={i === d} aria-label={DAYS_LONG[i]} key={name} onClick={() => setD(i)} onKeyDown={(e) => { const to = moveIn(e, i, 7); if (to !== null) { setD(to); (e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus() } }}><b>{name}</b><span className="strip">{week[i]!.map((k, h) => <i key={h} style={{ ...colour(words.of(k || rest)), opacity: k ? 1 : 0.25 }} />)}</span></div>)}
      </div>
      <div className="tiles" role="grid" aria-label={DAYS_LONG[d]} aria-readonly={!onChange}>
        {week[d]!.map((k, h) => {
          const l = words.of(k || rest), bar = bars?.at(d, h), price = words.cost(l), act = () => { if (onChange) put(paintWeek(week, brush, (a, b) => a === d && b === h)) }
          return (
            <div role="gridcell" key={h} tabIndex={0} className={['tile', k ? '' : 'rest', now?.day === d && now.hour === h ? 'now' : ''].filter(Boolean).join(' ')} style={colour(l)} onClick={act} onKeyDown={pressed(act)}
              aria-label={`${hh(h)}: ${l.name}${price ? `, ${words.aloud(price)}` : ''}${bar ? `, ${bars!.of} ${bar.words}` : ''}`}>
              <b>{h}</b><em>{words.short(l)}</em>{bar && <i className="sold" style={{ width: `${Math.round(bar.v * 100)}%` }} />}
            </div>
          )
        })}
      </div>
      {onChange && (
        <div className="ads-row tight">
          <Button size="sm" onClick={() => put(paintWeek(week, brush, (a) => a === d))}>Paint the whole {DAYS_LONG[d]}</Button>
          <Button size="sm" onClick={() => put(week.map(() => [...week[d]!]))}>Copy to every day</Button>
        </div>
      )}
    </div>
  )
}

function WeekGrid<L extends PaintLevel>({ week, rest, levels, words, brush, onChange, onStroke, bars, now, end }: PainterProps<L>) {
  /** The drag that goes on: where it began, and the week of before it. */
  const from = useRef<{ d: number; h: number; week: Week } | null>(null), root = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState<[number, number] | null>(null), [focus, setFocus] = useState<[number, number]>([0, 0])
  const over = useRef(onStroke); over.current = onStroke
  // The next stroke goes on from the last painted week, also when React has not drawn it yet.
  const latest = useRef(week); latest.current = week
  useEffect(() => {
    const up = () => { if (from.current) { from.current = null; over.current?.() } }
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
    return () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up) }
  }, [])
  const put = (w: Week) => { latest.current = w; onChange?.(w) }
  const one = (d: number, h: number) => { if (onChange && latest.current[d]![h] !== brush) put(paintWeek(latest.current, brush, (a, b) => a === d && b === h)) }
  const block = (d: number, h: number) => {
    const f = from.current
    if (f) put(paintWeek(f.week, brush, (a, b) => a >= Math.min(f.d, d) && a <= Math.max(f.d, d) && b >= Math.min(f.h, h) && b <= Math.max(f.h, h)))
  }
  const line = (on: (d: number, h: number) => boolean) => { if (onChange) { put(paintWeek(latest.current, brush, on)); onStroke?.() } }
  const best = useMemo(() => (bars ? HOURS.reduce((b, h) => (bars.hour(h) > bars.hour(b) ? h : b), 0) : -1), [bars])

  const onKey = (d: number, h: number) => (e: KeyboardEvent) => {
    const step = ({ ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] } as Record<string, [number, number]>)[e.key]
    if (step) {
      e.preventDefault()
      const to: [number, number] = [Math.min(6, Math.max(0, d + step[0])), Math.min(23, Math.max(0, h + step[1]))]
      setFocus(to); setAt(to)
      if (e.shiftKey) { one(d, h); one(...to); onStroke?.() }
      root.current?.querySelector<HTMLElement>(`[data-c="${to[0]}-${to[1]}"]`)?.focus()
    } else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); if (e.ctrlKey) line((_, b) => b === h); else if (e.shiftKey) line((a) => a === d); else { one(d, h); onStroke?.() } } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const to: [number, number] = [d, e.key === 'Home' ? 0 : 23]
      setFocus(to); setAt(to); root.current?.querySelector<HTMLElement>(`[data-c="${to[0]}-${to[1]}"]`)?.focus()
    }
  }
  const sums = end ?? (bars?.end ? { head: 'All day', cell: (d: number): ReactNode => (bars.end!(d).best ? <b title="The best day">{bars.end!(d).words}</b> : bars.end!(d).words) } : null)
  let tip: ReactNode = null
  if (at) {
    const [d, h] = at, k = week[d]![h]!, l = words.of(k || rest), price = words.cost(l), bar = bars?.at(d, h)
    tip = (
      <div className="ads-week-tip" role="tooltip" style={{ ...colour(l), '--c': h, '--r': d } as CSSProperties} data-side={h > 15 ? 'left' : 'right'}>
        <b>{DAYS_LONG[d]} {hh(h)}–{hh((h + 1) % 24)}</b>
        <span className="lv"><i />{l.name}{k ? '' : ' · not painted'}</span>
        <span>{words.says(l)}</span>
        {(price || bar) && <span>{price && words.note(price)}{price && bar && ' · '}{bar && <>{bars!.of} <b>{bar.words}</b> {bars!.days}</>}</span>}
      </div>
    )
  }
  return (
    <div className={sums ? 'ads-week has-end' : 'ads-week'} style={end?.wide ? ({ '--ew': `${end.wide}px` } as CSSProperties) : undefined} data-only-look={!onChange || undefined} ref={root} role="grid" aria-readonly={!onChange} aria-label="The week, 7 days by 24 hours" onPointerLeave={() => setAt(null)}>
      <div className="ads-week-row head" role="row">
        <span className="day" role="columnheader" aria-label="Day" />
        {HOURS.map((h) => {
          const inside = <>{bars && <i className={h === best ? 'sum best' : 'sum'} style={{ height: `${Math.round(bars.hour(h) * 26)}px` }} />}<span>{h}</span></>, cls = now?.hour === h ? 'hour now' : 'hour'
          return <span key={h} role="columnheader" className={cls} aria-label={hh(h)} onClick={onChange && (() => line((_, b) => b === h))} title={onChange && `Paint ${hh(h)} on every day`}>{inside}</span>
        })}
        {sums && <span className="end" role="columnheader">{sums.head}</span>}
      </div>
      {week.map((row, d) => (
        <div className="ads-week-row" role="row" key={d}>
          <span role="rowheader" className={now?.day === d ? 'day now' : 'day'} aria-label={DAYS_LONG[d]} onClick={onChange && (() => line((a) => a === d))} title={onChange && `Paint all of ${DAYS_LONG[d]}`}>{DAYS[d]}</span>
          {row.map((k, h) => {
            const l = words.of(k || rest), bar = bars?.at(d, h), first = h === 0 || row[h - 1] !== k, last = h === 23 || row[h + 1] !== k, price = words.cost(l)
            let run = 1
            if (first) while (h + run < 24 && row[h + run] === k) run++
            return (
              <div key={h} role="gridcell" data-c={`${d}-${h}`} tabIndex={focus[0] === d && focus[1] === h ? 0 : -1} style={colour(l)}
                className={['cell', k ? '' : 'rest', first ? 'first' : '', last ? 'last' : '', now?.day === d && now.hour === h ? 'now' : '', at?.[0] === d && at[1] === h ? 'at' : ''].filter(Boolean).join(' ')}
                aria-label={`${DAYS_LONG[d]} ${hh(h)}: ${l.name}${k ? '' : ', not painted'}${price ? `, ${words.aloud(price)}` : ''}${bar ? `, ${bars!.of} ${bar.words}` : ''}`}
                onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); (e.target as HTMLElement).releasePointerCapture?.(e.pointerId); (e.currentTarget as HTMLElement).focus({ preventScroll: true }); setFocus([d, h]); if (onChange) { from.current = { d, h, week: latest.current }; block(d, h) } }}
                onPointerEnter={() => { setAt([d, h]); block(d, h) }} onFocus={() => setAt([d, h])} onBlur={() => setAt(null)} onKeyDown={onKey(d, h)}>
                {first && k && <span className={run === 1 ? 'words one' : 'words'} style={{ '--run': run } as CSSProperties}>{run >= 3 ? l.name : run === 2 ? words.short(l) : levels.findIndex((x) => x.key === l.key) + 1 || '–'}</span>}
                {bar && bar.v > 0 && <i className="sold" style={{ height: `${Math.max(2, Math.round(bar.v * 13))}px` }} />}
              </div>
            )
          })}
          {sums && <span className="end" role="gridcell">{sums.cell(d)}</span>}
        </div>
      ))}
      {tip}
    </div>
  )
}

/** The levels as brushes: what each colour does, in words, with the price of a click and how many hours hold it. */
export function LevelPalette<L extends PaintLevel>({ levels, words, brush, onBrush, week }: { levels: readonly L[]; words: PaintWords<L>; brush: string; onBrush: (key: string) => void; week: Week }) {
  const pick = useRef(onBrush); pick.current = onBrush
  const keys = levels.map((l) => l.key).join('\u0000')
  useEffect(() => {
    const all = keys.split('\u0000')
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable], [role=dialog], [role=listbox], [role=menu]')) return
      if (e.key === '0') pick.current('')
      else if (/^[1-9]$/.test(e.key) && all[Number(e.key) - 1]) pick.current(all[Number(e.key) - 1]!)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keys])
  const count = (key: string) => week.reduce((n, r) => n + r.filter((k) => k === key).length, 0)
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const order = [...levels.map((l) => l.key), ''], to = moveIn(e, order.indexOf(brush), order.length)
    if (to === null) return
    onBrush(order[to]!)
    e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[to]?.focus()
  }
  return (
    <div className="ads-levels" role="radiogroup" aria-label="Paint with" onKeyDown={move}>
      {levels.map((l, i) => {
        const price = words.cost(l)
        return (
          <div key={l.key} role="radio" aria-checked={brush === l.key} tabIndex={brush === l.key ? 0 : -1} className="ads-level" style={colour(l)} onClick={() => onBrush(l.key)} onKeyDown={pressed(() => onBrush(l.key))}>
            <span className="top"><i className="sw" /><b>{l.name}</b>{i < 9 && <kbd className="nds-kbd">{i + 1}</kbd>}</span>
            <span className="says">{words.says(l)}</span>
            <span className="cost">{price ? <span><b style={{ '--n': widthIn(String(price)).toFixed(1) } as CSSProperties}>{price}</b>{words.unit(price)}</span> : <span />}<em>{count(l.key)} h</em></span>
          </div>
        )
      })}
      <div role="radio" aria-checked={brush === ''} tabIndex={brush === '' ? 0 : -1} className="ads-level rub" onClick={() => onBrush('')} onKeyDown={pressed(() => onBrush(''))}>
        <span className="top"><i className="sw" /><b>Rubber</b><kbd className="nds-kbd">0</kbd></span>
        <span className="says">Take painted hours back</span>
        <span className="cost"><span>{count('')} h not painted</span></span>
      </div>
    </div>
  )
}
