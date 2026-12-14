'use client'

/**
 * Replenishment › Suggestions — the "Basis: Forecast · Sales 30 d" chip by the presets (boards R01, R03): Recommend from
 * Forecast / Period + uplift %, and the Sales column's window. A period basis is a VIEW ONLY: the server stores nothing
 * and no automation reads it (R5); the chip then turns amber and says so.
 */
import { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { DetailPopover } from '@/design-system/components'
import { Input, Pill, SegmentedControl, Select } from '@/design-system/primitives'
import { SALES_WINDOWS, type SuggestionsState } from './suggestionsModel'
import s from './suggestions.module.css'

export interface BasisChipProps {
  state: Pick<SuggestionsState, 'basis' | 'uplift' | 'salesDays'>
  onChange: (next: Pick<SuggestionsState, 'basis' | 'uplift' | 'salesDays'>) => void
}

export const basisWords = (b: BasisChipProps['state']): string =>
  b.basis === 'period'
    ? `Basis: Period ${b.uplift >= 0 ? '+' : ''}${b.uplift} % · view only`
    : `Basis: Forecast · Sales ${b.salesDays} d`

export function BasisChip({ state, onChange }: BasisChipProps) {
  const [uplift, setUplift] = useState(String(state.uplift))
  useEffect(() => { setUplift(String(state.uplift)) }, [state.uplift])
  const commitUplift = () => {
    const n = Math.round(Number(uplift))
    onChange({ ...state, uplift: Number.isFinite(n) ? Math.min(500, Math.max(-90, n)) : 0 })
  }
  return (
    <DetailPopover
      trigger={<span className={s.mutedLine}>{basisWords(state)} <ChevronDown size={13} aria-hidden /></span>}
      triggerLabel={`${basisWords(state)}. Change the basis`}
      triggerClassName={`nds-btn sm${state.basis === 'period' ? ' warning' : ' tonal'}`}
      label="Basis"
      hoverDelay={0}
    >
      <div className={`${s.popBody} ${s.basisForm}`}>
        <span className={s.popTitle}>Basis</span>
        <div className={s.basisRow}>
          <span>Recommend from</span>
          <SegmentedControl
            ariaLabel="Recommend from"
            size="sm"
            value={state.basis}
            options={[{ value: 'forecast', label: 'Forecast' }, { value: 'period', label: 'Period' }]}
            onChange={v => onChange({ ...state, basis: v === 'period' ? 'period' : 'forecast' })}
          />
          {state.basis === 'period' && (
            <>
              <span>Uplift</span>
              <Input className={s.upliftBox} size="sm" inputMode="numeric" aria-label="Uplift, percent" value={uplift}
                onChange={e => setUplift(e.target.value)} onBlur={commitUplift} onKeyDown={e => { if (e.key === 'Enter') commitUplift() }} />
              <span>%</span>
              <Pill tone="warning">View only · stores nothing</Pill>
            </>
          )}
        </div>
        <label className={s.basisRow}>
          <span>Sales column</span>
          <Select size="sm" aria-label="Sales column window" value={String(state.salesDays)} onChange={e => onChange({ ...state, salesDays: Number(e.target.value) })}>
            {SALES_WINDOWS.map(d => <option key={d} value={d}>{d} d</option>)}
          </Select>
        </label>
        <span className={s.whyNote}>A period basis re-reads the numbers for this view only: nothing is stored and no automation uses them.</span>
      </div>
    </DetailPopover>
  )
}
