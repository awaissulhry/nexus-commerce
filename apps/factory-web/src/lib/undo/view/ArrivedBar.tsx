'use client'

import { useEffect, useRef } from 'react'
import { Button } from '@nexus/ui/primitives'
import { openAgain, watchMade } from '../made'
import { InTopWindow } from './InTopWindow'

/** "Your press arrived", with the button that opens the page again (lib/api/ask-done.ts). What is typed while it stands is never lost by it (../made.ts). */
export function ArrivedBar({ words, act }: { readonly words: string; readonly act: string }) {
  const made = useRef(false)
  useEffect(() => watchMade(window, () => void (made.current = true)), [])
  return (
    <InTopWindow tone="info" text="arrived">
      <span className="fw-undo">
        <span>{words}</span>
        <Button size="sm" variant="secondary" onClick={() => openAgain(made.current)}>
          {act}
        </Button>
      </span>
    </InTopWindow>
  )
}
