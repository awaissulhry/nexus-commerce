/**
 * Words that change after a press ("Approve" → "Saying it…"), in a place that does not change: room for the longest of them, so the
 * button keeps its width and nothing beside it jumps. Only the words of now are read aloud.
 *
 *   <Button …><SteadyWords now={busy ? 'Saving…' : 'Save'} all={['Save', 'Saving…']} /></Button>
 */
import s from './steadyWords.module.css'

export function SteadyWords({ now, all }: { now: string; /** Every word that can stand here. */ all: readonly string[] }) {
  return <span className={s.steady}>{[...new Set(all)].filter((words) => words !== now).map((words) => <span key={words} aria-hidden className={s.room}>{words}</span>)}<span>{now}</span></span>
}
