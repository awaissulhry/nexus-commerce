'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { LinesGridDoor } from '../view/LinesGrid'
import { linesLeftBy } from './leave-lines'

/** What the person is about to do with cells that are not saved. */
export type LeavingAct = 'send' | 'confirm' | 'close' | 'leave' | 'ask' | 'save'
/** What of the grid it waits for (the draft's grid and a confirmed order's). */
type SettlingDoor = Pick<LinesGridDoor, 'goToNew' | 'settle' | 'busy'>

/** The question "2 cells are not saved: line 3 Size …" (NotSavedWindow): `answer(true)` goes on without them, `answer(false)` goes back. */
export interface NotSavedAsk {
  readonly act: LeavingAct
  readonly words: string
  readonly answer: (go: boolean) => void
}

/**
 * Session 2 PR 2 (the lead's points 1 and 2), both doors — before the order is sent, confirmed, closed or left, the grid's typed cells
 * get their answers first (`settled` waits for them: a save on its way never makes a press do nothing), and cells that were refused are
 * said in ONE question. A warning, never a stop: it resolves true when everything is saved, or the person goes on without them.
 * Closing the tab or the browser asks in the browser's own words.
 */
export function useSettledLines(): {
  /** For `DraftGridHost.onDoor` or `LinesGridProps.onDoor` (stable). */
  readonly onDoor: (door: SettlingDoor | null) => void
  readonly settled: (act: LeavingAct) => Promise<boolean>
  /** To the first empty row, where the next line is typed: now, or once the grid is here (a link with `add=1`; stable). */
  readonly goToNew: () => void
  /** A cell is being typed, on its way, or not saved. */
  readonly busy: () => boolean
  readonly ask: NotSavedAsk | null
} {
  const door = useRef<SettlingDoor | null>(null)
  const wantsNew = useRef(false)
  const onDoor = useCallback((next: SettlingDoor | null) => {
    door.current = next
    if (next && wantsNew.current) {
      wantsNew.current = false
      next.goToNew()
    }
  }, [])
  const goToNew = useCallback(() => {
    if (door.current) door.current.goToNew()
    else wantsNew.current = true
  }, [])
  const busy = useCallback(() => door.current?.busy() ?? false, [])
  const [ask, setAsk] = useState<NotSavedAsk | null>(null)
  const open = useRef<NotSavedAsk | null>(null)
  const settled = useCallback(async (act: LeavingAct) => {
    const left = (await door.current?.settle()) ?? null
    if (!left) return true
    open.current?.answer(false) // one question at a time: the older act does not go on
    return new Promise<boolean>((resolve) => {
      open.current = {
        act,
        words: left.words,
        answer: (go) => {
          open.current = null
          setAsk(null)
          resolve(go)
          if (!go) window.requestAnimationFrame(left.show)
        },
      }
      setAsk(open.current)
    })
  }, [])
  useEffect(() => {
    const onLeave = (event: BeforeUnloadEvent) => {
      if (busy()) event.preventDefault()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [busy])
  return { onDoor, settled, goToNew, busy, ask }
}

/**
 * A link pressed while a cell of the draft's lines is not saved (leave-lines.ts says which links leave them): the cells get their answers
 * first, then the page goes there. `go`: the router's push, which keeps the place on the page.
 */
export function useLeaveLines({ busy, settled }: Pick<ReturnType<typeof useSettledLines>, 'busy' | 'settled'>, go: (href: string) => void): void {
  const goTo = useRef(go)
  goTo.current = go
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!busy()) return
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      const href = linesLeftBy(event, anchor instanceof HTMLAnchorElement ? { href: anchor.href, target: anchor.target, download: anchor.hasAttribute('download') } : null, window.location)
      if (!href) return
      // Before the link's own handler (the router's), as the confirmed order's lines (use-office-lines).
      event.preventDefault()
      event.stopPropagation()
      void settled('leave').then((yes) => (yes ? goTo.current(href) : undefined))
    }
    window.addEventListener('click', onClick, true)
    return () => window.removeEventListener('click', onClick, true)
  }, [busy, settled])
}
