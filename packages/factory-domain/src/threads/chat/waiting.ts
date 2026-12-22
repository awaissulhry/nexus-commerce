import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'

/**
 * What the office writes for a customer waits ten seconds on the SERVER before it goes: its writer takes it back with one press, and nobody of the
 * customer has read it — also when the page is closed in the meantime (then it goes by itself). Never for the office's own notes and the floor.
 *
 *   WAITS    its ten seconds: only its writer sees it, with Undo
 *   GOING    taken up: too late to take back here (it can be deleted for everyone, as every own message)
 *   SENT     the message the customer reads, in its writer's name, with every wall asked again
 *   UNDONE   taken back: the words and the files are in the box again
 *   FAILED   it could not go; its writer reads why, and takes the words back into the box
 */

/** How long the server waits: as every act with an Undo, a little longer than the button stands, so a press in its last second still finds it. */
export const CHAT_WAIT_MS = UNDO_NOTICE_WAIT_MS
/** How long the page shows Undo. */
export const CHAT_UNDO_MS = 10_000
/** How long the page still shows Undo for one that waits until `goesAt` (0: no more). */
export const undoLeftMs = (goesAt: Date, now: Date): number => Math.max(0, goesAt.getTime() - (CHAT_WAIT_MS - CHAT_UNDO_MS) - now.getTime())
/** A GOING one nobody finished in this time is taken up again (the one who had it is gone). */
export const CHAT_WAIT_STUCK_MS = 60_000

export const CHAT_WAIT_STATES = ['WAITS', 'GOING', 'SENT', 'UNDONE', 'FAILED'] as const
export type ChatWaitState = (typeof CHAT_WAIT_STATES)[number]

/** Why one could not go, as the screen says it. */
export const CHAT_WAIT_PROBLEMS = ['CLOSED', 'NO_PORTAL', 'NO_PARTY', 'NAMES_OTHER_CUSTOMER', 'NO_RIGHT', 'FILES', 'OTHER'] as const
export type ChatWaitProblem = (typeof CHAT_WAIT_PROBLEMS)[number]

const isProblem = (code: string): code is ChatWaitProblem => (CHAT_WAIT_PROBLEMS as readonly string[]).includes(code)

/** The problem a refusal is, from its code and the places it names (a file is `body/attachments/<n>`). */
export function chatWaitProblemOf(refusal: { readonly code: string; readonly paths: readonly string[] }): ChatWaitProblem {
  const said = refusal.paths.map((path) => /^refusal\/(.+)$/.exec(path)?.[1]).find((code): code is string => code !== undefined)
  if (said && isProblem(said)) return said
  if (refusal.paths.some((path) => path.startsWith('body/attachments'))) return 'FILES'
  return refusal.code === 'forbidden' || refusal.code === 'not_found' ? 'NO_RIGHT' : 'OTHER'
}

/** Its writer may still take it back: it waits, or it could not go. */
export const mayUndoWait = (state: ChatWaitState): boolean => state === 'WAITS' || state === 'FAILED'

/** Whether it may be taken up now: its time came, or the one who had taken it up never finished. */
export const waitIsDue = (wait: { readonly state: ChatWaitState; readonly goesAt: Date; readonly updatedAt: Date }, now: Date): boolean =>
  wait.state === 'WAITS' ? wait.goesAt.getTime() <= now.getTime() : wait.state === 'GOING' && wait.updatedAt.getTime() + CHAT_WAIT_STUCK_MS <= now.getTime()
