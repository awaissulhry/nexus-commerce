'use client'

import { Children, useSyncExternalStore, type ReactNode } from 'react'
import { Kbd as DsKbd } from '@nexus/ui/primitives'
import { isMacOf, keyWords } from './model'
import './keys.css'

const never = () => () => undefined
/** Whether this machine is a Mac (or an iPad with its keyboard). The server draws the Mac's signs; another machine changes them as the page wakes. */
export const useIsMac = (): boolean => useSyncExternalStore(never, () => isMacOf(navigator.platform || navigator.userAgent), () => true)

/** Any words with the sign of a key in them, on this machine. */
export function useKeyWords(): (text: string) => string {
  const mac = useIsMac()
  return (text) => keyWords(text, mac)
}

/** A key: the design system's, with the sign of this machine. On a button it is not drawn where there is no keyboard. */
export function Kbd({ className, children }: { readonly className?: string; readonly children: ReactNode }) {
  const mac = useIsMac()
  return <DsKbd className={className ? `fw-kbd ${className}` : 'fw-kbd'}>{Children.map(children, (child) => (typeof child === 'string' ? keyWords(child, mac) : child))}</DsKbd>
}

/** A line that only says which keys do what ("⌘ ↵ saves"): not drawn where there is no keyboard. */
export const KeyHint = ({ className, children }: { readonly className?: string; readonly children: ReactNode }) => <span className={className ? `fw-keyhint ${className}` : 'fw-keyhint'}>{children}</span>
