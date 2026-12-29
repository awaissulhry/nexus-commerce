import { useEffect, useRef } from 'react'
import type { QueueItem } from './model'

type Item = Pick<QueueItem, 'clientEventId' | 'state' | 'refusal'>

const refusedHere = (items: readonly Item[], ids: readonly string[]): boolean => items.some((item) => item.refusal !== null && ids.includes(item.clientEventId))

/** Does one of these acts still wait on this phone? One the office refused waits for a person, not for the network. */
export const waitsHere = (items: readonly Item[], ids: readonly string[]): boolean => items.some((item) => item.state === 'waiting' && item.refusal === null && ids.includes(item.clientEventId))

/** Which of these stopped waiting since it was seen waiting (`saw` remembers), and how. */
export function settledNow(items: readonly Item[], ids: Readonly<Record<string, string>>, saw: Set<string>): { readonly name: string; readonly how: 'gone' | 'refused' }[] {
  return Object.entries(ids).flatMap(([name, id]) => {
    if (waitsHere(items, [id])) saw.add(id)
    else if (saw.delete(id)) return [{ name, how: refusedHere(items, [id]) ? ('refused' as const) : ('gone' as const) }]
    return []
  })
}

/** The same as useWhenGone for several, each for itself, by its name: one that is refused says nothing of the others. */
export function useEachGone(items: readonly Item[], ids: Readonly<Record<string, string>>, settled: (name: string, how: 'gone' | 'refused') => void): void {
  const now = useRef(settled)
  now.current = settled
  const saw = useRef(new Set<string>())
  useEffect(() => {
    for (const one of settledNow(items, ids, saw.current)) now.current(one.name, one.how)
  }, [items, ids])
}

/**
 * A page said "saved here, it goes when the network is back". `gone` is called when it went, once, so that the page never says so of what the office has:
 * whoever reads it presses again, or goes to the office to tell it a second time. `refused`: the office did not take it (without it, that too is only gone).
 */
export function useWhenGone(items: readonly Item[], ids: readonly string[], gone: () => void, refused: () => void = gone): void {
  const now = useRef({ gone, refused })
  now.current = { gone, refused }
  const saw = useRef('')
  const key = ids.join(' ')
  const waits = waitsHere(items, ids)
  const no = refusedHere(items, ids)
  useEffect(() => {
    if (waits) saw.current = key
    else if (key !== '' && saw.current === key) {
      saw.current = ''
      now.current[no ? 'refused' : 'gone']()
    }
  }, [key, waits, no])
}
