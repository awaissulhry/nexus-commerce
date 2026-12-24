'use client'

/** "All is well": thank you, and the link to a public review — the same one that an unhappy buyer gets. Only a press is recorded. */
import { useState } from 'react'
import { Check, ExternalLink, Heart, Star } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { fill } from '../../../_outside/buyerWords'
import { Goods } from '../../../_outside/Goods'
import { BUYER_LANGS, type Lang } from '../../../_outside/languages'
import { OutsideFrame, type Seller } from '../../../_outside/OutsideFrame'
import { useBuyerLang } from '../../../_outside/useBuyerLang'
import { CHANNEL, sayHappy, type AnswerPage } from '../answers'
import s from '../../../_outside/outside.module.css'

export function Thanks({ lang: first, seller, token, page }: { lang: Lang; seller: Seller | null; token: string; page: AnswerPage }) {
  const { lang, setLang, w } = useBuyerLang(first)
  const [told, setTold] = useState<'busy' | 'yes' | 'failed' | null>(null)
  const h = w.happy
  const tell = async () => { setTold('busy'); setTold((await sayHappy(token)) ? 'yes' : 'failed') }
  return (
    <OutsideFrame who={seller} lang={lang} langs={BUYER_LANGS} onLang={setLang} tone="green" icon={<Heart size={24} />} title={h.title} sub={h.sub} ask={{ words: w.ask, button: w.write }}>
      {page.goods.length > 0 && <section className={s.block} aria-label={h.order}><Goods goods={page.goods} w={w} /></section>}
      {page.reviewUrl ? (
        <section className={`${s.block} ${s.pad} ${s.form}`}>
          <div><h2 className={s.h}>{h.more}</h2><p className={s.quiet}>{h.moreS}</p></div>
          <Button asChild variant="primary" size="lg" touch className={s.big}><a href={page.reviewUrl} target="_blank" rel="noopener noreferrer" onClick={() => void sayHappy(token)}><Star size={16} aria-hidden /> {h.button} <ExternalLink size={14} aria-hidden /></a></Button>
        </section>
      ) : page.channelAsks ? (
        <section className={`${s.block} ${s.pad}`}><p className={s.quiet}>{fill(h.channel, { channel: CHANNEL[page.channelAsks] })}</p></section>
      ) : told === 'yes' ? <p className={`${s.quiet} ${s.middle}`} role="status"><Check size={15} className={s.yes} aria-hidden /> {h.told}</p> : (
        <><Button variant="primary" size="lg" touch className={s.big} heldReason={told === 'busy' ? w.unhappy.sending : null} onClick={() => void tell()}><Heart size={16} aria-hidden /> {h.tell}</Button>{told === 'failed' && <p className={`${s.quiet} ${s.middle}`} role="alert">{w.mails.failed}</p>}</>
      )}
      <p className={`${s.quiet} ${s.middle}`}>{h.later}</p>
    </OutsideFrame>
  )
}
