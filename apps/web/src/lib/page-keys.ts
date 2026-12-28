'use client'

/**
 * The keys of the page on the screen, said by the page itself: the list behind the page's own "?" (its footer) and the "?"
 * window of the whole app read one list, so neither can name a key that does nothing. The window used to keep a list of its
 * own per address and compared it with "/products"; under "/w/<id>/products" it never matched (2026-12-24).
 *
 *   usePageKeys(KEY_HINTS)     in the page, or in the footer several pages share (`AreaGridFooter`)
 *
 * A list that says arrows or a tick gets J, K and X too (`list-letters.ts`), so what a page says here is also what works.
 * Two lists on one page (two grids) stand together; a key named twice stands once; a held key is left out.
 */
import { useEffect, useSyncExternalStore } from 'react'

/** One line, in the shape of the design system's `KeyHint`. */
export interface PageKey {
  keyLabel: string
  label: string
  disabled?: boolean
}

const declared = new Map<symbol, readonly PageKey[]>()
const listeners = new Set<() => void>()
let shown: readonly PageKey[] = []

function tell(): void {
  const seen = new Set<string>()
  shown = [...declared.values()].flat().filter((key) => {
    const line = `${key.keyLabel} ${key.label}`
    if (key.disabled || seen.has(line)) return false
    seen.add(line)
    return true
  })
  for (const listener of listeners) listener()
}

/** Says the keys of a page; the answer takes them back. */
export function declarePageKeys(keys: readonly PageKey[]): () => void {
  const page = Symbol('page keys')
  declared.set(page, keys)
  tell()
  return () => { declared.delete(page); tell() }
}

/** The page's keys while it is on the screen. Nothing to say (a phone): null. A list made anew with the same words is the same. */
export function usePageKeys(keys: readonly PageKey[] | null | undefined): void {
  const words = JSON.stringify((keys ?? []).map(({ keyLabel, label, disabled }) => ({ keyLabel, label, disabled: !!disabled })))
  useEffect(() => { const same = JSON.parse(words) as PageKey[]; return same.length > 0 ? declarePageKeys(same) : undefined }, [words])
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const read = () => shown

/** What the "?" window shows for this page now. */
export const useShownPageKeys = (): readonly PageKey[] => useSyncExternalStore(subscribe, read, read)
