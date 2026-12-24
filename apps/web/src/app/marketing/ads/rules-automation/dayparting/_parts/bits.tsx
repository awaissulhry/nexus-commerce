/** The small pieces every part of the Hourly bids pages draws: a level with its colour and name, and a week as a picture. */
import type { CSSProperties } from 'react'
import { levelIn, type Level } from '../_model/levels'
import type { Moment, Week } from '../_model/week'
import '../hours.css'

export const colour = (l: Level | string) => ({ '--lv': typeof l === 'string' ? l : l.color }) as CSSProperties

export function Lv({ level, word }: { level: Level; word?: string }) {
  return <span className="ads-lv" style={colour(level)}><i />{word ?? level.name}</span>
}

/** 7 days × 24 hours in the colours of the levels, with "now". A screen reader hears `label`. */
export function WeekMini({ week, rest, levels, label, size = 'sm', now = null }: { week: Week; rest: string; levels: readonly Level[]; label: string; size?: 'sm' | 'lg'; now?: Moment | null }) {
  return (
    <span className={`ads-wmini ${size}`} role="img" aria-label={label} title={label}>
      {week.map((row, d) => <span key={d}>{row.map((k, h) => <i key={h} className={now?.day === d && now.hour === h ? 'now' : ''} style={{ ...colour(levelIn(levels, k || rest)), '--o': k ? '78%' : '20%' } as CSSProperties} />)}</span>)}
    </span>
  )
}
