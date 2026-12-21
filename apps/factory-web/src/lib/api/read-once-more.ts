import { isApiError } from './errors'

/**
 * owr-f1-b / owr-s4-29 (the product page's part reads), moved here by FR-10 (fix round 2026-12-21, R2 #10; P2 hard review: "no change
 * to the shared web client") — ONE quiet retry of a PART read the API refused with 429 ("too many requests"). The shared client
 * (./client.ts) never retries: link pages sit behind per-link limits, a server render must not wait, and a page's whole burst retried
 * at once is a second burst. So a page opts in, part by part: the product page (areas/products/styles/problems.ts re-exports it) and
 * the office order page's parts (the production read, the baskets, Money's reads).
 */

/** How long a refused (429) part read waits before its one quiet retry when the answer names no wait. */
export const LIMITED_RETRY_MS = 2000
/** owr-s4-29 (F1): the longest wait a quiet retry takes; an answer that asks a longer one goes to the part at once (Try again). */
export const LIMITED_RETRY_MAX_MS = 10_000

/**
 * A part read the API refused with 429 is asked ONE more time, quietly; a second refusal, or any other error, goes to the caller as it is
 * (the part says why, with Try again). The wait is the answer's own Retry-After (the web's ApiError keeps it), else ~2 s
 * (`LIMITED_RETRY_MS`); an answer that asks for more than `LIMITED_RETRY_MAX_MS` is not waited for quietly — the part says why at once.
 * `still`: whether the same part is still wanted when the wait ends — a newer read owns the part, so the old one is dropped (it never
 * settles). `later`: how the wait is kept (tests; `spreadLater` for a page that retries several parts at once).
 */
export function readOnceMore<T>(read: () => Promise<T>, still: () => boolean = () => true, later: (run: () => void, ms: number) => void = (run, ms) => void setTimeout(run, ms)): Promise<T> {
  return read().catch((error: unknown) => {
    if (!isApiError(error) || error.kind !== 'rate_limited') throw error
    const wait = error.retryAfterMs ?? LIMITED_RETRY_MS
    if (wait > LIMITED_RETRY_MAX_MS) throw error
    return new Promise<T>((resolve, reject) => {
      later(() => {
        if (still()) read().then(resolve, reject)
      }, wait)
    })
  })
}

/** FR-10 (R2 #10): the most a page's part retry is moved past the answer's wait, so a burst's retries do not come back as one burst. */
export const RETRY_SPREAD_MS = 800

/**
 * FR-10 (R2 #10; P2: "every read of a burst waits the same Retry-After and retries at once: a second burst, a second 429"): a `later`
 * for readOnceMore that waits the answer's wait plus a share of `spread` — each part its own moment. `random` for the tests.
 */
export function spreadLater(spread: number = RETRY_SPREAD_MS, random: () => number = Math.random): (run: () => void, ms: number) => void {
  return (run, ms) => void setTimeout(run, ms + Math.round(Math.max(0, Math.min(1, random())) * spread))
}
