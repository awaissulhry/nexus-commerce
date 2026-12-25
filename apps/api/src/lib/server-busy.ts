/**
 * The database had no free connection, or a transaction waited too long (25 December 2026). Many routes answer with the text of the
 * error, so a person read "Invalid `prisma.stockLevel.findFirst()` invocation … Transaction API error …". This turns it into one
 * sentence, wherever it stands in the answer: the error of the request, or the line of one row in a list of results.
 * The transaction was rolled back, or never began: nothing was saved. Every other error goes on unchanged.
 */
import type { FastifyInstance } from 'fastify'

export const SERVER_BUSY = 'The server is busy. Nothing was saved. Try again.'
export const SERVER_BUSY_READ = 'The server is busy. Try again.'

/** What Prisma (P2024, P2028) and the driver say when it is their turn that did not come. */
const BUSY = /Transaction API error|Unable to start a transaction|Transaction already closed|Timed out fetching a new connection|timeout exceeded when trying to connect|too many clients already|remaining connection slots are reserved/i
export const isServerBusy = (text: string): boolean => BUSY.test(text)

function said(value: unknown, words: string, depth = 0): unknown {
  if (typeof value === 'string') return isServerBusy(value) ? words : value
  if (!value || typeof value !== 'object' || depth > 5) return value
  if (Array.isArray(value)) return value.map((v) => said(v, words, depth + 1))
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, said(v, words, depth + 1)]))
}

/** Rewrites only an answer in which such a text stands: the test on the text is all that every other answer pays. */
export function installServerBusyReplies(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    // An answer that went well holds such a text only in the rows of a write that was made in parts.
    if (typeof payload !== 'string' || (request.method === 'GET' && reply.statusCode < 400) || !isServerBusy(payload)) return payload
    try { return JSON.stringify(said(JSON.parse(payload), request.method === 'GET' ? SERVER_BUSY_READ : SERVER_BUSY)) } catch { return payload }
  })
}
