'use client'

/**
 * "The day in short": how yesterday went, in three sentences. The plain sentences come from the numbers and cost nothing. One
 * text of the AI for each day and language stands in their place when there is one: the first person of the day asks for it,
 * everybody reads the same one.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@/design-system/components'
import { Button, SegmentedControl, Skeleton } from '@/design-system/primitives'
import type { DayText } from '../_lib/answers'
import { get, send, tabPath } from '../_lib/api'
import { clockWords } from '../_lib/words'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import { Box } from '../_parts/parts'
import { useInsights } from '../_shell/InsightsShell'
import f from '../_parts/insights.module.css'
import s from './overview.module.css'

const KEY = 'nexus:insights:language'
/** Sentences as short lines, as people read them. */
const linesOf = (text: string) => text.split(/\n+|(?<=[.!?])\s+(?=[A-ZÀ-Ý"“])/).map((t) => t.trim()).filter(Boolean)

export function DayInShort({ touch, canWrite, timeZone }: { touch: boolean; canWrite: boolean; timeZone: string }) {
  const { tick, ready } = useInsights()
  const { toast } = useToast()
  const [language, setLanguage] = useState<'en' | 'it'>('en')
  const [text, setText] = useState<DayText | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const asked = useRef(new Set<string>())
  const now = useRef(language)
  now.current = language
  useEffect(() => { try { if (localStorage.getItem(KEY) === 'it') setLanguage('it') } catch { /* English then. */ } }, [])

  const read = useCallback(async (lang: 'en' | 'it') => {
    const answer = await get<DayText>(tabPath('/day-text', { language: lang }))
    if (now.current !== lang) return null
    if (answer.data) { setText(answer.data); setProblem(null) } else setProblem(answer.error)
    return answer.data
  }, [])
  const write = useCallback(async (lang: 'en' | 'it', again: boolean) => {
    setBusy(true)
    const answer = await send<DayText>('POST', tabPath('/day-text'), { language: lang, again })
    setBusy(false)
    if (now.current !== lang) return
    if (answer.data) { setText(answer.data); if (again && answer.data.state !== 'READY') toast('No new text came. The old words stay.', 'warning') } else if (again) toast(answer.error, 'danger')
  }, [toast])

  useEffect(() => {
    if (!ready) return
    let timer: number | null = null
    void read(language).then((t) => {
      if (!t) return
      // The first person of the day asks for the text, once for a language.
      if (t.state === 'NONE' && canWrite && !asked.current.has(`${t.day}${language}`)) { asked.current.add(`${t.day}${language}`); void write(language, false) }
      if (t.state === 'WRITING') timer = window.setTimeout(() => void read(language), 5_000)
    })
    return () => { if (timer !== null) window.clearTimeout(timer) }
  }, [language, ready, tick, canWrite, read, write])

  const lines = text ? (text.text ? linesOf(text.text) : text.sentences) : []
  const sub = !text ? undefined : text.text && text.writtenAt ? `AI, ${clockWords(text.writtenAt, timeZone)}` : busy || text.state === 'WRITING' ? 'the AI is writing' : 'from the numbers'
  return (
    <Box className={s.brief} title="The day in short" sub={sub}
      action={<>
        <SegmentedControl size="sm" ariaLabel="Language" value={language} onChange={(v) => { setLanguage(v as 'en' | 'it'); try { localStorage.setItem(KEY, v) } catch { /* Not kept. */ } }} options={[{ value: 'en', label: 'EN' }, { value: 'it', label: 'IT' }]} />
        {text && text.state !== 'AI_OFF' && canWrite && <Button size="sm" touch={touch} heldReason={busy ? 'The AI is writing' : null} onClick={() => void write(language, true)}><SteadyWords now={busy ? 'Writing…' : 'Write again'} all={['Write again', 'Writing…']} /></Button>}
      </>}>
      {!text && !problem ? <div className={s.briefList}><Skeleton height={14} /><Skeleton height={14} /><Skeleton height={14} width="60%" /></div>
        : !text ? <p className={f.quiet}>{problem} <Button size="xs" onClick={() => void read(language)}>Try again</Button></p>
          : <>
            <ul className={s.briefList} lang={language} aria-live="polite">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
            {text.why && canWrite && <p className={s.briefWhy}>{text.why} These words come from the numbers.</p>}
          </>}
    </Box>
  )
}
