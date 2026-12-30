'use client'

import { useEffect, useRef, useState } from 'react'
import type { LiveChange } from './bus'
import { createUpdates } from './updates'

/** The number of "3 updates · Show" of a list, how it is set back when the list was read, and what counts a change of the live line (updates.ts). */
export function useUpdates(): readonly [number, (next: number | ((count: number) => number)) => void, (change: Pick<LiveChange, 'ownSince'>, more?: number) => void] {
  const [updates, show] = useState(0)
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  const [counts] = useState(() =>
    createUpdates(show, (run, ms) => {
      const timer = setTimeout(() => {
        timers.current.delete(timer)
        run()
      }, ms)
      timers.current.add(timer)
    }),
  )
  useEffect(() => {
    const all = timers.current
    return () => {
      for (const timer of all) clearTimeout(timer)
      all.clear()
    }
  }, [])
  return [updates, counts.set, counts.news]
}
