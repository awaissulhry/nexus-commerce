'use client'

/**
 * A page of several parts opens on the part where you were last time, in this browser: what was a page of its own before
 * (the map, the groups of people, the weeks) is one press away again. Only the bare address of the page does this, as the
 * menu has it. A link that asks for something opens exactly that, and the row of the menu, pressed again, the first part.
 */
import { useCallback, useLayoutEffect, useRef } from 'react'
import { WHERE_PARAMS } from '../_where/whereModel'
import type { AddressChange } from './useAddress'

/** The part to open, or null: the address asks for something, or nothing that stands on the page was kept. Pure. */
export function lastPart(search: string, kept: string | null, parts: readonly string[]): string | null {
  const bare = [...new URLSearchParams(search).keys()].every((k) => (WHERE_PARAMS as readonly string[]).includes(k))
  return bare && kept !== null && parts.includes(kept) ? kept : null
}

const keyOf = (page: string) => `nexus.ads.part.${page}`
/** `parts`: every part but the first. The answer is told each part a person presses; null is the first. */
export function useLastPart(page: string, word: string, parts: readonly string[], put: (change: AddressChange) => void): (part: string | null) => void {
  const now = useRef({ page, word, parts, put }); now.current = { page, word, parts, put }
  useLayoutEffect(() => {
    const p = now.current
    try { const part = lastPart(window.location.search, window.localStorage.getItem(keyOf(p.page)), p.parts); if (part) p.put({ [p.word]: part }) } catch { /* a private window keeps nothing */ }
  }, [])
  return useCallback((part) => { const key = keyOf(now.current.page); try { if (part) window.localStorage.setItem(key, part); else window.localStorage.removeItem(key) } catch { /* it opens on its first part */ } }, [])
}
