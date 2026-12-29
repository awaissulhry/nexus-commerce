'use client'

import { type InputHTMLAttributes, type ReactNode } from 'react'
import { useTypedField } from '../../../../lib/typed-cell/use-typed-field'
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
  /** The typed words as they will be saved ("12,5" → "12.50"). Default: without the spaces round them. */
  readonly plain?: (typed: string) => string
  readonly size?: 'xs' | 'sm'
  /** Where the focus can find this cell again (after a new row: its Phone). */
  readonly cellKey?: string
  readonly prefix?: ReactNode
  readonly strong?: boolean
  /** Clears after a save (the new-customer row). */
  readonly clearOnCommit?: boolean
}

/** One cell of one record: another record's cell is another field, so what is typed in the one never stands in the other. */
export function BookInput(props: BookInputProps) {
  return <BookField key={props.cellKey} {...props} />
}

function BookField({ value, onCommit, label, plain = (typed) => typed.trim(), size = 'xs', cellKey, prefix, strong, clearOnCommit, className, maxLength = 160, ...rest }: BookInputProps) {
  const field = useTypedField({
    what: label,
    says: value,
    clears: clearOnCommit,
    plain: (text) => (text.trim() === value.trim() ? value : plain(text)),
    // Not taken: the page says why, and the cell shows what is saved.
    back: true,
    onWrite: async (text) => await onCommit(text.trim()),
  })

  return (
    <Input
      {...rest}
      size={size}
      maxLength={maxLength}
      aria-label={label}
      placeholder={rest.placeholder ?? label}
      prefix={prefix}
      affix={prefix ? 'outside' : undefined}
      data-bk-cell={cellKey}
      className={['fw-book-in', strong ? 'is-strong' : '', className ?? ''].filter(Boolean).join(' ')}
      fieldClassName={field.open ? 'fw-book-infield fw-typed-open' : 'fw-book-infield'}
      aria-invalid={field.open || undefined}
      ref={field.ref}
      {...field.props}
      onFocus={(event) => {
        field.props.onFocus()
        rest.onFocus?.(event)
      }}
      onBlur={(event) => {
        field.props.onBlur()
        rest.onBlur?.(event)
      }}
      onKeyDown={(event) => {
        field.props.onKeyDown(event)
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
