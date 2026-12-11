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
 * Its own entry point (`charts/day-bars`). Words: `labels`; each day brings its own `label`.
 */
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'

import { mergeLabels } from '../../lib/labels'
import { DAY_BARS_LABELS, type DayBarsLabels } from './DayBarsLabels'
import { dayBarsView, moveDay, tabStop } from './dayBarsModel'
import './day-bars.css'

export interface DayBarsDay {
  /** The day's key (an ISO date). */
  id: string
  value: number
  /** The day in words with its count: "Yesterday, Tue 8 Dec: 21 shipped". */
  label: string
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
}

export function DayBars({ label, days, start, end, height, labels, className }: DayBarsProps) {
  const words = mergeLabels(DAY_BARS_LABELS, labels)
  const view = dayBarsView(days)
  const [pointed, setPointed] = useState<number | null>(null)
  // While a bar has focus its own name is read; the line under the chart is not read a second time.
  const [focused, setFocused] = useState(false)
  const bars = useRef<(HTMLSpanElement | null)[]>([])
  const stop = tabStop(pointed, days.length)
  const shown = pointed != null && pointed < days.length ? days[pointed] : undefined

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLSpanElement>) => {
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
      <div className="nds-daybars-track" role="group" aria-label={label}>
        {view.bars.map((bar, i) => (
          <span
            key={bar.id}
            ref={(el) => { bars.current[i] = el }}
            className={`nds-daybars-bar${pointed === i ? ' is-on' : ''}`}
            style={{ height: `${bar.height}%` }}
            role="img"
            aria-label={days[i].label}
            title={days[i].label}
            tabIndex={i === stop ? 0 : -1}
            onMouseEnter={() => setPointed(i)}
            onFocus={() => { setPointed(i); setFocused(true) }}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown(i)}
          />
        ))}
      </div>
      {(start || end) && <div className="nds-daybars-axis"><span>{start}</span><span>{end}</span></div>}
      <div className="nds-daybars-tip" aria-live="polite" aria-hidden={focused || undefined}>{shown ? shown.label : words.idle}</div>
    </div>
  )
}
