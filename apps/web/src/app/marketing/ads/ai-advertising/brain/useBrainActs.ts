'use client'

/** The presses on the parts of the Brain: a step, a stop, a start. The row says it at once; the line above the list holds the time to stop. */
import { useActs, type ActWords } from '../../rules-automation/_searches/useActs'
import { stopOne } from './brainApi'
import { PART, placeOf, type PartRow } from './brainWords'

export type BrainAct = 'step' | 'stop' | 'start'
const WORDS: Record<BrainAct, ActWords> = {
  step: { busy: 'Saving…', row: 'Saved', said: (n, name) => (n === 1 ? `${name} is on its way.` : `${n} parts are on their way.`) },
  stop: { busy: 'Stopping…', row: 'Stopped', said: (n, name) => (n === 1 ? `${name} is stopped. What stands at Amazon stays as it is.` : `${n} parts are stopped. What stands at Amazon stays as it is.`) },
  start: { busy: 'Starting…', row: 'Starts again', said: (n, name) => (n === 1 ? `${name} starts again.` : `${n} parts start again.`) },
}
export function useBrainActs(after: () => Promise<unknown>) {
  return useActs<PartRow, BrainAct>({ words: WORDS, nameOf: (r) => `${PART[r.part].name}, ${placeOf(r.product)}`, many: (n) => `${n} parts`, stopOne, late: 'Too late to stop it. Set the step of before again.', after })
}
export type BrainActs = ReturnType<typeof useBrainActs>
