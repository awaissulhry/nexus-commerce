'use client'

import { useEffect, useRef } from 'react'

/** Runs when the person comes back to this tab from another one (a new supplier was written down there), while `active`. */
export function useBackHere(active: boolean, run: () => void): void {
  const latest = useRef(run)
  latest.current = run
  useEffect(() => {
    if (!active) return
    const back = () => latest.current()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [active])
}
