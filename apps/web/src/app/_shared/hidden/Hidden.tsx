import { Lock } from 'lucide-react'
import type { ReactNode } from 'react'
import { HIDDEN_WHY, HIDDEN_WORD } from './hiddenMoney'
import s from './hidden.module.css'

/** A number that this person may not see. It stands where the number would stand: never a 0, a dash or "no cost". */
export function Hidden({ why = HIDDEN_WHY }: { why?: string }) {
  return <span className={s.hidden} title={why}><Lock size={12} aria-hidden /> Hidden</span>
}

/** The words of a page model with the lock where they say "Hidden". */
export const withLock = (words: string, why?: string): ReactNode => (words === HIDDEN_WORD ? <Hidden why={why} /> : words)
