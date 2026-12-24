'use client'

/** What happened, with Undo beside it: one press puts it back and says so; it can never run twice. */
import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@/design-system/primitives'

/** `done`: what is true after the Undo, when it is not simply "as it was". */
export function UndoMessage({ words, done = 'Undone. Everything is as it was.', onUndo }: { words: string; done?: string; onUndo: () => Promise<string | null> }) {
  const [state, setState] = useState<'ready' | 'busy' | 'done'>('ready')
  const [failed, setFailed] = useState<string | null>(null)
  const run = async () => {
    if (state !== 'ready') return
    setState('busy')
    const problem = await onUndo()
    setFailed(problem)
    setState(problem ? 'ready' : 'done')
  }
  if (state === 'done') return <>{done}</>
  return (
    <>
      {failed ? `Could not undo: ${failed} ` : `${words} `}
      <Button size="sm" variant="quiet" heldReason={state === 'busy' ? 'Putting it back…' : null} onClick={() => void run()}>
        <Undo2 size={13} aria-hidden /> {failed ? 'Try again' : 'Undo'}
      </Button>
    </>
  )
}
