'use client'

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import type { Part } from '@nexus/factory-domain/documents/look/design'
import type { Target, Tool } from './model'
import { landingAt, type Box, type Landing, type PaperBoxes } from './pull'

/** What is pulled: a thing on the paper, or a tool from the panel. */
export type Pulled = { readonly kind: 'thing'; readonly id: string } | { readonly kind: 'tool'; readonly tool: Tool }
export interface Pull {
  readonly what: Pulled
  readonly x: number
  readonly y: number
  readonly landing: Landing | null
}

/** A press that moves this far is a pull; less is a press. */
const SLACK = 5
const boxOf = (element: Element): Box => {
  const { left, top, width, height } = element.getBoundingClientRect()
  return { left, top, width, height }
}

function boxesIn(paper: HTMLElement): PaperBoxes {
  const parts: Partial<Record<Part, Box>> = {}
  paper.querySelectorAll<HTMLElement>('[data-lk-part]').forEach((element) => (parts[element.dataset.lkPart as Part] = boxOf(element)))
  const sheet = paper.querySelector('[data-lk-sheet]')
  return {
    rows: [...paper.querySelectorAll<HTMLElement>('[data-lk-row]')].map((element) => ({ part: element.dataset.part as Part, rowId: element.dataset.lkRow!, index: Number(element.dataset.index), box: boxOf(element) })),
    parts,
    sheet: sheet ? boxOf(sheet) : null,
  }
}

/**
 * Pulling with the mouse, a pen or a finger: `start` on the press; after SLACK it is a pull, shown with the bar where it lands; let go,
 * it lands (`onLand`), Esc lets nothing happen. `onPress`: it was a press after all.
 */
export function usePull({ paper, may, onLand }: { readonly paper: RefObject<HTMLElement | null>; readonly may: (what: Pulled, target: Target) => boolean; readonly onLand: (what: Pulled, target: Target) => void }): { readonly pull: Pull | null; readonly start: (event: ReactPointerEvent, what: Pulled, onPress?: () => void) => void } {
  const [pull, setPull] = useState<Pull | null>(null)
  const latest = useRef({ may, onLand })
  useEffect(() => {
    latest.current = { may, onLand }
  })
  const stop = useRef<(() => void) | null>(null)
  useEffect(() => () => stop.current?.(), [])

  const start = useCallback(
    (event: ReactPointerEvent, what: Pulled, onPress?: () => void) => {
      if (event.button !== 0) return
      stop.current?.()
      const from = { x: event.clientX, y: event.clientY }
      let current: Pull | null = null
      const move = (next: PointerEvent) => {
        if (!current && Math.hypot(next.clientX - from.x, next.clientY - from.y) < SLACK) return
        next.preventDefault()
        const landing = paper.current ? landingAt(boxesIn(paper.current), { x: next.clientX, y: next.clientY }, (target) => latest.current.may(what, target)) : null
        current = { what, x: next.clientX, y: next.clientY, landing }
        setPull(current)
        // Near an edge of the window the page follows.
        if (next.clientY < 60) window.scrollBy(0, -14)
        else if (next.clientY > window.innerHeight - 60) window.scrollBy(0, 14)
      }
      const end = (done: boolean) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('keydown', key, true)
        window.removeEventListener('dragstart', still, true)
        document.body.classList.remove('fw-lkd-pulling')
        stop.current = null
        setPull(null)
        if (!done) return
        if (!current) onPress?.()
        else if (current.landing) latest.current.onLand(what, current.landing.target)
      }
      const up = () => end(true)
      const cancel = () => end(false)
      // A picture, or words that are marked: the browser would start a pull of its own and take the pointer away.
      const still = (own: DragEvent) => own.preventDefault()
      const key = (pressed: KeyboardEvent) => {
        if (pressed.key !== 'Escape' || !current) return
        pressed.preventDefault()
        pressed.stopPropagation()
        end(false)
      }
      window.addEventListener('pointermove', move, { passive: false })
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('keydown', key, true)
      window.addEventListener('dragstart', still, true)
      document.body.classList.add('fw-lkd-pulling')
      stop.current = cancel
    },
    [paper],
  )
  return { pull, start }
}

/** A pull along one line (a column's edge, a corner): `onBy` gets how far, in pixels, on every move; `onEnd` when it is let go. */
export function pullAlong(event: ReactPointerEvent, onBy: (by: { readonly x: number; readonly y: number }) => void, onEnd: () => void): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const from = { x: event.clientX, y: event.clientY }
  const move = (next: PointerEvent) => {
    next.preventDefault()
    onBy({ x: next.clientX - from.x, y: next.clientY - from.y })
  }
  const end = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', end)
    document.body.classList.remove('fw-lkd-pulling')
    onEnd()
  }
  window.addEventListener('pointermove', move, { passive: false })
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', end)
  document.body.classList.add('fw-lkd-pulling')
}
