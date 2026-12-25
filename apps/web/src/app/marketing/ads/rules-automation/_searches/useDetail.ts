'use client'

import { useCallback, useEffect, useState } from 'react'

/** What one window reads for the thing that is open. What was read for another one never stands here; `stamp`: read it again when this changes, and keep what stands. */
export function useDetail<A>(id: string | null, read: (id: string) => Promise<A>, stamp?: unknown): { a: A | null; error: string | null; again: () => void } {
  const [got, setGot] = useState<{ id: string; a: A | null; error: string | null } | null>(null), [round, setRound] = useState(0)
  useEffect(() => {
    if (!id) return
    let live = true
    read(id).then((a) => { if (live) setGot({ id, a, error: null }) }, (e: Error) => { if (live) setGot((x) => ({ id, a: x?.id === id ? x.a : null, error: e.message })) })
    return () => { live = false }
  }, [id, round, stamp]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = got?.id === id ? got : null
  return { a: mine?.a ?? null, error: mine?.a ? null : mine?.error ?? null, again: useCallback(() => { setGot(null); setRound((n) => n + 1) }, []) }
}
