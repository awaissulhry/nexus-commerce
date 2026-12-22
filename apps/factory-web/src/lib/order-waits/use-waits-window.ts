'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { forgetInAddress } from '../links/forget-in-address'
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
    forgetInAddress([WAITS_PARAM])
  }, [asked])
  return { open, show: useCallback(() => setOpen(true), []), close: useCallback(() => setOpen(false), []) }
}
