'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** One answer of the server that stands on a page: when it was read, and why not when it was not. */
export interface One<A> { a: A | null; error: string | null; reading: boolean; at: number | null; load: () => Promise<void> }
/** One list, read when `on`; a read that a newer one passed is dropped. What was read for another choice never stands here. */
export function useOne<A>(on: boolean, key: string, read: () => Promise<A>): One<A> {
  const [got, setGot] = useState<{ key: string; a: A; at: number } | null>(null), [error, setError] = useState<{ key: string; words: string } | null>(null), [reading, setReading] = useState(false), ticket = useRef(0), how = useRef(read); how.current = read
  const load = useCallback(async () => {
    if (!on) return
    const mine = ++ticket.current
    setReading(true)
    try { const a = await how.current(); if (mine === ticket.current) { setGot({ key, a, at: Date.now() }); setError(null) } } catch (e) { if (mine === ticket.current) setError({ key, words: (e as Error).message }) } finally { if (mine === ticket.current) setReading(false) }
  }, [on, key])
  useEffect(() => { void load() }, [load])
  const now = got?.key === key ? got : null
  return { a: now?.a ?? null, error: error?.key === key ? error.words : null, reading, at: now?.at ?? null, load }
}
