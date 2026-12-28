'use client'

/** "Move …?": the old and the new days, what it does (from the server, before anything is changed), one yes. */
import { useEffect, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { DateField, Modal } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'
import { send } from '../../../insights/_lib/api'
import type { Entry, MoveAnswer } from '../_lib/answers'
import { between, dayWords, lastDay, movedTo } from '../_lib/days'
import s from './calendar.module.css'

export function MoveWindow({ entry, days, today, touch, onClose, onYes }: { entry: Entry; days: number; today: string; touch: boolean; onClose: () => void; onYes: (from: string, until: string | null) => void }) {
  const [to, setTo] = useState(() => movedTo(entry, days).from)
  const runs = entry.kind === 'sale' && entry.from <= today
  const next = movedTo(entry, between(entry.from, to))
  const [answer, setAnswer] = useState<{ to: string; question: MoveAnswer['question']; error: string | null } | null>(null)
  const same = to === entry.from
  useEffect(() => {
    if (same) return
    let gone = false
    void send<MoveAnswer>('POST', '/calendar/move', { id: entry.id, from: next.from, until: next.until }).then((a) => { if (!gone) setAnswer({ to, question: a.data?.question, error: a.data === null ? a.error : a.data.question ? null : a.data.words ?? null }) })
    return () => { gone = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one question for each day that is chosen
  }, [to, entry.id])
  const ready = answer?.to === to ? answer : null, size = touch ? undefined : 'sm' as const
  const span = (from: string, until: string | null) => `${dayWords(from)}${until ? ` – ${dayWords(until)}` : ''}`
  return (
    <Modal open onClose={onClose} size="md" sheet title={`Move “${entry.title}”?`} footer={(
      <><Button size={size} touch={touch} onClick={onClose}>No, leave it</Button><Button size={size} touch={touch} variant="primary" heldReason={same ? 'Pick another day' : !ready ? 'It is worked out what this does…' : ready.error} onClick={() => onYes(next.from, next.until)}>Yes, move it</Button></>
    )}>
      <div className={s.ask}>
        <p className={s.askDays}><span>{span(entry.from, entry.until)}</span><ArrowRight size={15} aria-label="to" /><b>{runs ? span(entry.from, next.until) : span(next.from, next.until)}</b></p>
        <span className={s.askField}>{runs ? 'Last day' : 'First day'}<DateField size={size} ariaLabel={runs ? 'Last day' : 'First day'} clearable={false} min={entry.kind === 'sale' || entry.kind === 'price' ? today : undefined} value={runs ? lastDay(next) : to} onChange={(v) => { if (v) setTo(runs ? movedTo(entry, between(lastDay(entry), v)).from : v) }} /></span>
        {same ? null : !ready ? <Skeleton height={42} /> : ready.error ? <p className={s.askWarn} role="alert">{ready.error}</p> : (
          <ul>{ready.question!.words.slice(entry.kind === 'sale' && !runs ? 1 : 0).map((w) => <li key={w}>{w}</li>)}{ready.question!.warnings.map((w) => <li key={w} className={s.askWarn}>{w}</li>)}</ul>
        )}
      </div>
    </Modal>
  )
}
