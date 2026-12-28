'use client'

/**
 * The −/number/+ on every page of the ads, for a percent and for money too: the shared one, but the box never shows another number
 * than the one the page holds and sends (`percentBox.ts`). Emptied, it shows that number again, selected, so the next digit takes its
 * place. `percentBox.vitest.test.ts` holds that no page takes the shared one bare.
 */
import { useLayoutEffect, useRef, useState, type FocusEvent, type InputEvent } from 'react'
import { NumberStepper, type NumberStepperProps } from '@/design-system/primitives'
import { boxSays, whileTyping } from './percentBox'

export function PercentStepper(p: NumberStepperProps) {
  // The shared box keeps what was typed for itself: only a new box shows the page's number again.
  const [again, setAgain] = useState(0), box = useRef<HTMLInputElement>(null), focus = useRef<'all' | 'end' | null>(null), held = useRef(p.value)
  held.current = p.value
  useLayoutEffect(() => {
    const how = focus.current, el = box.current
    focus.current = null
    if (!how || !el) return
    el.focus({ preventScroll: true }); el.setSelectionRange(how === 'all' ? 0 : el.value.length, el.value.length)
  }, [again])
  const typed = (e: InputEvent<HTMLInputElement>) => {
    p.onInput?.(e)
    const text = e.currentTarget.value, now = whileTyping(text, p)
    if (now === 'minus') p.onChange(0)
    if (now === 'back') { focus.current = text.trim() ? 'end' : 'all'; setAgain((n) => n + 1) }
  }
  const left = (e: FocusEvent<HTMLInputElement>) => {
    p.onBlur?.(e)
    // Its own − and + set the number by themselves; a new box under the pointer would lose that press.
    if (!focus.current && !(e.relatedTarget && e.currentTarget.closest('.nds-nstep')?.contains(e.relatedTarget)) && !boxSays(e.currentTarget.value, held.current)) setAgain((n) => n + 1)
  }
  return <NumberStepper key={again} ref={box} {...p} onInput={typed} onBlur={left} />
}
