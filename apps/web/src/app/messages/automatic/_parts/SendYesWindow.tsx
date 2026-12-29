'use client'

/**
 * Messages › Automatic — before "Sends by itself": an owner READS the last messages Nexus really wrote, ticks the kinds that may go to buyers
 * without a press, and says how many a day at most. Then the rules of it in plain words, and one yes. What was changed since the window opened is
 * read again, never taken as read.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import type { SendAsk, SendAskDraft, SendAskKind } from '@nexus/shared/messages'
import { Banner, Listbox, Modal } from '@/design-system/components'
import { Button, Checkbox, Skeleton, Tag } from '@/design-system/primitives'
import { rowTime } from '../../_lib/timeWords'
import { ChannelMark } from '../../_parts/ChannelMark'
import { mostChoices, plural, promises, startTicks, yesHeld } from './automaticModel'
import type { Automatic } from './useAutomatic'
import s from './sendYes.module.css'

export function SendYesWindow({ page, narrow, onClose }: { page: Pick<Automatic, 'readAsk' | 'letGo' | 'busy'>; narrow: boolean; onClose: () => void }) {
  const { readAsk, letGo, busy } = page
  const [ask, setAsk] = useState<SendAsk | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [most, setMost] = useState(10)
  const [problem, setProblem] = useState<string | null>(null)
  const load = useCallback(async (first: boolean) => {
    const answer = await readAsk()
    if (!answer.data) { setProblem(answer.error); return }
    setAsk(answer.data)
    // A message that changed is not read any more: its tick goes.
    setTicked(startTicks(answer.data))
    if (first) setMost(answer.data.most)
  }, [readAsk])
  useEffect(() => { void load(true) }, [load])
  const now = ask ? new Date(ask.readAt) : new Date()
  const flip = (id: string, on: boolean) => setTicked((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next })
  const yes = async () => {
    setProblem(null)
    const answer = await letGo({ kinds: ask!.kinds.filter((kind) => ticked.has(kind.id)).map(({ id, stamp }) => ({ id, stamp })), most, readAt: ask!.readAt })
    if (!answer) { onClose(); return }
    setProblem(answer.error)
    if (answer.old) await load(false)
  }
  return (
    <Modal open onClose={onClose} size="lg" initialFocus="dialog" title="Let messages go to buyers by themselves?" subtitle="Read the last messages that Nexus wrote. Then tick the ones that may go without a press."
      footer={<><Button touch={narrow} onClick={onClose}>No, drafts first</Button><Button touch={narrow} variant="primary" heldReason={busy === 'mode' ? 'One moment…' : yesHeld(ask, ticked)} onClick={() => void yes()}>Yes, let them go</Button></>}>
      <div className={s.body}>
        {problem && <Banner tone="danger" title="Nothing goes by itself yet.">{problem}</Banner>}
        {!ask ? !problem && <Skeleton height={320} radius={8} /> : (
          <>
            {ask.held && <Banner tone="warning" title="Not yet.">{ask.held}</Banner>}
            {ask.kinds.map((kind) => <Kind key={kind.id} kind={kind} on={ticked.has(kind.id)} now={now} narrow={narrow} onFlip={(on) => flip(kind.id, on)} />)}
            {ask.kinds.length > 0 && <>
              <div className={s.most}><span>At most</span><Listbox size={narrow ? 'md' : 'sm'} ariaLabel="At most in one day" width={84} value={String(most)} onChange={(value) => setMost(Number(value))} options={mostChoices(most, ask.mostEver)} /><span>messages a day, all kinds together. What is over it stays a draft.</span></div>
              <h3><ShieldCheck size={15} aria-hidden />What Nexus keeps to</h3>
              <ul className={s.rules}>{promises(ask).map((line) => <li key={line}><Check size={15} aria-hidden /><span>{line}</span></li>)}</ul>
            </>}
          </>
        )}
      </div>
    </Modal>
  )
}

/** One kind of message: the tick, what people did with its drafts, and the drafts themselves. The newest one stands open. */
function Kind({ kind, on, now, narrow, onFlip }: { kind: SendAskKind; on: boolean; now: Date; narrow: boolean; onFlip: (on: boolean) => void }) {
  const [all, setAll] = useState(false)
  const shut = kind.channels.filter((channel) => !channel.open).map((channel) => channel.name)
  const shown = all ? kind.drafts : kind.drafts.slice(0, 1)
  return (
    <section className={s.kind} aria-label={kind.name} data-on={on ? '' : undefined}>
      <Checkbox checked={on} disabled={!!kind.held} onChange={(event) => onFlip(event.target.checked)} label={<span className={s.name}>{kind.name} may go by itself</span>} />
      {kind.held && <p className={s.held}>{kind.held}</p>}
      <p>{plural(kind.week, 'message')} in the last 7 days. Of the last 30 days: {kind.sent} sent as they were, {kind.changed} changed by a person first, {kind.stopped} stopped.</p>
      <p>{kind.hours}.{shut.length > 0 && <> Answers are off for {shut.join(', ')}: there it stays a draft.</>}</p>
      {shown.map((draft) => <Draft key={draft.id} draft={draft} now={now} />)}
      {kind.drafts.length > 1 && <span><Button size="sm" touch={narrow} variant="quiet" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show only the newest' : `Read ${plural(kind.drafts.length - 1, 'more message', 'more messages')}`}</Button></span>}
    </section>
  )
}

function Draft({ draft, now }: { draft: SendAskDraft; now: Date }) {
  return (
    <article className={s.draft} aria-label={`Message to ${draft.buyer}`}>
      <header><b>{draft.buyer}</b><ChannelMark channel={draft.channel} market={draft.marketplace} />{draft.product && <span>{draft.product}</span>}<span>{rowTime(draft.at, now)}</span><Tag tone={draft.tone}>{draft.end}</Tag></header>
      <p className={s.text}>{draft.text}</p>
      {draft.textEn && <p className={s.english}>{draft.textEn}</p>}
      <small>{draft.language}{draft.textEn ? ', with the English below it' : ''}</small>
    </article>
  )
}
