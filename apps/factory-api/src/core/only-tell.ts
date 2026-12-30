import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import { DomainError } from '@nexus/factory-domain/core/errors'

/**
 * "Only tell me what you did." The answer of an act was lost on the way. The browser's program (never a person's press; apps/factory-web lib/api/ask-done.ts)
 * sends the very same request once more, with the sign below. Then the server gives the first answer again, or says that it does not know. It never acts:
 *
 *   no receipt of this very request (its id, its method and address), of this person, of the last minutes
 *                                                                the handler does not run at all
 *   there is one                                                 the handler runs, as when the person presses again with the same id, but behind closed doors:
 *                                                                a command without a receipt of its own (command.ts) and every call of the outside
 *                                                                (platform/gateway) refuse. So a second step that the first request is still busy with, a label
 *                                                                being bought, is never taken twice
 *   a door refused, whatever the handler made of it              the whole answer is "not known", never half a truth ("done, but no mail went")
 *   the handler said no by a state, before it came to a command  many look first ("this order is no longer open"), and it is their own act that they see:
 *                                                                "your press arrived", and no more, for of two steps the second may have been refused
 *
 * What may still be written behind closed doors are the few small marks outside any command ("this conversation is open again"): named in
 * scripts/factory/check-outside-writes.mjs, each harmless when it is made twice.
 */
export interface Asking {
  /** A door refused. */
  refused: boolean
  /** A command gave its first answer again: what the handler says after it is what it said the first time. */
  toldAgain: boolean
}
export interface Write {
  /** Which request this is: each receipt of its person says so (command.ts). */
  readonly of: string
  /** Who sent it; null: nobody who is signed in. */
  readonly actorId: string | null
  /** It only asks. */
  readonly asking: Asking | null
}
const writes = new AsyncLocalStorage<Write>()
/** The name of a request in its receipts: its method and its path. Nothing that was typed or looked for (what stands after the "?"), for that may be a secret. */
export const requestOf = (method: string, url: string): string => createHash('sha256').update(`${method} ${url.split('?')[0]}`).digest('hex').slice(0, 32)
/** Runs what a request that writes does (./only-tell-hook.ts). */
export const duringWrite = (now: Write, work: () => void): void => writes.run(now, work)
/**
 * The request that this person's receipt comes from. Undefined: a job's, or one that the server leaves for somebody else in the middle of a request; that one
 * says of nobody through which door it came.
 */
export function writtenBy(actorId: string): string | undefined {
  const now = writes.getStore()
  return now?.actorId === actorId ? now.of : undefined
}
/** A command gives its first answer again. */
export function tellsAgain(): void {
  const now = writes.getStore()?.asking
  if (now) now.toldAgain = true
}

/**
 * Work that several requests of this process share (a promise in a map) is never started by one that only asks: the others would stand before its closed doors.
 * Every such map is named in only-tell.vitest.test.ts.
 */
export const startsShared = (): boolean => !writes.getStore()?.asking

/** Called by each door before it acts: in a request that only asks, it refuses. */
export function mayAct(): void {
  const now = writes.getStore()?.asking
  if (!now) return
  now.refused = true
  throw new DomainError('conflict', 'Asked again by the program: nothing is done now.', undefined, { en: 'Asked again by the program: nothing is done now.', it: 'Il programma l’ha chiesto due volte: adesso non si fa niente.' })
}
