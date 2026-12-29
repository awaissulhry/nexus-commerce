/**
 * "Did you do it?" The answer of an act was lost. One second later the program asks once by itself: the very same request, under the same id, with a sign. The server
 * then never acts (apps/factory-api core/only-tell.ts): it gives the first answer again, or says that it does not know. So in a moment of bad network the page goes
 * on as if nothing had been, and the person presses once.
 *
 * Only an answer that all went well counts. Whatever else comes, nobody knows, and it stays the lost answer that it was: the page says "try again", and the
 * person's own press goes under the same id (./same-press.ts).
 *
 * The sign is set here and nowhere else: a press never carries it (client.ts takes it from no page), or it would do nothing.
 */
export const ASKED_AGAIN_HEADER = 'x-asked-again'
export const ASK_DONE_MS = 1_000

/** `ask`: sends it with the sign. Null: nobody knows. */
export async function askDone<T extends { readonly status: number }>(ask: () => Promise<T>, signal: AbortSignal | undefined, waitMs: number = ASK_DONE_MS): Promise<T | null> {
  if (signal?.aborted || (typeof navigator !== 'undefined' && navigator.onLine === false)) return null
  await new Promise((done) => setTimeout(done, waitMs))
  if (signal?.aborted) return null
  try {
    const answer = await ask()
    return answer.status >= 200 && answer.status < 300 ? answer : null
  } catch {
    return null
  }
}
