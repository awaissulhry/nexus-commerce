/** The small pieces every part of the Hourly bids pages draws: a level with its colour and name, and a week as a picture. */
import type { CSSProperties, KeyboardEvent } from 'react'
import { levelIn, type Level } from '../_model/levels'
import type { Moment, Week } from '../_model/week'
import '../hours.css'

export const colour = (l: Level | string) => ({ '--lv': typeof l === 'string' ? l : l.color }) as CSSProperties

/** Space and Enter do what a press does, for a part that is a cell, an option or a tab and so no button of the design system. */
export const pressed = (act: () => void) => (e: KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); act() } }
/** Arrows, Home and End inside a group that is one Tab stop: the index they lead to; null for another key. */
export function moveIn(e: KeyboardEvent, at: number, count: number): number | null {
  const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? count - 1 : null
  if (to === null) return null
  e.preventDefault()
  return (to + count) % count
}

export function Lv({ level, word }: { level: Level; word?: string }) {
  return <span className="ads-lv" style={colour(level)}><i /><span className="nm">{word ?? level.name}</span></span>
}

/** 7 days × 24 hours in the colours of the levels, with "now". A screen reader hears `label`. */
export function WeekMini({ week, rest, levels, label, size = 'sm', now = null }: { week: Week; rest: string; levels: readonly Level[]; label: string; size?: 'sm' | 'lg'; now?: Moment | null }) {
  return (
    <span className={`ads-wmini ${size}`} role="img" aria-label={label} title={label}>
      {week.map((row, d) => <span key={d}>{row.map((k, h) => <i key={h} className={now?.day === d && now.hour === h ? 'now' : ''} style={{ ...colour(levelIn(levels, k || rest)), '--o': k ? '78%' : '20%' } as CSSProperties} />)}</span>)}
    </span>
  )
}
