'use client'

/** A field in a long table: what is typed counts when the person leaves it or presses Enter, so the plan is not asked for at each letter. */
import { useEffect, useState } from 'react'
import { Input } from '@/design-system/primitives'

export function Late({ value, onDone, aria, prefix, money: isMoney, width, disabled, placeholder }: { value: string; /** false: it is not right, and goes back. */ onDone: (v: string) => boolean | void; aria: string; prefix?: string; money?: boolean; width?: string; disabled?: boolean; placeholder?: string }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const done = () => { if (text.trim() !== value.trim() && onDone(text) === false) setText(value) }
  return <span className={width}><Input size="sm" value={text} prefix={prefix} disabled={disabled} placeholder={placeholder} inputMode={isMoney ? 'decimal' : undefined} aria-label={aria} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); done() } if (e.key === 'Escape' && text !== value) { e.stopPropagation(); setText(value) } }} /></span>
}
