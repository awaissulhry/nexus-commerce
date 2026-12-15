'use client'

/**
 * Children read when a row opens (look/TABLE-RULES.md, rule 9). `read` answers the children, or null when the read failed;
 * a thrown error is a failure too. A re-read keeps the old children on screen. Only the newest answer per parent counts.
 */
import { useCallback, useRef, useState } from 'react'

export interface LazyChildren<C> {
  /** The children read so far, per parent. */
  byId: Readonly<Record<string, readonly C[] | undefined>>
  childrenOf: (parentId: string) => readonly C[] | undefined
  failed: (parentId: string) => string | null
  load: (parentId: string) => Promise<void>
}

export function useLazyChildren<C>(read: (parentId: string) => Promise<readonly C[] | null>, failedWords: string): LazyChildren<C> {
  const [byId, setById] = useState<Record<string, readonly C[] | undefined>>({})
  const [bad, setBad] = useState<ReadonlySet<string>>(new Set())
  const readRef = useRef(read)
  readRef.current = read
  const turn = useRef(new Map<string, number>())
  const load = useCallback(async (id: string) => {
    const mine = (turn.current.get(id) ?? 0) + 1
    turn.current.set(id, mine)
    setBad((b) => (b.has(id) ? new Set([...b].filter((x) => x !== id)) : b))
    let answer: readonly C[] | null
    try { answer = await readRef.current(id) } catch { answer = null }
    if (turn.current.get(id) !== mine) return
    if (answer) setById((b) => ({ ...b, [id]: answer }))
    else setBad((b) => new Set(b).add(id))
  }, [])
  const childrenOf = useCallback((id: string) => byId[id], [byId])
  const failed = useCallback((id: string) => (bad.has(id) ? failedWords : null), [bad, failedWords])
  return { byId, childrenOf, failed, load }
}
