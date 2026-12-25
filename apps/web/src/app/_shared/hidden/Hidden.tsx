import { Lock } from 'lucide-react'
import { HIDDEN_WHY } from './hiddenMoney'
import s from './hidden.module.css'

/** A number that this person may not see. It stands where the number would stand: never a 0, a dash or "no cost". */
export function Hidden({ why = HIDDEN_WHY }: { why?: string }) {
  return <span className={s.hidden} title={why}><Lock size={12} aria-hidden /> Hidden</span>
}
