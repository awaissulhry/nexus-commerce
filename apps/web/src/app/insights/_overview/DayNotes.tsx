'use client'

/** Short words above a day chart, each with a thin line down to its day. The left and right edges are those of `PerformanceGraph`. */
import type { CSSProperties, ReactNode } from 'react'
import type { DayNote } from '../_lib/answers'
import { placeNotes, type chartPoints } from '../_lib/model'
import { dayWords } from '../_lib/words'
import s from './dayNotes.module.css'

const LEFT = 46, RIGHT = 54

export function DayNotes({ notes, chart, width, height, children }: { notes: readonly DayNote[]; chart: ReturnType<typeof chartPoints>; width: number; height: number; children: ReactNode }) {
  const placed = width > LEFT + RIGHT ? placeNotes(notes, chart.points, chart.by, width - LEFT - RIGHT) : []
  return (
    <div className={s.root} data-lanes={placed.some((n) => n.lane === 1) ? 2 : placed.length ? 1 : 0} style={{ '--n-height': `${height}px` } as CSSProperties}>
      <ul className={s.notes} aria-label="Notes on days">
        {placed.map((n, i) => (
          <li key={n.id ?? `${n.day}${n.text}${i}`} className={s.note} data-lane={n.lane ?? 'none'} data-side={n.side} style={{ '--n-at': (n.index + 0.5) / chart.points.length } as CSSProperties} title={`${dayWords(n.day)}: ${n.words}${n.by ? ` (${n.by})` : ''}`}>
            <span className={s.stem} aria-hidden />
            <span className={n.lane === null ? 'nds-vh' : s.words}><b>{dayWords(n.day)}</b> {n.words}</span>
          </li>
        ))}
      </ul>
      {children}
    </div>
  )
}
