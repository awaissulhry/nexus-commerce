'use client'

/**
 * Ask for a link to a new password. The answer is the same for every address: it never says whether one has an account. While no
 * mail can leave the server (`mails: false`, also the same for everybody) the page says that, and who can help.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, Check, KeyRound, MailCheck, MailX, Send } from 'lucide-react'
import { Banner, Field } from '@/design-system/components'
import { Button, Input, Spinner } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { TEAM_LANGS, type TeamLang } from '../_outside/languages'
import { OutsideFrame } from '../_outside/OutsideFrame'
import { keepAsked } from '../_outside/resetFor'
import { fill } from '../_outside/teamWords'
import { useTeamLang } from '../_outside/useTeamLang'
import s from '../_outside/outside.module.css'

/** The server sends one mail in 5 minutes for one address (RESET_COALESCE_MS): a press before that would send nothing. */
const AGAIN_SECONDS = 5 * 60

export function Forgot({ lang: first }: { lang: TeamLang }) {
  const { lang, setLang, w } = useTeamLang(first)
  const [mail, setMail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [until, setUntil] = useState(0)
  const [now, setNow] = useState(0)
  const [state, setState] = useState<'idle' | 'busy' | 'down' | 'empty' | 'noMail'>('idle')
  const pressed = useRef(false)
  const left = Math.max(0, Math.ceil((until - now) / 1000))

  useEffect(() => {
    if (until <= now) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [until, now])

  const send = async (email: string) => {
    if (pressed.current) return
    if (!email) { setState('empty'); return }
    pressed.current = true; setState('busy')
    try {
      const answer = await fetch(`${getBackendUrl()}/api/auth/password/reset-request`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }) })
      if (!answer.ok) throw new Error('down')
      keepAsked(email)
      const { mails } = await answer.json().catch(() => ({})) as { mails?: boolean }
      if (mails === false) { setSentTo(null); setState('noMail'); return }
      const at = Date.now()
      setNow(at); setUntil(at + AGAIN_SECONDS * 1000); setSentTo(email); setState('idle')
    } catch { setState('down') } finally { pressed.current = false }
  }
  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void send(String(new FormData(event.currentTarget).get('email') ?? '').trim()) }
  const back = <Button asChild variant="link" touch className={s.link}><a href="/login"><ArrowLeft size={14} aria-hidden /> {w.forgot.back}</a></Button>
  const down = state === 'down' && <Banner tone="warning">{w.down}</Banner>

  if (state === 'noMail') return (
    <OutsideFrame who="nexus" lang={lang} langs={TEAM_LANGS} onLang={setLang} says="noMail" foot={w.nexus} tone="amber" icon={<MailX size={24} />} title={w.forgot.noMail} sub={w.forgot.noMailS}>
      <div className={s.form}>
        <section className={`${s.block} ${s.pad}`}><ul className={s.lines}>{w.forgot.help.map((line) => <li key={line}><Check size={17} className={s.yes} aria-hidden /><span>{line}</span></li>)}</ul></section>
        {back}
      </div>
    </OutsideFrame>
  )
  return (
    <OutsideFrame who="nexus" lang={lang} langs={TEAM_LANGS} onLang={setLang} says={sentTo ? 'sent' : 'ask'} foot={w.nexus}
      tone={sentTo ? 'green' : 'blue'} icon={sentTo ? <MailCheck size={24} /> : <KeyRound size={24} />} title={sentTo ? w.forgot.sent : w.forgot.title} sub={sentTo ? fill(w.forgot.sentS, { mail: sentTo }) : w.forgot.sub}>
      {sentTo ? (
        <div className={s.form}>
          <section className={`${s.block} ${s.pad}`}><ul className={s.lines}>{[w.forgot.good, w.forgot.spam].map((line) => <li key={line}><Check size={17} className={s.yes} aria-hidden /><span>{line}</span></li>)}</ul></section>
          {down}
          <Button size="lg" touch className={s.big} heldReason={left > 0 ? fill(w.forgot.againIn, { time: clock(left) }) : state === 'busy' ? w.forgot.sending : null} onClick={() => void send(sentTo)}>{w.forgot.again}{left > 0 && ` · ${clock(left)}`}</Button>
          {back}
        </div>
      ) : (
        <form className={s.form} method="post" onSubmit={submit} noValidate aria-busy={state === 'busy'}>
          {down}
          <Field label={w.in.mail} error={state === 'empty' ? w.in.needMail : undefined}><Input touch type="email" name="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={mail} onChange={(e) => setMail(e.target.value)} /></Field>
          <Button type="submit" variant="primary" size="lg" touch className={s.big} heldReason={state === 'busy' ? w.forgot.sending : null}>{state === 'busy' ? <Spinner size={16} /> : <Send size={16} aria-hidden />} {state === 'busy' ? w.forgot.sending : w.forgot.send}</Button>
          {back}
        </form>
      )}
    </OutsideFrame>
  )
}
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
