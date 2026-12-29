'use client'

import type { ComponentProps } from 'react'
import { Input } from '@nexus/ui/primitives'
import { useTypedField, type TypedFieldAsk, type Writes } from './use-typed-field'

type Rest = Omit<ComponentProps<typeof Input>, 'value' | 'defaultValue' | 'onChange' | 'onBlur' | 'onKeyDown' | 'onFocus' | 'ref' | 'aria-label' | 'aria-invalid' | 'id'>

export type TypedInputProps = Rest &
  Omit<TypedFieldAsk, 'id' | 'onHeld' | 'onWrite' | 'failed'> &
  Writes & {
    /** Which field of which record ("<id>:amount"), never with the record's version. */
    readonly of: string
    /** A cell of a grid or a table: its keys are the field's own and never walk the grid. */
    readonly inGrid?: boolean
    /** The id of the box itself. */
    readonly boxId?: string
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
        if (inGrid) event.stopPropagation()
        field.props.onKeyDown(event)
      }}
    />
  )
}
