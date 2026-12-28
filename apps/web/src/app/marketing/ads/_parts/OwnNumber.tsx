'use client'

/** No goal is offered, with the reason, and a person may still type a number of their own. The same words and the same tick on every page that offers goals. */
import { Field } from '@/design-system/components'
import { Checkbox } from '@/design-system/primitives'
import { PercentStepper } from './PercentStepper'
import { NO_TAX } from '../_shared/leaves'
import { isTaxWords, MAY_LOSE } from '../_shared/ownNumber'
import { Planned } from './Planned'

export function OwnNumber({ why = NO_TAX, losing = [], value, onChange, min = 1, max = 500, sure, onSure }: { /** Why no goal is offered (`goalsClosed`). */ why?: string; /** Who loses money (`losingWords`). */ losing?: readonly string[]; value: number | null; onChange: (n: number | null) => void; min?: number; max?: number; /** The tick, on a page that has no window for the yes. */ sure?: boolean; onSure?: (sure: boolean) => void }) {
  return (
    <div className="ads-col ads-gap">
      <p className="ads-check warn"><span><b>{why}.</b>{isTaxWords(why) && <> To fill it in here: <Planned /></>}{losing.length > 0 && ` ${losing.join(' ')}`}</span></p>
      <Field label="Your own number" hint="What the ads may cost, in percent of their sales"><PercentStepper value={value ?? ''} min={min} max={max} suffix="%" onChange={(v) => onChange(Math.round(Number(v)) || null)} aria-label="Your own number, in percent" /></Field>
      {onSure && value !== null && <Checkbox checked={sure} onChange={(e) => onSure(e.target.checked)} label={MAY_LOSE} />}
    </div>
  )
}
