'use client'

/** A laptop: wider than a phone, with less room than the pages were drawn for (1440). The same number stands in the style sheets of Insights. */
import { useSyncExternalStore } from 'react'

const QUERY = '(min-width: 761px) and (max-width: 1410px)'
const subscribe = (onChange: () => void) => { const q = window.matchMedia(QUERY); q.addEventListener('change', onChange); return () => q.removeEventListener('change', onChange) }
export const useLaptop = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(QUERY).matches, () => false)
