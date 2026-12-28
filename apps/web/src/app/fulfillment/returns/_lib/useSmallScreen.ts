'use client'

/** A small laptop: the lists of Returns leave out what a person can do without, so that no number and no state is cut or lies under a button. */
import { useSyncExternalStore } from 'react'

const SMALL = '(max-width: 1339px)'
const subscribe = (tell: () => void) => { const at = window.matchMedia(SMALL); at.addEventListener('change', tell); return () => at.removeEventListener('change', tell) }
export const useSmallScreen = (): boolean => useSyncExternalStore(subscribe, () => window.matchMedia(SMALL).matches, () => false)
