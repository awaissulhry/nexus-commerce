'use client'

/**
 * What a window says after a press ("Not saved", "It is as it was before") stands at its top, and the person stands at its foot, where the
 * buttons are. The box with this ref comes into view when it says something new, and a screen reader reads it: it gets the focus (`tabIndex={-1}`).
 * `said`: what it says now; nulls: nothing.
 */
import { useEffect, useRef } from 'react'

export function useNews(said: ReadonlyArray<string | null>) {
  const box = useRef<HTMLDivElement>(null), words = said.filter(Boolean).join('|')
  useEffect(() => { if (!words || !box.current) return; box.current.scrollIntoView?.({ block: 'start' }); box.current.focus({ preventScroll: true }) }, [words])
  return box
}
