'use client'

/** "Who changed what" beside a channel: the last changes that touch it, each with Undo, or with the reason why there is none. */
import { Undo2 } from 'lucide-react'
import { ChangeValue } from '@/design-system/grid'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { query, useRead } from '../_lib/api'
import { historyHref } from '../_lib/channelsRoutes'
import type { HistoryPage } from '../_lib/types'
import { changeLine, dayWords, clock } from '../_lib/words'
import { useUndoChange } from '../_parts/UndoAsk'
import s from './problems.module.css'

const SHOWN = 5
export function WhoChanged({ channel, accountId, onDone, onFailed, onChanged }: { channel: string; accountId: string; onDone: (words: string) => void; onFailed: (words: string) => void; onChanged: () => void }) {
  const read = useRead<HistoryPage>(query('/change-history', { channel, account: accountId, pageSize: SHOWN }), 60_000)
  const turn = useUndoChange({ onDone: (_id, words) => { onDone(words); void read.reload(); onChanged() }, onFailed: (words) => { if (words) onFailed(words); void read.reload() } })
  const now = new Date()
  return (
    <section className={s.card} aria-label="Last changes on this channel">
      <header className={s.cardHead}><h3>Who changed what</h3><Link className={s.link} href={query(historyHref, { channel })}>All changes</Link></header>
      {read.loading && !read.error && <Skeleton height={140} />}
      {read.error && <p className={s.note}>{read.error}</p>}
      {read.data?.rows.length === 0 && <p className={s.note}>Nobody changed anything yet.</p>}
      {read.data?.rows.map((r) => {
        const at = new Date(r.at), day = dayWords(at, now)
        return (
          <div key={r.id} className={s.changeRow}>
            <span className={s.changeTop}><b title={r.who.name}>{r.who.name}</b> <span className={s.muted}>{day === 'Today' ? clock(at) : day}</span></span>
            <span className={s.changeWhat}>{[r.title, r.detail].filter(Boolean).join(' · ')}</span>
            {r.changes[0].from !== null || r.changes[0].to !== null ? <ChangeValue changes={r.changes.slice(0, 1).map(changeLine)} more={r.changes.length - 1 || undefined} /> : <span>{r.changes[0].label}</span>}
            {r.undo.can ? <span className={s.changeUndo}><Button size="sm" heldReason={turn.busy === r.id ? 'One moment' : null} onClick={() => void turn.undo(r.id)}><Undo2 size={12} aria-hidden /> {r.undo.label ?? 'Undo'}</Button></span>
              : r.undo.done ? <span className={s.changeUndo}><Tag tone="success">Undone</Tag></span> : r.undo.words && <span className={s.muted}>{r.undo.words.startsWith('No Undo') ? '' : 'No Undo: '}{r.undo.words}</span>}
          </div>
        )
      })}
      {turn.window}
    </section>
  )
}
