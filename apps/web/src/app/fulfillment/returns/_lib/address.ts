'use client'

/** The choice on a page stands in its address, so Back, a new tab and a copied link show the same rows. The page is not asked again for it. */
import { useCallback, useMemo } from 'react'
import { useSearchParams } from '@/lib/workspaces/navigation'

/** The keys of the windows over the page: they stay when a filter changes. */
const WINDOWS = ['return', 'part', 'order', 'section', 'parcel'] as const
export function writeAddress(words: Record<string, string | null | undefined>): void {
  const url = new URL(window.location.href)
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(words)) if (value) query.set(key, value)
  for (const key of WINDOWS) { const value = url.searchParams.get(key); if (value) query.set(key, value) }
  const text = query.toString()
  window.history.replaceState(null, '', `${url.pathname}${text ? `?${text}` : ''}`)
}
/** The words of the address by name, and how to change some of them. */
export function useAddress<K extends string>(keys: readonly K[]): [Record<K, string>, (change: Partial<Record<K, string | null>>) => void] {
  const params = useSearchParams()
  const text = keys.map((key) => params?.get(key) ?? '').join('\u0000')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Object.fromEntries(keys.map((key, i) => [key, text.split('\u0000')[i]])) as Record<K, string>, [text])
  const change = useCallback((next: Partial<Record<K, string | null>>) => {
    const here = new URLSearchParams(window.location.search)
    writeAddress({ ...Object.fromEntries(keys.map((key) => [key, here.get(key)])), ...next })
  }, [keys])
  return [now, change]
}
