'use client'

import { useLayoutEffect, useRef } from 'react'
import { Textarea } from '../../../lib/i18n/ds-parts'

/**
 * A title in a field that is as high as its words: a long one is read whole, on a phone too. It stays one line of text: Enter makes no new line, and a pasted
 * one becomes a space.
 */
export function GrowingTitle({ value, limit, onChange, ...field }: { readonly value: string; readonly limit: number; readonly onChange: (value: string) => void; readonly id?: string; readonly autoFocus?: boolean; readonly disabled?: boolean; readonly 'aria-describedby'?: string; readonly 'aria-invalid'?: boolean; readonly 'aria-required'?: boolean; readonly 'aria-label'?: string; readonly placeholder?: string }) {
  const box = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const area = box.current
    if (!area) return
    const fit = () => {
      area.style.height = 'auto'
      // The border is part of the box, not of its content.
      area.style.height = `${area.scrollHeight + area.offsetHeight - area.clientHeight}px`
    }
    fit()
    if (typeof ResizeObserver === 'undefined') return
    let width = area.clientWidth
    const sized = new ResizeObserver(() => { if (area.clientWidth !== width) { width = area.clientWidth; fit() } })
    sized.observe(area)
    return () => sized.disconnect()
  }, [value])
  return (
    <Textarea
      {...field}
      ref={box}
      className="fw-q-title"
      rows={1}
      honourRows
      value={value}
      maxLength={limit}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) event.preventDefault() }}
      onChange={(event) => onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
    />
  )
}
