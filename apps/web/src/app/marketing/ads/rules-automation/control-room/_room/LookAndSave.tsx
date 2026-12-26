'use client'

/**
 * One look before anything is saved: each change from what to what, one yes, an answer for each, and the way back. What stands now is
 * read again first, so that a change somebody else made a minute ago is seen, not written over.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ReviewChangesModal, type ReviewConflict, type ReviewState } from '@/design-system/patterns'
import { afterBack, linesStand } from '../../_rules/stands'
import { runLines, saveAll, type LookLine } from './lines'

export { saveAll, type LookLine }
export interface LookProps {
  lines: readonly LookLine[]; title: string; saveLabel: string; summary: string; /** The words of the tick. It stands there when a line has `raise`. */ ack?: string; doneVerb?: string
  /** Why nothing can be saved, though the look is open. */
  held?: string | null
  /** What the last reading says about a line: it stands with it, and asks for the tick. */
  notes?: Readonly<Record<string, string>>
  /** Reads what stands now. A text: it could not be read. */
  check: () => Promise<readonly ReviewConflict[] | string>
  onClose: () => void
  /** Something was saved, or put back. */
  onChanged: (saved: readonly string[]) => void
}
export function LookAndSave({ lines: now, title, saveLabel, summary, ack, doneVerb, held, notes, check, onClose, onChanged }: LookProps) {
  // The lines of the moment it opened: a new reading behind the window takes none away while it is saved.
  const [lines] = useState(now), [state, setState] = useState<ReviewState>({ phase: 'reading' }), [stands, setStands] = useState<readonly string[]>([]), [undoing, setUndoing] = useState(false), look = useRef(check); look.current = check
  const read = useCallback(async () => { setState({ phase: 'reading' }); const said = await look.current(); setState(typeof said === 'string' ? { phase: 'failed', error: said } : { phase: 'ready', conflicts: said }) }, [])
  useEffect(() => { void read() }, [read])
  const save = async () => {
    setState({ phase: 'saving', done: 0 })
    const { results, stands: there } = await runLines(lines, 'save', (done) => setState({ phase: 'saving', done }))
    setStands(there); setState({ phase: 'done', results }); if (there.length) onChanged(lines.map((l) => l.change.id).filter((id) => results[id]?.ok))
  }
  // What did not go back stays in the list, so that it can be asked once more.
  const undo = async () => {
    setUndoing(true)
    const { results, stands: left } = await runLines(lines.filter((l) => stands.includes(l.change.id)), 'back')
    setUndoing(false); setStands(left); setState((s) => ({ phase: 'done', results: afterBack(s.phase === 'done' ? s.results : {}, results) })); onChanged([])
  }
  return <ReviewChangesModal open size="xl" changes={lines.map(({ change: c }) => (notes?.[c.id] ? { ...c, raise: true, note: [c.note, notes[c.id]].filter(Boolean).join('. ') } : c))} leadHeld={held ?? null} state={state} doneLine={state.phase === 'done' ? linesStand(lines.map((l) => l.change), state.results) : undefined} title={title} saveLabel={saveLabel} summary={summary} ackLabel={ack} doneVerb={doneVerb} onSave={() => void save()} onRetry={() => void read()} onUndo={state.phase === 'done' && stands.length ? () => void undo() : undefined} undoing={undoing} onClose={onClose} onDone={onClose} />
}
