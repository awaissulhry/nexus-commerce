'use client'

/** What happened, with Undo beside it. The button here and the key Z are the same press; the words then say how it ended. */
import { useSyncExternalStore } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import s from './undoToast.module.css'

export interface UndoEntry {
  state: { step: 'ready' | 'busy' | 'done'; problem: string | null }
  listeners: Set<() => void>
  run: () => Promise<string | null>
}

export function UndoToast({ words, entry }: { words: string; entry: UndoEntry }) {
  const read = () => entry.state
  const state = useSyncExternalStore((listen) => { entry.listeners.add(listen); return () => { entry.listeners.delete(listen) } }, read, read)
  if (state.step === 'done') return <>It is as it was.</>
  return (
    <span className={s.row}>
      <span>{state.problem ? `Could not undo: ${state.problem}` : words}</span>
      <Button size="sm" variant="quiet" heldReason={state.step === 'busy' ? 'Putting it back…' : null} onClick={() => void entry.run()}><Undo2 size={13} aria-hidden />{state.problem ? 'Try again' : 'Undo'}</Button>
    </span>
  )
}
