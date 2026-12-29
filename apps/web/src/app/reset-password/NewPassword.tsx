'use client'

/**
 * A new password from the link in the mail, and straight in: the page saves it and signs in at the normal door with it. So the
 * second step is asked as always, and a new password still ends every session the login had.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Circle, Clock, KeyRound, LogIn } from 'lucide-react'
import { Banner, Field } from '@/design-system/components'
import { Button, Input, PasswordInput, Spinner } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { HOME } from '@/lib/workspaces/paths'
import { TEAM_LANGS, type TeamLang } from '../_outside/languages'
import { OutsideFrame } from '../_outside/OutsideFrame'
import { askedHere, forgetAsked } from '../_outside/resetFor'
import { SecondStep } from '../_outside/SecondStep'
import { signIn, type SignInAnswer } from '../_outside/signIn'
import { fill } from '../_outside/teamWords'
import { useTeamLang } from '../_outside/useTeamLang'
import s from '../_outside/outside.module.css'

export const PASSWORD_MIN = 12
type Step = 'reading' | 'type' | 'ended' | 'down' | 'code' | 'saved'

export function NewPassword({ lang: first, token }: { lang: TeamLang; token: string }) {
  const { lang, setLang, w } = useTeamLang(first)
  const router = useRouter()
  const { refresh } = useAuth()
  const [step, setStep] = useState<Step>(token ? 'reading' : 'ended')
  /** Whose link it is, as the server says it: "m•••@shop.example". */
  const [shown, setShown] = useState('')
  const [mail, setMail] = useState('')
  /** Asked for on this device: the address is known, so nobody types it. */
  const [known, setKnown] = useState(false)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<'weak' | 'short' | 'down' | 'noMail' | null>(null)
  const pressed = useRef(false)
  const send = (path: string, body: object) => fetch(`${getBackendUrl()}/api/auth/password/${path}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  const read = async () => {
    setStep('reading')
    try {
      const answer = await send('reset/preview', { token })
      if (answer.status === 404 || answer.status === 400) { setStep('ended'); return }
      if (!answer.ok) { setStep('down'); return }
      const whose = ((await answer.json()) as { mail: string }).mail
      const here = askedHere(whose)
      setShown(whose); setMail(here); setKnown(!!here); setStep('type')
    } catch { setStep('down') }
  }
  useEffect(() => { if (token) void read() }, [token]) // eslint-disable-line react-hooks/exhaustive-deps

  const enter = async (email: string, code?: string): Promise<SignInAnswer> => {
    const answer = await signIn({ email, password, ...(code ? { code } : {}) })
    if (answer === 'in') { await refresh(); router.replace(HOME) }
    return answer
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pressed.current) return
    // Read from the fields themselves: a password manager may fill them without telling the page.
    const to = String(new FormData(event.currentTarget).get('username') ?? mail).trim()
    if (!to) { setProblem('noMail'); return }
    if (password.length < PASSWORD_MIN) { setProblem('short'); return }
    setMail(to)
    pressed.current = true; setBusy(true); setProblem(null)
    try {
      const answer = await send('reset', { token, password })
      if (!answer.ok) {
        const { code } = (await answer.json().catch(() => ({}))) as { code?: string }
        if (code === 'invalid_token' || code === 'bad_token') setStep('ended')
        else setProblem(code === 'weak_password' ? 'weak' : 'down')
        return
      }
    } catch { setProblem('down'); return } finally { pressed.current = false; setBusy(false) }
    // Saved. From here on nothing can be lost: whatever the sign-in answers, the new password works.
    setBusy(true); forgetAsked()
    const inside = await enter(to)
    if (inside === 'in') return
    setBusy(false); setStep(inside === 'code' ? 'code' : 'saved')
  }

  if (step === 'code') return <SecondStep lang={lang} setLang={setLang} w={w} mail={mail} send={(code) => enter(mail, code)} onBack={() => setStep('saved')} />
  const frame = { who: 'nexus' as const, lang, langs: TEAM_LANGS, onLang: setLang, foot: w.nexus, says: step }
  if (step === 'ended') return <OutsideFrame {...frame} tone="amber" icon={<Clock size={24} />} title={w.reset.ended} sub={w.reset.endedS}><Button asChild variant="primary" size="lg" touch className={s.big}><a href="/forgot-password">{w.reset.fresh}</a></Button></OutsideFrame>
  if (step === 'saved') return <OutsideFrame {...frame} tone="green" icon={<Check size={24} />} title={w.reset.saved} sub={w.reset.savedS}><Button asChild variant="primary" size="lg" touch className={s.big}><a href="/login?reset=1"><LogIn size={16} aria-hidden /> {w.in.title}</a></Button></OutsideFrame>
  const long = password.length >= PASSWORD_MIN
  return (
    <OutsideFrame {...frame} says="type" icon={<KeyRound size={24} />} title={w.reset.title} sub={shown ? fill(w.reset.sub, { mail: known ? mail : shown }) : w.loading}>
      {step === 'down' && <><Banner tone="warning">{w.down}</Banner><Button size="lg" touch className={s.big} onClick={() => void read()}>{w.again}</Button></>}
      {step === 'reading' && <><div className={s.waitLow} aria-busy="true" /><div className={s.waitLow} /></>}
      {step === 'type' && (
        <form className={s.form} method="post" onSubmit={(event) => void submit(event)} noValidate aria-busy={busy}>
          {problem === 'down' && <Banner tone="warning">{w.down}</Banner>}
          {/* Whose password it is: a password manager saves the new one under this name. */}
          {known ? <Input fieldClassName={s.hiddenFile} type="text" name="username" autoComplete="username" value={mail} readOnly tabIndex={-1} aria-hidden />
            : <Field label={w.in.mail} error={problem === 'noMail' ? w.in.needMail : undefined}><Input touch autoFocus type="email" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} required defaultValue={mail} onChange={() => setProblem(null)} /></Field>}
          <Field label={w.in.pass} error={problem === 'weak' ? w.reset.weak : problem === 'short' ? w.reset.need : undefined}>
            <PasswordInput touch autoFocus={known} name="new-password" autoComplete="new-password" minLength={PASSWORD_MIN} maxLength={512} labels={{ show: w.in.show }} required value={password} onChange={(e) => { setPassword(e.target.value); if (problem !== 'down') setProblem(null) }} />
          </Field>
          <ul className={s.lines}>
            <li>{long ? <Check size={17} className={s.yes} aria-hidden /> : <Circle size={17} className={s.no} aria-hidden />}<span>{w.reset.long}</span></li>
            <li><Circle size={17} className={s.no} aria-hidden /><span>{w.reset.hard}</span></li>
            <li><Check size={17} className={s.yes} aria-hidden /><span>{w.reset.out}</span></li>
          </ul>
          <Button type="submit" variant="primary" size="lg" touch className={s.big} heldReason={busy ? w.reset.saving : long ? null : w.reset.need}>{busy && <Spinner size={16} />}{busy ? w.reset.saving : w.reset.save}</Button>
        </form>
      )}
    </OutsideFrame>
  )
}
