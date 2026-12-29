'use client'

import { useEffect, useState } from 'react'
import { Button } from '@nexus/ui/primitives'
import { InTopWindow } from '../../undo/view/InTopWindow'
import '../../undo/undo.css'
import '../typed-cell.css'

/**
 * What a person reads when somebody else changed what they were typing: what it says now, and the two ways on. The keys do the same in the field (a
 * phone's number keys have neither). It stands until one of them is pressed, or the field is typed in again.
 */
export interface TheirsBarProps {
  readonly said: string
  readonly mine: string
  readonly theirs: string
  readonly onMine: () => void
  readonly onTheirs: () => void
  /** Hands the way to end it from outside: the person answered in the field. */
  readonly onReady: (end: () => void) => void
  /** The field has the keys Enter and Esc for the two (default); a whole form has not. */
  readonly keys?: boolean
}

export function TheirsBar({ said, mine, theirs, onMine, onTheirs, onReady, keys = true }: TheirsBarProps) {
  const [over, setOver] = useState(false)
  useEffect(() => onReady(() => setOver(true)), [])
  if (over) return <span className="fw-undo-over" />
  const press = (act: () => void) => () => {
    setOver(true)
    act()
  }
  return (
    <InTopWindow tone="danger" text="theirs">
      <span className="fw-undo">
        <span>{said}</span>
        <span className="fw-undo-acts">
          <Button size="sm" variant="secondary" onClick={press(onMine)}>
            {mine} {keys && <kbd className="fw-typed-key">Enter</kbd>}
          </Button>
          <Button size="sm" variant="secondary" onClick={press(onTheirs)}>
            {theirs} {keys && <kbd className="fw-typed-key">Esc</kbd>}
          </Button>
        </span>
      </span>
    </InTopWindow>
  )
}
