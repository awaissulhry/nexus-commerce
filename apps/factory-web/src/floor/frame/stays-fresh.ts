'use client'

import { useEffect, useRef } from 'react'
import { isTyping, renewGate } from '../basket/page/renew'

/** How often an open page reads again. */
export const FRESH_EVERY_MS = 30_000

/**
 * A page that others change (labels printed at another tablet, an order somebody released) reads again when the person comes back to it and every half
 * minute. Never under their hands: while they type, while an act is on its way or a step asks them something (`held`), it waits, and reads once when they
 * are done. `read` is quiet: when it fails, the page stays as it is.
 */
export function useStaysFresh(input: { readonly enabled: boolean; readonly held: boolean; readonly read: () => void }): void {
  const { enabled, held } = input
  const latest = useRef(input)
  latest.current = input
  const gate = useRef(renewGate({ held: () => !latest.current.enabled || latest.current.held || document.visibilityState === 'hidden' || isTyping(document.activeElement as HTMLElement | null), read: () => latest.current.read() }))
  useEffect(() => {
    if (!enabled) return
    const wakes = () => (document.visibilityState === 'visible' ? gate.current.ask() : undefined)
    const left = () => window.setTimeout(() => gate.current.settle(), 0)
    const every = window.setInterval(() => gate.current.ask(), FRESH_EVERY_MS)
    document.addEventListener('visibilitychange', wakes)
    window.addEventListener('focus', wakes)
    document.addEventListener('focusout', left)
    return () => {
      window.clearInterval(every)
      document.removeEventListener('visibilitychange', wakes)
      window.removeEventListener('focus', wakes)
      document.removeEventListener('focusout', left)
    }
  }, [enabled])
  useEffect(() => {
    if (!held) gate.current.settle()
  }, [held])
}
