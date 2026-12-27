/** A white box with a small title line, as on the Insights pages. */
import type { ReactNode } from 'react'
import s from './box.module.css'

export function Box({ title, sub, action, children, flush }: { title: string; sub?: ReactNode; action?: ReactNode; children: ReactNode; /** No room around the content: rows from edge to edge. */ flush?: boolean }) {
  return (
    <section className={s.box} aria-label={title}>
      <header className={s.head}><h2 className={s.title}>{title}</h2>{sub && <span className={s.sub}>{sub}</span>}{action && <span className={s.action}>{action}</span>}</header>
      <div className={flush ? s.flush : s.body}>{children}</div>
    </section>
  )
}
