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
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { UndoWords } from '../../insights/_parts/UndoWords'
import { againNotTaken, byHandNotTaken, undoByHand } from '../_window/acts'
import { Foot } from '../_window/Foot'
import { openOrder } from '../_window/orderDoor'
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
  const [ask, setAsked] = useState<NotTakenRow | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const setAsk = (row: NotTakenRow | null) => { setProblem(null); setAsked(row) }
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
    setBusy(row.id); setProblem(null)
    const wrong = await byHandNotTaken(row.id)
    setBusy(null)
    if (wrong) { setProblem(wrong); onChanged(); return }
    setAsk(null)
    toast(<UndoWords words="Written down with your name. Nexus stops asking for it." undo={async () => { const back = await undoByHand(row.id); onChanged(); return back }} after="It waits again, and Nexus asks for it." />, 'success', { duration: 10_000 })
    onChanged()
  }

  const buttons = (row: NotTakenRow) => (
    <span className={s.btns}>
      {(row.link || row.orderId) && <span className={s.links}>
        {row.link && <Button size={size} touch={narrow} variant="link" asChild><a href={row.link.url} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /> {row.link.words}</a></Button>}
        {row.orderId && <Button size={size} touch={narrow} variant="link" onClick={() => openOrder(row.orderId!)}>Open the order</Button>}
      </span>}
      <Button size={size} touch={narrow} heldReason={heldNow} onClick={() => setAsk(row)}>I did it by hand</Button>
      {/* Without a number there is nothing to ask the channel for. */}
      {row.number && <Button size={size} touch={narrow} variant="primary" heldReason={heldNow} onClick={() => void again(row)}><RotateCcw size={14} aria-hidden /> <SteadyWords now={busy === row.id ? 'Trying…' : 'Try again'} all={['Try again', 'Trying…']} /></Button>}
    </span>
  )

  return (
    <section className={s.list} aria-label="Orders that Nexus could not read">
      <div className={s.rows} data-all={all ? '' : undefined}>
        {shown.map((row) => (
          <Banner key={row.id} tone="danger" title={row.title} action={narrow ? undefined : buttons(row)}>
            <span className={s.words}>{row.why}{row.account && ` It came from ${row.account}.`}</span> <span className={s.wait}>{waitWords(row, now)}</span>
            {narrow && buttons(row)}
          </Banner>
        ))}
      </div>
      {rows.length > SHOWN && <span className={s.more}><Button size={size} touch={narrow} variant="link" onClick={() => setAll(!all)}>{all ? 'Show less' : `and ${rows.length - SHOWN} more that Nexus could not read`}</Button></span>}
      {ask && (
        <Modal open onClose={() => { if (!busy) setAsk(null) }} size="md" sheet title={ask.number ? `Did you do order ${ask.number} by hand?` : 'Did you do this order by hand?'} subtitle={ask.orderId ? `It is in Nexus, but not as ${ask.channelName} has it now.` : `${ask.channelName} sent it, and it is not in Nexus.`}
          footer={<Foot problem={problem}>
            <Button data-autofocus heldReason={busy ? 'Working…' : null} onClick={() => setAsk(null)}>Not yet</Button>
            <Button variant="primary" heldReason={busy ? 'Working…' : null} onClick={() => void byHand(ask)}>Yes, I did it</Button>
          </Foot>}>
          <Banner tone="info" title="What happens then">
            Nexus stops asking {ask.channelName} for it and keeps your name. {ask.orderId ? 'The order stays in Nexus as it is now: what is missing is yours to do.' : 'The order does not come into Nexus: its parcel, its stock and its invoice are yours to do.'}
          </Banner>
        </Modal>
      )}
    </section>
  )
}
