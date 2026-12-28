'use client'

/**
 * Cash flow › "Beside today's plan": which what-if stands beside it ("If …"), what it does to these weeks, and one press to take it off. The card is
 * always there, and its words have their room before a what-if is picked, so nothing below it moves when one comes or goes.
 */
import { Card } from '@/design-system/components'
import { Button, SegmentedControl, Select } from '@/design-system/primitives'
import type { IfView } from './cashFlowModel'
import type { Scenario } from './whatIfModel'
import s from './plan.module.css'

export interface CashIfCardProps {
  /** Null: the list is still read. */
  scenarios: Scenario[] | null
  /** The one in the address. */
  ifId: string | null
  /** Its name, when its numbers are on the page. */
  name: string | null
  /** What it does, or why it cannot be shown. */
  words: string | null
  narrow: boolean
  view: IfView
  /** Without cash on hand there is no balance to draw. */
  canBalance: boolean
  onView: (v: IfView) => void
  onPick: (id: string | null) => void
}

export function CashIfCard({ scenarios, ifId, name, words, narrow, view, canBalance, onView, onPick }: CashIfCardProps) {
  return (
    <Card padded>
      <div className={s.cardBody}>
        <div className={s.cardHead}>
          <h3 className={s.cardTitle}>Beside today&apos;s plan</h3>
          <div className={s.row}>
            <Select size="sm" aria-label="A what-if beside today's plan" value={ifId ?? ''} onChange={e => onPick(e.target.value || null)}>
              <option value="">No what-if</option>
              {ifId && !scenarios?.some(x => x.id === ifId) && <option value={ifId}>{scenarios ? 'A what-if that is gone' : 'Reading…'}</option>}
              {scenarios?.map(x => <option key={x.id} value={x.id}>If {x.name}</option>)}
            </Select>
            <SegmentedControl ariaLabel="What the chart shows" size="sm" touch={narrow} disabled={!name || !canBalance} value={name ? view : 'out'} onChange={v => onView(v as IfView)} options={[{ value: 'out', label: 'Money out' }, { value: 'balance', label: 'Balance' }]} />
            <Button size="sm" touch={narrow} heldReason={ifId ? null : 'No what-if stands beside it'} onClick={() => onPick(null)}>Take it off</Button>
          </div>
        </div>
        <p className={s.ifWords} aria-live="polite">
          {name && !narrow && <strong>If {name}: </strong>}
          {words ?? (ifId ? 'Reading…' : 'Pick a what-if to see what it pays, beside what you pay today. Nothing is saved.')}
          {name ? (narrow ? ' Nothing is saved.' : " Where two amounts stand: today's plan → if. Nothing is saved.") : ''}
        </p>
      </div>
    </Card>
  )
}
