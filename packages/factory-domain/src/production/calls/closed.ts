/**
 * A call for a person hurt that somebody closed is told to the person who called, a short time: who closed it (as a role, never a name) and
 * that they may press again. A call can be closed by mistake, and the person who is hurt must never believe that help is still coming.
 */

/** YOU: the caller themself · HERE: somebody on the device that sent it, where nobody is named. */
export const CALL_CLOSERS = ['YOU', 'FIRST_AIDER', 'LEADER', 'FLOOR', 'OFFICE', 'HERE'] as const
export type CallCloser = (typeof CALL_CLOSERS)[number]

/** How long it is told. */
export const CLOSED_TOLD_MS = 30 * 60_000

export function closerOf(call: { readonly callerId: string | null; readonly closedById: string | null }, closer: { readonly worker: boolean; readonly firstAider: boolean; readonly leader: boolean }): CallCloser {
  if (call.closedById === null) return 'HERE'
  if (call.closedById === call.callerId) return 'YOU'
  if (!closer.worker) return 'OFFICE'
  return closer.firstAider ? 'FIRST_AIDER' : closer.leader ? 'LEADER' : 'FLOOR'
}
