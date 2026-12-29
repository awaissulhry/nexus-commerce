'use client'

import { useEffect, useMemo, useRef, useState, type ImgHTMLAttributes, type ReactElement, type ReactNode, type SyntheticEvent } from 'react'
import { isDead, isPdfAddress, storeAddressOf } from './address'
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
 *   a PDF       the address of a PDF is drawn by its first page (lib/pdf/held-pdf.ts: once per file, two at a time; `asking` meanwhile): a
 *               design is often a PDF, and the server makes small pictures of photos only.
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
  /**
   * FR-10 review B2: a fresh address was asked for this one and nothing newer came (a clock set wrong, a read that no longer names the
   * file): it is drawn as given and `renew` leaves it alone (never asked again, never a loop). A newer address clears it.
   */
  readonly trusted?: boolean
  /**
   * FR-10b (review N9): this ask is a renew (an address that only LOOKS dead, asked about before it is used), not a failure's: it asks
   * as "before drawing", and none drawn as given (trusted) — never `gone` because of a renew. `failed` (the failure memory) stays for
   * the next real error.
   */
  readonly renewing?: boolean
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
  /** The picture failed to load: true when a fresh address is being asked (draw the placeholder), false when it is final. `gone`: the store has no such file. */
  readonly failed: (gone?: boolean) => boolean
  /**
   * FR-10 (fix round 2026-12-21, R3 #4; StoreMedia.tsx): the address drawn is dead NOW (a sound pressed minutes after its page was read):
   * ask a fresh one of the same file before it is used (true: asked — nothing to draw until it comes; none comes: drawn as given and
   * trusted, a clock set wrong — review B2: never asked again; FR-10b N9: never `gone`, even right after a failure's ask). Not dead,
   * not drawn, trusted, or not a store address: false, nothing changes. A failure's one fresh ask stays spent for the next real error
   * (review S2: only `loaded` gives it back). A picture never needs it (StoreImage asks
   * at its first draw); a sound or a film is used again long after.
   */
  readonly renew: (now?: number) => boolean
  /**
   * FR-10 review S2 (StoreMedia.tsx): the element plays the address it was given — after a failure, that fresh address works: a later
   * failure (it died while a film loops, a range asked again) may ask a fresh one once more. Never a loop: each fresh ask needs a
   * failure after a play, and fresh.ts asks a file again after a failure at most once a minute.
   */
  readonly loaded: () => void
}

/** The ONE rule of a stored file's picture (see the file's head): what to draw for the page's `src`. */
export const useStoreAddress = (src: string | null | undefined): StoreAddressState => useFirstPage(useAddress(src))

/** A PDF's address becomes its first page; one that does not open is a failed load like any other (a fresh address once, then final); one that is not there is final. */
function useFirstPage(state: StoreAddressState): StoreAddressState {
  const url = state.phase === 'draw' && isPdfAddress(state.url) ? state.url : undefined
  const identity = url && storeAddressOf(url)?.identity
  const [page, setPage] = useState<{ readonly identity: string; readonly src: string }>()
  const failed = useRef(state.failed)
  failed.current = state.failed
  useEffect(() => {
    if (!url || !identity) return undefined
    let live = true
    void import('../pdf/held-pdf')
      .then(({ heldPdfPage, PDF_IN_A_LIST }) => heldPdfPage(identity, url, PDF_IN_A_LIST))
      .then(
        ({ src }) => live && setPage({ identity, src }),
        // The store has no such file: a fresh address of it helps nothing.
        (error: unknown) => live && failed.current(error instanceof Error && error.name === 'FileNotHere'),
      )
    return () => {
      live = false
    }
  }, [identity, url])
  if (!url) return state
  return page?.identity === identity ? { ...state, url: page?.src } : { ...state, url: undefined, phase: 'asking' }
}

function useAddress(src: string | null | undefined): StoreAddressState {
  const given = src ?? undefined
  const [state, setState] = useState<Shown>(() => shownOf(given))
  // A new address from the page: start again (React's "a state that follows a prop", set while drawing).
  const shown = state.given === given ? state : shownOf(given)
  if (shown !== state) setState(shown)

  useEffect(() => {
    if (shown.phase !== 'asking' || !shown.url) return undefined
    let live = true
    const asked = shown.url
    const failed = shown.failed && !shown.renewing // FR-10b (review N9): a renew asks as "before drawing", never as a failure
    void freshAddress(asked, failed).then((url) => {
      if (!live) return
      setState((current) => {
        if (current.given !== shown.given || current.url !== asked || current.phase !== 'asking') return current
        if (url) return { ...current, url, phase: 'draw', trusted: false, renewing: false }
        // None after a failure: final. None before drawing (a clock set wrong, a read this tab did not make): draw it as given — and
        // trust it (FR-10 review B2: `renew` never asks about it again).
        return failed ? { ...current, phase: 'gone' } : { ...current, phase: 'draw', trusted: true, renewing: false }
      })
    })
    return () => {
      live = false
    }
  }, [shown.given, shown.url, shown.phase, shown.failed, shown.renewing])

  const failed = (gone = false): boolean => {
    if (!gone && shown.phase === 'draw' && !shown.failed && storeAddressOf(shown.url)) {
      setState({ ...shown, phase: 'asking', failed: true, renewing: false })
      return true
    }
    if (shown.phase !== 'gone') setState({ ...shown, phase: 'gone' })
    return false
  }
  // FR-10 (R3 #4): a dead address asked about before it is used. Review B2: once nothing newer came for it (trusted), never again.
  // Review S2: the failure memory is kept (`failed` as it stands), so a renew never gives a failure's one fresh ask back. FR-10b (N9):
  // but the renew itself asks as "before drawing" (`renewing`): none drawn as given, trusted — never `gone` because of a renew.
  const renew = (now: number = Date.now()): boolean => {
    if (shown.phase !== 'draw' || shown.trusted || !shown.url || !isDead(shown.url, now)) return false
    setState({ ...shown, phase: 'asking', renewing: true })
    return true
  }
  // FR-10 review S2: the fresh address after a failure plays — the one fresh ask is given back for a later failure.
  const loaded = (): void => {
    if (shown.phase === 'draw' && shown.failed) setState({ ...shown, failed: false })
  }
  return { url: shown.phase === 'asking' ? undefined : shown.url, phase: shown.phase, failed, renew, loaded }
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

/** One address of a list (useStoreAddresses): the newest address of its file, and where its picture stands. */
interface Listed {
  /** The address to draw: the page's (as this browser reaches it), or a fresh one of the same file once read. */
  readonly url: string
  /** `asking` while a fresh address is read after a failed load; `gone` when that is final (drawn as is). */
  readonly phase: Phase
  /** A load failed: the one fresh ask after a failure is spent (a second failure is final). */
  readonly failed: boolean
  /** Asked about before it was drawn and nothing newer came (a clock set wrong, a read this tab did not make): drawn as is. */
  readonly trusted: boolean
}

const listedOf = (given: string): Listed => ({ url: drawableOf(given) ?? given, phase: 'draw', failed: false, trusted: false })

/** Not to be drawn at `now`: a fresh address is being read after a failure, or the address is dead and not yet asked about. */
const waits = (listed: Listed, now: number): boolean =>
  listed.phase === 'asking' || (listed.phase === 'draw' && !listed.trusted && isDead(listed.url, now))

export interface StoreAddressesState {
  /** Per address given, the address of its file to draw (a fresh one once read). */
  readonly urls: readonly string[]
  /** Per address given: true while that address must not be drawn (it is dead, a fresh one is being read): draw the loading state. */
  readonly waiting: readonly boolean[]
  /** The picture of `urls[at]` failed to load: true when a fresh address is being asked (draw the loading state), false when final. */
  readonly failed: (at: number) => boolean
}

/**
 * The same rule for a list of addresses drawn by a design-system part that takes them as data (the Lightbox's items). The list is
 * looked at whenever the addresses, `shown` or `at` (the item drawn) change — a lightbox opened minutes after its page was read:
 * an address dead at that look is never drawn (`waiting`: the loading state) while a fresh one of the same file is read; when none
 * comes it is drawn as given. A picture that fails anyway asks a fresh address ONCE (`failed`), like StoreImage; a second failure
 * is final. Between looks nothing changes: a picture already drawn is not swapped while the person looks at it.
 */
export function useStoreAddresses(urls: readonly string[], shown: boolean, at?: number): StoreAddressesState {
  const key = urls.join('\n')
  // The moment of the last look (React's "a state that follows a prop", set while drawing): a render between looks keeps it.
  const look = `${shown ? 1 : 0}|${at ?? ''}|${key}`
  const [moment, setMoment] = useState(() => ({ look, now: Date.now() }))
  const current = moment.look === look ? moment : { look, now: Date.now() }
  if (current !== moment) setMoment(current)
  const [listed, setListed] = useState<ReadonlyMap<string, Listed>>(() => new Map())
  const out = useRef(new Set<string>())
  const entryOf = (given: string): Listed => listed.get(given) ?? listedOf(given)

  useEffect(() => {
    if (!shown) return
    for (const given of new Set(urls)) {
      const entry = entryOf(given)
      if (!waits(entry, current.now)) continue
      const failed = entry.phase === 'asking'
      const asked = `${given}\n${entry.url}\n${entry.phase}`
      if (out.current.has(asked)) continue
      out.current.add(asked)
      void freshAddress(entry.url, failed).then((next) => {
        out.current.delete(asked)
        setListed((known) => {
          const now = known.get(given) ?? listedOf(given)
          if (now.url !== entry.url || now.phase !== entry.phase) return known
          // A fresh address: drawn. None after a failure: final. None before drawing: drawn as given.
          const after: Listed = next ? { ...now, url: next, phase: 'draw', trusted: false } : failed ? { ...now, phase: 'gone' } : { ...now, trusted: true }
          return new Map(known).set(given, after)
        })
      })
    }
    // The look decides (its moment, the addresses as text) and what is known of them; a new array of the same addresses asks nothing.
  }, [current.look, current.now, listed])

  const failed = (index: number): boolean => {
    const given = urls[index]
    if (given === undefined) return false
    const entry = entryOf(given)
    if (entry.phase === 'asking') return true
    const again = entry.phase === 'draw' && !entry.failed && storeAddressOf(entry.url) !== null
    if (!again && entry.phase === 'gone') return false
    setListed((known) => {
      const now = known.get(given) ?? listedOf(given)
      if (now.url !== entry.url || now.phase !== 'draw') return known
      return new Map(known).set(given, again ? { ...now, phase: 'asking', failed: true } : { ...now, phase: 'gone' })
    })
    return again
  }

  const drawn = urls.map((given) => entryOf(given))
  const signature = JSON.stringify(drawn.map((entry) => [entry.url, waits(entry, current.now)]))
  const shape = useMemo(() => ({ urls: drawn.map((entry) => entry.url), waiting: drawn.map((entry) => waits(entry, current.now)) }), [signature])
  return { ...shape, failed }
}
