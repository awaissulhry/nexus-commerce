'use client'

/** A page that is not here, or one that stopped: inside the app beside the menu, outside in the frame of the pages outside. */
import { useEffect, useState, type ReactNode } from 'react'
import { ArrowRight, MapPinOff, RotateCw, TriangleAlert } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { isOutsidePage } from '@/lib/auth/outsidePages'
import Link from '@/lib/workspaces/Link'
import { usePathname } from '@/lib/workspaces/navigation'
import { buyerLang, BUYER_LANGS, teamLang, type Lang, type TeamLang } from './languages'
import { BUYER } from './buyerWords'
import { Hero, OutsideFrame, type HeroProps } from './OutsideFrame'
import { fill, TEAM } from './teamWords'
import s from './outside.module.css'

const LOCALE_KEY = 'nexus:locale'
function useKeptLang(): TeamLang {
  const [lang, setLang] = useState<TeamLang>('en')
  useEffect(() => { try { setLang(teamLang(localStorage.getItem(LOCALE_KEY))) } catch { /* private window */ } }, [])
  return lang
}
/** A buyer's or supplier's address that leads nowhere: their words, no way into our app. */
function Outside({ hero, children }: { hero: (lang: Lang) => HeroProps; children?: (lang: Lang) => ReactNode }) {
  const [lang, setLang] = useState<Lang>('en')
  useEffect(() => setLang(buyerLang(new URLSearchParams(window.location.search).get('lang'), undefined, navigator.languages?.join(','))), [])
  return <OutsideFrame who={null} lang={lang} langs={BUYER_LANGS} onLang={setLang} {...hero(lang)}>{children?.(lang)}</OutsideFrame>
}
const Inside = ({ lang, children, ...hero }: HeroProps & { lang: string; children: ReactNode }) => <div className={s.inside} lang={lang}><Hero {...hero} /><div className={s.form}>{children}</div></div>

export function NotHere() {
  const pathname = usePathname() ?? '/'
  const lang = useKeptLang()
  const w = TEAM[lang].missing
  if (isOutsidePage(pathname)) return <Outside hero={(l) => ({ tone: 'plain', icon: <MapPinOff size={24} />, title: BUYER[l].linkOff, sub: BUYER[l].linkOffS0 })} />
  return <Inside lang={lang} tone="plain" icon={<MapPinOff size={24} />} title={w.title} sub={w.sub}><Button asChild variant="primary" size="lg" touch className={s.big}><Link href="/"><ArrowRight size={16} aria-hidden /> {w.home}</Link></Button></Inside>
}

export function Stopped({ message, digest, renewed = false, again }: { message?: string; digest?: string; /** A release took a part of this open page away (newVersion.ts). */ renewed?: boolean; again: () => void }) {
  const pathname = usePathname() ?? '/'
  const lang = useKeptLang()
  const w = TEAM[lang]
  const retry = (words: string) => <Button variant="primary" size="lg" touch className={s.big} onClick={again}><RotateCw size={16} aria-hidden /> {words}</Button>
  // The error's own words are for us, never for a buyer.
  if (isOutsidePage(pathname)) return <Outside hero={(l) => ({ tone: 'amber', icon: <TriangleAlert size={24} />, title: BUYER[l].down, sub: BUYER[l].downS })}>{(l) => retry(BUYER[l].again)}</Outside>
  return (
    <Inside lang={lang} tone="amber" icon={<TriangleAlert size={24} />} title={renewed ? w.missing.renewed : w.missing.broken} sub={renewed ? w.missing.renewedS : w.missing.brokenS}>
      {message && !renewed && <p className={s.quiet} lang="en">{message}</p>}
      {digest && <p className={`${s.quiet} ${s.mono}`}>{fill(w.missing.number, { n: digest })}</p>}
      {retry(renewed ? w.missing.reload : w.again)}
    </Inside>
  )
}
