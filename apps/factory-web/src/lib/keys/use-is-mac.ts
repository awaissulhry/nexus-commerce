'use client'

import { useSyncExternalStore } from 'react'
import { isMacOf, keyWords } from './model'

/* Apart from keys.tsx, which draws: the words of every page take these (lib/i18n/provider), and nothing of them may bring a style or a picture along. */

const never = () => () => undefined
/** Whether this machine is a Mac (or an iPad with its keyboard). The server draws the Mac's signs; another machine changes them as the page wakes. */
export const useIsMac = (): boolean => useSyncExternalStore(never, () => isMacOf(navigator.platform || navigator.userAgent), () => true)

/** Any words with the sign of a key in them, on this machine. */
export function useKeyWords(): (text: string) => string {
  const mac = useIsMac()
  return (text) => keyWords(text, mac)
}
