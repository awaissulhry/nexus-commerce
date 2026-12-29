'use client'
import { MailX, RotateCw, TriangleAlert } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { BUYER_LANGS, type Lang } from '../../_outside/languages'
import { OutsideFrame } from '../../_outside/OutsideFrame'
import { useBuyerLang } from '../../_outside/useBuyerLang'
import s from '../../_outside/outside.module.css'

/** The link is not known (or the server does not answer): no shop is named, because we do not know whose link it is. */
export function NoAnswerPage({ lang: first, down }: { lang: Lang; down: boolean }) {
  const { lang, setLang, w } = useBuyerLang(first)
  return (
    <OutsideFrame who={null} lang={lang} langs={BUYER_LANGS} onLang={setLang} tone={down ? 'amber' : 'plain'} icon={down ? <TriangleAlert size={24} /> : <MailX size={24} />} title={down ? w.down : w.linkOff} sub={down ? w.downS : w.linkOffS0}>
      {down && <Button variant="primary" size="lg" touch className={s.big} onClick={() => window.location.reload()}><RotateCw size={16} aria-hidden /> {w.again}</Button>}
    </OutsideFrame>
  )
}
