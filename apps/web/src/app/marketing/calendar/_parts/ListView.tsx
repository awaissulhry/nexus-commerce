'use client'

/** The same dates as a list, day by day. On a phone this is the page. */
import { Fragment } from 'react'
import { Button } from '@/design-system/primitives'
import { EmptyState } from '@/design-system/components'
import Link from '@/lib/workspaces/Link'
import type { DayAnswer, Entry } from '../_lib/answers'
import { byDay, dayWords, lastDay, progress, spanWords } from '../_lib/days'
import { kindOf } from './kinds'
import s from './list.module.css'

export function ListView({ entries, from, until, today, daily, picked, narrow, onEntry }: { entries: readonly Entry[]; from: string; until: string; today: string; daily: DayAnswer | null; picked: string | null; narrow?: boolean; onEntry: (e: Entry, d: string) => void }) {
  const days = byDay(entries, from, until)
  if (from <= today && today <= until && !days.some((d) => d.day === today)) days.push({ day: today, entries: [] })
  days.sort((a, b) => a.day.localeCompare(b.day))
  if (!days.length) return <div className={s.list}><EmptyState title={from === until ? 'Nothing on this day' : 'Nothing in these days'} description="Another kind or another day can have dates." /></div>
  return (
    <div className={narrow ? `${s.list} ${s.phone}` : s.list} role="list" aria-label="Dates">
      {days.map((d) => (
        <Fragment key={d.day}>
          <h2 className={s.day}>{dayWords(d.day)}{d.day === today && <b>Today</b>}{d.day === daily?.day && daily.lines.length > 0 && <small>{narrow ? daily.lines[0].words : daily.lines.map((l) => l.words).join(' · ')}</small>}</h2>
          {d.entries.length === 0 && <p className={s.nothing}>Nothing on this day.</p>}
          {d.entries.map((e) => {
            const k = kindOf(e.kind), Icon = k.icon, runs = !!e.until && e.from <= today && lastDay(e) >= today
            return (
              <div key={e.id} role="listitem" className={s.row} data-kind={e.kind} data-tone={e.tone ?? undefined} data-picked={picked === e.id || undefined} data-done={e.own?.done || undefined}>
                <span className={s.kind}><Icon size={14} aria-hidden />{k.one}</span>
                <Button variant="quiet" className={s.what} onClick={() => onEntry(e, d.day)}><b>{e.title}</b><small>{e.detail}</small></Button>
                <span className={s.when}>{e.until ? spanWords(e) : e.tone === 'late' ? `due ${dayWords(e.from)}` : dayWords(e.from)}<small>{runs ? progress(e, today, today) : progress({ from: e.from, until: null }, d.day, today)}</small></span>
                {e.owner ? <Button size={narrow ? undefined : 'sm'} touch={narrow} asChild><Link href={e.owner.href}>{e.owner.label}</Link></Button> : <span />}
              </div>
            )
          })}
        </Fragment>
      ))}
    </div>
  )
}
