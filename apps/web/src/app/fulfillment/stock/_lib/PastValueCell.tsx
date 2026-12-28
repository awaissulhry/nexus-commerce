import { centsWords } from '../../_lib/money'
import { pastCents, type PastCostOf } from './pastValue'
import s from './pastValue.module.css'

/** The value of a row on the past day, and the cost of one piece: of that day, or today's. In a sheet under it, on a card beside it (`inline`). */
export function PastValueCell({ units, cost, inline }: { units: number; cost: PastCostOf; inline?: boolean }) {
  const cents = pastCents(units, cost)
  if (!cost || cents === null) return <span className={s.quiet} title="No cost yet: add the cost in the product sheet. Its pieces are counted, not valued.">—</span>
  return (
    <span className={inline ? s.one : s.two} title={cost.how === 'DAY' ? undefined : 'Nobody noted what it cost on that day: this is today’s cost.'}>
      <b>{centsWords(cents)}</b>
      <span className={s.quiet}>{cost.how === 'DAY' ? `${centsWords(cost.unitCostCents)} each` : `today’s ${centsWords(cost.unitCostCents)}`}</span>
    </span>
  )
}
