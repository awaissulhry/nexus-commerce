'use client'

/** "Done. Undo": what happened stands at the bottom with its way back; the key Z does the same press. */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { Undo2 } from 'lucide-react'
import { useToast } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import s from './undo.module.css'

interface Entry { state: { step: 'ready' | 'busy' | 'done'; problem: string | null; /** What is not as it was, after an Undo that worked. */ said?: string }; listeners: Set<() => void>; run(): Promise<void> }
function UndoWords({ words, entry }: { words: string; entry: Entry }) {
  const read = () => entry.state, state = useSyncExternalStore(listen => { entry.listeners.add(listen); return () => { entry.listeners.delete(listen) } }, read, read)
  if (state.step === 'done') return <>{state.said ? `It is back. ${state.said}` : 'It is as it was.'}</>
  return <span className={s.row}><span>{state.problem ? `Could not undo: ${state.problem}` : words}</span><Button size="sm" variant="quiet" heldReason={state.step === 'busy' ? 'Putting it back…' : null} onClick={() => void entry.run()}><Undo2 size={13} aria-hidden />{state.problem ? 'Try again' : 'Undo'}</Button></span>
}
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/** `done(words, back)`: `back` answers null, or why it did not work, or `said`: it worked, and this is not as it was. */
export function useUndo(keys = true) {
  const { toast } = useToast(), last = useRef<Entry | null>(null)
  const done = useCallback((words: string, back?: () => Promise<string | null | { said: string }>) => {
    if (!back) { toast(words, 'success'); return }
    const entry: Entry = { state: { step: 'ready', problem: null }, listeners: new Set(), run: async () => {
      if (entry.state.step !== 'ready') return
      const say = (state: Entry['state']) => { entry.state = state; entry.listeners.forEach(l => l()) }
      say({ step: 'busy', problem: null }); const answer = await back(), problem = typeof answer === 'string' ? answer : null; say(problem ? { step: 'ready', problem } : { step: 'done', problem: null, said: typeof answer === 'object' ? answer?.said : undefined }); if (!problem && last.current === entry) last.current = null
    } }
    last.current = entry; toast(<UndoWords words={words} entry={entry} />, 'success', { duration: 10_000 })
  }, [toast])
  useEffect(() => {
    if (!keys) return
    const onKey = (event: KeyboardEvent) => { if (event.key.toLowerCase() === 'z' && !event.altKey && !event.shiftKey && !typing(event.target) && last.current?.state.step === 'ready') { event.preventDefault(); void last.current.run() } }
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey)
  }, [keys])
  const failed = useCallback((words: string) => toast(words, 'danger'), [toast])
  return { done, failed, say: toast }
}
