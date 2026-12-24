'use client'

/** The first load, and Nexus does not answer: nobody is signed out. It counts down and goes on by itself. No data is behind it. */
import { useEffect, useState } from 'react'
import { CloudOff, RotateCw } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { nexusAnswers, useNexusAnswers } from '@/lib/auth/nexus-answers'
import { useSecondsUntil } from '@/lib/auth/useSecondsUntil'
import { teamLang, type TeamLang } from './languages'
import { Hero, OutsideSheet } from './OutsideFrame'
import { fill, TEAM } from './teamWords'
import s from './outside.module.css'

export default function NoAnswer() {
  const { lost } = useNexusAnswers()
  const [lang, setLang] = useState<TeamLang>('en')
  useEffect(() => { try { setLang(teamLang(localStorage.getItem('nexus:locale'))) } catch { /* private window */ } }, [])
  const seconds = useSecondsUntil(lost?.nextAt ?? null)
  const w = TEAM[lang].silent
  const trying = !lost || lost.trying || seconds === 0
  return (
    <OutsideSheet who="nexus" lang={lang}>
      <Hero tone="amber" icon={<CloudOff size={24} />} title={lost?.offline ? w.off : w.title} sub={lost?.offline ? w.offS : w.sub} />
      <div className={s.form}>
        <p className={s.quiet} aria-hidden>{trying ? w.trying : fill(w.next, { n: String(seconds) })}</p>
        <Button variant="primary" size="lg" touch className={s.big} heldReason={trying ? w.trying : null} onClick={nexusAnswers.tryNow}><RotateCw size={16} aria-hidden /> {w.now}</Button>
      </div>
    </OutsideSheet>
  )
}
