'use client'

/**
 * The box for several words of the design system. It takes a word with Enter, a comma or Tab; who typed one and then presses a button
 * lost it, and a phone has no Tab. Here leaving the box takes what stands in it.
 */
import type { ComponentProps, FocusEvent } from 'react'
import { TagInput } from '@/design-system/primitives'

export function takeTyped(e: Pick<FocusEvent, 'target'>): void {
  const box = e.target as HTMLInputElement
  if (box.tagName === 'INPUT' && box.value.trim()) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
}
export function WordsBox(p: ComponentProps<typeof TagInput>) { return <div onBlurCapture={takeTyped}><TagInput {...p} /></div> }
