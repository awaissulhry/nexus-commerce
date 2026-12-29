'use client'

/**
 * Insights — one read of a page, kept fresh. What was read before stays on the screen while a new read runs and when it fails;
 * an answer that was read for the same choice shows at once (another tab of the page, Back). `tick` reads again with `fresh=1`:
 * ↻, a new order, or a change made here. When Nexus did not answer and is back, it reads by itself.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ANSWERS_AGAIN } from '@/lib/auth/nexus-answers'
import { browserWorkspaceId } from '@/lib/workspaces/paths'
import { get } from './api'

export interface Read<T> {
  data: T | null
  /** The numbers on the screen belong to an older choice: they are drawn paler until the new ones are here. */
  old: boolean
  reading: boolean
  error: string | null
  noRight: boolean
  /** When the numbers on the screen were read. */
  at: number | null
}
const kept = new Map<string, { data: unknown; at: number }>()
const MOST_KEPT = 40
const EVERY = 60_000

export function useAnswer<T>(path: string | null, tick: number): Read<T> & { again: () => void } {
  const [state, setState] = useState<Read<T> & { path: string | null }>({ data: null, old: false, reading: true, error: null, noRight: false, at: null, path: null })
  const [asked, setAsked] = useState(0)
  const turn = useRef(0)
  const seen = useRef({ tick, asked: 0 })

  useEffect(() => {
    if (!path) return
    const key = `${browserWorkspaceId() ?? ''}|${path}`
    const have = kept.get(key) as { data: T; at: number } | undefined
    const fresh = seen.current.tick !== tick || seen.current.asked !== asked
    seen.current = { tick, asked }
    const control = new AbortController()
    const read = async (again: boolean) => {
      const mine = ++turn.current
      setState((s) => ({ ...s, reading: true }))
      try {
        const answer = await get<T>(again ? `${path}${path.includes('?') ? '&' : '?'}fresh=1` : path, control.signal)
        if (mine !== turn.current) return
        if (answer.data !== null) {
          const at = Date.now()
          kept.delete(key); kept.set(key, { data: answer.data, at })
          if (kept.size > MOST_KEPT) kept.delete(kept.keys().next().value!)
          setState({ data: answer.data, old: false, reading: false, error: null, noRight: false, at, path })
        } else setState((s) => ({ ...s, reading: false, error: answer.error, noRight: answer.status === 403 }))
      } catch { /* Another choice was made: its own read answers. */ }
    }
    setState((s) => (have ? { data: have.data, old: false, reading: true, error: null, noRight: false, at: have.at, path } : { ...s, old: s.data !== null && s.path !== path, reading: true, error: null }))
    void read(fresh)
    const timer = window.setInterval(() => { if (!document.hidden) void read(false) }, EVERY)
    const back = () => void read(false)
    window.addEventListener(ANSWERS_AGAIN, back)
    return () => { control.abort(); window.clearInterval(timer); window.removeEventListener(ANSWERS_AGAIN, back) }
  }, [path, tick, asked])

  return { ...state, again: useCallback(() => setAsked((n) => n + 1), []) }
}
