'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { scrollWay } from './scroll-way'
import './into-view.css'

/**
 * What a change asks of a person, or warns them of, before they save: it appears below what they pressed, where the save bar would lie over it. So it
 * comes into view by itself, once, when it appears. In sight already, nothing moves.
 */
export function IntoView({ children }: { readonly children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null)
  // `void`: the newest browsers answer a scroll with a promise, and React would call it when this goes away.
  useEffect(() => void place.current?.scrollIntoView({ block: 'nearest', behavior: scrollWay() }), [])
  return (
    <div ref={place} className="fw-into-view">
      {children}
    </div>
  )
}
