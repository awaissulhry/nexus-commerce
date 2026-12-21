/**
 * PR-21 (PR-15's find, #3338): a portal page's tab title (`generateMetadata` → page-title.ts portalTitle) needs the person's
 * language and the kinds they read as, which only `GET /portal/me` knows. Next renders a page's metadata for every portal link in
 * view when it prefetches it (a request with the head only), so one page load read the session about 20 times, each against the
 * person's 300 requests a minute. The titles now take those facts through this keeper (server.ts loadPortalTitleFacts):
 *
 *  - one entry per session, under a key the caller makes from the session cookie (a hash, never the cookie): another person's
 *    cookie, another brand's, or the same person's after a new sign-in never finds it;
 *  - kept `maxAgeMs` from the read; an older entry is never served. Reads that arrive together share the one read in flight;
 *  - `put` stores a fresh read made elsewhere (the frame's, in every real render) and `drop` forgets a refused session at once;
 *  - nothing is kept of a read that answers null (nobody signed in) or fails; a failed read is its callers' error;
 *  - at most `maxSessions` entries, the oldest goes first.
 *
 * It is not a session check: the frame and the pages make their own in every real render.
 */

export interface TitleKeeper<T> {
  /** The session's facts: kept and fresh, or read now with `read` (shared by the callers that arrive while it runs). */
  get(key: string, read: () => Promise<T | null>): Promise<T | null>
  /** A fresh read of the session's facts, made elsewhere. */
  put(key: string, value: T): void
  /** The session was refused: forget it. */
  drop(key: string): void
}

export interface TitleKeeperOptions {
  readonly maxAgeMs: number
  readonly now?: () => number
  readonly maxSessions?: number
}

interface Kept<T> {
  value: T | null
  freshUntil: number
  reading: Promise<T | null> | null
}

export function titleKeeper<T>(options: TitleKeeperOptions): TitleKeeper<T> {
  const now = options.now ?? (() => Date.now())
  const maxSessions = options.maxSessions ?? 1000
  const kept = new Map<string, Kept<T>>()
  const add = (key: string): Kept<T> => {
    if (kept.size >= maxSessions) {
      const oldest = kept.keys().next()
      if (!oldest.done) kept.delete(oldest.value)
    }
    const entry: Kept<T> = { value: null, freshUntil: 0, reading: null }
    kept.set(key, entry)
    return entry
  }
  return {
    get(key, read) {
      const entry = kept.get(key)
      if (entry?.value != null && now() < entry.freshUntil) return Promise.resolve(entry.value)
      if (entry?.reading) return entry.reading
      const own = entry ?? add(key)
      const reading = Promise.resolve()
        .then(read)
        .then((value) => {
          // Only into the entry that asked: a drop (or a push-out) while it ran wins.
          if (kept.get(key) === own) {
            if (value === null) kept.delete(key)
            else Object.assign(own, { value, freshUntil: now() + options.maxAgeMs })
          }
          return value
        })
        .finally(() => {
          if (own.reading === reading) own.reading = null
        })
      own.reading = reading
      return reading
    },
    put(key, value) {
      const entry = kept.get(key) ?? add(key)
      entry.value = value
      entry.freshUntil = now() + options.maxAgeMs
    },
    drop(key) {
      kept.delete(key)
    },
  }
}
