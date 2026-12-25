'use client'

import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { Input } from '@nexus/ui/primitives'

/**
 * owr-s3-2 — a typed cell that saves itself (design `ccIn`: an input that reads as text until you point at it; a change saves on
 * Enter or when the focus leaves; Escape gives the saved value back). The cell keeps what was typed while its save runs; a refused
 * save gives the saved value back (the page says why in its autosave words). DS Input, `xs` in a grid cell, `sm` in a phone block.
 */
export interface BookInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'size' | 'prefix'> {
  /** The saved value. */
  readonly value: string
  /** Saves a typed value (only when it differs from the saved one): true when it was taken. */
  readonly onCommit: (typed: string) => Promise<boolean> | boolean
  readonly label: string
  readonly size?: 'xs' | 'sm'
  /** Where the focus can find this cell again (after a new row: its Phone). */
  readonly cellKey?: string
  readonly prefix?: ReactNode
  readonly strong?: boolean
  /** Clears after a save (the new-customer row). */
  readonly clearOnCommit?: boolean
}

export function BookInput({ value, onCommit, label, size = 'xs', cellKey, prefix, strong, clearOnCommit, className, maxLength = 160, ...rest }: BookInputProps) {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)
  const busy = useRef(false)
  // A new saved value (a save answered, someone else changed it) shows unless the person is typing in this cell.
  useEffect(() => {
    if (!editing.current) setDraft(value)
  }, [value])

  const commit = async () => {
    editing.current = false
    if (busy.current) return
    const typed = draft.trim()
    if (typed === value.trim()) {
      if (draft !== value) setDraft(value)
      return
    }
    busy.current = true
    try {
      const taken = await onCommit(typed)
      if (!taken) setDraft(value)
      else if (clearOnCommit) setDraft('')
    } finally {
      busy.current = false
    }
  }

  return (
    <Input
      {...rest}
      size={size}
      value={draft}
      maxLength={maxLength}
      aria-label={label}
      placeholder={rest.placeholder ?? label}
      prefix={prefix}
      affix={prefix ? 'outside' : undefined}
      data-bk-cell={cellKey}
      className={['fw-book-in', strong ? 'is-strong' : '', className ?? ''].filter(Boolean).join(' ')}
      fieldClassName="fw-book-infield"
      onFocus={(event) => {
        editing.current = true
        rest.onFocus?.(event)
      }}
      onChange={(event) => {
        editing.current = true
        setDraft(event.target.value)
      }}
      onBlur={(event) => {
        void commit()
        rest.onBlur?.(event)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          ;(event.target as HTMLInputElement).blur()
        } else if (event.key === 'Escape') {
          editing.current = false
          setDraft(value)
        }
        rest.onKeyDown?.(event)
      }}
    />
  )
}

/** Puts the focus in a typed cell found by its key (after a new row is drawn), on the next frames. */
export function focusCell(key: string): void {
  if (typeof window === 'undefined') return
  let tries = 0
  const look = () => {
    const node = document.querySelector<HTMLInputElement>(`[data-bk-cell="${CSS.escape(key)}"]`)
    if (node) {
      node.scrollIntoView({ block: 'nearest' })
      node.focus()
      return
    }
    if (tries++ < 10) window.setTimeout(look, 40)
  }
  window.setTimeout(look, 30)
}
