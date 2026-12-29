'use client'

import { useEffect, useRef, type ReactNode } from 'react'

/** What a press of the panel opens under it ("Hold…", "Give to…"). It comes into sight with its button: on a phone it opens below the screen. */
export function Pane({ children }: { readonly children: ReactNode }) {
  const pane = useRef<HTMLDivElement>(null)
  useEffect(() => pane.current?.scrollIntoView?.({ block: 'nearest' }), [])
  return (
    <div ref={pane} className="fw-pn-pane">
      {children}
    </div>
  )
}
