'use client'

import { Children, type ReactNode } from 'react'
import { Kbd as DsKbd } from '@nexus/ui/primitives'
import { keyWords } from './model'
import { useIsMac, useKeyWords } from './use-is-mac'
import './keys.css'

export { useIsMac, useKeyWords }

/** A key: the design system's, with the sign of this machine. On a button it is not drawn where there is no keyboard. */
export function Kbd({ className, children }: { readonly className?: string; readonly children: ReactNode }) {
  const mac = useIsMac()
  return <DsKbd className={className ? `fw-kbd ${className}` : 'fw-kbd'}>{Children.map(children, (child) => (typeof child === 'string' ? keyWords(child, mac) : child))}</DsKbd>
}

/** The keys of a list of keys ("⌘ S"), on this machine. */
export const KeyText = ({ children }: { readonly children: string }) => <>{useKeyWords()(children)}</>

/** A line that only says which keys do what ("⌘ ↵ saves"): not drawn where there is no keyboard. */
export const KeyHint = ({ className, children }: { readonly className?: string; readonly children: ReactNode }) => <span className={className ? `fw-keyhint ${className}` : 'fw-keyhint'}>{children}</span>
