'use client'

import { useEffect, useMemo, useState, type ImgHTMLAttributes, type ReactElement, type ReactNode, type SyntheticEvent } from 'react'
import { isDead, storeAddressOf } from './address'
import { freshAddress } from './fresh'

/**
 * PR-14 (video OFF-08, fix 1) — the web's ONE picture of a stored file: an `<img>` that never draws an address that has expired.
 * A signed address (the local store's `/local-files?token=…` or an R2 presigned address) lives 60 seconds; a page keeps the read
 * that named it longer (a tab opened later, a part drawn again, a picture scrolled into view). So:
 *
 *   drawn       an address that still lives is drawn as given, exactly as a plain `<img>` (every other address too: `blob:`,
 *               `data:`, a page of this app). The local store's bare path (`/local-files?…`) is drawn through this app's `/api`.
 *   dead        an address already over when it would be drawn is not asked of the store: the picture asks a fresh one of the same
 *               file (fresh.ts — the read that named it, asked again once for every picture of it) and draws that. Meanwhile, and
 *               when there is none, it draws `fallback` (nothing without one).
 *   failed      a store address that fails anyway (a clock set wrong, the API restarted) asks a fresh one ONCE, then draws it; a
 *               second failure is final: `fallback` if given, else the `<img>` as before, and the caller's own `onError` is told.
 *
 * Every `<img>` attribute passes through. A new `src` from the page starts again. `useStoreAddress` is the same rule for a part that
 * draws through the design system (StoreThumbnail, the Lightbox of lib/i18n/ds-parts).
 */
export interface StoreImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  readonly src?: string | null
  /** Drawn while a fresh address is read, and when no picture can be drawn (absent: nothing while reading, the `<img>` at the end). */
  readonly fallback?: ReactNode
}

type Phase = 'draw' | 'asking' | 'gone'

interface Shown {
  /** The page's `src` this state belongs to. */
  readonly given: string | undefined
  /** The address drawn (or asked about). */
  readonly url: string | undefined
  readonly phase: Phase
  /** A request of this picture failed (the one fresh ask after a failure is spent). */
  readonly failed: boolean
}

/** The local store's bare path as this browser reaches it (a read that did not prefix it: `/local-files?…` → `/api/local-files?…`). */
export const drawableOf = (url: string | undefined): string | undefined => (url && url.startsWith('/local-files?') ? `/api${url}` : url)

/** The first state of a page's `src`: a dead store address is never drawn. Exported for the tests. */
export function shownOf(given: string | undefined, now = Date.now()): Shown {
  const url = drawableOf(given)
  return { given, url, phase: url && isDead(url, now) ? 'asking' : 'draw', failed: false }
}

export interface StoreAddressState {
  /** The address to draw now (undefined while a fresh one is read: draw the placeholder). */
  readonly url: string | undefined
  readonly phase: Phase
  /** The picture failed to load: true when a fresh address is being asked (draw the placeholder), false when it is final. */
  readonly failed: () => boolean
}

/** The ONE rule of a stored file's picture (see the file's head): what to draw for the page's `src`. */
export function useStoreAddress(src: string | null | undefined): StoreAddressState {
  const given = src ?? undefined
  const [state, setState] = useState<Shown>(() => shownOf(given))
  // A new address from the page: start again (React's "a state that follows a prop", set while drawing).
  const shown = state.given === given ? state : shownOf(given)
  if (shown !== state) setState(shown)

  useEffect(() => {
    if (shown.phase !== 'asking' || !shown.url) return undefined
    let live = true
    const asked = shown.url
    const failed = shown.failed
    void freshAddress(asked, failed).then((url) => {
      if (!live) return
      setState((current) => {
        if (current.given !== shown.given || current.url !== asked || current.phase !== 'asking') return current
        if (url) return { ...current, url, phase: 'draw' }
        // None after a failure: final. None before drawing (a clock set wrong, a read this tab did not make): draw it as given.
        return failed ? { ...current, phase: 'gone' } : { ...current, phase: 'draw' }
      })
    })
    return () => {
      live = false
    }
  }, [shown.given, shown.url, shown.phase, shown.failed])

  const failed = (): boolean => {
    if (shown.phase === 'draw' && !shown.failed && storeAddressOf(shown.url)) {
      setState({ ...shown, phase: 'asking', failed: true })
      return true
    }
    if (shown.phase !== 'gone') setState({ ...shown, phase: 'gone' })
    return false
  }
  return { url: shown.phase === 'asking' ? undefined : shown.url, phase: shown.phase, failed }
}

export function StoreImage(props: StoreImageProps): ReactElement | null {
  const { src, fallback, onError } = props
  const { url, phase, failed } = useStoreAddress(src)
  const fail = (event: SyntheticEvent<HTMLImageElement, Event>) => {
    if (!failed()) onError?.(event)
  }
  if (phase === 'asking' || (phase === 'gone' && fallback !== undefined)) return <>{fallback ?? null}</>
  // The caller's attributes in the caller's order (the drawn markup stays the one a plain <img> drew), `src` the address to draw now.
  const img: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(props)) if (name !== 'fallback' && name !== 'onError') img[name] = name === 'src' ? url : value
  return <img {...(img as ImgHTMLAttributes<HTMLImageElement>)} onError={fail} />
}

/**
 * The same rule for a list of addresses drawn by a design-system part that takes them as data (the Lightbox's items): while `shown`,
 * an address that is dead is replaced by a fresh one of the same file once it is read (until then it stays as given). Looked at again
 * whenever the addresses, `shown` or `at` (the item drawn) change — a lightbox opened minutes after its page was read.
 */
export function useStoreAddresses(urls: readonly string[], shown: boolean, at?: number): readonly string[] {
  const [fresh, setFresh] = useState<ReadonlyMap<string, string>>(() => new Map())
  const key = urls.join('\n')
  useEffect(() => {
    if (!shown) return undefined
    let live = true
    const now = Date.now()
    for (const url of new Set(urls)) {
      const drawable = drawableOf(url)!
      const current = fresh.get(url)
      if (!isDead(current ?? drawable, now)) continue
      void freshAddress(current ?? drawable, false).then((next) => {
        if (live && next) setFresh((known) => new Map(known).set(url, next))
      })
    }
    return () => {
      live = false
    }
    // The addresses decide (their text joined), and the moments they are drawn: a new array of the same addresses asks nothing again.
  }, [key, shown, at])
  return useMemo(() => urls.map((url) => fresh.get(url) ?? drawableOf(url)!), [key, fresh])
}
