'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { LinesGridDoor } from '../view/LinesGrid'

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
  /** For the grid's `onDoor` (stable). */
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
