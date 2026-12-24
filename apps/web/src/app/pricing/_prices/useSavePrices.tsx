'use client'

/**
 * The one way a page sends prices: the change, the questions of the server ("Is the comma in the right place?"), the words of what
 * was not taken, and Undo. Used by the table, by "Why this price?" and by the phone.
 */
import { useCallback } from 'react'
import { CommandKey } from '@/lib/command-key'
import type { PriceLineAsk, PriceSaved, Yes } from '../_lib/answers'
import { savePrices, undoChange } from '../_lib/api'
import { many } from '../_lib/words'
import { useOffer, useProblem } from '../_shell/messages'
import { usePricingArea } from '../_shell/PricingShell'
import type { Question } from '../_shell/useQuestion'

export function useSavePrices(ask: (question: Question) => Promise<boolean>) {
  const offer = useOffer(), problem = useProblem(), { refresh } = usePricingArea()
  /** Answers with what was saved, or null = nothing was. `done`: what the message says. */
  return useCallback(async (lines: PriceLineAsk[], done: (saved: PriceSaved) => string, first: readonly Yes[] = []): Promise<PriceSaved | null> => {
    const yes: Yes[] = [...first]
    for (;;) {
      const answer = await savePrices(lines, yes, new CommandKey())
      if (answer.data === null) { problem(answer.error); return null }
      const saved = answer.data
      if (saved.question && !yes.includes(saved.question.kind)) {
        if (!(await ask({ title: 'Send this price?', words: saved.question.words, yes: saved.question.kind === 'MANY' ? `Change ${many(lines.length, 'price')}` : 'Send it', no: 'Leave it' }))) return null
        yes.push(saved.question.kind)
        continue
      }
      const out = [...saved.refused, ...saved.low]
      if (out.length) problem(`${saved.saved ? `${many(out.length, 'price')} not changed. ` : ''}${out[0].size ? `Size ${out[0].size}: ` : ''}${out[0].words ?? out[0].ask ?? 'Not changed.'}`)
      else if (saved.held?.length) problem(`Saved. ${saved.held[0].words}`)
      if (saved.saved && saved.changeId) {
        const id = saved.changeId
        offer(done(saved), async () => { const wrong = await undoChange(id); refresh(); return wrong })
      }
      refresh()
      return saved
    }
  }, [ask, offer, problem, refresh])
}
