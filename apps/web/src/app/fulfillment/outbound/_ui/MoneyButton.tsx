'use client'

/**
 * Outbound v2 — a button that spends money (P1 §1b): its name carries the price ("Buy 3 labels · €18.60"). No price
 * (amount null) → the DS Button is held with a reason, never silently disabled. Words in `moneyButtonWords.ts`.
 */
import { Button, type ButtonSize, type ButtonVariant } from '@/design-system/primitives'
import { moneyButtonHeld, moneyButtonLabel, type CountNoun, type Money } from './moneyButtonWords'

export interface MoneyButtonProps {
  /** "Buy", "Rebuy", "Book". */
  verb: string
  count?: number
  noun?: CountNoun
  /** The total to pay; null = not known yet (the button is held). */
  amount: Money | null
  /** Hold the button with this reason even when the price is known (permission, nothing selected). */
  heldReason?: string | null
  /** Default `primary`. */
  variant?: ButtonVariant
  size?: ButtonSize
  onClick: () => void
}

export function MoneyButton({ verb, count, noun, amount, heldReason, variant = 'primary', size, onClick }: MoneyButtonProps) {
  return (
    <Button variant={variant} size={size} onClick={onClick} heldReason={moneyButtonHeld(amount, heldReason)}>
      {moneyButtonLabel({ verb, count, noun, amount })}
    </Button>
  )
}
