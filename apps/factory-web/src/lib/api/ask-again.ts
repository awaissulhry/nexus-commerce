import { isApiError } from './errors'

/** How long each new try of an ask waits when the answer names no wait: the file store takes so many calls at once, then one a second. */
export const BUSY_WAITS_MS = [1_000, 2_000, 4_000, 6_000, 8_000, 10_000] as const
/** The longest wait an answer may ask for and still be waited for quietly. */
const LONGEST_WAIT_MS = 10_000

const asleep = (ms: number) => new Promise<void>((done) => void setTimeout(done, ms))

/**
 * An ask the server may hear twice (nothing was changed when it answered "busy", or the act is the same act): said again by itself while the server
 * answers that it is busy (503) or that these are too many at once (429) — a person who adds six photos never reads "failed" for the sixth. The
 * network gone, a refusal, or the last try goes to the caller as it is.
 */
export async function askAgainWhileBusy<T>(ask: () => Promise<T>, sleep: (ms: number) => Promise<void> = asleep, waits: readonly number[] = BUSY_WAITS_MS): Promise<T> {
  for (const wait of waits) {
    try {
      return await ask()
    } catch (error) {
      if (!isApiError(error) || (error.status !== 503 && error.status !== 429)) throw error
      const asked = error.retryAfterMs ?? wait
      if (asked > LONGEST_WAIT_MS) throw error
      await sleep(Math.max(asked, wait))
    }
  }
  return ask()
}
