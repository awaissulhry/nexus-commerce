'use client'

/**
 * A quantity in whole case packs, typed or stepped. While a person types, the box holds what they typed; it is rounded up
 * to whole packs when they leave the box or press Enter. Rounding at every key made 48 of "4" → 12 → "128" → …
 */
import { useRef, useState } from 'react'
import { NumberStepper, type NumberStepperProps } from '@/design-system/primitives'
import { stepOf, stepQty } from '../_suggestions/bulkModel'
import type { SuggestionRow } from '../_suggestions/suggestionsModel'

export interface PackStepperProps extends Omit<NumberStepperProps, 'value' | 'onChange' | 'step' | 'min'> {
  row: SuggestionRow
  value: number
  /** 0 may be chosen: the line is left out. Otherwise one pack is the least. */
  zero?: boolean
  onChange: (qty: number) => void
}

export function PackStepper({ row, value, zero, onChange, ...rest }: PackStepperProps) {
  const input = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState<number | null>(null)
  const set = (n: number) => onChange(zero && n <= 0 ? 0 : stepQty(row, n))
  const done = () => { if (typed != null) { set(typed); setTyped(null) } }
  return (
    <NumberStepper
      {...rest}
      ref={input}
      value={typed ?? value}
      min={0} // a least of one pack would turn the first typed digit into 12; `set` keeps that least
      step={stepOf(row)}
      onChange={n => { if (document.activeElement === input.current) setTyped(n); else { setTyped(null); set(n) } }}
      onBlur={done}
      onKeyDown={e => { if (e.key === 'Enter') done() }}
    />
  )
}
