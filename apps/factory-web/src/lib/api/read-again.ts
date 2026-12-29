/**
 * A question whose answer was lost is asked again by itself: it changes nothing, so it may be asked as often as one likes. One answer that is lost in a
 * moment of bad network took away a whole page that was there, with what somebody was typing in it (a page that reads again shows "could not be read").
 *
 * Only while the browser believes in a network: without one the page says so at once. An answer in words is an answer, also a no; "busy" too, for a server
 * that has too much to do is not asked three times. The floor asks once: it has to know within a second or two that the office does not answer.
 */
export const READ_AGAIN_MS = [400, 1_200] as const

export interface Answer {
  readonly status: number
  readonly text: string
}

/** The server did not say this: the web (./proxy.ts, always 502) or a gateway did not reach it. A 503 in our own words is the server's: it is busy. */
const unreached = ({ status, text }: Answer): boolean => status === 502 || status === 504 || (status === 503 && !text.trimStart().startsWith('{'))

const networkGone = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false

/** Waits, or ends at once when the page does not want the answer any more. */
const pause = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((done, stop) => {
    const over = () => {
      clearTimeout(timer)
      stop(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', over)
      done()
    }, ms)
    if (signal?.aborted) over()
    else signal?.addEventListener('abort', over, { once: true })
  })

export async function readAgain<T extends Answer>(ask: () => Promise<T>, signal?: AbortSignal, waits: readonly number[] = READ_AGAIN_MS): Promise<T> {
  for (const wait of waits) {
    try {
      const answer = await ask()
      if (!unreached(answer) || networkGone()) return answer
    } catch (cause) {
      if (signal?.aborted || networkGone()) throw cause
    }
    // Not all pages in the same moment, when a server comes back.
    await pause(wait * (0.75 + Math.random() / 2), signal)
  }
  return ask()
}
