'use client'

/**
 * "Shipments per day" (board O29Analytics, the trend card's body): one bar per day of the window, the busiest day at full
 * height, the first day and "Today" under them, and a line that names the day pointed at or focused.
 *
 * Keyboard: the bars are ONE stop (Tab lands on the last day you pointed at, else today); ← → move a day, Home / End the
 * ends; the line under the chart says the day's count (aria-live).
 */
import { useRef, useState, type KeyboardEvent } from 'react'
import { moveBar, trendTip, type TrendView } from './analyticsModel'
import s from './analytics.module.css'

export function ShipmentsChart({ view }: { view: TrendView }) {
  const [tip, setTip] = useState<number | null>(null)
  const bars = useRef<(HTMLSpanElement | null)[]>([])
  const last = view.bars.length - 1
  const stop = tip != null && tip <= last ? tip : last

  const onKeyDown = (index: number) => (e: KeyboardEvent<HTMLSpanElement>) => {
    const next = moveBar(index, e.key, view.bars.length)
    if (next == null) return
    e.preventDefault()
    setTip(next)
    bars.current[next]?.focus()
  }

  return (
    <>
      <div className={s.chart} role="group" aria-label={`Shipments per day, ${view.sub}`}>
        {view.bars.map((bar, i) => (
          <span
            key={bar.date}
            ref={(el) => { bars.current[i] = el }}
            className={s.bar}
            style={{ height: `${bar.height}%` }}
            role="img"
            aria-label={bar.label}
            title={bar.label}
            tabIndex={i === stop ? 0 : -1}
            data-on={tip === i ? 'true' : undefined}
            onMouseEnter={() => setTip(i)}
            onFocus={() => setTip(i)}
            onKeyDown={onKeyDown(i)}
          />
        ))}
      </div>
      <div className={s.axis}><span>{view.start}</span><span>Today</span></div>
      <div className={s.tip} aria-live="polite">{trendTip(view, tip)}</div>
    </>
  )
}
