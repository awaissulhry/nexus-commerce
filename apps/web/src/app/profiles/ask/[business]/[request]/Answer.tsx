'use client'

/** An owner's page: who wants to open which page, exactly what a Yes opens, and one press. Opened from the bell or the mail. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, CircleCheck, Lock, UserCheck, X } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Spinner } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { workspaceHref } from '@/lib/workspaces/paths'
import { TEAM_LANGS, type TeamLang } from '../../../../_outside/languages'
import { OutsideFrame } from '../../../../_outside/OutsideFrame'
import { pageName, rightWords } from '../../../../_outside/rightWords'
import { fill } from '../../../../_outside/teamWords'
import { useTeamLang } from '../../../../_outside/useTeamLang'
import s from '../../../../_outside/outside.module.css'

interface Question { business: string; right: string; page: string | null; gives: string[]; person: { name: string; email: string; roleNames: string[] } | null; state: 'OPEN' | 'GIVEN' | 'ANSWERED' | 'GONE' }

export function Answer({ lang: first, business, request }: { lang: TeamLang; business: string; request: string }) {
  const { lang, setLang, w } = useTeamLang(first)
  const { status, user } = useAuth()
  const [question, setQuestion] = useState<Question | null>(null)
  const [state, setState] = useState<'reading' | 'open' | 'gone' | 'notOwner' | 'down' | 'yes' | 'no'>('reading')
  const [busy, setBusy] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  const pressed = useRef(false)
  const url = `${getBackendUrl()}/api/workspaces/${encodeURIComponent(business)}/right-requests/${encodeURIComponent(request)}`

  const read = useCallback(async () => {
    setState('reading')
    const answer = await fetch(url, { cache: 'no-store' }).catch(() => null)
    if (answer?.ok) { setQuestion(await answer.json()); setState('open') }
    else setState(answer?.status === 403 ? 'notOwner' : answer?.status === 404 ? 'gone' : 'down')
  }, [url])
  useEffect(() => { if (status === 'authed') void read() }, [status, read])
  useEffect(() => { if (status === 'anon') window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`) }, [status])

  const say = async (yes: boolean) => {
    if (pressed.current) return
    pressed.current = true; setBusy(yes); setFailed(false)
    const answer = await fetch(`${url}/answer`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ yes }) }).catch(() => null)
    pressed.current = false; setBusy(null)
    if (answer?.ok) setState(yes ? 'yes' : 'no'); else setFailed(true)
  }

  const frame = { who: 'nexus' as const, lang, langs: TEAM_LANGS, onLang: setLang, foot: user ? fill(w.signedInAs, { mail: user.email }) : w.nexus, says: state === 'open' ? 'reading' : state }
  const team = <Button asChild size="lg" touch className={s.big}><a href={workspaceHref(business, '/settings/team')}>{w.answer.team}</a></Button>
  if (state === 'reading') return <OutsideFrame {...frame} icon={<Lock size={24} />} title={w.loading}><div className={s.wait} aria-busy="true" /><div className={s.waitLow} /></OutsideFrame>
  if (state === 'down') return <OutsideFrame {...frame} tone="amber" icon={<Lock size={24} />} title={w.answer.failed} sub={w.down}><Button size="lg" touch className={s.big} onClick={() => void read()}>{w.again}</Button></OutsideFrame>
  if (state === 'notOwner') return <OutsideFrame {...frame} tone="amber" icon={<Lock size={24} />} title={w.answer.onlyOwner}><Button asChild size="lg" touch className={s.big}><a href={workspaceHref(business, '/')}>{w.missing.home}</a></Button></OutsideFrame>
  if (state === 'gone' || !question?.person) return <OutsideFrame {...frame} tone="plain" icon={<Lock size={24} />} title={w.answer.gone} sub={w.answer.goneS}>{team}</OutsideFrame>
  const { person } = question
  const page = pageName(question.page, lang) ?? rightWords(question.right, lang) ?? question.right
  if (state === 'yes' || question.state === 'GIVEN') return <OutsideFrame {...frame} tone="green" icon={<CircleCheck size={24} />} title={fill(w.answer.given, { who: person.name })} sub={w.answer.givenS}>{team}</OutsideFrame>
  if (state === 'no') return <OutsideFrame {...frame} tone="plain" icon={<X size={24} />} title={w.answer.refused} sub={fill(w.answer.refusedS, { who: person.name })}>{team}</OutsideFrame>
  if (question.state === 'ANSWERED') return <OutsideFrame {...frame} tone="plain" icon={<Check size={24} />} title={w.answer.answered} sub={w.answer.answeredS}>{team}</OutsideFrame>
  const can = question.gives.filter((right) => !right.startsWith('pages.')).flatMap((right) => rightWords(right, lang) ?? [])
  return (
    <OutsideFrame {...frame} icon={<UserCheck size={24} />} title={fill(w.answer.title, { who: person.name, page })} sub={fill(w.answer.sub, { shop: question.business })}>
      <section className={`${s.block} ${s.pad} ${s.form}`}>
        <p className={s.quiet}><b>{person.email}</b><br />{fill(w.answer.role, { role: person.roleNames.join(' · ') })}</p>
        <h2 className={s.h}>{fill(w.answer.gives, { who: person.name })}</h2>
        <ul className={s.lines}>
          {(can.length ? can : [rightWords(question.right, lang) ?? question.right]).map((words) => <li key={words}><Check size={17} className={s.yes} aria-hidden /><span>{words}</span></li>)}
          <li><X size={17} className={s.no} aria-hidden /><span>{w.answer.never}</span></li>
        </ul>
      </section>
      {failed && <Banner tone="danger">{w.answer.failed}</Banner>}
      <div className={s.form}>
        <Button variant="primary" size="lg" touch className={s.big} heldReason={busy !== null ? w.loading : null} onClick={() => void say(true)}>{busy === true ? <Spinner size={16} /> : <Check size={16} aria-hidden />} {w.answer.yes}</Button>
        <Button size="lg" touch className={s.big} heldReason={busy !== null ? w.loading : null} onClick={() => void say(false)}>{busy === false && <Spinner size={16} />}{w.answer.no}</Button>
      </div>
    </OutsideFrame>
  )
}
