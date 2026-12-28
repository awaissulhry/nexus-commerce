'use client'

/** Every press on the page AI Advertising › Goals. The step is saved at once; the line above the list says what became of it and puts it back. "Auto" is not put back: it is closed. */
import { useActs, type Answer, type ActWords, type Back } from '../../rules-automation/_searches/useActs'
import { setModes, archiveGoals, restoreGoals, saveLimits } from './goalsApi'
import type { GoalDoing } from './goalWords'

export type GoalAct = 'off' | 'ask' | 'save' | 'archive' | 'restore'
const way = (busy: string, row: string, one: string, many: string): ActWords => ({ busy, row, said: (n, name) => (n === 1 ? `${name}${one}` : `${n} ${many}`) })
const WORDS: Record<GoalAct, ActWords> = {
  off: way('Switching off…', 'Off', ' is off. What stands at Amazon stays as it is.', 'are off. What stands at Amazon stays as it is.'), ask: way('Saving…', 'Ask me', ' asks you before each change now.', 'ask you before each change now.'),
  save: way('Saving…', 'Saved', ' is saved. Nexus takes it at its next look, in 15 minutes at most.', 'are saved.'), archive: way('Archiving…', 'Archived', ' is archived. Its campaigns stay on at Amazon.', 'goals are archived. Their campaigns stay on at Amazon.'),
  restore: way('Bringing back…', 'Back, and off', ' is back. It is off until you say so.', 'goals are back. They are off until you say so.'),
}
export function useGoalActs(after: () => Promise<unknown>) {
  const t = useActs<GoalDoing, GoalAct>({ words: WORDS, nameOf: (r) => r.name, many: (n) => `${n} goals`, stopOne: async () => ({ ok: false, sent: true, words: 'It is saved already' }), late: 'It is saved already.', after })
  const rowsOf = (a: Answer) => a.rows
  /** "Take it back" stands there when nothing of it stood on Auto. */
  const back = (rows: readonly GoalDoing[], run: () => Promise<Answer>, done: string): { back?: Back } => (rows.some((r) => r.was === 'AUTO') ? {} : { back: { label: 'Take it back', run: async () => rowsOf(await run()), done } })
  const step = (rows: readonly GoalDoing[], to: (r: GoalDoing) => 'OFF' | 'ASK') => t.run(rows.every((r) => to(r) === 'OFF') ? 'off' : 'ask', rows, () => setModes(rows, to), back(rows, () => setModes(rows, (r) => (r.was === 'OFF' ? 'OFF' : 'ASK')), 'The step of before is there again.'))
  return {
    ...t, step, save: (r: GoalDoing, change: object) => t.run('save', [r], () => saveLimits(r, change)),
    archive: (rows: readonly GoalDoing[]) => t.run('archive', rows, () => archiveGoals(rows), { back: { label: 'Bring back', run: async () => rowsOf(await restoreGoals(rows)), done: 'Back again, switched off.' } }), restore: (rows: readonly GoalDoing[]) => t.run('restore', rows, () => restoreGoals(rows)),
  }
}
export type GoalActs = ReturnType<typeof useGoalActs>
