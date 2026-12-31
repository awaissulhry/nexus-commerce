'use client'

import { Suspense, useCallback, useEffect, useState, useSyncExternalStore, type ComponentType, type ReactElement } from 'react'
import { Spinner } from '@nexus/ui/primitives'
import { WordsAround } from '../i18n/words-around'
import { DidNotCome } from './later-part'
import './later.css'

/**
 * The windows of a page, all closed when it opens: their program comes when the page stands (`bring`, use-later.ts), not with it. They draw nothing until
 * then. A press that asks for one earlier is never lost: the page holds what it asked for (`asked` reads it from the props), a small sign says that it
 * comes, and the window opens when it is here. One that did not come says so, asks again, and may be sent away (`close`: the page's own): it does not open
 * later by itself, only at the next press. What it waits for once it is here (its words) holds up the window only, never the page (later-part.tsx).
 */
export function laterWindows<P extends object>(load: () => Promise<ComponentType<P>>, asked: (props: P) => unknown, close?: (props: P) => void): { readonly Part: ComponentType<P>; readonly bring: () => Promise<unknown> } {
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
    const now = asked(props) || null
    // What was sent away stays away until something else is asked, or the same once more.
    const [away, setAway] = useState<unknown>(null)
    if (away !== null && away !== now) setAway(null)
    const sentAway = now !== null && away === now
    const wanted = Come === null && now !== null && !sentAway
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
    if (sentAway) return null
    if (Come)
      return (
        <Suspense fallback={now === null ? null : <Comes />}>
          <WordsAround.Provider value={false}>
            <Come {...props} />
          </WordsAround.Provider>
        </Suspense>
      )
    if (!wanted) return null
    const onAway = () => {
      setAway(now)
      close?.(props)
    }
    return missed ? (
      <div className="fw-window-comes">
        <DidNotCome onAgain={ask} onAway={onAway} />
      </div>
    ) : (
      <Comes />
    )
  }
  return { Part, bring }
}

/** The small sign that a window comes. */
const Comes = () => (
  <div className="fw-window-comes">
    <span className="fw-window-comes-sign" aria-busy="true">
      <Spinner size={24} />
    </span>
  </div>
)
