'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { followTop, type Stands } from '../windows'
import '../undo.css'

/**
 * What a message holds, at the place where it can be pressed (../windows.ts): in the open window on top, else where the design system puts it, at
 * the foot of the page. It moves when a window opens over it or closes, and what stands inside keeps its state (an Undo keeps its seconds). At the
 * foot the message round it is hidden meanwhile (undo.css, `.fw-undo-away`), so it stands once. A screen reader says each text once: where it is
 * first drawn, not again when it moves.
 */
export interface InTopWindowProps {
  readonly tone: 'info' | 'success' | 'danger'
  /** A name for the text that stands there now: another one is said, the same one after a move is not. */
  readonly text: string
  readonly children: ReactNode
}

let numbers = 0

export function InTopWindow({ tone, text, children }: InTopWindowProps) {
  const [number] = useState(() => ++numbers)
  // Nothing is drawn before the first look (in the same frame), so a message never flashes at the foot under an open window.
  const [stands, setStands] = useState<Stands | null>(typeof document === 'undefined' ? { slot: null, heard: null } : null)
  const said = useRef(text)
  said.current = text

  useLayoutEffect(() => followTop(number, () => said.current, setStands), [number])

  if (!stands) return <span className="fw-undo-away" />
  const quiet = stands.heard === text
  if (!stands.slot) return <span aria-live={quiet ? 'off' : undefined}>{children}</span>
  return (
    <>
      <span className="fw-undo-away" />
      {createPortal(
        <div className={`nds-toast ${tone}`} role={quiet ? undefined : 'status'}>
          <span className="dot" />
          <span>{children}</span>
        </div>,
        stands.slot,
      )}
    </>
  )
}
