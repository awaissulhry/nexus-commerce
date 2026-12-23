'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Input } from '@nexus/ui/primitives'

/** How long after the last key a value is saved by itself. */
const SAVE_AFTER_MS = 600

/**
 * A field that is always there on a phone's card (the pieces, a name). What is typed is saved a moment after the last key, or as the field is
 * left (Enter leaves it). It keeps its cursor while it is saved, and a value that comes from elsewhere shows only while nobody types in it.
 */
export function QuickField({ value, label, onSave, refused = false, numeric = false, placeholder, maxLength }: { readonly value: string; readonly label: string; readonly onSave: (text: string) => void; readonly refused?: boolean; readonly numeric?: boolean; readonly placeholder?: string; readonly maxLength?: number }): ReactElement {
  const [text, setText] = useState(value)
  const field = useRef<HTMLInputElement>(null)
  /** What the line says, as far as this field knows: the value it read, or the one it sent. */
  const known = useRef(value)
  const typed = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const save = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (typed.current === known.current) return
    known.current = typed.current
    saveRef.current(typed.current)
  }
  const saveNow = useRef(save)
  saveNow.current = save
  useEffect(() => {
    if (value === known.current) return
    known.current = value
    if (document.activeElement === field.current) return
    typed.current = value
    setText(value)
  }, [value])
  // The card goes away with something typed: it is saved, not lost.
  useEffect(() => () => saveNow.current(), [])
  return (
    <Input
      ref={field}
      size="sm"
      className={numeric ? 'fw-lg-quicknumber' : 'fw-lg-quicktext'}
      aria-label={label}
      aria-invalid={refused || undefined}
      autoComplete="off"
      value={text}
      {...(numeric ? { inputMode: 'numeric' as const } : {})}
      {...(placeholder ? { placeholder } : {})}
      {...(maxLength ? { maxLength } : {})}
      onChange={(event) => {
        typed.current = event.target.value
        setText(event.target.value)
        if (timer.current) clearTimeout(timer.current)
        timer.current = setTimeout(() => saveNow.current(), SAVE_AFTER_MS)
      }}
      onBlur={() => saveNow.current()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}
