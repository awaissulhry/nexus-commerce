import { useEffect, useRef } from 'react'
import type { QueueItem } from './model'

type Item = Pick<QueueItem, 'clientEventId' | 'state' | 'refusal'>

const refusedHere = (items: readonly Item[], ids: readonly string[]): boolean => items.some((item) => item.refusal !== null && ids.includes(item.clientEventId))

/** Does one of these acts still wait on this phone? One the office refused waits for a person, not for the network. */
export const waitsHere = (items: readonly Item[], ids: readonly string[]): boolean => items.some((item) => item.state === 'waiting' && item.refusal === null && ids.includes(item.clientEventId))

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
