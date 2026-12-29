'use client'

import { forwardRef, useRef, useState } from 'react'
import { NumberStepper as Field, type NumberStepperProps } from '@nexus/ui/primitives'
import { emptiedAs, unread } from './number-field'

/**
 * The number field of the Factory: what it shows is what counts.
 * - Emptied: 0 where 0 is allowed. Where a number is needed the field is marked, and the old number stands in it again when it is left.
 * - A text that is no number of this field ("12,5" where only whole pieces are) never stays: left, or with Enter, the field shows
 *   the number that counts.
 * Every page takes this one, never the design system's own (number-field.vitest.test.ts).
 */
export const NumberStepper = forwardRef<HTMLInputElement, NumberStepperProps>(function NumberStepper({ onChange, onInput, onBlur, onKeyDown, ...rest }, ref) {
  const clearing = useRef(false)
  const [asks, setAsks] = useState(false)

  // The design system's field forgets its text only when it reads a whole number: it is given one, and nobody hears of it.
  const showWhatCounts = (field: HTMLInputElement) => {
    setAsks(false)
    if (!unread(field.value, rest.step)) return
    clearing.current = true
    try {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, '0')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    } finally {
      clearing.current = false
    }
  }

  return (
    <Field
      ref={ref}
      {...rest}
      {...(asks ? { 'aria-invalid': true } : {})}
      onChange={(next) => {
        if (!clearing.current) onChange(next)
      }}
      onInput={(event) => {
        if (clearing.current) return
        const emptied = event.currentTarget.value.trim() === ''
        const number = emptied && rest.value !== '' ? emptiedAs(rest.min, rest.max) : null
        setAsks(emptied && rest.value !== '' && number === null)
        if (number !== null) onChange(number)
        onInput?.(event)
      }}
      onBlur={(event) => {
        showWhatCounts(event.currentTarget)
        onBlur?.(event)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') showWhatCounts(event.currentTarget)
        onKeyDown?.(event)
      }}
    />
  )
})
