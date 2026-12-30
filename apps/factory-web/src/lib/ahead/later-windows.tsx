'use client'

import { useCallback, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactElement } from 'react'
import { Spinner } from '@nexus/ui/primitives'
import { DidNotCome } from './later-part'
import './later.css'

/**
 * The windows of a page, all closed when it opens: their program comes when the page stands (`bring`, use-later.ts), not with it. They draw nothing until
 * then. A press that asks for one earlier is never lost: the page holds what it asked for (`asked` reads it from the props), a small sign says that it
 * comes, and the window opens when it is here. One that did not come says so, and asks again.
 */
export function laterWindows<P extends object>(load: () => Promise<ComponentType<P>>, asked: (props: P) => boolean): { readonly Part: ComponentType<P>; readonly bring: () => Promise<unknown> } {
  let here: ComponentType<P> | null = null
  let coming: Promise<unknown> | null = null
  const tellers = new Set<() => void>()
  const listen = (tell: () => void) => {
    tellers.add(tell)
    return () => void tellers.delete(tell)
  }
  const bring = () =>
    (coming ??= load().then(
      (part) => {
        here = part
        for (const tell of [...tellers]) tell()
      },
      (error: unknown) => {
        coming = null
        throw error
      },
    ))
  function Part(props: P): ReactElement | null {
    const Come = useSyncExternalStore(listen, () => here, () => null)
    const wanted = Come === null && asked(props)
    const [missed, setMissed] = useState(false)
    const ask = useCallback(() => {
      setMissed(false)
      bring().catch(() => setMissed(true))
    }, [])
    useEffect(() => {
      if (!wanted) return
      ask()
      window.addEventListener('online', ask)
      return () => window.removeEventListener('online', ask)
    }, [wanted, ask])
    if (Come) return <Come {...props} />
    if (!wanted) return null
    return <div className="fw-window-comes">{missed ? <DidNotCome onAgain={ask} /> : <span className="fw-window-comes-sign" role="status" aria-busy="true"><Spinner size={24} /></span>}</div>
  }
  return { Part, bring }
}
