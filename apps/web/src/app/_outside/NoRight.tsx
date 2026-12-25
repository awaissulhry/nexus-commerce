'use client'

/**
 * A page this person's role does not open: which one, which right is missing, one press to ask an owner for it, and a way on.
 * Alone on the page (`/403`, sent there by the server) or inside the app (PageGuard, after a click in it).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Lock, Send, Truck } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Spinner } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { unsavedDrafts } from '@/lib/workspaces/kept'
import { workspaceHref } from '@/lib/workspaces/paths'
import { TEAM_LANGS, type TeamLang } from './languages'
import { Hero, OutsideFrame } from './OutsideFrame'
import { firstPage, pageName, rightOf, rightWords } from './rightWords'
import { signOut } from './signIn'
import { fill } from './teamWords'
import { useTeamLang } from './useTeamLang'
import s from './outside.module.css'

interface Look { roleNames: string[]; permissions: string[]; askable: boolean; has: boolean; who: string[]; asked: boolean }

export function NoRight({ lang: first, business, page, inside }: { lang: TeamLang; business: string | null; page: string | null; inside?: boolean }) {
  const { lang, setLang, w } = useTeamLang(first)
  const { status, user } = useAuth()
  const [look, setLook] = useState<Look | null>(null)
  const [state, setState] = useState<'idle' | 'busy' | 'asked' | 'failed'>('idle')
  const [leaving, setLeaving] = useState<'busy' | 'failed' | 'unsaved' | null>(null)
  const pressed = useRef(false)
  const right = rightOf(page)
  const base = business ? `${getBackendUrl()}/api/workspaces/${encodeURIComponent(business)}` : null

  const read = useCallback(async () => {
    if (!base) return
    const answer = await fetch(`${base}/rights?right=${encodeURIComponent(right ?? '')}`, { cache: 'no-store' }).catch(() => null)
    if (answer?.ok) setLook(await answer.json())
  }, [base, right])
  useEffect(() => { if (status === 'authed') void read() }, [status, read])

  const ask = async () => {
    if (!base || pressed.current) return
    pressed.current = true; setState('busy')
    const answer = await fetch(`${base}/right-requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ right, page }) }).catch(() => null)
    pressed.current = false
    if (!answer?.ok) { setState('failed'); return }
    setState('asked')
    if (((await answer.json()) as { state: string }).state === 'HAS') void read()
  }
  const other = async () => { if (leaving !== 'unsaved' && unsavedDrafts() > 0) { setLeaving('unsaved'); return } setLeaving('busy'); if (await signOut()) window.location.assign('/login'); else setLeaving('failed') }

  const name = pageName(page, lang), need = right ? rightWords(right, lang) : null
  const who = look?.who.length ? look.who.join(` ${w.right.or} `) : w.right.owner
  const asked = state === 'asked' || !!look?.asked
  const first_ = firstPage(look?.permissions ?? []), firstName = first_ === '/' ? null : pageName(first_, lang)
  const role = look?.roleNames.join(' · ')
  const hero = {
    tone: 'amber' as const, icon: <Lock size={24} />, title: name ? fill(w.right.title, { page: name }) : w.right.titlePlain,
    sub: role && need ? fill(w.right.sub, { role, right: need }) : w.right.subPlain,
  }
  const body = (
    <div className={s.form}>
      {look?.has ? (
        <><Banner tone="success">{w.right.now}</Banner><Button asChild variant="primary" size="lg" touch className={s.big}><a href={workspaceHref(business, page ?? '/')}>{w.right.open}</a></Button></>
      ) : asked ? <Banner tone="success">{fill(w.right.asked, { who })}</Banner> : look?.askable ? (
        <div>
          <Button variant="primary" size="lg" touch className={s.big} heldReason={state === 'busy' ? w.loading : null} onClick={() => void ask()}>{state === 'busy' ? <Spinner size={16} /> : <Send size={16} aria-hidden />} {fill(w.right.ask, { who })}</Button>
          <p className={`${s.quiet} ${s.middle} ${s.under8}`}>{look.who.length > 1 ? w.right.askMany : fill(w.right.askS, { who: look.who[0] ?? w.right.owner })}</p>
        </div>
      ) : <p className={s.quiet}>{w.right.talk}</p>}
      {state === 'failed' && <Banner tone="danger">{w.right.failed}</Banner>}
      <Button asChild size="lg" touch className={s.big}><a href={workspaceHref(business, first_)}>{first_ === '/fulfillment/outbound' ? <Truck size={16} aria-hidden /> : <ArrowRight size={16} aria-hidden />} {firstName ? fill(w.right.go, { page: firstName }) : w.missing.home}</a></Button>
      {leaving === 'failed' && <Banner tone="danger">{w.otherFailed}</Banner>}
      {leaving === 'unsaved' && <Banner tone="warning">{fill(w.otherUnsaved, { n: unsavedDrafts() })}</Banner>}
      {!inside && <Button variant="link" touch className={s.link} heldReason={leaving === 'busy' ? w.loading : null} onClick={() => void other()}>{leaving === 'unsaved' ? w.otherAnyway : w.other}</Button>}
    </div>
  )
  if (inside) return <div className={s.inside} lang={lang}><Hero {...hero} />{body}</div>
  return <OutsideFrame who="nexus" lang={lang} langs={TEAM_LANGS} onLang={setLang} {...hero} foot={user ? fill(w.signedInAs, { mail: user.email }) : w.nexus}>{body}</OutsideFrame>
}
