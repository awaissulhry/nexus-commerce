'use client'

/** What happened, with Undo beside it: one press puts it back and says so; it can never run twice. */
import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { useNarrow } from '@/design-system/components'
import { Button } from '@/design-system/primitives'

/**
 * `done`: what is true after the Undo, when it is not simply "as it was". `onUndo` answers null, a problem (it can be tried
 * again), or `said`: it ended, and this is what is true now (a part of it stays as it is).
 */
export function UndoMessage({ words, done = 'Undone. Everything is as it was.', onUndo }: { words: string; done?: string; onUndo: () => Promise<string | null | { said: string }> }) {
  const [said, setSaid] = useState<string | null>(null)
  const [state, setState] = useState<'ready' | 'busy' | 'done'>('ready')
  const [failed, setFailed] = useState<string | null>(null)
  const phone = useNarrow()
  const run = async () => {
    if (state !== 'ready') return
    setState('busy')
    const answer = await onUndo()
    const problem = typeof answer === 'string' ? answer : null
    if (answer !== null && typeof answer === 'object') setSaid(answer.said)
    setFailed(problem)
    setState(problem ? 'ready' : 'done')
  }
  if (state === 'done') return <>{said ?? done}</>
  return (
    <>
      {failed ? `Could not undo: ${failed} ` : `${words} `}
      <Button size="sm" variant="quiet" touch={phone} heldReason={state === 'busy' ? 'Putting it back…' : null} onClick={() => void run()}>
        <Undo2 size={13} aria-hidden /> {failed ? 'Try again' : 'Undo'}
      </Button>
    </>
  )
}
