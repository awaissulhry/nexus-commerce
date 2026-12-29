'use client'

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Input } from '@nexus/ui/primitives'

/** How long after the last key a value is saved by itself. */
const SAVE_AFTER_MS = 600

/**
 * A field that is always there on a phone's card (the pieces, a name). What is typed is saved a moment after the last key, or as the field is
 * left (Enter leaves it). It keeps its cursor while it is saved. A value that comes from elsewhere shows at once while nothing is typed over it, also with
 * the cursor in the field: leaving it then saves nothing. Typed over it, it is handed on with what is typed (`over`), and the host says both.
 */
export function QuickField({ value, waiting = false, label, onSave, refused = false, numeric = false, placeholder, maxLength }: { readonly value: string; /** The value is what was typed here and is not saved yet. */ readonly waiting?: boolean; readonly label: string; readonly onSave: (text: string, over: string | null) => void; readonly refused?: boolean; readonly numeric?: boolean; readonly placeholder?: string; readonly maxLength?: number }): ReactElement {
  const [text, setText] = useState(value)
  const field = useRef<HTMLInputElement>(null)
  /** What the line says, as far as this field knows: the value it read, or the one it sent. */
  const known = useRef(value)
  const typed = useRef(value)
  /** Something was typed since the last save. */
  const touched = useRef(false)
  /** The next value that comes is what this field sent, as the line writes it. */
  const sent = useRef(false)
  /** What somebody else wrote while something was typed here. */
  const other = useRef<string | null>(null)
  /** What is typed was held back once: typed again it goes, also when it is the same. */
  const held = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const save = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!touched.current) return
    touched.current = false
    const over = other.current
    other.current = null
    if (over === null && typed.current === known.current && !held.current) return
    held.current = over !== null && over !== typed.current
    known.current = typed.current
    sent.current = !held.current
    saveRef.current(typed.current, held.current ? over : null)
  }
  const saveNow = useRef(save)
  saveNow.current = save
  useEffect(() => {
    if (value === known.current) {
      // What this field sent came home as it was typed: the next value that comes is somebody else's.
      if (!waiting) sent.current = false
      return
    }
    known.current = value
    const own = sent.current
    sent.current = false
    const here = document.activeElement === field.current
    if (here && touched.current) {
      if (!own) other.current = value
      return
    }
    // Its own value as the line writes it: the field keeps what is typed while the cursor is in it.
    if (here && own) return
    typed.current = value
    setText(value)
  }, [value, waiting])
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
        touched.current = true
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
