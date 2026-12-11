/** A step's card title as the board draws it: a round number, then the words ("① Ship what is printed"). */
import type { ReactNode } from 'react'
import s from './endOfDay.module.css'

export function StepTitle({ n, children }: { n: number; children: ReactNode }) {
  return <span className={s.step}><span className={s.stepN} aria-hidden>{n}</span>{children}</span>
}
