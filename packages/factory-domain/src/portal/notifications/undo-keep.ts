/**
 * The message with "Undo" waits while a person is at it: the mouse over it, or the keyboard in it. What the act sends outside waits with it, or the
 * button would lie. The page says it once to the server, for the requests of its act, and the worker does not run what they set going. An act with
 * an Undo is final only when the worker made it final, so waiting longer is all it takes. Pure.
 *
 *   how long    the act's own wait (undo-wait: 12 seconds, or what the event says) and at most UNDO_KEEP_MORE_MS more: a minute in all
 *   once        one hold for one act, never renewed: a mouse that was left there holds nothing for ever
 *   the end     the message is gone: the page says "go", and the worker sees it at its next look. A page that is closed says nothing more: the act
 *               goes when the minute is over
 */
export const UNDO_KEEP_MORE_MS = 48_000
/** How often the worker looks whether the page let go. */
export const UNDO_KEEP_LOOK_MS = 2_000
/** At most this many requests of a page in one ask ("Invoice and send 50" is one press of 50). */
export const UNDO_KEEP_REQUESTS = 120

/** How long the worker still waits for an act that a page keeps (0: go). `ownWaitMs`: what the act waits by itself, counted from the act. */
export function keptWaitMs(act: { readonly occurredAt: string; readonly ownWaitMs: number }, kept: boolean, now: Date): number {
  const at = Date.parse(act.occurredAt)
  if (!kept || !Number.isFinite(at)) return 0
  const left = at + Math.max(0, act.ownWaitMs) + UNDO_KEEP_MORE_MS - now.getTime()
  return Math.min(UNDO_KEEP_LOOK_MS, Math.max(0, left))
}
