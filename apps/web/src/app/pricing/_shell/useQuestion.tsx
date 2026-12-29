'use client'

/**
 * One question before something that a person may not mean: what will happen, one yes, one no. `ask` answers true or false.
 * With `run` the question stays open until the answer of the server is there; when it is a no, its words stand in the window and
 * the person can press again.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'

const WORKS = 'One moment…'
export interface Question {
  title: string; words: ReactNode; yes: string; no?: string; danger?: boolean
  /** What the yes does. null = it is done; else the words why not. */
  run?: () => Promise<string | null>
}
export function useQuestion(touch: boolean): { ask: (question: Question) => Promise<boolean>; window: ReactNode } {
  const [open, setOpen] = useState<Question | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const works = useRef(false)
  const answer = useRef<((yes: boolean) => void) | null>(null)
  const ask = useCallback((question: Question) => new Promise<boolean>((resolve) => { answer.current?.(false); answer.current = resolve; setWrong(null); setOpen(question) }), [])
  const say = useCallback((yes: boolean) => { const tell = answer.current; answer.current = null; setOpen(null); tell?.(yes) }, [])
  useEffect(() => () => answer.current?.(false), [])
  const press = async () => {
    if (!open || works.current) return
    if (!open.run) { say(true); return }
    works.current = true; setBusy(true); setWrong(null)
    const words = await open.run()
    works.current = false; setBusy(false)
    if (words === null) say(true); else setWrong(words)
  }
  const size = touch ? undefined : 'sm' as const, held = busy ? 'The answer is on its way' : null
  return {
    ask,
    window: open && (
      <Modal open onClose={() => { if (!works.current) say(false) }} closeHeld={held} title={open.title} size="sm" sheet footer={(
        <><Button size={size} touch={touch} heldReason={held} onClick={() => say(false)}>{open.no ?? 'Cancel'}</Button><Button size={size} touch={touch} variant={open.danger ? 'danger' : 'primary'} data-autofocus heldReason={held} onClick={() => void press()}>{open.run ? <SteadyWords now={busy ? WORKS : open.yes} all={[open.yes, WORKS]} /> : open.yes}</Button></>
      )}>{open.words}{wrong && <div style={{ marginTop: 'var(--nds-space-12)' }}><Banner tone="danger" title={wrong} /></div>}</Modal>
    ),
  }
}
