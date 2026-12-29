'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { isApiError } from '../../api/errors'

/**
 * owr-s1-5 steps 5.2–5.3 — the thread's media port: a photo's small preview (`POST /chat/thumbnails` · `POST /portal/chat/thumbnails`,
 * S1-contract § 4: ≤ 60 ids a call, `url` null = locked, not a picture or not yours → today's tile) and a file's link (a voice note's
 * `<audio>`). The office and portal containers provide it; without it (a design case) photos stay tiles and a voice note has no player
 * source. Reads are batched per page tick, kept until `expiresAt`, read again after.
 */
export interface ThumbnailItem {
  readonly fileId: string
  readonly url: string | null
  readonly expiresAt: string | null
}

export interface ThreadMediaPort {
  readonly thumbnails: (fileIds: readonly string[]) => Promise<readonly ThumbnailItem[]>
  readonly link: (fileId: string) => Promise<string | null>
}

export const ThreadMediaContext = createContext<ThreadMediaPort | null>(null)

export const THUMBNAILS_PER_CALL = 60

interface Kept {
  readonly url: string | null
  readonly expiresAt: number | null
  /** Not read (no answer came): asked again, never taken for "no picture". */
  readonly failed?: boolean
}
const kept = new WeakMap<ThreadMediaPort, Map<string, Kept>>()
const waiting = new WeakMap<ThreadMediaPort, { ids: Set<string>; done: Promise<void> }>()

/** A kept preview is still good (none: read it; past `expiresAt`, less a minute: read it again). */
export function stillGood(entry: Kept | undefined, now: number): boolean {
  return Boolean(entry) && (entry!.expiresAt === null || entry!.expiresAt - 60_000 > now)
}

/** The ids of one batch in calls of at most 60. */
export function chunksOf(ids: readonly string[], size: number = THUMBNAILS_PER_CALL): string[][] {
  const out: string[][] = []
  for (let at = 0; at < ids.length; at += size) out.push(ids.slice(at, at + size))
  return out
}

// ---- what could not be read (the network gone, the store busy) is asked again: when the network is back, else a little later; all of them in one read.
export const AGAIN_MS = 20_000
/** No answer, or "busy": asked again. A refusal is an answer (locked, gone): never again. */
export const worthAsking = (error: unknown): boolean => isApiError(error) && (error.kind === 'unavailable' || error.kind === 'rate_limited')
const askers = new Set<() => void>()
let later: ReturnType<typeof setTimeout> | null = null
let listens = false
function askAllAgain(): void {
  if (later) clearTimeout(later)
  later = null
  const all = [...askers]
  askers.clear()
  for (const ask of all) ask()
}
/** Asks once more later; the answer takes the wish back (the picture left the screen). */
export function askAgainLater(ask: () => void): () => void {
  if (!listens && typeof window !== 'undefined') {
    listens = true
    window.addEventListener('online', askAllAgain)
  }
  askers.add(ask)
  later ??= setTimeout(askAllAgain, AGAIN_MS)
  return () => void askers.delete(ask)
}

function readSoon(port: ThreadMediaPort, fileId: string): Promise<void> {
  const open = waiting.get(port)
  if (open) {
    open.ids.add(fileId)
    return open.done
  }
  const ids = new Set([fileId])
  const done = Promise.resolve().then(async () => {
    waiting.delete(port)
    const store = kept.get(port) ?? new Map<string, Kept>()
    kept.set(port, store)
    for (const chunk of chunksOf([...ids])) {
      try {
        for (const item of await port.thumbnails(chunk)) store.set(item.fileId, { url: item.url, expiresAt: item.expiresAt ? Date.parse(item.expiresAt) : null })
      } catch (error) {
        for (const id of chunk) store.set(id, worthAsking(error) ? { url: null, expiresAt: 0, failed: true } : { url: null, expiresAt: Date.now() + 60_000 * 2 })
      }
    }
  })
  waiting.set(port, { ids, done })
  return done
}

/** A photo's small preview URL, or null (no port, not read yet, locked, not a picture: the tile stays). */
export const useThumbnail = (fileId: string | null): string | null => useThumbnailRead(fileId).url

/** … and whether the answer came: while it is being read, "no preview" is not known yet. */
export function useThumbnailRead(fileId: string | null): { readonly url: string | null; readonly reading: boolean } {
  const port = useContext(ThreadMediaContext)
  const [url, setUrl] = useState<string | null>(() => (port && fileId ? (kept.get(port)?.get(fileId)?.url ?? null) : null))
  const [readFor, setReadFor] = useState<string | null>(() => (port && fileId && kept.get(port)?.has(fileId) ? fileId : null))
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!port || !fileId) return
    let live = true
    let dropAsk: (() => void) | null = null
    const entry = kept.get(port)?.get(fileId)
    if (stillGood(entry, Date.now())) {
      setUrl(entry!.url)
      setReadFor(fileId)
      return
    }
    void readSoon(port, fileId).then(() => {
      if (!live) return
      const read = kept.get(port)?.get(fileId)
      setUrl(read?.url ?? null)
      setReadFor(fileId)
      if (read?.failed) dropAsk = askAgainLater(() => setTurn((now) => now + 1))
    })
    return () => {
      live = false
      dropAsk?.()
    }
  }, [port, fileId, turn])
  return { url, reading: port !== null && fileId !== null && readFor !== fileId && url === null }
}

/** A file's link (a voice note's `<audio src>`), read once the part shows; null until then or when it cannot be read. */
export function useFileLink(fileId: string | null): string | null {
  const port = useContext(ThreadMediaContext)
  const [url, setUrl] = useState<string | null>(null)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (!port || !fileId) return
    let live = true
    let dropAsk: (() => void) | null = null
    port
      .link(fileId)
      .then((next) => {
        if (live) setUrl(next)
      })
      .catch((error: unknown) => {
        if (live && worthAsking(error)) dropAsk = askAgainLater(() => setTurn((now) => now + 1))
      })
    return () => {
      live = false
      dropAsk?.()
    }
  }, [port, fileId, turn])
  return url
}
