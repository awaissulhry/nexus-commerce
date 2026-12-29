'use client'

import Link from 'next/link'
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import { Button } from '@nexus/ui/primitives'
import { FIRST, nextBar, type SaidPart, type UndoBarStep } from '../model'
import { giveBack } from '../reach'
import { InTopWindow } from './InTopWindow'
import { useSeconds } from './use-seconds'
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
  /** How long the button stands. The seconds stop while the mouse is over the message or the keyboard in it. */
  readonly ms: number
  /** A person is at the message (true), or it is gone (false): whether what the act sends outside waits too. */
  readonly onHere: (here: boolean) => Promise<boolean>
  /** One press: what the bar does next. `say`: how far it is, in place of the message while it is on its way (many acts taken back one after the other). */
  readonly onUndo: (say: (words: ReactNode) => void) => Promise<Exclude<UndoBarStep, 'press' | 'time'>>
  /** Hands the way to end the bar from outside (the act's own window took over); called at once when it was ended before it was drawn. */
  readonly onReady: (end: () => void) => void
}

export function UndoBar({ message, act, words, ms, onHere, onUndo, onReady }: UndoBarProps) {
  const [bar, step] = useReducer(nextBar, FIRST)
  const [far, setFar] = useState<ReactNode>(null)
  const pressed = useRef(false)
  const here = useRef<HTMLSpanElement>(null)
  /** The keyboard was in the message as it went on: a button that is away or held gives it to nothing. */
  const held = useRef(false)
  const send = (next: UndoBarStep): void => {
    held.current ||= !!here.current?.contains(document.activeElement)
    step(next)
  }

  useSeconds(here, ms, onHere, () => send('time'), bar.phase === 'over')
  useEffect(() => {
    onReady(() => send('end'))
    // Once for each bar: its message, its time and its act never change.
  }, [])
  useLayoutEffect(() => {
    if (!held.current || bar.phase === 'going') return
    held.current = false
    if (bar.phase === 'over') giveBack()
    // Not when the act's own window asks something first: the keyboard is there.
    if (bar.phase === 'lost') here.current?.querySelector<HTMLElement>('.fw-undo-again')?.focus()
  }, [bar.phase])

  const press = (): void => {
    if (pressed.current) return
    pressed.current = true
    send('press')
    void onUndo(setFar).then((step) => {
      pressed.current = false
      setFar(null)
      send(step)
    })
  }

  if (bar.phase === 'over') return <span className="fw-undo-over" />
  const lost = bar.phase === 'lost'
  return (
    <InTopWindow tone="success" text={lost ? 'lost' : 'done'}>
      {lost ? (
        <span ref={here} className="fw-undo fw-undo-lost">
          <span>{words.lost}</span>
          <Button size="sm" variant="secondary" className="fw-undo-again" onClick={press}>
            {words.again}
          </Button>
          <Button size="sm" variant="link" className="fw-undo-leave" onClick={() => send('end')}>
            {words.leave}
          </Button>
        </span>
      ) : (
        <span ref={here} className="fw-undo">
          <span>{bar.phase === 'going' && far !== null ? far : message}</span>
          <span className="fw-undo-acts">
            {act ? <span inert={bar.phase === 'going'}>{act}</span> : null}
            <Button size="sm" variant="secondary" aria-keyshortcuts="Alt+Z" disabled={bar.phase === 'going'} onClick={press}>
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
