'use client'

/** The second step of a sign-in: the 6 numbers of the app (the last one submits), or one spare code. */
import { useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, KeyRound, ShieldCheck, Smartphone } from 'lucide-react'
import { Banner, Field } from '@/design-system/components'
import { CodeInput } from '@/design-system/components/CodeInput'
import { Button, Input, Spinner } from '@/design-system/primitives'
import { TEAM_LANGS, type TeamLang } from './languages'
import { OutsideFrame } from './OutsideFrame'
import type { SignInAnswer } from './signIn'
import type { TeamWords } from './teamWords'
import s from './outside.module.css'

export interface SecondStepProps {
  lang: TeamLang
  setLang: (lang: TeamLang) => void
  w: TeamWords
  mail: string
  /** Signs in with the code. `in`: the page is about to leave, so it stays busy. */
  send: (code: string) => Promise<SignInAnswer>
  /** Back to the first step, with what it should say there. */
  onBack: (answer?: SignInAnswer) => void
}

export function SecondStep({ lang, setLang, w, mail, send, onBack }: SecondStepProps) {
  const [spare, setSpare] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const pressed = useRef(false)
  const ready = spare ? code.trim().length >= 8 : code.length === 6

  const go = async (value: string) => {
    if (pressed.current) return
    pressed.current = true; setBusy(true); setProblem(null); setBanner(null)
    const answer = await send(value.trim())
    if (answer === 'in') return
    pressed.current = false; setBusy(false)
    if (answer === 'wrongCode') { setCode(''); setProblem(spare ? w.code.spareWrong : w.code.wrong) }
    else if (answer === 'down') setBanner(w.down)
    else if (answer === 'network') setBanner(w.in.network)
    else onBack(answer)
  }
  const submit = (event: FormEvent) => { event.preventDefault(); if (ready) void go(code) }
  const swap = () => { setSpare(!spare); setCode(''); setProblem(null); setBanner(null) }

  return (
    <OutsideFrame who="nexus" lang={lang} langs={TEAM_LANGS} onLang={setLang} icon={spare ? <KeyRound size={24} /> : <ShieldCheck size={24} />} title={spare ? w.code.spareTitle : w.code.title} sub={spare ? w.code.spareSub : w.code.sub} foot={mail}>
      <form className={s.form} onSubmit={submit} noValidate aria-busy={busy}>
        {banner && <Banner tone="warning">{banner}</Banner>}
        {spare
          ? <Field label={w.code.spareLabel} hint={w.code.spareHint} error={problem}><Input key="spare" touch name="recovery-code" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoFocus maxLength={20} value={code} readOnly={busy} onChange={(e) => setCode(e.target.value)} /></Field>
          : <CodeInput autoFocus value={code} onChange={setCode} onComplete={(full) => void go(full)} label={w.code.label} hint={w.code.hint} error={problem} busy={busy} labels={{ checking: w.code.checking }} />}
        <Button type="submit" variant="primary" size="lg" touch className={s.big} heldReason={busy ? w.code.checking : ready ? null : spare ? w.code.spareNeed : w.code.need}>{busy && <Spinner size={16} />}{w.code.go}</Button>
        <Button size="lg" touch className={s.big} heldReason={busy ? w.code.checking : null} onClick={swap}>{spare ? <Smartphone size={16} aria-hidden /> : <KeyRound size={16} aria-hidden />} {spare ? w.code.phone : w.code.spare}</Button>
        <Button variant="link" touch className={s.link} onClick={() => onBack()}><ArrowLeft size={14} aria-hidden /> {w.code.back}</Button>
      </form>
    </OutsideFrame>
  )
}
