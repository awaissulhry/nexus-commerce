'use client'

/** What happened, with Undo beside it; then the words say how it ended. */
import { useState } from 'react'
import { Undo2 } from 'lucide-react'
import { Button } from '@/design-system/primitives'
import f from './insights.module.css'

export function UndoWords({ words, undo, after = 'It is as it was.' }: { words: string; undo: () => Promise<string | null>; /** What stands there once it is undone. */ after?: string }) {
  const [state, setState] = useState<'ready' | 'busy' | 'done'>('ready')
  const [problem, setProblem] = useState<string | null>(null)
  if (state === 'done') return <>{after}</>
  const press = async () => {
    setState('busy')
    const wrong = await undo()
    setProblem(wrong)
    setState(wrong ? 'ready' : 'done')
  }
  return (
    <span className={f.undo}>
      <span>{problem ? `Could not undo: ${problem}` : words}</span>
      <Button size="sm" variant="quiet" heldReason={state === 'busy' ? 'Putting it back…' : null} onClick={() => void press()}><Undo2 size={13} aria-hidden />{problem ? 'Try again' : 'Undo'}</Button>
    </span>
  )
}
