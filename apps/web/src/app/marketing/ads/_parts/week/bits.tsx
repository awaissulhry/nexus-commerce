/** The small pieces of a painted week: a level's colour, the keys of a part that is no button, and a week as a picture. */
import type { CSSProperties, KeyboardEvent } from 'react'
import type { Moment, Week } from '../../rules-automation/dayparting/_model/week'
import '../../rules-automation/dayparting/hours.css'

export const colour = (l: { color: string } | string) => ({ '--lv': typeof l === 'string' ? l : l.color }) as CSSProperties

/** Space and Enter do what a press does, for a part that is a cell, an option or a tab and so no button of the design system. */
export const pressed = (act: () => void) => (e: KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); act() } }
/** Arrows, Home and End inside a group that is one Tab stop: the index they lead to; null for another key. */
export function moveIn(e: KeyboardEvent, at: number, count: number): number | null {
  const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null
  if (to === null) return null
  e.preventDefault()
  return (to + count) % count
}

/** 7 days × 24 hours in the colours of the levels, with "now". `of`: the colour of a level's key. A screen reader hears `label`. */
export function WeekPicture({ week, rest, of, label, size = 'sm', now = null }: { week: Week; rest: string; of: (key: string) => string; label: string; size?: 'sm' | 'lg'; now?: Moment | null }) {
  return (
    <span className={`ads-wmini ${size}`} role="img" aria-label={label} title={label}>
      {week.map((row, d) => <span key={d}>{row.map((k, h) => <i key={h} className={now?.day === d && now.hour === h ? 'now' : ''} style={{ ...colour(of(k || rest)), '--o': k ? '78%' : '20%' } as CSSProperties} />)}</span>)}
    </span>
  )
}
