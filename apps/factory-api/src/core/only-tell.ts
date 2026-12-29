import { AsyncLocalStorage } from 'node:async_hooks'
import { DomainError } from '@nexus/factory-domain/core/errors'

/**
 * "Only tell me what you did." The answer of an act was lost on the way. The browser's program (never a person's press; apps/factory-web lib/api/ask-done.ts)
 * sends the very same request once more, with the sign below. Then the server gives the first answer again, or says that it does not know. It never acts:
 *
 *   no receipt of this id, of this person, of the last minutes   the handler does not run at all
 *   there is one                                                 the handler runs, as when the person presses again with the same id, but behind closed doors:
 *                                                                a command without a receipt of its own (command.ts) and every call of the outside
 *                                                                (platform/gateway) refuse. So a second step that the first request is still busy with, a label
 *                                                                being bought, is never taken twice
 *   a door refused, whatever the handler made of it              the whole answer is "not known", never half a truth ("done, but no mail went")
 *
 * What may still be written behind closed doors are the few small marks outside any command ("this conversation is open again"): named in
 * scripts/factory/check-outside-writes.mjs, each harmless when it is made twice.
 */
export interface Asking {
  /** A door refused. */
  refused: boolean
}
const asking = new AsyncLocalStorage<Asking>()
/** Runs what a request that only asks does (./only-tell-hook.ts). */
export const behindClosedDoors = (now: Asking, work: () => void): void => asking.run(now, work)

/**
 * Work that several requests of this process share (a promise in a map) is never started by one that only asks: the others would stand before its closed doors.
 * Every such map is named in only-tell.vitest.test.ts.
 */
export const startsShared = (): boolean => asking.getStore() === undefined

/** Called by each door before it acts: in a request that only asks, it refuses. */
export function mayAct(): void {
  const now = asking.getStore()
  if (!now) return
  now.refused = true
  throw new DomainError('conflict', 'Asked again by the program: nothing is done now.')
}
