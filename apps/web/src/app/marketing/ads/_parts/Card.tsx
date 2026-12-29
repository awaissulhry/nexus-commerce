/** The card a new page of Nexus Advertising is built of. `step`: its number on a page that makes one thing; a tick once it is done. */
import type { ReactNode } from 'react'
import './parts.css'

export interface CardProps { step?: number; done?: boolean; title: ReactNode; sub?: ReactNode; right?: ReactNode; id?: string; children?: ReactNode }

export function Card({ step, done, title, sub, right, id, children }: CardProps) {
  return (
    <div className="ads-card" id={id}>
      <div className="hd">
        {step != null && <span className={done ? 'ads-step done' : 'ads-step'} aria-hidden>{done ? '✓' : step}</span>}
        <div className="t"><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
        {right}
      </div>
      {children}
    </div>
  )
}
