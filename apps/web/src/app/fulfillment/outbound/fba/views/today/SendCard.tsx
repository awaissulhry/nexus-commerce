'use client'

/**
 * One send that waits for a person, on Today's "Needs you" (easy send slice 7): where it goes, why it waits and one button
 * that opens the send's window. Nothing is sent, booked or marked from here.
 */
import { AlertTriangle } from 'lucide-react'

import { Button, Pill } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'

import type { SendView } from './todayModel'
import s from './today.module.css'

export function SendCard({ view, phone }: { view: SendView; phone: boolean }) {
  return (
    <article className={s.card} data-tone={view.tone} data-fba-send={view.id} aria-labelledby={`fba-send-${view.id}`}>
      <div className={s.rowTop}>
        <div className={s.titleBlock}>
          <Link id={`fba-send-${view.id}`} className={s.cardTitle} href={view.href}>{view.title}</Link>
          <span className={s.sub}>{view.sub}</span>
        </div>
        <Pill tone={view.tone} dot>{view.pill}</Pill>
      </div>
      <p className={s.flag}><AlertTriangle size={15} aria-hidden /> <span>{view.flag}</span></p>
      <div className={s.actions}>
        <Button size="sm" touch={phone} asChild><Link href={view.href}>{view.action}</Link></Button>
      </div>
    </article>
  )
}
