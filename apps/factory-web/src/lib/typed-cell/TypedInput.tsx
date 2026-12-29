'use client'

import { useState, type ComponentProps, type KeyboardEvent } from 'react'
import { Input } from '@nexus/ui/primitives'
import { Textarea } from '../i18n/ds-parts'
import type { HalfTyped } from './field'
import { useTypedField, type TypedField, type TypedFieldAsk, type Writes } from './use-typed-field'

type Own = 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyDown' | 'onFocus' | 'ref' | 'aria-label' | 'aria-invalid' | 'id'
type Ask = Omit<TypedFieldAsk, 'id' | 'onHeld' | 'onWrite' | 'failed'> &
  Writes & {
    /** Which field of which record ("<id>:amount"), never with the record's version. */
    readonly of: string
    /** A cell of a grid or a table: its keys are the field's own and never walk the grid. */
    readonly inGrid?: boolean
    /** The id of the box itself. */
    readonly boxId?: string
  }

export type TypedInputProps = Omit<ComponentProps<typeof Input>, Own> & Omit<Ask, 'sentence'>
export type TypedTextareaProps = Omit<ComponentProps<typeof Textarea>, Own> & Ask

/** What a table that draws its cells anew keeps for them (`kept`). */
export const useHalves = (): Map<string, HalfTyped> => useState(() => new Map<string, HalfTyped>())[0]

/** Esc puts the words back; only with nothing typed it goes on, to the window that closes with it. */
const keysOf = (field: Pick<TypedField<HTMLInputElement | HTMLTextAreaElement>, 'text' | 'open'>, says: string, inGrid: boolean, event: KeyboardEvent) => {
  if (inGrid || (event.key === 'Escape' && (field.open || field.text !== says))) event.stopPropagation()
}

/**
 * A field that saves itself when it is left or at Enter; Esc puts back what is saved. It is one field for `of`: with a version in the key any change of the
 * record drew it anew under the hand, and what was half typed was gone with the cursor. A table that draws its cells anew gives `kept`.
 */
export function TypedInput(props: TypedInputProps) {
  return <Box key={props.of} {...props} />
}

function Box({ of, what, says, onWrite, failed, plain, named, clears, back, kept, inGrid = false, boxId, fieldClassName, ...rest }: TypedInputProps) {
  const field = useTypedField({ what, says, plain, named, clears, back, kept, id: of, onWrite, failed } as TypedFieldAsk)
  return (
    <Input
      {...rest}
      {...(boxId ? { id: boxId } : {})}
      aria-label={what}
      aria-invalid={field.open || undefined}
      fieldClassName={[fieldClassName, field.open ? 'fw-typed-open' : ''].filter(Boolean).join(' ') || undefined}
      ref={field.ref}
      {...field.props}
      onKeyDown={(event) => {
        keysOf(field, says, inGrid, event)
        field.props.onKeyDown(event)
      }}
    />
  )
}

/** The same for a box of several lines: Enter is a new line there, leaving it saves. */
export function TypedTextarea(props: TypedTextareaProps) {
  return <Lines key={props.of} {...props} />
}

function Lines({ of, what, says, onWrite, failed, plain, named, clears, back, sentence, kept, inGrid = false, boxId, ...rest }: TypedTextareaProps) {
  const field = useTypedField<HTMLTextAreaElement>({ what, says, plain, named, clears, back, sentence, kept, id: of, onWrite, failed } as TypedFieldAsk)
  return (
    <Textarea
      {...rest}
      {...(boxId ? { id: boxId } : {})}
      aria-label={what}
      aria-invalid={field.open || undefined}
      ref={field.ref}
      {...field.props}
      onKeyDown={(event) => {
        keysOf(field, says, inGrid, event)
        field.props.onKeyDown(event)
      }}
    />
  )
}
