'use client'

/** Every press on the page Nexus Brain: a step, a stop, a start, a number, a lock, a campaign, a product. What was pressed says it at once; the line above holds the time to stop. */
import { useActs, type ActWords } from '../../rules-automation/_searches/useActs'
import { stopOne } from './brainApi'
import type { Doing } from './brainWords'

export type BrainAct = 'step' | 'stop' | 'start' | 'save' | 'add' | 'away'
const way = (busy: string, row: string, one: string, many: string): ActWords => ({ busy, row, said: (n, name) => (n === 1 ? `${name.replace(/^“|”$/g, '')}${one}` : `${n} ${many}`) })
const WORDS: Record<BrainAct, ActWords> = {
  step: way('Saving…', 'Saved', ': the new step is on its way.', 'steps are on their way.'), save: way('Saving…', 'Saved', ' is on its way.', 'changes are on their way.'), start: way('Starting…', 'Starts again', ' starts again.', 'parts start again.'),
  stop: way('Stopping…', 'Stopped', ' is stopped. What stands at Amazon stays as it is.', 'parts are stopped. What stands at Amazon stays as it is.'),
  add: way('Adding…', 'Added', ' comes to the Brain. Every part starts with Watch.', 'products come to the Brain.'), away: way('Taking away…', 'Taken away', ' leaves the Brain.', 'products leave the Brain.'),
}
export function useBrainActs(after: () => Promise<unknown>) {
  return useActs<Doing, BrainAct>({ words: WORDS, nameOf: (r) => r.name, many: (n) => `${n} changes`, stopOne, late: 'It is too late to stop it. Set the value of before again.', after })
}
export type BrainActs = ReturnType<typeof useBrainActs>
