/**
 * Three columns that fill the screen — list, work, facts — each scrolls alone. On a phone one of them is on the screen
 * (`step`), and the page's own Back leads out of it. The last column can be put away (`endOpen`).
 */
import type { ReactNode } from 'react'
import s from './columnsFrame.module.css'

export interface ColumnsFrameProps {
  start: ReactNode
  main: ReactNode
  end: ReactNode
  /** Phone: which column is on the screen. */
  step: 'start' | 'main' | 'end'
  endOpen: boolean
  labels: { start: string; main: string; end: string }
}

export function ColumnsFrame({ start, main, end, step, endOpen, labels }: ColumnsFrameProps) {
  return (
    <div className={s.desk} data-step={step} data-end={endOpen ? '' : undefined}>
      <section className={s.start} aria-label={labels.start}>{start}</section>
      <section className={s.main} aria-label={labels.main}>{main}</section>
      <aside className={s.end} aria-label={labels.end}>{end}</aside>
    </div>
  )
}
