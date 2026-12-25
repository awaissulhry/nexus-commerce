/** What was just done on a money page: one line above its list, with the way back. */
import type { ReactNode } from 'react'
import type { Said as Shared } from '../_rules/useRuleTasks'

export interface Said { tone: 'success' | 'warning' | 'danger'; title: string; words: ReactNode; action?: { label: string; run: () => void } }
/** The line of the shared windows of a rule; `say` puts the answer of its way back in the same place. */
export const saidOf = (s: Shared | null, say: (s: Said | null) => void): Said | null =>
  s && { tone: s.tone, title: s.words, words: s.back ? 'It counts from the next check.' : '', ...(s.back ? { action: { label: 'Take back', run: () => void s.back!().then((r) => say({ tone: r.tone, title: r.words, words: '' })) } } : {}) }
