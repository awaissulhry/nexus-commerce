/**
 * What a route answers when the database itself failed: never the inside text of the program ("Invalid `prisma…`
 * invocation: Transaction API error…"), which a person read as if their number were wrong.
 *
 * A transaction that got no free connection, or ran out of time, was rolled back: nothing was saved, and trying again helps.
 * Any other database error is answered the same way without the promise that a second try works. Everything else (a refusal
 * in words: "On hand changed …") is not for this helper: null.
 */
export interface DatabaseAnswer { status: 503 | 500; body: { error: string; code: 'BUSY' | 'FAILED' } }

export const BUSY_WORDS = 'Nexus was too busy. Nothing was saved. Try again.'
export const FAILED_WORDS = 'Nexus could not save this. Nothing was saved. Load the page again.'

/** Pool timeout, transaction not started or expired, write conflict or deadlock, server not reached. */
const BUSY_CODES = new Set(['P2024', 'P2028', 'P2034', 'P1001', 'P1002', 'P1008', 'P1017'])

export function databaseAnswer(error: unknown): DatabaseAnswer | null {
  const e = (error ?? {}) as { name?: unknown; code?: unknown; message?: unknown }
  const message = typeof e.message === 'string' ? e.message : ''
  if ((typeof e.code === 'string' && BUSY_CODES.has(e.code)) || /Transaction API error|Unable to start a transaction|expired transaction|connection pool/i.test(message)) {
    return { status: 503, body: { error: BUSY_WORDS, code: 'BUSY' } }
  }
  if (typeof e.name === 'string' && e.name.startsWith('PrismaClient')) return { status: 500, body: { error: FAILED_WORDS, code: 'FAILED' } }
  return null
}
