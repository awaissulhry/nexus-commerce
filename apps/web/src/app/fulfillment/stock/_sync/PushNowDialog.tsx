'use client'

/**
 * Push now: the stock number of one listing, of the ticked rows, or of one product, asked once with the exact number. The
 * question and the answer both come from the server (`pushNowModel.ts` says how). It closes by itself when all it asked
 * about was queued; else it stays and names each listing that was not, with the reason.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Send } from 'lucide-react'
import { Banner, Modal, SummaryTable } from '@/design-system/components'
import { Button, Skeleton, Spinner } from '@/design-system/primitives'
import { postPushNow, readPushNow, readPushNowJob } from './syncPushApi'
import {
  going, jobDone, newlyLeft, notQueued, progressWords, pushNowButton, pushNowTitle, resultWords, stayCount, stayNames, staying,
  type PushNowJob, type PushNowPlan, type Stay,
} from './pushNowModel'
import css from './pushNow.module.css'

const SHOWN = 6
const POLL_MS = 600
/** Reads of the job that may fail in a row before the window says so (it goes on without the window). */
const MISSES = 8

export interface PushNowDialogProps {
  listingIds: readonly string[]
  /** What was pressed, in the words of the screen. */
  scope: string
  onClose: () => void
  /** After the press: the sentence for the page. `close` = the window has nothing new to say. */
  onDone: (words: string, close: boolean) => void
}

const Stays = ({ stays }: { stays: readonly Stay[] }) => (
  <ul className={css.stays}>{stays.map((s) => <li key={s.reason}><b>{s.reason}</b> <span>{stayNames(s)}</span></li>)}</ul>
)

export function PushNowDialog({ listingIds, scope, onClose, onDone }: PushNowDialogProps) {
  // The listings of the moment the window opened: the page behind it reads again meanwhile.
  const asked = useRef(listingIds).current
  const [plan, setPlan] = useState<PushNowPlan | null>(null)
  const [error, setError] = useState<{ title: string; text: string } | null>(null)
  const [sending, setSending] = useState(false)
  const [job, setJob] = useState<PushNowJob | null>(null)
  const open = useRef(true)
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])

  const count = useCallback(async () => {
    setError(null)
    try { setPlan(await readPushNow(asked)) } catch (e) { setError({ title: 'The numbers could not be read', text: e instanceof Error ? e.message : 'Try again.' }) }
  }, [asked])
  useEffect(() => { void count() }, [count])

  const send = async () => {
    if (!plan) return
    setSending(true); setError(null); setJob(null)
    let queuing = false
    try {
      // Every listing of the question goes along: one that may send by now is sent, and each is asked again under its lock.
      const id = await postPushNow(asked)
      queuing = true
      for (let missed = 0; open.current;) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
        const now = await readPushNowJob(id).catch(() => null)
        if (!now) { if (++missed >= MISSES) throw new Error('Nexus goes on in the background. Push health shows each listing.'); continue }
        missed = 0
        setJob(now)
        if (jobDone(now)) { setSending(false); onDone(resultWords(plan, now), newlyLeft(plan, now) === 0); return }
      }
    } catch (e) { setError({ title: queuing ? 'How far it is could not be read' : 'Nothing was queued', text: e instanceof Error ? e.message : 'Try again.' }); setSending(false) }
  }
  // Closed while it runs: the server goes on, and the page says so.
  const close = () => { if (sending) onDone('Nexus goes on queuing the stock numbers in the background.', true); else onClose() }

  const done = job && jobDone(job) ? job : null
  const stays = done && plan ? notQueued(plan, done) : plan ? staying(plan) : []
  const goes = plan ? going(plan, SHOWN) : null
  const nothing = plan?.totals.stock === 0
  return (
    <Modal
      open onClose={close} size="md" sheet initialFocus="dialog" busy={!plan && !error} subtitle={scope}
      title={done ? 'Push now' : pushNowTitle(plan)}
      footer={<>
        <Button className={css.steady} onClick={close}>{done || nothing || sending ? 'Close' : 'Cancel'}</Button>
        {!done && !nothing && (
          <Button variant="primary" onClick={() => void send()} aria-busy={sending || undefined} disabled={sending} heldReason={!plan ? (error ? 'The numbers could not be read.' : 'Reading the numbers first.') : null}>
            {sending ? <Spinner size={14} /> : <Send size={14} aria-hidden />}{plan ? pushNowButton(plan) : 'Send again'}
          </Button>
        )}
      </>}
    >
      <div className={css.stack}>
        {error && <Banner tone="danger" title={error.title} action={!plan ? <Button size="sm" onClick={() => void count()}>Try again</Button> : undefined}>{error.text}</Banner>}
        {!plan && !error && <><Skeleton height={34} /><Skeleton height={16} width="70%" /></>}
        {sending && <p role="status">Queuing: {progressWords(job)}. You can close this window: Nexus goes on.</p>}
        {done && plan && <Banner tone={done.succeeded > 0 ? 'info' : 'warning'} title={resultWords(plan, done)} />}
        {!done && goes && goes.rows.length > 0 && <>
          <SummaryTable label="The numbers that go" columns={['Listing', 'Sends', '']} align={['left', 'right', 'left']} widths={['58%', '20%', undefined]}
            rows={goes.rows.map((r) => ({ id: r.id, cells: [r.name, <b key="v" className={css.num}>{r.value.toLocaleString('en-GB')}</b>, <span key="w" className={css.muted}>{r.was}</span>] }))} />
          <p className={css.muted}>{goes.more > 0 && `And ${goes.more.toLocaleString('en-GB')} more. `}Only the stock number goes, not the price. The channel shows it in a few minutes.</p>
        </>}
        {stays.length > 0 && <Banner tone={done ? 'warning' : 'info'} title={done ? `${stayCount(stays).toLocaleString('en-GB')} not sent` : `${stayCount(stays).toLocaleString('en-GB')} ${stayCount(stays) === 1 ? 'stays' : 'stay'} behind`}><Stays stays={stays} /></Banner>}
      </div>
    </Modal>
  )
}
