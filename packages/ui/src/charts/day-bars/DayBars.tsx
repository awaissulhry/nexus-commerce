'use client'

/**
 * DayBars — a count per day as vertical bars (Outbound v2 analytics, board O29Analytics "Shipments per day"): the busiest
 * day at full height, the first and last day's words under the bars, and a line that names the day pointed at.
 *
 *   <DayBars label="Shipments per day, 412 shipped" start="Tue 10 Nov" end="Today"
 *     days={[{ id: '2026-12-08', value: 21, label: 'Yesterday, Tue 8 Dec: 21 shipped' }, …]} />
 *
 * - **One Tab stop**: Tab lands on the day last pointed at, else the last day; ← → move a day, Home / End the ends.
 * - **Never colour alone**: each bar is named by its day's own words (`role="img"`); the line under the chart says the
 *   day pointed at (aria-live, hidden from a screen reader while a bar has focus: the bar's name is read once).
 * - **Height**: `height`, else `--nds-daybars-height` from the host, else 120 px.
 * - **Stacked** (Outbound visual pass D3, board V00 "DayBars parts + onPick"): `keys` + each day's `parts` stack the day
 *   in fixed key order, with the key in words above the bars; a `bad` part is hatched too.
 * - **Pick a day**: `onPick` makes each bar a toggle `<button aria-pressed>` (Enter / Space / click; press the picked day
 *   again to clear), `active` says which day is picked; the others step back. Still one Tab stop.
 * - **Touch** (R-V5): a bar may be 3 px wide, so the whole track is the hit area: a finger on it names the day under
 *   it, sliding moves along the days, and lifting picks that day (with `onPick`). The line says "Tap …" on a touch screen.
 * Its own entry point (`charts/day-bars`). Words: `labels`; each day brings its own `label`.
 */
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'

import { mergeLabels } from '../../lib/labels'
import { DAY_BARS_LABELS, type DayBarsLabels } from './DayBarsLabels'
import { dayAt, dayBarsParts, dayBarsView, moveDay, pickNext, tabStop, type DayBarsKey } from './dayBarsModel'
import './day-bars.css'

export interface DayBarsDay {
  /** The day's key (an ISO date). */
  id: string
  value: number
  /** The day in words with its count: "Yesterday, Tue 8 Dec: 21 shipped". With parts, say them too ("…, 3 late"). */
  label: string
  /** The day's count per series (`keys`), stacked bottom first in the keys' order: `{ onTime: 18, late: 3 }`. */
  parts?: Readonly<Record<string, number>>
}

export interface DayBarsProps {
  /** The chart's accessible name ("Shipments per day, 412 shipped"). */
  label: string
  /** Oldest day first; the last is the most recent. */
  days: readonly DayBarsDay[]
  /** The axis' words under the first and the last bar. */
  start?: string
  end?: string
  /** The track's height (CSS length or px). Default: `--nds-daybars-height` from the host, else 120 px. */
  height?: number | string
  labels?: Partial<DayBarsLabels>
  className?: string
  /** The series of a stacked day, bottom first; drawn as a key with words above the bars. Without it: one plain bar a day. */
  keys?: readonly DayBarsKey[]
  /** Makes each day a toggle button: called with the day's `id`, or null when the picked day is pressed again. */
  onPick?: (id: string | null) => void
  /** The picked day's `id` (with `onPick`); the other days step back. */
  active?: string | null
}

export function DayBars({ label, days, start, end, height, labels, className, keys, onPick, active }: DayBarsProps) {
  const words = mergeLabels(DAY_BARS_LABELS, labels)
  const view = dayBarsView(days)
  const [pointed, setPointed] = useState<number | null>(null)
  // While a bar has focus its own name is read; the line under the chart is not read a second time.
  const [focused, setFocused] = useState(false)
  const bars = useRef<(HTMLElement | null)[]>([])
  const picked = active != null ? days.findIndex((d) => d.id === active) : -1
  const stop = tabStop(pointed, days.length, picked >= 0 ? picked : null)
  const shown = pointed != null && pointed < days.length ? days[pointed] : undefined
  const stacked = keys != null && keys.length > 0
  const hasPick = onPick != null && picked >= 0

  // A touch screen gets touch words (after mount: the server cannot know).
  const [coarse, setCoarse] = useState(false)
  useEffect(() => {
    const m = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(pointer: coarse)') : null
    if (!m) return
    setCoarse(m.matches)
    const on = () => setCoarse(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [])
  // Touch: the finger's day, and a flag that eats the click the lift sends after it (the lift already picked).
  const touchDay = useRef<number | null>(null)
  const ateClick = useRef(false)
  const dayOf = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    return dayAt(e.clientX - box.left, box.width, days.length)
  }
  const onTouchDown = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse') return
    const i = dayOf(e)
    if (i == null) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    touchDay.current = i
    setPointed(i)
  }
  const onTouchMove = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' || touchDay.current == null) return
    const i = dayOf(e)
    if (i == null) return
    touchDay.current = i
    setPointed(i)
  }
  const onTouchUp = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType === 'mouse' || touchDay.current == null) return
    const i = touchDay.current
    touchDay.current = null
    if (onPick) {
      // The click a lift on a bar sends comes at once; a lift between bars sends none, so the flag ends on its own.
      ateClick.current = true
      window.setTimeout(() => { ateClick.current = false }, 400)
      onPick(pickNext(days[i].id, active))
    }
  }

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLElement>) => {
    const next = moveDay(index, e.key, days.length)
    if (next == null) return
    e.preventDefault()
    setPointed(next)
    bars.current[next]?.focus()
  }

  return (
    <div
      className={['nds-daybars', className].filter(Boolean).join(' ')}
      style={height != null ? ({ '--nds-daybars-height': typeof height === 'number' ? `${height}px` : height } as CSSProperties) : undefined}
    >
      {stacked && (
        <ul className="nds-daybars-key" aria-hidden>
          {keys.map((k) => (
            <li key={k.id}>
              <span className={`nds-daybars-swatch${(k.hatch ?? k.tone === 'bad') ? ' pattern-1' : ''}`} data-tone={k.tone ?? 'cat-1'} />
              {k.label}
            </li>
          ))}
        </ul>
      )}
      <div
        className={`nds-daybars-track${hasPick ? ' has-pick' : ''}`}
        role="group"
        aria-label={label}
        onPointerDown={onTouchDown}
        onPointerMove={onTouchMove}
        onPointerUp={onTouchUp}
        onPointerCancel={() => { touchDay.current = null }}
      >
        {view.bars.map((bar, i) => {
          const day = days[i]
          const common = {
            ref: (el: HTMLElement | null) => { bars.current[i] = el },
            className: `nds-daybars-bar${stacked ? ' is-stacked' : ''}${pointed === i ? ' is-on' : ''}`,
            style: { height: `${bar.height}%` },
            role: onPick ? undefined : 'img',
            'aria-label': day.label,
            title: day.label,
            tabIndex: i === stop ? 0 : -1,
            onMouseEnter: () => setPointed(i),
            onFocus: () => { setPointed(i); setFocused(true) },
            onBlur: () => setFocused(false),
            onKeyDown: onKeyDown(i),
          }
          const parts = stacked
            ? dayBarsParts(day.parts, keys).map((p) => (
                <span key={p.id} className={`nds-daybars-part${p.hatch ? ' pattern-1' : ''}`} data-tone={p.tone} style={{ '--v': p.value } as CSSProperties} />
              ))
            : null
          return onPick ? (
            <button key={bar.id} type="button" aria-pressed={active === day.id} onClick={() => {
              if (ateClick.current) { ateClick.current = false; return }
              onPick(pickNext(day.id, active))
            }} {...common}>
              {parts}
            </button>
          ) : (
            <span key={bar.id} {...common}>{parts}</span>
          )
        })}
      </div>
      {(start || end) && <div className="nds-daybars-axis"><span>{start}</span><span>{end}</span></div>}
      <div className="nds-daybars-tip" aria-live="polite" aria-hidden={focused || undefined}>{shown ? shown.label : coarse ? words.idleTouch : words.idle}</div>
    </div>
  )
}
