'use client'

/**
 * A number field of an older form. The browser's own number field drops a decimal comma it does not expect: "25,90" was a price of
 * 2590, "1,2" kg were 12, and "1.200" was 1.20. This is a text field with a decimal keypad, read by the reader of the product sheet:
 * the form gets a clear number as text ("25.9"). While the text reads two ways the question stands under the field, the form keeps the
 * number from before, and a button that saves asks `typedNumberAsks()` first: an empty price of a new size was 0.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { Input, type InputProps } from '@/design-system/primitives'
import { typedNumber } from '../[id]/edit/_studio/drawer/typedNumber'

/** What is typed so far: "139," is a number still being typed, 139. */
export function typedSoFar(text: string, money: boolean): { value: string; problem: string | null } {
  const read = typedNumber(text.trim().replace(/[.,]$/, ''), money)
  return 'problem' in read ? { value: '', problem: read.problem } : { value: read.value, problem: null }
}

/** What the form hears: the clear number, or the one from before while the text is no clear number. */
export function heard(text: string, before: string, money: boolean): string {
  const read = typedSoFar(text, money)
  return read.problem ? before : read.value
}

/** The question of a field on this page that still waits for an answer, and the cursor goes into that field; null = none. */
export function typedNumberAsks(): string | null {
  const field = document.querySelector<HTMLInputElement>('[data-typed-number][aria-invalid="true"]')
  if (!field) return null
  field.focus()
  const question = document.getElementById(field.getAttribute('aria-describedby') ?? '')
  // The browser brings the field into sight, not the question under it.
  question?.scrollIntoView?.({ block: 'nearest' })
  return question?.textContent || 'One number is not clear.'
}

export interface TypedNumberInputProps extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode'> {
  value: string
  onChange: (value: string) => void
  /** A price: "1.200" is asked. Left out, a weight or a length: 1.2. */
  money?: boolean
  /** Its width in px (a cell of a table); left out, it fills its place. */
  width?: number
}

export function TypedNumberInput({ value, onChange, money = false, width, ...rest }: TypedNumberInputProps) {
  const id = useId()
  const [text, setText] = useState(value)
  /* What this field reported last: any other value comes from outside (a reset, "apply to all"), and the text follows it. */
  const said = useRef(value)
  /* The number that stood here when the typing began: it stays while a question is open. */
  const before = useRef(value)
  useEffect(() => { if (value !== said.current) { said.current = value; before.current = value; setText(value) } }, [value])
  const { problem } = typedSoFar(text, money)
  return (
    <span style={{ display: 'grid', minInlineSize: 0, ...(width ? { inlineSize: width, flex: 'none' } : { flex: '1 1 0' }) }}>
      <Input size="sm" {...rest} type="text" inputMode="decimal" value={text} data-typed-number="" aria-invalid={problem ? true : undefined} aria-describedby={problem ? id : undefined}
        onFocus={(event) => { if (!problem) before.current = said.current; rest.onFocus?.(event) }}
        onChange={(event) => {
          setText(event.target.value)
          const next = heard(event.target.value, before.current, money)
          if (next !== said.current) { said.current = next; onChange(next) }
        }} />
      {problem && <span id={id} role="alert" className="nds-type-sm" style={{ color: 'var(--nds-danger-strong)', textAlign: 'start', whiteSpace: 'normal' }}>{problem}</span>}
    </span>
  )
}
