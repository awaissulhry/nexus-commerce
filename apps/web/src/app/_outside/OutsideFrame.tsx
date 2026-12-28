'use client'

/**
 * The ONE frame of every page outside the app: sign in, invitation, a closed page, and what a buyer or a supplier opens from our
 * mail (`/po/…` uses the sheet and its head). No menu, no search, nothing about us.
 *
 *   OutsideSheet   the column: on top the business the page is from (or Nexus, for the team) and what stands beside it.
 *   OutsideFrame   the sheet, the language, and one coloured field that says in one line what is going on; at the end whom to ask.
 *   Hero           the coloured field alone, for a message inside the app (a closed page, a page that is not here).
 *
 * Phone first: one column, buttons for a thumb. Light and dark follow the person's setting, else the phone's, and are right in the
 * first picture: the small script sets the theme before anything is drawn (these pages have no top bar that would do it).
 */
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { Mail } from 'lucide-react'
import { Listbox } from '@/design-system/components'
import { PHONE_TOUCH_CLASS, PhoneTouchProvider } from '@/design-system/lib/phoneTouch'
import { Button } from '@/design-system/primitives'
import { LANGUAGES, PICKER, type Lang } from './languages'
import s from './outside.module.css'

export interface Seller { name: string; email: string }
export type Tone = 'blue' | 'green' | 'amber' | 'red' | 'plain'

const THEME_KEY = 'nexus:theme' // lib/theme/use-theme.ts
const DARK = '(prefers-color-scheme: dark)'
const FIRST_PAINT = `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='dark'||(t!=='light'&&matchMedia('${DARK}').matches))document.currentScript.parentElement.classList.add('dark')}catch(e){}`
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect
const never = () => () => {}

/** Keeps the sheet (and the lists that open over it) in the person's theme, also when the phone changes it. */
function useOutsideTheme() {
  const ref = useRef<HTMLDivElement>(null)
  useBeforePaint(() => {
    const query = window.matchMedia(DARK)
    const paint = () => {
      let kept: string | null = null
      try { kept = localStorage.getItem(THEME_KEY) } catch { /* private window */ }
      const dark = kept === 'dark' || (kept !== 'light' && query.matches)
      ref.current?.classList.toggle('dark', dark)
      document.documentElement.classList.toggle('dark', dark)
    }
    paint()
    query.addEventListener('change', paint)
    return () => query.removeEventListener('change', paint)
  }, [])
  // The script stands only in the page the server sent: one that is drawn later has the theme already.
  const fromServer = useSyncExternalStore(never, () => false, () => true)
  return { ref, script: fromServer ? <script dangerouslySetInnerHTML={{ __html: FIRST_PAINT }} /> : null }
}

export interface OutsideSheetProps {
  /** `nexus`: a page of the team. A business: its own page. Null: the business is not known, so nobody is named. */
  who: 'nexus' | { name: string | null; logoUrl?: string | null } | null
  lang?: string
  aside?: ReactNode
  /** The team's pages are a narrow card in the middle of a big screen; `wide` for a list. */
  wide?: boolean
  children: ReactNode
}

export function OutsideSheet({ who, lang, aside, wide, children }: OutsideSheetProps) {
  const { ref, script } = useOutsideTheme()
  const name = who === 'nexus' ? 'Nexus' : who?.name
  const logo = who === 'nexus' ? null : who?.logoUrl
  // The theme stands on a layer without a look of its own, and is set before the first thing that has one.
  return (
    <div ref={ref} className={s.theme} suppressHydrationWarning>
      {script}
      {/* Lists and windows that open over the page get rows for a thumb on a phone. */}
      <PhoneTouchProvider value>
        <div className={`${s.screen} ${PHONE_TOUCH_CLASS}`} lang={lang} data-who={who === 'nexus' && !wide ? 'nexus' : undefined}>
          <div className={s.sheet}>
            <header className={s.top}>
              {name || logo ? (
                <span className={s.shop}>
                  {logo
                    /* eslint-disable-next-line @next/next/no-img-element -- the business's own logo, from its own address */
                    ? <img src={logo} alt="" className={s.logoPicture} />
                    : <span className={s.logo} data-who={who === 'nexus' ? 'nexus' : undefined} aria-hidden>{name?.trim()[0]?.toUpperCase()}</span>}
                  {name && <b>{name}</b>}
                </span>
              ) : <span />}
              {aside}
            </header>
            {children}
          </div>
        </div>
      </PhoneTouchProvider>
    </div>
  )
}

export interface HeroProps { tone?: Tone; icon?: ReactNode; title: ReactNode; sub?: ReactNode; art?: ReactNode; /** Changes when the page says something new: the title then takes the focus, so it is read out. */ says?: string }

export function Hero({ tone = 'blue', icon, title, sub, art, says }: HeroProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  const first = useRef(says)
  useEffect(() => {
    if (first.current === says) return
    first.current = says
    heading.current?.focus()
  }, [says])
  return (
    <section className={s.hero} data-tone={tone}>
      <div className={s.heroWords}>
        {icon && <span className={s.heroIcon} aria-hidden>{icon}</span>}
        <div><h1 ref={heading} tabIndex={-1}>{title}</h1>{sub && <p>{sub}</p>}</div>
      </div>
      {art}
    </section>
  )
}

export interface OutsideFrameProps<L extends Lang> extends HeroProps {
  who: 'nexus' | Seller | null
  lang: L
  langs: readonly L[]
  onLang: (lang: L) => void
  wide?: boolean
  children?: ReactNode
  /** Whom to ask, at the end: the business's own address. Without a known business there is none. */
  ask?: { words: string; button: string } | null
  foot?: ReactNode
}

/** The language of the page, beside the name on top. */
export function LangPicker<L extends Lang>({ lang, langs, onLang }: { lang: L; langs: readonly L[]; onLang: (lang: L) => void }) {
  return <Listbox ariaLabel={PICKER[lang]} size="sm" className={s.picker} width={112} value={lang} onChange={(next) => onLang(next as L)} options={LANGUAGES.filter((l) => (langs as readonly string[]).includes(l.value))} />
}

export function OutsideFrame<L extends Lang>({ who, lang, langs, onLang, wide, children, ask, foot, ...hero }: OutsideFrameProps<L>) {
  const seller = who === 'nexus' ? null : who
  return (
    <OutsideSheet who={who} lang={lang} wide={wide} aside={<LangPicker lang={lang} langs={langs} onLang={onLang} />}>
      <Hero {...hero} />
      {children}
      {ask && seller && (
        <footer className={s.ask}>
          <span><b>{ask.words}</b><span>{seller.email}</span></span>
          <Button asChild touch><a href={`mailto:${seller.email}`}><Mail size={15} aria-hidden /> {ask.button}</a></Button>
        </footer>
      )}
      {foot && <footer className={s.foot}>{foot}</footer>}
    </OutsideSheet>
  )
}
