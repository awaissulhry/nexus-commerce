'use client'

/**
 * Sign in, then the second step when the login has one. The session is a cookie of the server; the page keeps nothing but the
 * CSRF token in memory. A wrong try never says whether the address has an account.
 * `again`: the form stands in the layer over a page whose sign-in ended (components/sign-in/SignedOut); it goes nowhere by itself.
 */
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Home, LogIn, Package, ShoppingBag, Truck } from 'lucide-react'
import { Banner, Field } from '@/design-system/components'
import { Button, Checkbox, Input, PasswordInput, Spinner } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useRouter } from '@/lib/workspaces/navigation'
import { afterSignInPath } from '@/lib/workspaces/paths'
import { TEAM_LANGS, type TeamLang } from '../_outside/languages'
import { OutsideFrame } from '../_outside/OutsideFrame'
import { SecondStep } from '../_outside/SecondStep'
import { afterWrong, signIn, TRIES, waitMinutes, type SignInAnswer, type SignInInput, type Tries } from '../_outside/signIn'
import { fill } from '../_outside/teamWords'
import { useTeamLang } from '../_outside/useTeamLang'
import s from '../_outside/outside.module.css'

const TITLE = 'signed-out-title'

export function SignIn({ lang: first, next, newPassword, again }: { lang: TeamLang; next: string | null; newPassword: boolean; again?: { mail: string | null } }) {
  const { lang, setLang, w } = useTeamLang(first)
  const router = useRouter()
  const { refresh } = useAuth()
  const [typed, setTyped] = useState<SignInInput | null>(null)
  const [step, setStep] = useState<'in' | 'code'>('in')
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<SignInAnswer | null>(null)
  const [missing, setMissing] = useState<{ email?: boolean; password?: boolean }>({})
  const [tries, setTries] = useState<Tries | null>(null)
  const counted = useRef(new Map<string, Tries>())
  const pressed = useRef(false)
  const form = useRef<HTMLFormElement>(null)

  const enter = async (input: SignInInput): Promise<SignInAnswer> => {
    const got = await signIn(input)
    if (got === 'in') { await refresh(); if (!again) router.replace(afterSignInPath(next)) }
    return got
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pressed.current) return
    // Read from the fields themselves: a password manager may fill them without telling the page.
    const data = new FormData(event.currentTarget)
    const input = { email: String(data.get('email') ?? '').trim(), password: String(data.get('password') ?? ''), remember: data.get('remember') !== null }
    const gaps = { email: !input.email, password: !input.password }
    setMissing(gaps); setAnswer(null)
    if (gaps.email || gaps.password) { form.current?.querySelector<HTMLInputElement>(`input[name="${gaps.email ? 'email' : 'password'}"]`)?.focus(); return }
    pressed.current = true; setBusy(true); setTyped(input)
    const got = await enter(input)
    if (got === 'in' && !again) return
    pressed.current = false; setBusy(false)
    if (got === 'in') return
    if (got === 'code') { setStep('code'); return }
    if (got === 'wrong') {
      const key = input.email.toLowerCase()
      const now = afterWrong(counted.current.get(key), Date.now())
      counted.current.set(key, now); setTries(now)
    }
    setAnswer(got)
  }
  // The layer lies over a page: the first thing that is read out is what happened.
  useEffect(() => { if (again) document.getElementById(TITLE)?.closest('h1')?.focus() }, [again !== undefined]) // eslint-disable-line react-hooks/exhaustive-deps
  // After a wrong password the hand goes back to it.
  useEffect(() => { if (answer === 'wrong') form.current?.querySelector<HTMLInputElement>('input[name="password"]')?.select() }, [answer, tries])

  if (step === 'code' && typed) {
    return <SecondStep lang={lang} setLang={setLang} w={w} mail={typed.email} send={(code) => enter({ ...typed, code })} onBack={(why) => { setStep('in'); setAnswer(why && why !== 'code' ? why : null) }} />
  }
  const minutes = tries ? waitMinutes(tries.wrong) : 0
  const left = tries ? TRIES - tries.wrong : 0
  const problem = answer === 'wrong'
    ? minutes ? fill(w.in.wait, { n: minutes === 1 ? w.in.minute : fill(w.in.minutes, { n: minutes }) }) : [w.in.wrong, tries ? (left === 1 ? w.in.left1 : fill(w.in.left, { n: left })) : ''].filter(Boolean).join(' ')
    : answer === 'network' ? w.in.network : answer === 'off' ? w.in.off : answer === 'page' ? w.in.page : answer === 'failed' ? w.in.failed : null
  const stops = [ShoppingBag, Package, Truck, Home]
  return (
    <OutsideFrame
      who="nexus" lang={lang} langs={TEAM_LANGS} onLang={setLang} icon={<LogIn size={24} />} title={again ? <span id={TITLE}>{w.in.ended}</span> : w.in.title} sub={again ? w.in.endedS : w.in.sub} foot={w.nexus} tone={again ? 'amber' : 'blue'}
      art={again ? undefined : (
        <div className={s.shelf} aria-hidden>
          <ol className={s.way} data-stops="4">{stops.flatMap((Icon, i) => [i > 0 && <li key={`line${i}`} className={s.line} />, <li key={i} className={s.stop} data-now={i === 3 ? '' : undefined}><Icon size={17} /></li>])}</ol>
          <div className={s.under}>{w.in.way.map((word) => <span key={word}>{word}</span>)}</div>
        </div>
      )}
    >
      <form ref={form} className={s.form} method="post" onSubmit={(event) => void submit(event)} noValidate aria-busy={busy}>
        {problem && <Banner tone="danger">{problem}</Banner>}
        {answer === 'down' && <Banner tone="warning">{w.down}</Banner>}
        {newPassword && !answer && <Banner tone="success">{w.in.done}</Banner>}
        <Field label={w.in.mail} error={missing.email ? w.in.needMail : undefined}><Input touch type="email" name="email" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} defaultValue={typed?.email ?? again?.mail ?? undefined} required /></Field>
        <Field label={w.in.pass} error={missing.password ? w.in.needPass : undefined}><PasswordInput touch name="password" autoComplete="current-password" labels={{ show: w.in.show }} required /></Field>
        <Checkbox className={s.tick} name="remember" defaultChecked={typed?.remember ?? true} label={w.in.keep} />
        <Button type="submit" variant="primary" size="lg" touch className={s.big} heldReason={busy ? w.in.busy : null}>{busy && <Spinner size={16} />}{busy ? w.in.busy : w.in.title}</Button>
        <Button asChild variant="link" touch className={s.link}><a href="/forgot-password" target={again ? '_blank' : undefined}>{w.in.forgot}</a></Button>
      </form>
    </OutsideFrame>
  )
}
