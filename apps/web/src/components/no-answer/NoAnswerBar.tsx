'use client'

/**
 * One calm line under the top bar while Nexus does not answer (`lib/auth/connection.ts`). The page under it stays as it is, with
 * its rows and with what was typed; the line says how old they are. It goes away by itself, after a word that all is well again.
 * It stands where the red "sign-in ended" bar stands (`SignInBar.tsx`) and takes its place meanwhile. No chunk of its own: it
 * must be there without a network.
 */
import { useEffect, useState, type Ref } from 'react'
import { CircleCheck, CloudOff, RotateCw } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import { nexusAnswers, useNexusAnswers } from '@/lib/auth/nexus-answers'
import { useSecondsUntil } from '@/lib/auth/useSecondsUntil'
import { BACK_MS, noAnswerWords } from './noAnswerWords'
import s from './noAnswerBar.module.css'

/** True while the line has something to say: Nexus does not answer, or it is back since a moment. */
export function useNoAnswerShown(): boolean {
  const { lost, backAt } = useNexusAnswers()
  const [over, setOver] = useState<number | null>(null)
  useEffect(() => {
    if (backAt === null) return
    const timer = setTimeout(() => setOver(backAt), Math.max(0, backAt + BACK_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [backAt])
  return lost !== null || (backAt !== null && over !== backAt)
}

export function NoAnswerBar({ ref }: { ref: Ref<HTMLDivElement> }) {
  const { lost } = useNexusAnswers()
  const seconds = useSecondsUntil(lost?.nextAt ?? null)
  const words = noAnswerWords(lost, seconds)
  return (
    <div ref={ref} className={s.bar} data-back={lost ? undefined : ''} data-print-hide>
      {lost ? <CloudOff size={16} aria-hidden /> : <CircleCheck size={16} aria-hidden />}
      <p className={s.text}>
        <span role="status"><b>{words.title}</b>{words.age && <> <span className={s.age}>{words.age}</span></>}</span>
        {/* Counting is for the eye: a screen reader would read every second. */}
        {words.next && <span className={s.next} aria-hidden> {words.next}</span>}
      </p>
      {lost && <Button size="sm" className={s.button} heldReason={lost.trying ? 'Trying now…' : null} onClick={nexusAnswers.tryNow}><RotateCw size={14} aria-hidden /> Try now</Button>}
    </div>
  )
}
