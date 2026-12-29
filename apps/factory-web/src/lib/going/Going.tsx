'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { watchGoing } from './watch'

/** The line that says that another page is on its way (./on-its-way.ts), once for the whole app. */
export function Going({ children }: { readonly children: ReactNode }) {
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => (line.current ? watchGoing(window, line.current) : undefined), [])
  return (
    <div ref={line} className="fw-going" role="status" data-words="none">
      {children}
    </div>
  )
}
