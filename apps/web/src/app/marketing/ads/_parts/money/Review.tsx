'use client'

/**
 * "Look and save": what goes, line by line, before the click; then what the server said about each line. `send` answers per
 * line; what was refused stands with its reason and the window stays open for it. `back` takes back what went.
 */
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { ReviewChangesModal } from '@/design-system/patterns'
import { afterBack, linesStand, type Answers, type Line } from '../../rules-automation/_rules/stands'
import { useStopClock } from '../stopChange'
import type { Queued } from '../stopTime'
import { Fig } from './Fit'

export type Results = Answers
/** The window has no class of its own to give; its size is one. With this one it keeps its head in place when the answer comes (money.css). */
const STILL = 'lg ads-m-top' as 'lg'
/** The pressed button says "Saving…" now: it stays as wide as it was, so the one beside it does not move. */
const keepWidth = () => { const b = document.activeElement; if (b instanceof HTMLButtonElement) b.style.minWidth = `${b.offsetWidth}px` }
type Pass = Omit<ComponentProps<typeof ReviewChangesModal>, 'open' | 'state' | 'onSave' | 'onUndo' | 'undoing' | 'onClose' | 'onDone'>
const NONE: readonly Queued[] = []
export function Review({ send, atOnce, back, queued = NONE, onClose, onSent, says, ...pass }: Pass & {
  /** The window before it has shown every line already and its button said "Send": it goes now, and here stands the answer. */
  atOnce?: boolean
  send: () => Promise<Results>
  /** Take back what went; null or absent: there is no way back from here. `stop`: it still waits, and is only stopped. */
  back?: ((went: string[], stop: boolean) => Promise<Results>) | null
  /** What of it waits, and until when: so long the button says "Stop", after that "Take back". Absent: "Undo". */
  queued?: readonly Queued[]
  /** `results`: what the server said, null when nothing was sent. */
  onClose: (results: Results | null) => void
  /** Right after the answer, also when a part was refused: read again. */
  onSent?: (results: Results) => void
  /** The line above the results, when counting them does not say what stands there. Default: `linesStand`. */
  says?: (results: Results) => Line | undefined
}) {
  const [results, setResults] = useState<Results | null>(null), [busy, setBusy] = useState(false), [taken, setTaken] = useState<'no' | 'late' | 'yes'>('no'), wentFirst = useRef<string[]>([]), once = useRef(false)
  // After the answer the page reads again, and what was a change is none any more: the window keeps the lines that were sent.
  const [sent, setSent] = useState<Pick<Pass, 'changes' | 'title' | 'metrics'> | null>(null)
  const save = async () => {
    if (once.current) return
    once.current = true; keepWidth(); setSent({ changes: pass.changes, title: pass.title, metrics: pass.metrics }); setBusy(true)
    const r = await send()
    setResults(r); setBusy(false); onSent?.(r)
  }
  const first = useRef(save)
  useEffect(() => { if (atOnce) void first.current() }, [atOnce]) // `once`: never sent a second time
  const sends = queued !== NONE, now = useStopClock(queued), stop = taken === 'no' && queued.some((q) => q.stopAt > now)
  // After a "Stop" that came too late the same lines can still be taken back. So can a line whose answer was lost: it may stand there.
  const went = taken === 'late' ? wentFirst.current : Object.entries(results ?? {}).filter(([, r]) => r.ok || (r.stands && r.stands !== 'old')).map(([id]) => id)
  const undo = async () => {
    setBusy(true); wentFirst.current = went
    const r = await back!(went, stop), said = Object.values(r)
    // Not saved, or not known yet: nothing is decided, and the same button can be pressed again.
    if (said.length && said.every((x) => x.verb === 'again')) { setResults({ ...results, ...Object.fromEntries(Object.entries(r).map(([id, x]) => [id, { ...x, ok: true }])) }); setBusy(false); return }
    // Too late to stop: it did go, so the line stays one that went, with the reason in its words.
    const late = stop && said.every((x) => !x.ok), all = late ? { ...results, ...Object.fromEntries(Object.entries(r).map(([id, x]) => [id, { ...x, ok: true }])) } : afterBack(results ?? {}, r)
    setResults(all); setTaken(late ? 'late' : 'yes'); setBusy(false); onSent?.(all)
  }
  // A sum of seven figures takes a smaller letter where its box is narrow (a phone).
  const sums = (sent ?? pass).metrics?.map((m) => (typeof m.value === 'string' ? { ...m, value: <Fig>{m.value}</Fig> } : m))
  return <ReviewChangesModal size={STILL} doneLine={results ? (says ?? ((r: Results) => linesStand((sent ?? pass).changes, r)))(results) : undefined} {...pass} {...sent} metrics={sums} labels={{ ...(sends ? { undo: stop ? 'Stop' : 'Take back', undoing: 'One moment…' } : {}), ...pass.labels }} open onClose={() => { if (!busy || results) onClose(results) }} onSave={() => void save()} state={results ? { phase: 'done', results } : busy ? { phase: 'saving' } : { phase: 'ready' }} onUndo={results && back && went.length && taken !== 'yes' ? () => void undo() : undefined} undoing={busy && !!results} onDone={() => onClose(results)} />
}
/** Every line of a request that failed as a whole gets the same sentence. */
export const allFailed = (ids: readonly string[], words: string): Results => Object.fromEntries(ids.map((id) => [id, { ok: false, words }]))
