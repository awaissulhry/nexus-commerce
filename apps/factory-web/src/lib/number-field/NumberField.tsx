'use client'

import { forwardRef, useCallback, useEffect, useRef, useState } from 'react'
import { NumberStepper as Field, type NumberStepperProps } from '@nexus/ui/primitives'
import { countsAs, PRESSES, unread } from './number-field'
import { useNumberFieldWords } from './words'

export interface NumberFieldProps extends NumberStepperProps {
  /** An emptied field: `needed` (usual) = a number is needed, the one from before comes back; `zero` = a count of pieces, 0. */
  emptied?: 'needed' | 'zero'
  /** When the page hears of a typed number: at each digit (usual), or when the field is left, where each change is saved at once. */
  tells?: 'typing' | 'left'
}

/** Gives a field a text as a person's typing does: past React's memory of the value, so that React sees a change. */
const type = (field: HTMLInputElement, text: string): void => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, text)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

/** The click that belongs to the press of now does nothing; then `after`. */
const holdThisClick = (after: () => void): void => {
  const done = (): void => {
    window.removeEventListener('click', held, true)
    window.removeEventListener('pointercancel', done, true)
    window.removeEventListener('pointerdown', done, true)
    window.removeEventListener('keydown', done, true)
  }
  const held = (event: MouseEvent): void => {
    event.preventDefault()
    event.stopImmediatePropagation()
    done()
    after()
  }
  window.addEventListener('click', held, true)
  window.addEventListener('pointercancel', done, true)
  window.addEventListener('keydown', done, true)
  // The press of now is on its way: only the next one ends the wait.
  setTimeout(() => window.addEventListener('pointerdown', done, true))
}

/**
 * The number field of the Factory: what it shows is what counts.
 * - A text that is no number never counts and never stays: the number from before the typing counts again and stands in the field when
 *   it is left; a count of pieces (`emptied="zero"`) that somebody empties is 0.
 * - A press or Enter straight from such a field waits: the number comes back, the field says why, and nothing is sent that nobody saw.
 * Every page takes this one, never the design system's own (number-field.vitest.test.ts).
 */
export const NumberStepper = forwardRef<HTMLInputElement, NumberFieldProps>(function NumberStepper(
  { onChange, onInput, onFocus, onBlur, onKeyDown, value, emptied = 'needed', tells = 'typing', ...rest },
  ref,
) {
  const words = useNumberFieldWords()
  const clearing = useRef(false)
  const field = useRef<HTMLInputElement | null>(null)
  const before = useRef<number | ''>(value)
  const told = useRef<number | ''>(value)
  const held = useRef<number | null>(null)
  const [shown, setShown] = useState<number | null>(null)
  const [asks, setAsks] = useState(false)

  const both = useCallback(
    (input: HTMLInputElement | null): void => {
      field.current = input
      if (typeof ref === 'function') ref(input)
      else if (ref) ref.current = input
    },
    [ref],
  )
  const hold = (next: number | null): void => {
    held.current = next
    setShown(next)
  }
  const tell = (next: number): void => {
    told.current = next
    if (tells === 'left' && field.current !== null && field.current === document.activeElement) hold(next)
    else onChange(next)
  }

  /** The field is left: it shows the number that counts, and the page has it. */
  const settle = (): void => {
    const input = field.current
    if (input === null) return
    setAsks(false)
    if (unread(input.value, rest.step)) {
      // The design system's field forgets its text only when it reads a whole number: it is given one, and nobody hears of it.
      clearing.current = true
      try {
        type(input, '0')
      } finally {
        clearing.current = false
      }
    }
    const next = held.current
    if (next === null) return
    hold(null)
    if (next !== value) onChange(next)
  }
  const sayWhy = (): void => {
    const input = field.current
    if (input === null) return
    input.setCustomValidity(words('needed'))
    input.reportValidity()
    window.addEventListener('pointerdown', () => input.setCustomValidity(''), { capture: true, once: true })
  }

  // On a phone a press elsewhere does not always leave the field: the press itself is heard.
  const pressed = useRef<(event: PointerEvent) => void>(() => undefined)
  pressed.current = (event) => {
    const target = event.target as Element | null
    if (field.current === null || field.current.parentElement?.contains(target)) return
    const waits = asks && target?.closest?.(PRESSES)
    settle()
    if (waits) holdThisClick(sayWhy)
  }
  const listens = asks || shown !== null
  useEffect(() => {
    if (!listens) return undefined
    const heard = (event: PointerEvent): void => pressed.current(event)
    window.addEventListener('pointerdown', heard, true)
    return () => window.removeEventListener('pointerdown', heard, true)
  }, [listens])

  return (
    <Field
      ref={both}
      {...rest}
      value={shown ?? value}
      {...(asks ? { 'aria-invalid': true } : {})}
      onChange={(next) => {
        if (!clearing.current) tell(next)
      }}
      onFocus={(event) => {
        before.current = told.current = value
        onFocus?.(event)
      }}
      onInput={(event) => {
        if (clearing.current) return
        const text = event.currentTarget.value
        event.currentTarget.setCustomValidity('')
        if (unread(text, rest.step)) {
          const number = countsAs(text, before.current, emptied)
          setAsks(!(emptied === 'zero' && text.trim() === ''))
          if (number !== null && number !== told.current) tell(number)
        } else setAsks(false)
        onInput?.(event)
      }}
      onBlur={(event) => {
        event.currentTarget.setCustomValidity('')
        settle()
        onBlur?.(event)
      }}
      onKeyDown={(event) => {
        event.currentTarget.setCustomValidity('')
        // The arrows made a new number: a wrong text after it goes back to that one.
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          before.current = told.current
          setAsks(false)
        }
        if (event.key === 'Enter') {
          const waits = asks
          settle()
          if (waits) {
            event.preventDefault()
            event.stopPropagation()
            sayWhy()
            return
          }
        }
        onKeyDown?.(event)
      }}
    />
  )
})
