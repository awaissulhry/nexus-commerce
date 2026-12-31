'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { HEAD_WAITS, PAGE_WAITS } from './page-waits'
import './stand-still.css'

/** Longer than any page waits (stand-still.css, `--fw-still`). */
const HOLDS_MS = 3000

/**
 * "I am still read for the first time": in a part of a box `fw-stand-still`, or in its place while there is no part yet. What stands below it comes
 * when it is gone (stand-still.css says why). The smallest that is enough: `head`: what comes changes the head of the page, `page`: it moves all of it; both
 * only for a part that is there from the moment the page opens, never for one that comes with a press.
 */
export function FirstRead({ page = false, head = false }: { readonly page?: boolean; readonly head?: boolean }) {
  const [over, setOver] = useState(false)
  // A read that never answers holds nothing: what comes to the page after this stands there at once.
  useEffect(() => {
    const timer = setTimeout(() => setOver(true), HOLDS_MS)
    return () => clearTimeout(timer)
  }, [])
  if (over) return null
  return page || head ? <style>{page ? PAGE_WAITS : HEAD_WAITS}</style> : <span hidden className="fw-first-read" />
}

/** True until `reading` is over for the first time, `most` ms at the longest: a page that reads again later keeps what it shows. */
export function useFirstReads(reading: boolean, most = HOLDS_MS): boolean {
  const [stands, setStands] = useState(false)
  useEffect(() => {
    if (!reading) return setStands(true)
    const timer = setTimeout(() => setStands(true), most)
    return () => clearTimeout(timer)
  }, [reading, most])
  return reading && !stands
}

/**
 * Its children come together, the moment the first reading is over; grey rows stand there until then. Afterwards it takes no box of its own.
 * `most`: when they are shown at the latest (a page that asks more sets `--fw-still` on the box around it to the same). `onSeen`: they are shown although the
 * reading is not over. The browser counts from its first picture of the page, long before this program is awake: so what it shows is asked, no clock.
 */
export function StandStill({ reading, children, most = 1200, onSeen }: { readonly reading: boolean; readonly children: ReactNode; readonly most?: number; readonly onSeen?: () => void }) {
  const [seen, setSeen] = useState(false)
  const first = useFirstReads(reading, most) && !seen
  const box = useRef<HTMLDivElement>(null)
  const say = useRef(onSeen)
  say.current = onSeen
  const shown = useCallback(() => {
    setSeen(true)
    say.current?.()
  }, [])
  useEffect(() => {
    const held = first ? box.current?.querySelector(':scope > .fw-first-read ~ *') : null
    if (held && getComputedStyle(held).opacity === '1') shown()
    // Once, when the program wakes up: afterwards the end of the animation says it.
  }, [])
  return (
    <div
      ref={box}
      className={first ? 'fw-stand-still fw-still-group is-first' : 'fw-stand-still fw-still-group'}
      onAnimationEnd={(event) => {
        if (first && event.animationName === 'fw-stand-still-comes' && (event.target as Element).parentElement === box.current) shown()
      }}
    >
      {first ? <FirstRead /> : null}
      {children}
    </div>
  )
}
