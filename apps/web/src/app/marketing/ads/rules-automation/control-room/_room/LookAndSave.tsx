'use client'

/**
 * One look before anything is saved: each change from what to what, one yes, an answer for each, and the way back. What stands now is
 * read again first, so that a change somebody else made a minute ago is seen, not written over.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ReviewChangesModal, type ReviewChange, type ReviewConflict, type ReviewResult, type ReviewState } from '@/design-system/patterns'

export interface LookLine {
  change: ReviewChange
  /** Null: it worked; else why not. */
  save: () => Promise<string | null>
  /** Puts back what stood there. */
  back: () => Promise<string | null>
}
export interface LookProps {
  lines: readonly LookLine[]; title: string; saveLabel: string; summary: string; ack?: string; doneVerb?: string
  /** Reads what stands now. A text: it could not be read. */
  check: () => Promise<readonly ReviewConflict[] | string>
  onClose: () => void
  /** Something was saved, or put back. */
  onChanged: (saved: readonly string[]) => void
}
/** One after the other: a switch that is refused never holds the next one back. */
export async function saveAll(lines: readonly LookLine[], which: 'save' | 'back', tell: (done: number) => void = () => {}): Promise<Record<string, ReviewResult>> {
  const out: Record<string, ReviewResult> = {}
  for (const [i, l] of lines.entries()) { const why = await l[which](); out[l.change.id] = why ? { ok: false, words: why, ...(which === 'back' ? { verb: 'put back' } : {}) } : { ok: true, words: which === 'back' ? 'Put back' : 'Saved', ...(which === 'back' ? { verb: 'put back' } : {}) }; tell(i + 1) }
  return out
}
export function LookAndSave({ lines: now, title, saveLabel, summary, ack, doneVerb, check, onClose, onChanged }: LookProps) {
  // The lines of the moment it opened: a new reading behind the window takes none away while it is saved.
  const [lines] = useState(now), [state, setState] = useState<ReviewState>({ phase: 'reading' }), [saved, setSaved] = useState<readonly string[]>([]), [undoing, setUndoing] = useState(false), look = useRef(check); look.current = check
  const read = useCallback(async () => { setState({ phase: 'reading' }); const said = await look.current(); setState(typeof said === 'string' ? { phase: 'failed', error: said } : { phase: 'ready', conflicts: said }) }, [])
  useEffect(() => { void read() }, [read])
  const save = async () => {
    setState({ phase: 'saving', done: 0 })
    const results = await saveAll(lines, 'save', (done) => setState({ phase: 'saving', done })), ok = lines.map((l) => l.change.id).filter((id) => results[id]?.ok)
    setSaved(ok); setState({ phase: 'done', results }); if (ok.length) onChanged(ok)
  }
  const undo = async () => {
    setUndoing(true)
    const results = await saveAll(lines.filter((l) => saved.includes(l.change.id)), 'back')
    setUndoing(false); setSaved([]); setState((s) => ({ phase: 'done', results: { ...(s.phase === 'done' ? s.results : {}), ...results } })); onChanged([])
  }
  return <ReviewChangesModal open size="xl" changes={lines.map((l) => l.change)} state={state} title={title} saveLabel={saveLabel} summary={summary} ackLabel={ack} doneVerb={doneVerb} onSave={() => void save()} onRetry={() => void read()} onUndo={state.phase === 'done' && saved.length ? () => void undo() : undefined} undoing={undoing} onClose={onClose} onDone={onClose} />
}
