'use client'

import Link from 'next/link'
import { useEffect, useReducer, useRef, type ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import { FIRST, nextBar, type SaidPart, type UndoBarStep } from '../model'
import { InTopWindow } from './InTopWindow'
import '../undo.css'

/**
 * What stands inside the message at the foot of the page after an act: what was done, and Undo. It keeps its own time (the message under it
 * is given longer), so a take-back that is on its way or got no answer never loses its bar; when it is over, the whole message goes
 * (undo.css hides the pill round `.fw-undo-over`). It stands in an open window while there is one (./InTopWindow.tsx), and its time goes on. Draws what it is given and sends nothing: `onUndo` answers what became of the press.
 */
export interface UndoBarWords {
  readonly undo: string
  readonly lost: string
  readonly again: string
  readonly leave: string
}

export interface UndoBarProps {
  readonly message: ReactNode
  /** What to do next with it ("Print"): one row with Undo, under the words when they are long. */
  readonly act?: ReactNode
  readonly words: UndoBarWords
  /** How long the button stands. */
  readonly ms: number
  /** One press: what the bar does next. */
  readonly onUndo: () => Promise<Exclude<UndoBarStep, 'press' | 'time'>>
  /** Hands the way to end the bar from outside (the act's own window took over); called at once when it was ended before it was drawn. */
  readonly onReady: (end: () => void) => void
}

export function UndoBar({ message, act, words, ms, onUndo, onReady }: UndoBarProps) {
  const [bar, send] = useReducer(nextBar, FIRST)
  const pressed = useRef(false)

  useEffect(() => {
    onReady(() => send('end'))
    const timer = window.setTimeout(() => send('time'), ms)
    return () => window.clearTimeout(timer)
    // Once for each bar: its message, its time and its act never change.
  }, [])

  const press = (): void => {
    if (pressed.current) return
    pressed.current = true
    send('press')
    void onUndo().then((step) => {
      pressed.current = false
      send(step)
    })
  }

  if (bar.phase === 'over') return <span className="fw-undo-over" />
  const lost = bar.phase === 'lost'
  return (
    <InTopWindow tone="success" text={lost ? 'lost' : 'done'}>
      {lost ? (
        <span className="fw-undo fw-undo-lost">
          <span>{words.lost}</span>
          <Button size="sm" variant="secondary" onClick={press}>
            {words.again}
          </Button>
          <Button size="sm" variant="link" className="fw-undo-leave" onClick={() => send('end')}>
            {words.leave}
          </Button>
        </span>
      ) : (
        <span className="fw-undo">
          <span>{message}</span>
          <span className="fw-undo-acts">
            {act ? <span inert={bar.phase === 'going'}>{act}</span> : null}
            <Button size="sm" variant="secondary" disabled={bar.phase === 'going'} onClick={press}>
              {words.undo}
            </Button>
          </span>
        </span>
      )}
    </InTopWindow>
  )
}

/** A sentence with its record's number as a link, where the reader has a page for it. */
export function SaidLine({ parts, hrefOf }: { readonly parts: readonly SaidPart[]; readonly hrefOf: ((record: NonNullable<SaidPart['record']>) => string | null) | null }) {
  return (
    <span>
      {parts.map((part, index) => {
        const href = part.record && hrefOf ? hrefOf(part.record) : null
        return href ? (
          <Link key={index} className="fw-undo-link" href={href}>
            {part.text}
          </Link>
        ) : (
          part.text
        )
      })}
    </span>
  )
}
