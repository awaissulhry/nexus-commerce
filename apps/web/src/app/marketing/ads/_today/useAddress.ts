'use client'

/**
 * What a page shows, held in its address: a link opens the same thing, Back goes back, and the page moves at once. The bar "Where"
 * writes its own words into the same address, so every change starts from what stands there now.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from '@/lib/workspaces/navigation'

/** A word of the address: a text, or null to take it away. */
export type AddressChange = Readonly<Record<string, string | null | undefined>>
/** `read`: an old saved link in the words of today. `step`: Back returns to what stood here (a window that opened). */
export function useAddress(read: (p: URLSearchParams) => URLSearchParams = (p) => p): [URLSearchParams, (change: AddressChange, step?: boolean) => void] {
  const text = useSearchParams()?.toString() ?? '', own = useRef(read)
  const [query, setQuery] = useState(() => own.current(new URLSearchParams(text)).toString()), wrote = useRef<string | null>(null)
  const write = useCallback((next: string, step: boolean) => {
    wrote.current = next
    window.history[step ? 'pushState' : 'replaceState'](null, '', `${window.location.pathname}${next ? `?${next}` : ''}`)
    setQuery(next)
  }, [])
  useEffect(() => {
    if (text === wrote.current) return
    const now = own.current(new URLSearchParams(text)).toString()
    // An old link is written in the words of today, so that what is copied from here is one.
    if (now !== text) write(now, false); else setQuery(now)
  }, [text, write])
  const set = useCallback((change: AddressChange, step = false) => {
    const p = new URLSearchParams(window.location.search)
    for (const [k, v] of Object.entries(change)) { if (v == null || v === '') p.delete(k); else p.set(k, v) }
    if (p.toString() !== window.location.search.replace(/^\?/, '')) write(p.toString(), step)
  }, [write])
  return [useMemo(() => new URLSearchParams(query), [query]), set]
}
