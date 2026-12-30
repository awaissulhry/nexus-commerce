import { saidAlways, asSaid, inWords, DomainError, type Issue } from '@nexus/factory-domain/core/errors'
import { databaseComponentRefusal } from '@nexus/factory-domain/costing/sheet-components/refusals'

/**
 * The components' refusals as 409 answers (B-W2b-418): `refusal/<CODE>` with the words first, so a screen says why from the
 * code (more issues may follow: the missing inputs of an INCOMPLETE write). `componentRefusalOf` turns the database's own
 * refusal of the cost sheet tables (a race past the command's check) into one; any other error passes as it is.
 */

export const refused = (code: string, message: string, it?: string, more: readonly Issue[] = []): DomainError => new DomainError('conflict', message, [{ path: `refusal/${code}`, ...(it === undefined ? asSaid(message) : inWords(message, it)) }, ...more])

/**
 * owr-s4-15c (look round 3 SP-16): a style with no ACTIVE colourway has nothing to cost. The answer stays a 404 with the same words
 * (nothing to cost), now with the issue path `refusal/NO_COLOURWAY`, so a screen says what is missing and where to add it (the
 * product's Overview & variants) — never "something went wrong on the server". A read that only needs the cost now beside other
 * figures (price against cost) catches it with `isNoColourway` and answers the rest without the cost now.
 */
export const NO_COLOURWAY = 'NO_COLOURWAY'
export const NO_COLOURWAY_WORDS = saidAlways('The style has no active colourway to cost.', 'Il modello non ha una variante attiva da calcolare.')
export const noColourway = (): DomainError => new DomainError('not_found', NO_COLOURWAY_WORDS, [{ path: `refusal/${NO_COLOURWAY}`, message: NO_COLOURWAY_WORDS }])
export const isNoColourway = (error: unknown): boolean => error instanceof DomainError && error.code === 'not_found' && (error.issues ?? []).some((issue) => issue.path === `refusal/${NO_COLOURWAY}`)

/** A check_violation of the cost sheet components' tables in words, as a 409; else the error itself. */
export function componentRefusalOf(error: unknown): unknown {
  const cause = (error as { meta?: { driverAdapterError?: { cause?: { originalCode?: unknown; originalMessage?: unknown } } } } | null)?.meta?.driverAdapterError?.cause
  if (cause?.originalCode !== '23514' || typeof cause.originalMessage !== 'string') return error
  const words = databaseComponentRefusal(cause.originalMessage)
  return words ? refused(words.code, words.message) : error
}
