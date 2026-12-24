'use client'

/**
 * A cost field a person can type in: the text stays as typed until the field is left. (The old box wrote the number back with
 * two decimals at every key, so 4.50 became another amount.) "4,50" and "4.50" are the same; what is no amount is said.
 */
import { useState } from 'react'
import { NOT_AN_AMOUNT, typedCents } from '@/lib/typed-money'

export function CostInput({ cents, onCents, className, label }: { cents: number; onCents: (cents: number) => void; className?: string; label: string }) {
  const [text, setText] = useState<string | null>(null)
  const wrong = text !== null && typedCents(text) === undefined
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      aria-invalid={wrong || undefined}
      title={wrong ? NOT_AN_AMOUNT : undefined}
      value={text ?? (cents / 100).toFixed(2)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setText(e.target.value)
        const typed = typedCents(e.target.value)
        if (typed !== undefined) onCents(typed ?? 0)
      }}
      onBlur={() => setText(null)}
      className={className}
    />
  )
}
