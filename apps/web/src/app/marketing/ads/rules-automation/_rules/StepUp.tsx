'use client'

/** A step up of one rule, or of a helper that works alone: from what to what, the tick, the answer, and the way back. */
import { useCallback, useState, type ReactNode } from 'react'
import { Review } from '../../_parts/money/Review'
import { MODE_WORD, type BidMode } from '../bid/rules/bidRulesModel'
import { runLines, type OrderLine, type Said } from './inOrder'
import { linesStand, rulesStand, type Answers } from './stands'
import { setRuleStep, upWays } from './step'

export interface Higher {
  id: string; name: string
  /** In words: "Off", "Auto". */
  now: string; next: string
  /** What it does then. */
  note: string
  /** What the person ticks. */
  ack: string
  /** It is no rule: what its switch is called. */
  what?: string
  /** Other words than "Set … to …" for the question and for the yes. */
  ask?: string; yes?: string
  /** Other words than "On Auto" and "Back on Ask me" for what stands after the yes, and after the way back. */
  is?: { save: string; back: string }
  save: () => Promise<Said>
  back: () => Promise<Said>
}
const DOES: Readonly<Record<BidMode, string>> = { OFF: 'It does nothing', WATCH: 'It writes down what it would do, and changes nothing', ASK: 'Each change waits for your yes', AUTO: 'It changes your ads by itself, inside its limits' }
/** A rule on a higher step, in words. */
export const higher = (r: { id: string; name: string }, now: BidMode, next: BidMode): Omit<Higher, 'save' | 'back'> => ({
  id: r.id, name: r.name, now: MODE_WORD[now], next: MODE_WORD[next], note: DOES[next],
  ack: next === 'AUTO' ? 'I understand: it changes my ads by itself from its next check.' : 'I understand: it may do more than now.',
})

/** The tick of a window that puts many rules on Auto at once: it says how many. */
export const manyAlone = (n: number): string => `I understand: ${n === 1 ? '1 rule changes my ads by itself' : `${n} rules change my ads by themselves`}, from ${n === 1 ? 'its' : 'their'} next check.`

/** `onChanged`: after the answer, and after the way back: read again. */
export function StepUp({ up, onChanged, onClose }: { up: Higher; onChanged: () => void; onClose: () => void }) {
  const line: OrderLine = { change: { id: up.id, where: up.name, what: up.what ?? 'How it runs', now: up.now, next: up.next, raise: true, note: up.note }, good: up.is ?? { save: `On ${up.next}`, back: `Back on ${up.now}` }, save: up.save, back: up.back }
  const run = async (which: 'save' | 'back'): Promise<Answers> => { const { results } = await runLines([line], which); return which === 'back' ? Object.fromEntries(Object.entries(results).map(([id, r]) => [id, { ...r, verb: 'taken back' }])) : results }
  return <Review title={up.ask ?? `Set “${up.name}” to ${up.next}?`} saveLabel={up.yes ?? `Yes, set it to ${up.next}`} summary="It counts from the next check. You can take it back at any time." ackLabel={up.ack} labels={{ undo: 'Take back', undoing: 'Taking back…' }}
    changes={[line.change]} send={() => run('save')} back={() => run('back')} says={(r) => (up.what ? linesStand([line.change], r) : rulesStand([line.change], r))} onSent={onChanged} onClose={onClose} />
}

/** The step of a rule on a page that is not the list of its rules. `after`: read again. `onNo`: why it was not done, `onRuns`: how it runs now; both said after that reading. */
export function useStep(after: () => unknown, onNo: (words: string, name: string) => void, onRuns?: (runs: BidMode, name: string) => void): { pick: (r: { id: string; name: string }, next: BidMode) => Promise<void>; busy: string | null; window: ReactNode } {
  const [up, setUp] = useState<Higher | null>(null), [busy, setBusy] = useState<string | null>(null)
  const pick = useCallback(async (r: { id: string; name: string }, next: BidMode) => {
    setBusy(r.id)
    const said = await setRuleStep(r.id, next)
    setBusy(null)
    if ('up' in said) { setUp({ ...higher(r, said.up.now, said.up.next), ...upWays(r.id, next) }); return }
    await after(); if ('no' in said) onNo(said.no, r.name); else onRuns?.(said.runs, r.name)
  }, [after, onNo, onRuns])
  return { pick, busy, window: up && <StepUp up={up} onChanged={() => void after()} onClose={() => setUp(null)} /> }
}
