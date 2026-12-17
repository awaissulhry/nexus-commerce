'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { WAITS_PARAM } from './model'

/**
 * N14 — the window's open state on an order's page: pressed open by the button, or open at once when the address asks (`?waits=1`: a
 * list's "N for you", portal Home). The address loses the part as soon as it was read, so a reload or Back never opens it again.
 */
export function useWaitsWindow(asked: boolean): { readonly open: boolean; readonly show: () => void; readonly close: () => void } {
  const [open, setOpen] = useState(asked)
  const last = useRef(asked)
  useEffect(() => {
    if (asked && !last.current) setOpen(true)
    last.current = asked
    if (!asked) return
    const url = new URL(window.location.href)
    if (!url.searchParams.has(WAITS_PARAM)) return
    url.searchParams.delete(WAITS_PARAM)
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }, [asked])
  return { open, show: useCallback(() => setOpen(true), []), close: useCallback(() => setOpen(false), []) }
}
