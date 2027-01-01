import type { ReactNode } from 'react'
import './stand-still.css'

/**
 * The place of a button or a number that is not read yet, drawn as it will most likely be: it has its size, so nothing beside it or under it moves when it
 * comes. Nobody sees it, hears it or presses it.
 */
export function Place({ children }: { readonly children: ReactNode }) {
  return (
    <span className="fw-kept-place" aria-hidden inert>
      {children}
    </span>
  )
}
