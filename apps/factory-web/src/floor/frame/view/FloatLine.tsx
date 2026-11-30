'use client'

import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

/**
 * owr-s5-17 (look rows W-92 (2), W-14 (2); P/ui.js toast — 2.6 s, P css base.css `#toast` + v2.css:610 and :1170–1171: on the floor a
 * short dark line under the top bar, 16 px bold, never over the dock or the bottom bar) — the floor's ONE short floating line: after a
 * move "B-0405 → Quality", after a Done "B-0405 → Stitching". It stands FLOAT_MS after the thing it says, then fades; nothing to tap.
 * In the browser it is drawn at the page's top (a portal to the body: the floor frame is a size container, which would hold a fixed
 * line inside itself); on the server render (and a test) it is drawn in place.
 */

/** How long the line stands (P/ui.js toast: 2600 ms). */
export const FLOAT_MS = 2600

/** Whether a line said at `at` (ms) still stands; the part draws again when its time is over. null: nothing said. */
export function useFloatShown(at: number | null | undefined): boolean {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (typeof at !== 'number') return
    setNow(Date.now())
    const left = at + FLOAT_MS - Date.now()
    if (left <= 0) return
    const timer = window.setTimeout(() => setNow(Date.now()), left)
    return () => window.clearTimeout(timer)
  }, [at])
  return floatStands(at, now)
}

/** Pure: a line said at `at` stands at `now` while FLOAT_MS has not gone by. */
export const floatStands = (at: number | null | undefined, now: number): boolean => typeof at === 'number' && now - at < FLOAT_MS

/** The line itself (a live region: a screen reader says it once): ONE look, as the prototype's (its words say what happened). */
export function FloatLine({ words }: { readonly words: string }) {
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const line = (
    <p className="fw-float" role="status">
      {words}
    </p>
  )
  return mounted && typeof document !== 'undefined' ? createPortal(line, document.body) : line
}
