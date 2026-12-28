'use client'

/**
 * "Is this your new e-mail?" Opening the page only reads the link: a mail program may open links by itself. The press changes the login.
 * A device that is signed in as the same person stays in; every other one is signed out.
 */
import { useEffect, useRef, useState } from 'react'
import { AtSign, Check, Clock, LogIn } from 'lucide-react'
import { Banner } from '@/design-system/components'
import { Button, Spinner } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import type { TeamLang } from '../_outside/languages'
import { TEAM_LANGS } from '../_outside/languages'
import { OutsideFrame } from '../_outside/OutsideFrame'
import { fill } from '../_outside/teamWords'
import { useTeamLang } from '../_outside/useTeamLang'
import s from '../_outside/outside.module.css'

type Step = 'reading' | 'ask' | 'done' | 'ended' | 'down'

export function ConfirmEmail({ lang: first, token }: { lang: TeamLang; token: string }) {
  const { lang, setLang, w } = useTeamLang(first)
  const [step, setStep] = useState<Step>(token ? 'reading' : 'ended'), [mail, setMail] = useState(''), [inside, setInside] = useState(false), [busy, setBusy] = useState(false), [failed, setFailed] = useState(false)
  const pressed = useRef(false)
  const post = (path: 'confirm' | 'confirm/preview') => fetch(`${getBackendUrl()}/api/auth/email/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
  const read = async () => {
    setStep('reading')
    try {
      const answer = await post('confirm/preview')
      if (answer.status === 404) { setStep('ended'); return }
      if (!answer.ok) { setStep('down'); return }
      setMail(((await answer.json()) as { mail: string }).mail); setStep('ask')
    } catch { setStep('down') }
  }
  useEffect(() => { if (token) void read() }, [token]) // eslint-disable-line react-hooks/exhaustive-deps
  const yes = async () => {
    if (pressed.current) return
    pressed.current = true; setBusy(true); setFailed(false)
    try {
      const answer = await post('confirm')
      if (answer.status === 404) { setStep('ended'); return }
      if (!answer.ok) { setFailed(true); return }
      setInside(((await answer.json()) as { signedIn: boolean }).signedIn); setStep('done')
    } catch { setFailed(true) } finally { pressed.current = false; setBusy(false) }
  }
  const frame = { who: 'nexus' as const, lang, langs: TEAM_LANGS, onLang: setLang, foot: w.nexus, says: step }
  if (step === 'ended') return <OutsideFrame {...frame} tone="amber" icon={<Clock size={24} />} title={w.address.ended} sub={w.address.endedS}><Button asChild variant="primary" size="lg" touch className={s.big}><a href="/settings/my-account">{w.address.fresh}</a></Button></OutsideFrame>
  if (step === 'done') return <OutsideFrame {...frame} tone="green" icon={<Check size={24} />} title={w.address.done} sub={fill(w.address.doneS, { mail })}><Button asChild variant="primary" size="lg" touch className={s.big}><a href={inside ? '/settings/my-account' : '/login'}>{inside ? w.address.go : <><LogIn size={16} aria-hidden /> {w.in.title}</>}</a></Button></OutsideFrame>
  return (
    <OutsideFrame {...frame} icon={<AtSign size={24} />} title={w.address.title} sub={mail ? fill(w.address.sub, { mail }) : w.loading}>
      {step === 'down' && <><Banner tone="warning">{w.down}</Banner><Button size="lg" touch className={s.big} onClick={() => void read()}>{w.again}</Button></>}
      {step === 'reading' && <><div className={s.waitLow} aria-busy="true" /><div className={s.waitLow} /></>}
      {step === 'ask' && (
        <div className={s.form} aria-busy={busy}>
          {failed && <Banner tone="warning">{w.down}</Banner>}
          <ul className={s.lines}>{[w.address.from, w.address.out].map((line) => <li key={line}><Check size={17} className={s.yes} aria-hidden /><span>{line}</span></li>)}</ul>
          <Button variant="primary" size="lg" touch className={s.big} heldReason={busy ? w.loading : null} onClick={() => void yes()}>{busy && <Spinner size={16} />}{w.address.yes}</Button>
          <p className={s.foot}>{w.address.not}</p>
        </div>
      )}
    </OutsideFrame>
  )
}
