'use client'

/**
 * The buttons of a window stay under the finger when red words come above them, or go.
 *
 * A window that was used keeps its upper edge (packages/ui keepTop.ts), so one more line in it moves its foot down by that line, and the
 * next press lands beside the button. Here the button is what stays: the part that follows the words is measured at the press, and the
 * window is moved so that it stands there again. It also holds where the words stand beside the button and the button in the middle of
 * their height. A sheet on a phone hangs at the lower edge and moves nothing. A window that is as high as the screen has no room above
 * it: give that one a fixed height (`DetailModal fixedHeight`), then the words take their room from the inside.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** The room that stays free above a window. */
const EDGE = 12

/**
 * By how much the window goes. `before` and `now` say where the button stands, `top` is the upper edge of the window and `least` how
 * high it may go: a head that left the screen is worse than a button that moved.
 */
export function stepOfWindow(before: number, now: number, top: number, least = EDGE): number {
  const step = Math.max(before - now, least - top)
  return Math.abs(step) < 1 ? 0 : step
}

/** The middle of the part that follows the words: the first button. */
const middleOf = (words: HTMLElement): number => { const box = (words.nextElementSibling ?? words).getBoundingClientRect(); return (box.top + box.bottom) / 2 }

/** `words`: what comes and goes. The ref belongs on the element that holds them; it is always there, and the buttons follow it. */
export function useFootStays<T extends HTMLElement>(words: unknown): RefObject<T | null> {
  const own = useRef<T>(null)
  /** Where the button and the upper edge stood when the person looked last. */
  const seen = useRef<{ button: number; least: number } | null>(null)
  /** The words changed, and the design system has not placed the window yet. */
  const open = useRef(false)
  const act = useRef({ note: () => {}, step: () => {} })
  act.current = {
    note() {
      const said = own.current, frame = said?.closest('.nds-modal')
      if (said && frame) seen.current = { button: middleOf(said), least: Math.min(EDGE, frame.getBoundingClientRect().top) }
    },
    step() {
      const said = own.current, frame = said?.closest<HTMLElement>('.nds-modal')
      if (!said || !frame || !seen.current) return
      const step = stepOfWindow(seen.current.button, middleOf(said), frame.getBoundingClientRect().top, seen.current.least)
      if (!step) return
      const to = (Number.parseFloat(frame.style.translate.split(' ')[1] ?? '0') || 0) + step
      frame.style.translate = Math.abs(to) < 1 ? '' : `0 ${to}px`
    },
  }
  // An effect, not a layout effect: this observer must be made after the one of keepTop, so that it is asked after it.
  useEffect(() => {
    const frame = own.current?.closest<HTMLElement>('.nds-modal')
    if (!frame) return
    const note = () => { open.current = false; act.current.note() }
    note()
    const sizes = new ResizeObserver(() => { if (open.current) { open.current = false; act.current.step() } else note() })
    sizes.observe(frame)
    frame.addEventListener('pointerdown', note, true)
    frame.addEventListener('keydown', note, true)
    window.addEventListener('resize', note)
    return () => { sizes.disconnect(); frame.removeEventListener('pointerdown', note, true); frame.removeEventListener('keydown', note, true); window.removeEventListener('resize', note) }
  }, [])
  useLayoutEffect(() => { if (seen.current) { open.current = true; act.current.step() } }, [words])
  return own
}
