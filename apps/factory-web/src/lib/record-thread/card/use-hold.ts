import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

/** How long a finger rests on a message before its sheet opens, and how far it may move meanwhile (more is a scroll). */
export const HOLD_MS = 450
export const HOLD_SLOP_PX = 10

/** What keeps the browser's own press: a link (its own menu), a field, a slider (a voice message's place). */
const OWN_PRESS = 'a[href], input, textarea, select, [role="slider"], [contenteditable="true"]'
export const holdsHere = (target: { closest?: (selector: string) => unknown } | null): boolean => !(target && typeof target.closest === 'function' && target.closest(OWN_PRESS))

export interface HoldHandlers {
  readonly onPointerDown: (event: PointerEvent<HTMLElement>) => void
  readonly onPointerMove: (event: PointerEvent<HTMLElement>) => void
  readonly onPointerUp: () => void
  readonly onPointerCancel: () => void
  readonly onClickCapture: (event: MouseEvent<HTMLElement>) => void
}

/**
 * The finger that opened the sheet still lies on the screen, and the sheet now lies under it: its going up is no press on what stands there (a held
 * message near the foot would do the sheet's own row by itself). One press swallowed, wherever it lands; a new touch is a press again.
 */
export function swallowThisPress(page: Pick<Document, 'addEventListener' | 'removeEventListener'> | null = typeof document === 'undefined' ? null : document): void {
  if (!page) return
  const swallow = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    done()
  }
  const done = () => {
    page.removeEventListener('click', swallow, true)
    page.removeEventListener('pointerdown', done, true)
  }
  page.addEventListener('click', swallow, true)
  page.addEventListener('pointerdown', done, true)
}

/**
 * A finger held on a message (a mouse never: it has its right button and the arrow). The press that ends the hold is not a tap on what lies under the
 * finger: it is swallowed, so a held photo does not open behind the sheet. Null: nothing to open, no hold.
 */
export function useHold(onHold: (() => void) | null): HoldHandlers | null {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const from = useRef<{ readonly x: number; readonly y: number } | null>(null)
  const held = useRef(false)
  const stop = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    from.current = null
  }
  useEffect(() => stop, [])
  if (!onHold) return null
  return {
    onPointerDown: (event) => {
      held.current = false
      stop()
      if (event.pointerType !== 'touch' || !event.isPrimary || !holdsHere(event.target as HTMLElement)) return
      from.current = { x: event.clientX, y: event.clientY }
      timer.current = setTimeout(() => {
        stop()
        held.current = true
        swallowThisPress()
        // A short tap back where the phone can: the finger covers the message.
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(12)
        onHold()
      }, HOLD_MS)
    },
    onPointerMove: (event) => {
      if (from.current && Math.hypot(event.clientX - from.current.x, event.clientY - from.current.y) > HOLD_SLOP_PX) stop()
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onClickCapture: (event) => {
      if (!held.current) return
      held.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
}
