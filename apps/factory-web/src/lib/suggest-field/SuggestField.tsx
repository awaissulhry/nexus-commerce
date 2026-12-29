'use client'

import { forwardRef, useCallback, useRef, type ForwardedRef } from 'react'
import { SuggestField as DsSuggestField, type SuggestFieldProps } from '@nexus/ui/components'
import { handEscOn } from './esc'

/** The design system's box with suggestions; in a window, Esc with no open list closes the window (./esc.ts). */
export const SuggestField = forwardRef(function SuggestField(props: SuggestFieldProps, given: ForwardedRef<HTMLInputElement>) {
  const stop = useRef<(() => void) | null>(null)
  const box = useCallback(
    (input: HTMLInputElement | null) => {
      stop.current?.()
      stop.current = input ? handEscOn(input) : null
      if (typeof given === 'function') given(input)
      else if (given) given.current = input
    },
    [given],
  )
  return <DsSuggestField {...props} ref={box} />
})
