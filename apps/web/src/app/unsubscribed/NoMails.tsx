'use client'

/** "You get no more review mails": it is done already; what still comes; and one press when it was a mistake. */
import { useState } from 'react'
import { Check, MailCheck, MailQuestion, MailX, Undo2, X } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Spinner } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { BUYER_LANGS, type Lang } from '../_outside/languages'
import { OutsideFrame, type Seller } from '../_outside/OutsideFrame'
import { useBuyerLang } from '../_outside/useBuyerLang'
import s from '../_outside/outside.module.css'

export interface NoMailsProps { lang: Lang; seller: Seller | null; failed: boolean; /** Names the one record of the list; without it nothing can be taken back here. */ ticket: string | null; address: string | null; /** False: it was taken back before. */ off: boolean }

export function NoMails({ lang: first, seller, failed, ticket, address, off }: NoMailsProps) {
  const { lang, setLang, w } = useBuyerLang(first)
  const m = w.mails
  const [state, setState] = useState<'off' | 'busy' | 'back' | 'failed'>(off ? 'off' : 'back')
  const frame = { who: seller, lang, langs: BUYER_LANGS, onLang: setLang, ask: { words: w.ask, button: w.write } }
  if (failed) return <OutsideFrame {...frame} tone="amber" icon={<MailQuestion size={24} />} title={m.offTitle} sub={m.offS} />
  const undo = async () => {
    setState('busy')
    const done = await fetch(`${getBackendUrl()}/api/r/mails/${encodeURIComponent(ticket ?? '')}`, { method: 'POST' }).catch(() => null)
    setState(done?.ok ? 'back' : 'failed')
  }
  const back = state === 'back'
  return (
    <OutsideFrame {...frame} says={back ? 'back' : 'off'} tone={back ? 'blue' : 'green'} icon={back ? <MailCheck size={24} /> : <MailX size={24} />} title={back ? m.back : m.title} sub={back ? m.backS : m.sub}>
      {address && <p className={s.quiet}>{m.all} <b>{address}</b></p>}
      <section className={`${s.block} ${s.pad}`}>
        <ul className={s.lines}>
          <li>{back ? <><Check size={17} className={s.yes} aria-hidden /><span>{m.no1}</span></> : <><X size={17} className={s.no} aria-hidden /><span><s>{m.no1}</s></span></>}</li>
          <li><Check size={17} className={s.yes} aria-hidden /><span>{m.yes1}</span></li>
          <li><Check size={17} className={s.yes} aria-hidden /><span>{m.yes2}</span></li>
        </ul>
      </section>
      {state === 'failed' && <Banner tone="danger">{m.failed}</Banner>}
      {ticket && !back && <Button size="lg" touch className={s.big} heldReason={state === 'busy' ? m.undo : null} onClick={() => void undo()}>{state === 'busy' ? <Spinner size={16} /> : <Undo2 size={16} aria-hidden />} {m.undo}</Button>}
    </OutsideFrame>
  )
}
