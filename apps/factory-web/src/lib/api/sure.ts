import { newIdempotencyKey } from './client'
import { isApiError } from './errors'

/**
 * The last word of a job in steps ("the bytes are there"): when only its ANSWER is lost, the job may be done all the same. So it is asked once more,
 * with the same key: the server answers what it did, and does nothing twice. No answer again: nobody knows, and `isUnsure` says so (`about`: of what, for
 * who looks after it). The error itself stays what it was for who does not ask.
 */
export async function askTwice<T>(send: (idempotencyKey: string) => Promise<T>, about: string | null = null, waitMs = 600): Promise<T> {
  const key = newIdempotencyKey()
  try {
    return await send(key)
  } catch (first) {
    if (!isLost(first)) throw first
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    try {
      return await send(key)
    } catch (second) {
      if (typeof second === 'object' && second !== null) unsure.set(second, about)
      throw second
    }
  }
}

const unsure = new WeakMap<object, string | null>()
/** Nobody knows whether the job was done: its answer was lost twice (or was no answer to the first question). */
export const isUnsure = (error: unknown): boolean => typeof error === 'object' && error !== null && unsure.has(error)

/** What it was about (`askTwice` was told): the id of the file, of the order …; null: not said. */
export const unsureAbout = (error: unknown): string | null => (typeof error === 'object' && error !== null ? (unsure.get(error) ?? null) : null)

/** No answer came (no network, a server that fell over), so it says nothing about the job. A refusal is an answer. */
const isLost = (error: unknown): boolean => !isApiError(error) || error.kind === 'unavailable' || error.status >= 500
