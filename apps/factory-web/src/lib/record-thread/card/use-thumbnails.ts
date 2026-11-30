'use client'

import { createContext, useContext, useEffect, useState } from 'react'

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
      } catch {
        for (const id of chunk) store.set(id, { url: null, expiresAt: Date.now() + 60_000 * 2 })
      }
    }
  })
  waiting.set(port, { ids, done })
  return done
}

/** A photo's small preview URL, or null (no port, not read yet, locked, not a picture: the tile stays). */
export function useThumbnail(fileId: string | null): string | null {
  const port = useContext(ThreadMediaContext)
  const [url, setUrl] = useState<string | null>(() => (port && fileId ? (kept.get(port)?.get(fileId)?.url ?? null) : null))
  useEffect(() => {
    if (!port || !fileId) return
    let live = true
    const entry = kept.get(port)?.get(fileId)
    if (stillGood(entry, Date.now())) {
      setUrl(entry!.url)
      return
    }
    void readSoon(port, fileId).then(() => {
      if (live) setUrl(kept.get(port)?.get(fileId)?.url ?? null)
    })
    return () => {
      live = false
    }
  }, [port, fileId])
  return url
}

/** A file's link (a voice note's `<audio src>`), read once the part shows; null until then or when it cannot be read. */
export function useFileLink(fileId: string | null): string | null {
  const port = useContext(ThreadMediaContext)
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!port || !fileId) return
    let live = true
    port
      .link(fileId)
      .then((next) => {
        if (live) setUrl(next)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [port, fileId])
  return url
}
