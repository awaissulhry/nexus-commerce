'use client'

/**
 * Orders that a channel sent and Nexus could not take in. They stand in no list, so they are said here, red, above everything: the
 * reason, the order on its channel, "Try again" (Nexus asks the channel once more, now) and "I did it by hand". Nexus asks by
 * itself too: when the order is in, its card leaves (POST /api/orders/not-taken/:id/again and /by-hand).
 */
import { useState } from 'react'
import { ExternalLink, RotateCcw } from 'lucide-react'
import { durationWords } from '@nexus/shared/message-clock'
import type { NotTakenRow } from '@nexus/shared/orders'
import { Banner, Modal, useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { againNotTaken, byHandNotTaken } from '../_window/acts'
import s from './not-taken.module.css'

/** So many stand open; the others follow one press. */
export const SHOWN = 2

/** "Waits 3 h · read 4 times · Nexus asks again in 20 min". Pure. */
export function waitWords(row: Pick<NotTakenRow, 'since' | 'times' | 'nextTryAt'>, now: Date): string {
  const waits = now.getTime() - Date.parse(row.since), next = row.nextTryAt ? Date.parse(row.nextTryAt) - now.getTime() : null
  return [
    waits < 60_000 ? 'New' : `Waits ${durationWords(waits)}`, row.times > 1 && `read ${row.times} times`,
    next !== null && (next < 60_000 ? 'Nexus asks again in a moment' : `Nexus asks again in ${durationWords(next)}`),
  ].filter(Boolean).join(' · ')
}

export function NotTaken({ rows, now, narrow, held, onChanged }: { rows: readonly NotTakenRow[]; now: Date; narrow: boolean; held: string | null; onChanged: () => void }) {
  const { toast } = useToast()
  const [all, setAll] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [ask, setAsk] = useState<NotTakenRow | null>(null)
  if (!rows.length) return null
  const size = narrow ? 'md' as const : 'sm' as const
  const shown = all ? rows : rows.slice(0, SHOWN)
  const heldNow = held ?? (busy ? 'Working…' : null)

  const again = async (row: NotTakenRow) => {
    setBusy(row.id)
    const answer = await againNotTaken(row.id)
    setBusy(null)
    if (answer.error) toast(answer.error, answer.code === 'CLOSED' ? 'info' : 'danger', { duration: 8_000 })
    else if (answer.data) toast(answer.data.words, answer.data.state === 'IN' ? 'success' : 'warning', { duration: 8_000 })
    onChanged()
  }
  const byHand = async (row: NotTakenRow) => {
    setBusy(row.id)
    const wrong = await byHandNotTaken(row.id)
    setBusy(null)
    setAsk(null)
    if (wrong) toast(wrong, 'danger', { duration: 8_000 })
    else toast('Written down with your name. Nexus stops asking for it.', 'success', { duration: 6_000 })
    onChanged()
  }

  return (
    <section className={s.list} aria-label="Orders that Nexus could not read">
      {shown.map((row) => (
        <Banner key={row.id} tone="danger" title={row.title}>
          <span className={s.words}>{row.why}{row.account && ` It came from ${row.account}.`}</span>
          <span className={s.wait}>{waitWords(row, now)}</span>
          <span className={s.btns}>
            <Button size={size} touch={narrow} variant="primary" heldReason={heldNow} onClick={() => void again(row)}><RotateCcw size={14} aria-hidden /> {busy === row.id ? 'Trying…' : 'Try again'}</Button>
            <Button size={size} touch={narrow} heldReason={heldNow} onClick={() => setAsk(row)}>I did it by hand</Button>
            {row.link && <Button size={size} touch={narrow} variant="link" asChild><a href={row.link.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /> {row.link.words}</a></Button>}
          </span>
        </Banner>
      ))}
      {rows.length > SHOWN && <span className={s.more}><Button size={size} touch={narrow} variant="link" onClick={() => setAll(!all)}>{all ? 'Show less' : `and ${rows.length - SHOWN} more that Nexus could not read`}</Button></span>}
      {ask && (
        <Modal open onClose={() => { if (!busy) setAsk(null) }} size="md" title={ask.number ? `Did you do order ${ask.number} by hand?` : 'Did you do this order by hand?'} subtitle={`${ask.channelName} sent it, and it is not in Nexus.`}
          footer={<>
            <Button data-autofocus heldReason={busy ? 'Working…' : null} onClick={() => setAsk(null)}>Not yet</Button>
            <Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={() => void byHand(ask)}>Yes, I did it</Button>
          </>}>
          <Banner tone="info" title="What happens then">
            Nexus stops asking {ask.channelName} for it and keeps your name. The order does not come into Nexus: its parcel, its stock and its invoice are yours to do.
          </Banner>
        </Modal>
      )}
    </section>
  )
}
