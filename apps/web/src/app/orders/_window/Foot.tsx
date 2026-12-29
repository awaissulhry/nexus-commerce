/**
 * The foot of a small window of an order. What went wrong stands left of the buttons until the next press: it is seen wherever the
 * window was scrolled to, the buttons stay where they were pressed (`_shared/foot-stays`), and what was typed stays.
 */
import { Children, type ReactNode } from 'react'
import { useFootStays } from '../../_shared/foot-stays/footStays'
import s from './windows.module.css'

export function Foot({ problem, children }: { problem?: ReactNode; children: ReactNode }) {
  const own = useFootStays<HTMLParagraphElement>(typeof problem === 'string' ? problem : !!problem)
  return <><p ref={own} className={s.wrong} data-line={Children.count(children) > 2 ? '' : undefined} role="alert">{problem}</p>{children}</>
}
