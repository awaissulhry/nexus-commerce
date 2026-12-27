'use client'

/**
 * The buttons of a window stay under the finger when red words come above them, or go.
 *
 * A window stands in the middle of the screen: one more line in it moves its foot by half of that line, and the next press lands beside
 * the button. The foot remembers where it stood at the press, and the window is moved so that it stands there again: it grows upwards.
 * A sheet on a phone hangs at the lower edge and moves nothing. A window that is as high as the screen has no room above it: give that
 * one a fixed height (`DetailModal fixedHeight`), then the words take their room from the inside.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'

/** The room that stays free above a window. */
const EDGE = 12

/** By how much the window goes: `before` and `now` are the lower edge of its foot, `top` its upper edge. Never over the edge of the screen. */
export function stepOfWindow(before: number, now: number, top: number): number {
  const by = before - now
  if (Math.abs(by) < 1) return 0
  return by < 0 ? -Math.min(-by, Math.max(0, top - EDGE)) : by
}

/** `words`: what comes and goes. The ref belongs on an element inside the window that is always there. */
export function useFootStays<T extends HTMLElement>(words: unknown): RefObject<T | null> {
  const own = useRef<T>(null)
  const before = useRef<number | null>(null)
  useLayoutEffect(() => {
    const frame = own.current?.closest<HTMLElement>('.nds-modal')
    if (!frame) return
    const note = () => { before.current = frame.getBoundingClientRect().bottom }
    // At the press, and when the window itself got another size since: what a person sees at that moment is right.
    const seen = new ResizeObserver(note)
    seen.observe(frame)
    frame.addEventListener('pointerdown', note, true)
    frame.addEventListener('keydown', note, true)
    window.addEventListener('resize', note)
    return () => { seen.disconnect(); frame.removeEventListener('pointerdown', note, true); frame.removeEventListener('keydown', note, true); window.removeEventListener('resize', note) }
  }, [])
  useLayoutEffect(() => {
    const frame = own.current?.closest<HTMLElement>('.nds-modal')
    if (!frame || before.current === null) return
    const box = frame.getBoundingClientRect()
    const step = stepOfWindow(before.current, box.bottom, box.top)
    if (!step) return
    const to = (Number.parseFloat(frame.style.translate.split(' ')[1] ?? '0') || 0) + step
    frame.style.translate = Math.abs(to) < 1 ? '' : `0 ${to}px`
  }, [words])
  return own
}
