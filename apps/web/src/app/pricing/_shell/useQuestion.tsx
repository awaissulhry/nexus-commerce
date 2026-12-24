'use client'

/** One question before something that a person may not mean: what will happen, one yes, one no. `ask` answers true or false. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

export interface Question { title: string; words: ReactNode; yes: string; no?: string; danger?: boolean }
export function useQuestion(touch: boolean): { ask: (question: Question) => Promise<boolean>; window: ReactNode } {
  const [open, setOpen] = useState<Question | null>(null)
  const answer = useRef<((yes: boolean) => void) | null>(null)
  const ask = useCallback((question: Question) => new Promise<boolean>((resolve) => { answer.current?.(false); answer.current = resolve; setOpen(question) }), [])
  const say = useCallback((yes: boolean) => { const tell = answer.current; answer.current = null; setOpen(null); tell?.(yes) }, [])
  useEffect(() => () => answer.current?.(false), [])
  const size = touch ? undefined : 'sm' as const
  return {
    ask,
    window: open && (
      <Modal open onClose={() => say(false)} title={open.title} size="sm" sheet footer={(
        <><Button size={size} touch={touch} onClick={() => say(false)}>{open.no ?? 'Cancel'}</Button><Button size={size} touch={touch} variant={open.danger ? 'danger' : 'primary'} data-autofocus onClick={() => say(true)}>{open.yes}</Button></>
      )}>{open.words}</Modal>
    ),
  }
}
