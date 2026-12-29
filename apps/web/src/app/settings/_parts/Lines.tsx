'use client'

/** A list of things in Settings (keys, webhooks, words, families …): name and state, the facts, the buttons. On a phone they stand under each other. */
import type { ReactNode } from 'react'
import p from './parts.module.css'

export const Lines = ({ label, children }: { label: string; children: ReactNode }) => <ul className={p.list} aria-label={label}>{children}</ul>
export function Line({ name, state, sub, facts, quiet, open, id, children }: { name: ReactNode; state?: ReactNode; sub?: ReactNode; facts?: ReactNode; /** It works no more. */ quiet?: boolean; open?: boolean; id?: string; /** The buttons. */ children?: ReactNode }) {
  return (
    <li className={quiet ? `${p.line} ${p.quiet}` : p.line} data-open={open || undefined} id={id}>
      <span className={p.name}><span className={p.top}>{name} {state}</span>{sub && <span className={p.sub}>{sub}</span>}</span>
      <span className={p.facts}>{facts}</span>
      <span className={p.verbs}>{children}</span>
    </li>
  )
}
export { p as partStyles }
