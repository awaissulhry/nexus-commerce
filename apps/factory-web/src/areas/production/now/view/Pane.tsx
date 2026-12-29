'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/** What a press of the panel opens under it ("Hold…", "Give to…"). It comes into sight with its button: on a phone it opens below the screen. */
export function Pane({ children }: { readonly children: ReactNode }) {
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // In braces: a scroll gives a promise back in the newest browsers, and what an effect gives back is called like a function when the pane goes away.
    void pane.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  return (
    <div ref={pane} className="fw-pn-pane">
      {children}
    </div>
  )
}
